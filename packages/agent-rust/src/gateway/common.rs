//! The gateway's runs, call journals and conversations in the storage ports
//! ([`GatewayBuilder::storage`](super::GatewayBuilder::storage)): `runs`, `run_journal` and
//! `session_messages` of the common model. The gateway's own store keeps the sessions and their
//! streams as before. What it held of runs and conversations is read from it while the storage
//! has none, and is never written again.
//!
//! The ports are per owner, the core's traits are not: the gateway says whose a run id or a
//! conversation is ([`Common::claim_run`], [`Common::claim_conversation`]) before it hands the
//! core one. An id nobody claimed, or one that two owners claimed, is refused - never filed
//! under somebody else.

use crate::agent::{
    JournalEntry, RunJournal, RunPersistence, RunSnapshot, RunStatus, assert_safe_run_id,
};
use crate::error::{Error, Result};
use crate::memory::store::{ContextStore, StoredMessage};
use crate::storage::{
    Id, Limit, Ns, Owner, PageRequest, PortContextStore, RecordKey, RunSave, StorageBackend,
    StorageError, legacy_id,
};
use async_trait::async_trait;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tokio::sync::watch;

/// The settings' namespace where a conversation is marked once the old store no longer counts.
const MOVED: &str = "gateway.moved";

pub(crate) struct Claim {
    owner: Owner,
    /// The gateway's session it belongs to.
    session: String,
    /// The conversation's mark, once it has been seen.
    moved: AtomicBool,
    /// One change of a conversation at a time: taking it from the old store reads, then writes.
    writing: tokio::sync::Mutex<()>,
    /// The removal of an earlier session's conversation of this id, while it is still to run.
    after: Option<Gate>,
}

/// Closed once the removal it stands for has run, or never will: nothing is sent on it.
type Gate = watch::Receiver<()>;

async fn passed(gate: &Option<Gate>) {
    if let Some(gate) = gate {
        let _ = gate.clone().changed().await;
    }
}

/// What a session that is being removed had: its conversations, still to be removed.
pub(crate) struct Leaving {
    conversations: Vec<(String, Arc<Claim>, watch::Sender<()>)>,
}

/// The claims by id. `None`: two owners claimed it.
type Claims = Mutex<HashMap<String, Option<Arc<Claim>>>>;

fn claim(
    claims: &mut HashMap<String, Option<Arc<Claim>>>,
    id: &str,
    session: &str,
    owner: Owner,
    after: Option<Gate>,
) {
    let fresh = |owner| {
        Some(Arc::new(Claim {
            owner,
            session: session.to_string(),
            moved: AtomicBool::new(false),
            writing: tokio::sync::Mutex::new(()),
            after,
        }))
    };
    match claims.get_mut(id) {
        None => {
            claims.insert(id.to_string(), fresh(owner));
        }
        Some(entry) => {
            if entry.as_ref().is_some_and(|c| c.owner != owner) {
                *entry = None;
            }
        }
    }
}

fn claimed(claims: &Claims, id: &str) -> Result<Arc<Claim>> {
    claims
        .lock()
        .unwrap()
        .get(id)
        .cloned()
        .flatten()
        .ok_or_else(|| Error::msg("gateway storage: it is not known whose this is"))
}

/// What the gateway keeps in the storage ports.
pub(crate) struct Common {
    backend: Arc<dyn StorageBackend>,
    /// Whose a session without a visitor is.
    operator: Owner,
    runs: Claims,
    conversations: Claims,
    /// The removals still to run, by conversation. Locked after `conversations`, never before.
    leaving: Mutex<HashMap<String, Gate>>,
}

impl Common {
    pub fn new(backend: Arc<dyn StorageBackend>, operator: Owner) -> Arc<Self> {
        Arc::new(Common {
            backend,
            operator,
            runs: Claims::default(),
            conversations: Claims::default(),
            leaving: Mutex::default(),
        })
    }

    fn owner(&self, visitor: Option<&str>) -> Option<Owner> {
        match visitor {
            None => Some(self.operator.clone()),
            Some(visitor) => Owner::new(visitor).ok(),
        }
    }

    /// The run `id` belongs to `session`, whose visitor is `visitor`.
    pub fn claim_run(&self, id: &str, session: &str, visitor: Option<&str>) {
        if let Some(owner) = self.owner(visitor) {
            claim(&mut self.runs.lock().unwrap(), id, session, owner, None);
        }
    }

    /// The conversation `id` belongs to `session`, whose visitor is `visitor`.
    pub fn claim_conversation(&self, id: &str, session: &str, visitor: Option<&str>) {
        if let Some(owner) = self.owner(visitor) {
            let mut claims = self.conversations.lock().unwrap();
            let after = self.leaving.lock().unwrap().get(id).cloned();
            claim(&mut claims, id, session, owner, after);
        }
    }

    /// The session left this process (it stays in the store): what was claimed for it is
    /// forgotten, so that claims do not outlive the sessions a process has.
    pub fn forget(&self, session: &str) {
        self.take_claims(session, &mut self.conversations.lock().unwrap());
    }

    fn take_claims(
        &self,
        session: &str,
        conversations: &mut HashMap<String, Option<Arc<Claim>>>,
    ) -> Vec<(String, Arc<Claim>)> {
        let of_session = |c: &Option<Arc<Claim>>| c.as_ref().is_some_and(|c| c.session == session);
        self.runs.lock().unwrap().retain(|_, c| !of_session(c));
        let taken = conversations
            .iter()
            .filter(|(_, c)| of_session(c))
            .filter_map(|(id, c)| c.clone().map(|c| (id.clone(), c)))
            .collect();
        conversations.retain(|_, c| !of_session(c));
        taken
    }

    /// The session is being removed. Its claims leave with it at once, so that what is claimed
    /// from here on - by a session of the same id - is new, and waits until [`Common::remove`]
    /// has run with what is returned (or it is dropped: the store did not let the session go).
    pub fn take(&self, session: &str) -> Leaving {
        let mut claims = self.conversations.lock().unwrap();
        let taken = self.take_claims(session, &mut claims);
        let mut leaving = self.leaving.lock().unwrap();
        leaving.retain(|_, gate| gate.has_changed().is_ok());
        let conversations = taken
            .into_iter()
            .map(|(id, claim)| {
                let (done, gate) = watch::channel(());
                leaving.insert(id.clone(), gate);
                (id, claim, done)
            })
            .collect();
        Leaving { conversations }
    }

    /// A session is removed: its conversations go (the runs stay, as in the gateway's stores).
    pub async fn remove(&self, leaving: Leaving) -> Result<()> {
        for (id, claim, _done) in leaving.conversations {
            passed(&claim.after).await;
            let _one = claim.writing.lock().await;
            // The mark stays: a later session of this id never reads what the old store holds.
            self.mark(&claim, &key(&id)?).await?;
            self.backend
                .delete_session(&claim.owner, &key(&id)?)
                .await
                .map_err(kept)?;
        }
        Ok(())
    }

    /// Whose the conversation `id` is, once a removal that was still to run has run.
    async fn conversation(&self, id: &str) -> Result<Arc<Claim>> {
        let claim = claimed(&self.conversations, id)?;
        passed(&claim.after).await;
        Ok(claim)
    }

    /// The runs of the gateway's agents: in the storage, else (read only) in `old`.
    pub fn runs(self: &Arc<Self>, old: Arc<dyn RunPersistence>) -> Arc<dyn RunPersistence> {
        Arc::new(Runs {
            common: self.clone(),
            old,
        })
    }

    /// The conversations of the gateway's agents: in the storage, else (read only) in `old`.
    pub fn memory(self: &Arc<Self>, old: Arc<dyn ContextStore>) -> Arc<dyn ContextStore> {
        Arc::new(Conversations {
            common: self.clone(),
            old,
        })
    }

    async fn moved(&self, claim: &Claim, id: &Id) -> Result<bool> {
        if claim.moved.load(Ordering::Acquire) {
            return Ok(true);
        }
        let ns = Ns::new(MOVED).map_err(kept)?;
        let marked = self
            .backend
            .get_setting(&claim.owner, &ns, id)
            .await
            .map_err(kept)?
            .is_some();
        if marked {
            claim.moved.store(true, Ordering::Release);
        }
        Ok(marked)
    }

    async fn mark(&self, claim: &Claim, id: &Id) -> Result<()> {
        if self.moved(claim, id).await? {
            return Ok(());
        }
        let ns = Ns::new(MOVED).map_err(kept)?;
        self.backend
            .put_setting(
                &claim.owner,
                &ns,
                RecordKey::new(id.clone()),
                Value::Bool(true),
            )
            .await
            .map_err(kept)?;
        claim.moved.store(true, Ordering::Release);
        Ok(())
    }

    async fn empty(&self, claim: &Claim, id: &Id) -> Result<bool> {
        let first = PageRequest::first(Limit::new(1).map_err(kept)?);
        let found = self
            .backend
            .read_session(&claim.owner, id, None, first)
            .await
            .map_err(kept)?;
        Ok(found.items.is_empty())
    }

    /// The owner's conversations in the ports.
    fn context(&self, claim: &Claim) -> PortContextStore<dyn StorageBackend> {
        PortContextStore::new(self.backend.clone(), claim.owner.clone())
    }
}

fn kept(e: StorageError) -> Error {
    Error::msg(format!("gateway storage: {e}"))
}

fn key(id: &str) -> Result<Id> {
    Id::new(legacy_id(id)).map_err(kept)
}

struct Runs {
    common: Arc<Common>,
    old: Arc<dyn RunPersistence>,
}

impl Runs {
    async fn keep(&self, snapshot: &RunSnapshot) -> Result<()> {
        assert_safe_run_id(&snapshot.run_id, "runId")?;
        let claim = claimed(&self.common.runs, &snapshot.run_id)?;
        let resumable = snapshot.status != RunStatus::Complete
            && (!snapshot.remaining.is_empty() || snapshot.orchestrator.is_some());
        self.common
            .backend
            .save_run(
                &claim.owner,
                RunSave {
                    run: RecordKey::new(key(&snapshot.run_id)?),
                    session_id: Some(key(&snapshot.session_id)?),
                    status: snapshot.status.as_str().to_string(),
                    resumable,
                    snapshot: snapshot.to_json(),
                },
            )
            .await
            .map_err(kept)?;
        Ok(())
    }
}

#[async_trait]
impl RunPersistence for Runs {
    async fn on_run_start(&self, snapshot: &RunSnapshot) -> Result<()> {
        self.keep(snapshot).await
    }
    async fn on_step_complete(&self, snapshot: &RunSnapshot) -> Result<()> {
        self.keep(snapshot).await
    }
    async fn on_run_complete(&self, snapshot: &RunSnapshot) -> Result<()> {
        self.keep(snapshot).await
    }
    async fn load_run(&self, run_id: &str) -> Result<Option<RunSnapshot>> {
        assert_safe_run_id(run_id, "runId")?;
        let claim = claimed(&self.common.runs, run_id)?;
        let run = self
            .common
            .backend
            .get_run(&claim.owner, &key(run_id)?)
            .await
            .map_err(kept)?;
        match run {
            Some(run) => RunSnapshot::from_json(&run.snapshot).map(Some),
            None => self.old.load_run(run_id).await,
        }
    }
    fn journal(&self) -> Option<Arc<dyn RunJournal>> {
        Some(Arc::new(Journal {
            common: self.common.clone(),
            old: self.old.journal(),
        }))
    }
}

struct Journal {
    common: Arc<Common>,
    old: Option<Arc<dyn RunJournal>>,
}

#[async_trait]
impl RunJournal for Journal {
    async fn append(&self, run_id: &str, entry: &JournalEntry) -> Result<()> {
        assert_safe_run_id(run_id, "runId")?;
        let claim = claimed(&self.common.runs, run_id)?;
        self.common
            .backend
            .append_journal(
                &claim.owner,
                &key(run_id)?,
                &key(&crate::util::random_uuid())?,
                entry.to_json(),
            )
            .await
            .map_err(kept)?;
        Ok(())
    }

    /// The old store's entries, then the storage's: a run that went on across the switch has
    /// both.
    async fn load(&self, run_id: &str) -> Result<Vec<Value>> {
        assert_safe_run_id(run_id, "runId")?;
        let claim = claimed(&self.common.runs, run_id)?;
        let mut entries = match &self.old {
            Some(old) => old.load(run_id).await?,
            None => vec![],
        };
        let id = key(run_id)?;
        let mut page = PageRequest::first(Limit::MAX);
        loop {
            let found = self
                .common
                .backend
                .read_journal(&claim.owner, &id, None, page.clone())
                .await
                .map_err(kept)?;
            entries.extend(found.items.into_iter().map(|i| i.json));
            match found.next {
                Some(next) => page.cursor = Some(next),
                None => return Ok(entries),
            }
        }
    }
}

struct Conversations {
    common: Arc<Common>,
    old: Arc<dyn ContextStore>,
}

#[async_trait]
impl ContextStore for Conversations {
    async fn load(&self, session_id: &str) -> Result<Vec<StoredMessage>> {
        let claim = self.common.conversation(session_id).await?;
        let id = key(session_id)?;
        let _one = claim.writing.lock().await;
        let found = self.common.context(&claim).load(session_id).await?;
        // Nothing read may still be something held: another writer's items are left out.
        if found.is_empty()
            && !self.common.moved(&claim, &id).await?
            && self.common.empty(&claim, &id).await?
        {
            return self.old.load(session_id).await;
        }
        Ok(found)
    }

    async fn append(&self, session_id: &str, message: StoredMessage) -> Result<()> {
        let claim = self.common.conversation(session_id).await?;
        let id = key(session_id)?;
        let _one = claim.writing.lock().await;
        let context = self.common.context(&claim);
        if !self.common.moved(&claim, &id).await? && self.common.empty(&claim, &id).await? {
            let mut all = self.old.load(session_id).await?;
            if !all.is_empty() {
                // The old conversation and the message, in one write.
                all.push(message);
                context.replace(session_id, all).await?;
                return self.common.mark(&claim, &id).await;
            }
        }
        context.append(session_id, message).await?;
        self.common.mark(&claim, &id).await
    }

    async fn replace(&self, session_id: &str, messages: Vec<StoredMessage>) -> Result<()> {
        let claim = self.common.conversation(session_id).await?;
        let id = key(session_id)?;
        let _one = claim.writing.lock().await;
        // An empty session says nothing about the old store: one that holds messages and is
        // being emptied is marked first.
        if messages.is_empty() && !self.common.empty(&claim, &id).await? {
            self.common.mark(&claim, &id).await?;
        }
        self.common
            .context(&claim)
            .replace(session_id, messages)
            .await?;
        self.common.mark(&claim, &id).await
    }

    async fn clear(&self, session_id: &str) -> Result<()> {
        let claim = self.common.conversation(session_id).await?;
        let id = key(session_id)?;
        let _one = claim.writing.lock().await;
        // The one time the old store is written: a person's conversation is gone in both.
        self.old.clear(session_id).await?;
        self.common.mark(&claim, &id).await?;
        self.common.context(&claim).clear(session_id).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::memory::store::MemoryStore;
    use crate::storage::{MemoryStorage, RunPort, SessionPort, StorePort};
    use std::time::Duration;

    /// An old store whose reads are answered late, so that calls made together overlap.
    #[derive(Default)]
    struct Slow(MemoryStore);

    #[async_trait]
    impl ContextStore for Slow {
        async fn load(&self, id: &str) -> Result<Vec<StoredMessage>> {
            let found = self.0.load(id).await;
            tokio::time::sleep(Duration::from_millis(20)).await;
            found
        }
        async fn append(&self, id: &str, message: StoredMessage) -> Result<()> {
            self.0.append(id, message).await
        }
        async fn replace(&self, id: &str, messages: Vec<StoredMessage>) -> Result<()> {
            self.0.replace(id, messages).await
        }
        async fn clear(&self, id: &str) -> Result<()> {
            self.0.clear(id).await
        }
    }

    struct Kit {
        storage: Arc<MemoryStorage>,
        common: Arc<Common>,
        old: Arc<Slow>,
        memory: Arc<dyn ContextStore>,
    }

    /// The old store holds `held` as the conversation of the operator's session `s`.
    async fn kit(held: &[&str]) -> Kit {
        let storage = Arc::new(MemoryStorage::new());
        let operator = Owner::new("gateway:operator").unwrap();
        let common = Common::new(storage.clone(), operator);
        let old = Arc::new(Slow::default());
        for text in held {
            old.append("s", StoredMessage::new("user", *text))
                .await
                .unwrap();
        }
        let memory = common.memory(old.clone());
        common.claim_conversation("s", "s", None);
        Kit {
            storage,
            common,
            old,
            memory,
        }
    }

    impl Kit {
        /// The conversation as the gateway's next process reads it: nothing remembered.
        async fn read_again(&self) -> Vec<String> {
            let common = Common::new(self.storage.clone(), self.common.operator.clone());
            common.claim_conversation("s", "s", None);
            texts(&common.memory(self.old.clone()).load("s").await.unwrap())
        }
    }

    fn texts(messages: &[StoredMessage]) -> Vec<String> {
        messages.iter().map(|m| m.content.clone()).collect()
    }

    fn said(text: &str) -> StoredMessage {
        StoredMessage::new("user", text)
    }

    #[tokio::test]
    async fn the_old_conversation_is_read_and_then_copied_whole_by_the_first_message() {
        let k = kit(&["a", "b"]).await;
        assert_eq!(texts(&k.memory.load("s").await.unwrap()), ["a", "b"]);
        // Reading moved nothing.
        let (operator, id) = (k.common.operator.clone(), Id::new("s").unwrap());
        let held = async || {
            let page = PageRequest::first(Limit::MAX);
            let found = k.storage.read_session(&operator, &id, None, page).await;
            found.unwrap().items.len()
        };
        assert_eq!(held().await, 0);
        k.memory.append("s", said("c")).await.unwrap();
        assert_eq!(held().await, 3);
        assert_eq!(k.read_again().await, ["a", "b", "c"]);
        // And the old store is as it was.
        assert_eq!(texts(&k.old.load("s").await.unwrap()), ["a", "b"]);
    }

    #[tokio::test]
    async fn guard_a_conversation_emptied_never_comes_back_from_the_old_store() {
        // Emptied before anything was copied, and after.
        for copied in [false, true] {
            let k = kit(&["a"]).await;
            if copied {
                k.memory.append("s", said("b")).await.unwrap();
            }
            k.memory.replace("s", vec![]).await.unwrap();
            assert!(k.memory.load("s").await.unwrap().is_empty(), "{copied}");
            assert!(k.read_again().await.is_empty(), "{copied}");
            k.memory.append("s", said("c")).await.unwrap();
            assert_eq!(k.read_again().await, ["c"]);
        }
    }

    #[tokio::test]
    async fn guard_a_cleared_conversation_is_gone_from_both() {
        let k = kit(&["a"]).await;
        k.memory.append("s", said("b")).await.unwrap();
        k.memory.clear("s").await.unwrap();
        assert!(k.read_again().await.is_empty());
        assert!(k.old.load("s").await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn guard_messages_added_at_once_to_an_old_conversation_are_all_kept() {
        let k = kit(&["a"]).await;
        let (b, c) = tokio::join!(
            k.memory.append("s", said("b")),
            k.memory.append("s", said("c"))
        );
        b.and(c).unwrap();
        let mut all = k.read_again().await;
        all.sort_unstable();
        assert_eq!(all, ["a", "b", "c"]);
    }

    #[tokio::test]
    async fn a_copy_stopped_before_its_mark_is_not_made_twice() {
        let k = kit(&["a"]).await;
        // What a process leaves that stopped after it wrote the copy.
        let (operator, id) = (k.common.operator.clone(), Id::new("s").unwrap());
        PortContextStore::new(k.storage.clone(), operator.clone())
            .replace("s", vec![said("a"), said("b")])
            .await
            .unwrap();
        k.memory.append("s", said("c")).await.unwrap();
        assert_eq!(k.read_again().await, ["a", "b", "c"]);
        // That message marked it: what is deleted from here on does not come back.
        k.storage.delete_session(&operator, &id).await.unwrap();
        assert!(k.read_again().await.is_empty());
    }

    #[tokio::test]
    async fn guard_what_a_host_deletes_in_the_storage_does_not_come_back_from_the_old_store() {
        let k = kit(&["a"]).await;
        k.memory.append("s", said("b")).await.unwrap();
        let (operator, id) = (k.common.operator.clone(), Id::new("s").unwrap());
        k.storage.delete_session(&operator, &id).await.unwrap();
        assert!(k.read_again().await.is_empty());
    }

    #[tokio::test]
    async fn guard_a_session_holding_something_else_is_not_read_from_the_old_store() {
        let k = kit(&["a"]).await;
        let (operator, id) = (k.common.operator.clone(), Id::new("s").unwrap());
        let item = vec![serde_json::json!({"kind": "note"})];
        k.storage
            .append_session(&operator, &id, item)
            .await
            .unwrap();
        assert!(k.memory.load("s").await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn guard_a_removed_session_never_reads_the_old_store_again() {
        // Written to here before, or not at all.
        for written in [false, true] {
            let k = kit(&["a"]).await;
            if written {
                k.memory.append("s", said("b")).await.unwrap();
            }
            k.common.remove(k.common.take("s")).await.unwrap();
            // The old store kept its rows (a child's, say): a new session of this id sees none.
            assert!(k.read_again().await.is_empty(), "{written}");
            assert!(k.memory.load("s").await.is_err(), "the claim went too");
        }
    }

    #[tokio::test]
    async fn guard_emptying_marks_before_it_empties() {
        let k = kit(&["a"]).await;
        // A copy without its mark: emptying first and marking after would, if the process
        // stopped between the two, leave an empty session that reads the old store.
        let operator = k.common.operator.clone();
        PortContextStore::new(k.storage.clone(), operator)
            .replace("s", vec![said("a")])
            .await
            .unwrap();
        let mut notices = k.storage.notices();
        k.memory.replace("s", vec![]).await.unwrap();
        let mut order = vec![];
        while let Ok(notice) = notices.try_recv() {
            order.push(serde_json::to_value(notice).unwrap()["kind"].clone());
        }
        assert_eq!(order, ["kv", "session"]);
    }

    /// A gateway store that cannot remove a session, as one whose lease is lost.
    struct Refusing;

    #[async_trait]
    impl crate::gateway::GatewayStore for Refusing {
        async fn load_sessions(&self) -> Result<Vec<crate::gateway::StoredSession>> {
            Ok(vec![])
        }
        async fn save_session(&self, _: &str, _: &Value) -> Result<()> {
            Ok(())
        }
        async fn append_event(&self, _: &str, _: &crate::gateway::StoredRow) -> Result<()> {
            Ok(())
        }
        async fn remove_session(&self, _: &str) -> Result<()> {
            Err(Error::msg("the session's lease is lost"))
        }
        fn runs(&self) -> Arc<dyn RunPersistence> {
            Arc::new(crate::agent::MemoryRunStore::with_journal())
        }
        fn memory(&self) -> Arc<dyn ContextStore> {
            Arc::new(MemoryStore::new())
        }
    }

    #[tokio::test]
    async fn guard_a_session_the_store_did_not_let_go_keeps_its_conversation() {
        let k = kit(&[]).await;
        k.memory.append("s", said("b")).await.unwrap();
        let writes = crate::gateway::writer(
            Arc::new(Refusing),
            None,
            Default::default(),
            Default::default(),
            Some(k.common.clone()),
        );
        writes
            .send(crate::gateway::Write::Remove(
                "s".into(),
                Some(k.common.take("s")),
            ))
            .ok()
            .unwrap();
        let (done, written) = tokio::sync::oneshot::channel();
        writes
            .send(crate::gateway::Write::Barrier(done))
            .ok()
            .unwrap();
        written.await.unwrap();
        assert_eq!(k.read_again().await, ["b"]);
        // The removal will never run: what comes after it does not wait for it.
        k.common.claim_conversation("s", "s", None);
        let read = tokio::time::timeout(Duration::from_secs(10), k.memory.load("s"));
        assert_eq!(texts(&read.await.unwrap().unwrap()), ["b"]);
    }

    #[tokio::test]
    async fn guard_a_session_that_comes_back_at_once_keeps_its_claims_and_waits_for_the_removal() {
        let k = kit(&["of the old store"]).await;
        k.memory.append("s", said("a")).await.unwrap();
        // The session is removed, and one of its id is made before the writer got to it.
        let leaving = k.common.take("s");
        k.common.claim_conversation("s", "s", None);
        let memory = k.memory.clone();
        let next = tokio::spawn(async move { memory.append("s", said("new")).await });
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert!(!next.is_finished(), "it waits for the removal");
        k.common.remove(leaving).await.unwrap();
        next.await.unwrap().unwrap();
        assert_eq!(texts(&k.memory.load("s").await.unwrap()), ["new"]);
    }

    #[tokio::test]
    async fn guard_removals_of_one_id_run_in_the_order_they_were_asked() {
        let k = kit(&[]).await;
        k.memory.append("s", said("a")).await.unwrap();
        let first = k.common.take("s");
        k.common.claim_conversation("s", "s", None);
        let second = k.common.take("s");
        let common = k.common.clone();
        let later = tokio::spawn(async move { common.remove(second).await });
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert!(!later.is_finished(), "the first is still to run");
        k.common.remove(first).await.unwrap();
        later.await.unwrap().unwrap();
    }

    #[tokio::test]
    async fn guard_an_id_nobody_or_two_owners_claimed_is_refused() {
        let k = kit(&[]).await;
        let runs = k
            .common
            .runs(Arc::new(crate::agent::MemoryRunStore::with_journal()));
        assert!(k.memory.load("other").await.is_err());
        assert!(k.memory.append("other", said("x")).await.is_err());
        assert!(runs.load_run("run-other-1").await.is_err());
        // The same owner again is the same claim.
        k.common.claim_conversation("s", "s", None);
        assert!(k.memory.load("s").await.is_ok());
        // Another owner makes the id nobody's, and it stays so.
        k.common.claim_conversation("s", "s2", Some("bob"));
        assert!(k.memory.load("s").await.is_err());
        k.common.claim_conversation("s", "s", None);
        assert!(k.memory.load("s").await.is_err());
        k.common.claim_run("run-s-1", "s", Some("alice"));
        assert!(runs.load_run("run-s-1").await.unwrap().is_none());
        k.common.claim_run("run-s-1", "s2", Some("bob"));
        assert!(runs.load_run("run-s-1").await.is_err());
    }

    #[tokio::test]
    async fn a_session_given_up_keeps_its_conversation_and_loses_its_claims() {
        let k = kit(&[]).await;
        k.memory.append("s", said("a")).await.unwrap();
        k.common.claim_run("run-s-1", "s", None);
        k.common.forget("s");
        assert!(k.memory.load("s").await.is_err());
        assert!(k.common.runs.lock().unwrap().is_empty());
        assert_eq!(k.read_again().await, ["a"]);
    }

    #[tokio::test]
    async fn a_journal_is_the_old_entries_then_the_new() {
        let k = kit(&[]).await;
        let old = Arc::new(crate::agent::MemoryRunStore::with_journal());
        let entry = |at: u32| -> JournalEntry {
            serde_json::from_value(serde_json::json!({
                "kind": "answer", "id": format!("e{at}"), "position": format!("p{at}"),
                "attempt": 1, "at": at, "parent": "", "hash": "h", "itemId": "i",
                "answer": {"approved": true},
            }))
            .unwrap()
        };
        let old_journal = old.journal().unwrap();
        old_journal.append("run-s-1", &entry(1)).await.unwrap();
        k.common.claim_run("run-s-1", "s", None);
        let journal = k.common.runs(old.clone()).journal().unwrap();
        journal.append("run-s-1", &entry(2)).await.unwrap();
        let all = journal.load("run-s-1").await.unwrap();
        assert_eq!(all, [entry(1).to_json(), entry(2).to_json()]);
        assert_eq!(old_journal.load("run-s-1").await.unwrap().len(), 1);
        let (operator, run) = (k.common.operator.clone(), Id::new("run-s-1").unwrap());
        let page = PageRequest::first(Limit::MAX);
        let stored = k.storage.read_journal(&operator, &run, None, page).await;
        assert_eq!(stored.unwrap().items.len(), 1);
    }
}
