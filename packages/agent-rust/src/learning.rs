//! The agent's notebook (`learning.ts`): `save_skill` / `forget_skill` write the agent's own
//! lessons as skills. Knowledge only, never policy: a lesson is read under
//! [`crate::skills::learned_preamble`]. A security boundary - what a model writes here is read
//! by later runs - so every guard has a test in `tests/learning.rs`.

use crate::error::{Error, Result};
use crate::events::AgentEvent;
use crate::files::vfs::{Turn, Workspace, unless_stopped};
use crate::skills::{SKILL_NAME, Skill, SkillBook, SkillOrigin, define_skill};
use crate::tools::tool::{ToolCallContext, ToolSet, define_tool};
use crate::undo::{
    TaskUndoKind, ToolUndo, UndoMade, UndoOutcome, UndoRecord, UndoRoom, UndoableChange,
    tool_undo_of, with_undo,
};
use crate::util::{len16, now_ms, take16};
use regex::Regex;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::{Arc, LazyLock, Mutex};

pub const SAVE_SKILL_TOOL: &str = "save_skill";
pub const FORGET_SKILL_TOOL: &str = "forget_skill";
pub const DEFAULT_MAX_LEARNED_SKILLS: usize = 50;
pub const DEFAULT_MAX_SKILL_CHARS: usize = 6000;
pub const MAX_SKILL_DESCRIPTION_CHARS: usize = 300;
pub const MIN_SKILL_INSTRUCTIONS_CHARS: usize = 20;

/// Where lessons are kept between runs.
#[async_trait::async_trait]
pub trait SkillStore: Send + Sync {
    async fn list(&self) -> Result<Vec<Skill>>;
    async fn save(&self, skill: Skill) -> Result<()>;
    /// `true` when there was such a lesson.
    async fn remove(&self, name: &str) -> Result<bool>;
    /// `remove` takes away only what `save` wrote, and `save` brings a removed lesson back
    /// whole. Only then can an undo take back a lesson that was new in the task, or one it
    /// forgot; [`MemorySkillStore`] is such a store. One whose `remove` takes a whole folder is
    /// not.
    fn removes_only_what_it_saved(&self) -> bool {
        false
    }
}

/// Lessons kept in memory: they live as long as the store.
#[derive(Debug, Default)]
pub struct MemorySkillStore(Mutex<HashMap<String, Skill>>);

impl MemorySkillStore {
    pub fn new() -> Self {
        Self::default()
    }
}

#[async_trait::async_trait]
impl SkillStore for MemorySkillStore {
    async fn list(&self) -> Result<Vec<Skill>> {
        Ok(self.0.lock().unwrap().values().cloned().collect())
    }
    async fn save(&self, skill: Skill) -> Result<()> {
        self.0.lock().unwrap().insert(skill.name.clone(), skill);
        Ok(())
    }
    async fn remove(&self, name: &str) -> Result<bool> {
        Ok(self.0.lock().unwrap().remove(name).is_some())
    }
    fn removes_only_what_it_saved(&self) -> bool {
        true
    }
}

/// `learning`: the agent's notebook of lessons.
#[derive(Clone, Default)]
pub struct LearningConfig {
    /// Where lessons are kept. Default: a [`MemorySkillStore`] of the agent.
    pub store: Option<Arc<dyn SkillStore>>,
    /// Lessons kept at most (default 50).
    pub max_skills: Option<usize>,
    /// Characters of one lesson at most (default 6000).
    pub max_skill_chars: Option<usize>,
    /// `Some(false)`: do not tell the executor to write lessons down.
    pub nudge: Option<bool>,
}

static SECRETS: LazyLock<Vec<(&'static str, Regex)>> = LazyLock::new(|| {
    [
        ("an API key (sk-...)", r"\bsk-[A-Za-z0-9_-]{16,}"),
        ("a Google API key", r"\bAIza[0-9A-Za-z_-]{30,}"),
        ("a GitHub token", r"\bgh[pousr]_[A-Za-z0-9]{30,}"),
        ("an AWS access key", r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b"),
        ("a Slack token", r"\bxox[abprs]-[A-Za-z0-9-]{10,}"),
        ("a private key", r"-----BEGIN [A-Z ]*PRIVATE KEY-----"),
        ("a bearer token", r"\bBearer\s+[A-Za-z0-9._~+/=-]{24,}"),
        (
            "a JSON web token",
            r"\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}",
        ),
        (
            "a password or secret assignment",
            r#"(?i)\b(?:password|passwd|secret|api[_-]?key|token)\s*[:=]\s*["']?[^\s"']{8,}"#,
        ),
    ]
    .into_iter()
    .map(|(what, re)| (what, Regex::new(re).unwrap()))
    .collect()
});

/// What kind of secret `text` seems to carry, if any.
pub fn find_secret(text: &str) -> Option<&'static str> {
    SECRETS
        .iter()
        .find(|(_, re)| re.is_match(text))
        .map(|(what, _)| *what)
}

static N_SEP: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[\s_.]+").unwrap());
static N_BAD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[^a-z0-9-]").unwrap());
static N_DASH: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"-+").unwrap());
static SPACES: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\s+").unwrap());

/// A model's name for a lesson as a skill name ("Retry on 429" -> `retry-on-429`).
pub fn normalize_skill_name(raw: &str) -> Option<String> {
    let lower = raw.trim().to_lowercase();
    let name = N_SEP.replace_all(&lower, "-");
    let name = N_BAD.replace_all(&name, "");
    let name = N_DASH.replace_all(&name, "-");
    let mut name = name.trim_matches('-').to_string();
    name.truncate(64);
    let name = name.trim_end_matches('-').to_string();
    SKILL_NAME.is_match(&name).then_some(name)
}

/// A source as it is kept and shown: a URL without its query and fragment (they carry keys).
pub fn plain_url(raw: &str) -> String {
    let short = || take16(raw, 120).to_string();
    let Some((scheme, rest)) = raw.split_once("://") else {
        return short();
    };
    if scheme.is_empty()
        || !scheme
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "+-.".contains(c))
    {
        return short();
    }
    let end = rest.find(['?', '#']).unwrap_or(rest.len());
    let rest = &rest[..end];
    let (authority, path) = match rest.find('/') {
        Some(i) => (&rest[..i], &rest[i..]),
        None => (rest, ""),
    };
    // No user:password part either.
    let host = authority.rsplit('@').next().unwrap_or("");
    if host.is_empty() || host.contains(char::is_whitespace) {
        return short();
    }
    format!("{}://{}{path}", scheme.to_lowercase(), host.to_lowercase())
}

fn text_of(input: &Value, key: &str) -> String {
    match input.get(key) {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Null) | None => String::new(),
        Some(other) => other.to_string(),
    }
}

/// A stored lesson as the notebook holds it: one without a record of its origin is a lesson, and
/// a lesson is text only - files a store carries are not taken.
fn lesson_of(stored: Skill) -> Result<Skill> {
    define_skill(Skill {
        origin: Some(stored.origin.clone().unwrap_or(SkillOrigin {
            kind: "learned".into(),
            at: 0,
            revision: 1,
            run_id: None,
            sources: None,
            fetched: None,
        })),
        files: vec![],
        ..stored
    })
}

/// Is the stored lesson that one: the same words, files and writing? A store that keeps no
/// record of the writing is judged by what it does keep.
fn same_lesson(stored: Option<&Skill>, b: Option<&Skill>) -> bool {
    let written = |s: &Skill| {
        s.origin
            .as_ref()
            .map(|o| (o.at, o.revision, o.run_id.clone()))
    };
    match (stored, b) {
        (None, None) => true,
        (Some(a), Some(b)) => {
            a.description == b.description
                && a.content.trim() == b.content.trim()
                && a.files == b.files
                && (a.origin.is_none() || written(a) == written(b))
        }
        _ => false,
    }
}

/// Is `now` what the task's change left (`after`)? A store may keep a lesson's files through a
/// save, or not.
fn left_by_task(now: Option<&Skill>, before: Option<&Skill>, after: Option<&Skill>) -> bool {
    if same_lesson(now, after) {
        return true;
    }
    match (before, after) {
        (Some(before), Some(after)) if !before.files.is_empty() => {
            let kept = Skill {
                files: before.files.clone(),
                ..after.clone()
            };
            same_lesson(now, Some(&kept))
        }
        _ => false,
    }
}

async fn stored_as(store: &dyn SkillStore, name: &str) -> Result<Option<Skill>> {
    Ok(store.list().await?.into_iter().find(|s| s.name == name))
}

/// Put the lesson `name` back as it was before a task wrote (`after`) or forgot it, if the store
/// still holds what the task left. `before` is the record as the store had it, so that nothing of
/// it is lost.
async fn restore_lesson(
    book: &SkillBook,
    store: &dyn SkillStore,
    name: &str,
    before: Option<Skill>,
    after: Option<Skill>,
) -> Result<UndoOutcome> {
    let now = stored_as(store, name).await?;
    if !left_by_task(now.as_ref(), before.as_ref(), after.as_ref()) {
        return Ok(if same_lesson(now.as_ref(), before.as_ref()) {
            UndoOutcome::Already
        } else {
            UndoOutcome::Changed
        });
    }
    // As the notebook holds it.
    let held = before.clone().map(lesson_of).transpose()?;
    match before {
        Some(before) => store.save(before).await?,
        None => {
            store.remove(name).await?;
        }
    }
    let mut skills = book.skills.lock().unwrap();
    match skills.iter().position(|s| s.name == name) {
        // A skill the host configured under that name stays as the host configured it.
        Some(at) if !skills[at].learned() => {}
        Some(at) => match held {
            Some(held) => skills[at] = held,
            None => {
                skills.remove(at);
            }
        },
        None => skills.extend(held),
    }
    Ok(UndoOutcome::Undone)
}

/// Which lessons a turn is about: those of one store object. A lesson's name is never a path, so
/// they wait for no file.
fn lessons_of(store: &Arc<dyn SkillStore>) -> (usize, String) {
    (Arc::as_ptr(store).cast::<()>() as usize, "lessons".into())
}

/// A change of a lesson on the task's journal, waiting for what the store says of it.
struct Told {
    record: UndoRecord,
    name: String,
    /// The versions, where the one before could be read.
    versions: Option<(Option<Skill>, Option<Skill>)>,
}

/// What the store answered the write of a lesson.
enum StoreSaid {
    Done,
    /// There was nothing to remove: whoever removed it, that is not this change.
    NotDone,
    Failed,
}

/// The notebook of one agent.
pub struct Notebook {
    book: Arc<SkillBook>,
    store: Arc<dyn SkillStore>,
    max_skills: usize,
    max_chars: usize,
    pub(crate) nudge: bool,
}

impl Notebook {
    /// Open the notebook: the store's lessons join `book`. A stored lesson that is not valid, or
    /// that is named like a skill of the host, is skipped with a warning.
    pub async fn open(
        cfg: &LearningConfig,
        book: Arc<SkillBook>,
        warn: &(dyn Fn(&str) + Send + Sync),
    ) -> Result<Arc<Self>> {
        let store: Arc<dyn SkillStore> = cfg
            .store
            .clone()
            .unwrap_or_else(|| Arc::new(MemorySkillStore::new()));
        for stored in store.list().await? {
            match lesson_of(stored) {
                Ok(skill) => {
                    let mut skills = book.skills.lock().unwrap();
                    if skills.iter().any(|s| s.name == skill.name) {
                        warn(&format!(
                            "[learning] a stored lesson named \"{}\" clashes with a configured skill; skipped",
                            skill.name
                        ));
                        continue;
                    }
                    skills.push(skill);
                }
                Err(err) => warn(&format!("[learning] a stored lesson was skipped: {err}")),
            }
        }
        Ok(Arc::new(Notebook {
            book,
            store,
            max_skills: cfg.max_skills.unwrap_or(DEFAULT_MAX_LEARNED_SKILLS).max(1),
            max_chars: cfg
                .max_skill_chars
                .unwrap_or(DEFAULT_MAX_SKILL_CHARS)
                .max(MIN_SKILL_INSTRUCTIONS_CHARS),
            nudge: cfg.nudge.unwrap_or(true),
        }))
    }

    /// The lessons the agent wrote.
    pub fn learned(&self) -> Vec<Skill> {
        self.book
            .list()
            .into_iter()
            .filter(Skill::learned)
            .collect()
    }

    async fn save(&self, input: Value, ctx: ToolCallContext) -> Result<Value> {
        let raw_name = text_of(&input, "name");
        let Some(name) = normalize_skill_name(&raw_name) else {
            return Err(Error::msg(format!(
                "\"{raw_name}\" is not a usable skill name - use a few lower-case words with dashes, like \"retry-on-429\""
            )));
        };
        let description = SPACES
            .replace_all(&text_of(&input, "description"), " ")
            .trim()
            .to_string();
        if description.is_empty() {
            return Err(Error::msg(
                "say in `description` WHEN this lesson applies - it is what you will search by later",
            ));
        }
        if len16(&description) > MAX_SKILL_DESCRIPTION_CHARS {
            return Err(Error::msg(format!(
                "keep `description` under {MAX_SKILL_DESCRIPTION_CHARS} characters"
            )));
        }
        let content = text_of(&input, "instructions").trim().to_string();
        if len16(&content) < MIN_SKILL_INSTRUCTIONS_CHARS {
            return Err(Error::msg(
                "write the steps that worked in `instructions` - a line is not a lesson",
            ));
        }
        if len16(&content) > self.max_chars {
            return Err(Error::msg(format!(
                "`instructions` is {} characters; keep it under {} - distil it",
                len16(&content),
                self.max_chars
            )));
        }
        let given: Vec<String> = input
            .get("sources")
            .and_then(Value::as_array)
            .map(|a| {
                a.iter()
                    .map(|s| {
                        s.as_str()
                            .map(str::to_string)
                            .unwrap_or_else(|| s.to_string())
                    })
                    .collect()
            })
            .unwrap_or_default();
        let sources: Vec<String> = given.iter().take(5).map(|s| plain_url(s)).collect();
        // The scan reads the sources as they were GIVEN: a key in a query is a key.
        let mut scanned = vec![name.clone(), description.clone(), content.clone()];
        scanned.extend(given.iter().cloned());
        if let Some(secret) = find_secret(&scanned.join("\n")) {
            return Err(Error::msg(format!(
                "refused: this looks like it contains {secret}. Save the procedure, never the secret - describe where to find it instead"
            )));
        }
        let existing = self.book.list().into_iter().find(|s| s.name == name);
        if existing.as_ref().is_some_and(|e| !e.learned()) {
            return Err(Error::msg(format!(
                "\"{name}\" is a skill the host configured and cannot be changed - pick another name"
            )));
        }
        if existing.is_none() && self.learned().len() >= self.max_skills {
            return Err(Error::msg(format!(
                "the notebook is full ({} lessons) - update one of your own or forget_skill an outdated one first",
                self.max_skills
            )));
        }
        let update = existing.is_some();
        // Every page web_fetch read in this run: provenance chosen by the harness, not the model.
        let fetched = ctx.run.as_ref().map(|r| r.fetched()).unwrap_or_default();
        let skill = define_skill(Skill {
            name: name.clone(),
            description: description.clone(),
            content: content.clone(),
            origin: Some(SkillOrigin {
                kind: "learned".into(),
                at: now_ms(),
                revision: existing.and_then(|e| e.origin).map_or(0, |o| o.revision) + 1,
                run_id: ctx.run.as_ref().map(|r| r.run_id.clone()),
                sources: (!sources.is_empty()).then(|| sources.clone()),
                fetched: (!fetched.is_empty()).then(|| fetched.clone()),
            }),
            files: vec![],
        })?;
        let undo = tool_undo_of(&ctx);
        // What was there before is read, and the lesson written, in its turn.
        let turn = self.turn(&name, undo.is_some()).await;
        let told = self.tell_undo(undo, &name, Some(&skill)).await?;
        if let Err(error) = self.store.save(skill.clone()).await {
            self.came(told, StoreSaid::Failed).await;
            return Err(error);
        }
        self.came(told, StoreSaid::Done).await;
        {
            let mut skills = self.book.skills.lock().unwrap();
            match skills.iter().position(|s| s.name == name) {
                Some(at) => skills[at] = skill,
                None => skills.push(skill),
            }
        }
        drop(turn);
        if let Some(run) = &ctx.run {
            // The event names the lesson; its text is never in it.
            run.emit(AgentEvent::SkillLearned {
                name: name.clone(),
                description,
                update,
                chars: len16(&content),
                sources: sources.iter().chain(&fetched).cloned().collect(),
            });
        }
        Ok(json!({"saved": true, "name": name, "update": update}))
    }

    /// Changes of one lesson and undos of it wait for each other where one of them is kept for
    /// an undo (`kept`), so that an undo, which looks and then writes, writes over no save in
    /// between. A change that is not kept, of a store no journal watches, takes nothing.
    async fn turn(&self, name: &str, kept: bool) -> Option<Turn> {
        Workspace::turn(lessons_of(&self.store), name.to_string(), kept).await
    }

    /// Tell the task's undo journal of a lesson about to be written (`after`) or forgotten. The
    /// version before is read from the store now: another agent may have written it since this
    /// one last read. What the store then says goes to [`Notebook::came`].
    async fn tell_undo(
        &self,
        undo: Option<ToolUndo>,
        name: &str,
        after: Option<&Skill>,
    ) -> Result<Option<Told>> {
        let Some(undo) = undo else {
            return Ok(None);
        };
        // A version the notebook cannot read is none to go back to, and neither is one the store
        // could not put back whole.
        let stored = stored_as(&*self.store, name)
            .await
            .and_then(|stored| stored.clone().map(lesson_of).transpose().map(|_| stored));
        let whole = |before: &Option<Skill>| self.restorable(before.as_ref(), after.is_none());
        if let Ok(None) = stored
            && after.is_none()
        {
            return Ok(None);
        }
        let Some(before) = stored.ok().filter(whole) else {
            let record = undo.record(UndoableChange::lost(TaskUndoKind::Lesson, name))?;
            return Ok(Some(Told {
                record,
                name: name.to_string(),
                versions: None,
            }));
        };
        let Some(written) = after.or(before.as_ref()) else {
            return Ok(None);
        };
        let size = len16(&written.content)
            + match (after, &before) {
                (Some(_), Some(before)) => len16(&before.content),
                _ => 0,
            };
        let versions = (before, after.cloned());
        let (book, store) = (self.book.clone(), self.store.clone());
        let (of, (before, after)) = (name.to_string(), versions.clone());
        // While this way back is held, every change of the store's lessons takes its turn.
        let watching = Workspace::watch(lessons_of(&self.store));
        // A new lesson is forgotten again; another is saved as it was.
        let inverse = if before.is_some() {
            SAVE_SKILL_TOOL
        } else {
            FORGET_SKILL_TOOL
        };
        let change = UndoableChange::new(TaskUndoKind::Lesson, name, size, move |gave_up| {
            let (book, store) = (book.clone(), store.clone());
            let (of, before, after) = (of.clone(), before.clone(), after.clone());
            let _watching = watching.clone();
            async move {
                let turn = Workspace::turn(lessons_of(&store), of.clone(), true);
                let _turn = unless_stopped(&gave_up, turn).await?;
                restore_lesson(&book, &*store, &of, before, after).await
            }
        });
        let record = undo.record(change.with_inverse(inverse))?;
        Ok(Some(Told {
            record,
            name: name.to_string(),
            versions: Some(versions),
        }))
    }

    /// Tell the journal what came of the change. Of a write that failed, by what the store holds
    /// now: what it held, the change, else not known. A removal that failed is never taken as
    /// made: a lesson that is gone is not brought back.
    async fn came(&self, told: Option<Told>, said: StoreSaid) {
        let Some(told) = told else { return };
        let how = match (said, &told.versions) {
            (StoreSaid::Done, _) => UndoMade::Made,
            (StoreSaid::NotDone, _) => UndoMade::NotMade,
            (StoreSaid::Failed, None) => UndoMade::Unknown,
            (StoreSaid::Failed, Some((before, after))) => {
                match stored_as(&*self.store, &told.name).await {
                    Ok(now) if same_lesson(now.as_ref(), before.as_ref()) => UndoMade::NotMade,
                    Ok(now)
                        if after.is_some()
                            && left_by_task(now.as_ref(), before.as_ref(), after.as_ref()) =>
                    {
                        UndoMade::Made
                    }
                    _ => UndoMade::Unknown,
                }
            }
        };
        told.record.settle(how);
    }

    /// Can the store put the lesson back as it was (`before`)? A new one goes back by `remove`,
    /// a forgotten one by `save`: what another's `remove` takes with it cannot be known.
    fn restorable(&self, before: Option<&Skill>, forgetting: bool) -> bool {
        (before.is_some() && !forgetting) || self.store.removes_only_what_it_saved()
    }

    /// Could a change of the lesson `name` be undone as things are?
    async fn takes_undo(&self, name: &str, forgetting: bool, room: &UndoRoom) -> bool {
        let Ok(before) = stored_as(&*self.store, name).await else {
            return false;
        };
        if before.clone().map(lesson_of).transpose().is_err()
            || !self.restorable(before.as_ref(), forgetting)
        {
            return false;
        }
        let inverse = if before.is_some() {
            SAVE_SKILL_TOOL
        } else {
            FORGET_SKILL_TOOL
        };
        // A lesson is capped (`max_skill_chars`): room for two of them is room for the change.
        let probe = UndoableChange::lost(TaskUndoKind::Lesson, name).with_inverse(inverse);
        room.fits_of(2 * self.max_chars, &probe)
    }

    /// Drop a lesson the agent wrote; `false` when there is none of that name. A skill of the
    /// host is never dropped.
    pub async fn forget(&self, name: &str) -> Result<bool> {
        self.forget_told(name, None).await
    }

    async fn forget_told(&self, name: &str, undo: Option<ToolUndo>) -> Result<bool> {
        if !self
            .book
            .list()
            .iter()
            .any(|s| s.name == name && s.learned())
        {
            return Ok(false);
        }
        let _turn = self.turn(name, undo.is_some()).await;
        let told = self.tell_undo(undo, name, None).await?;
        match self.store.remove(name).await {
            Ok(true) => self.came(told, StoreSaid::Done).await,
            Ok(false) => self.came(told, StoreSaid::NotDone).await,
            Err(error) => {
                self.came(told, StoreSaid::Failed).await;
                return Err(error);
            }
        }
        self.book
            .skills
            .lock()
            .unwrap()
            .retain(|s| !(s.name == name && s.learned()));
        Ok(true)
    }

    /// `save_skill` and `forget_skill`: tools like any other, gated and counted.
    pub(crate) fn tools(self: &Arc<Self>) -> ToolSet {
        // Whether the change of the lesson a call names could be undone.
        let undoable = |tool, named: fn(&Value) -> String, forgetting: bool| {
            let me = self.clone();
            with_undo(tool, move |input, room| {
                let me = me.clone();
                async move { me.takes_undo(&named(&input), forgetting, &room).await }
            })
        };
        let saved: fn(&Value) -> String =
            |input| normalize_skill_name(&text_of(input, "name")).unwrap_or_default();
        let mut tools = ToolSet::new();
        let me = self.clone();
        tools.insert(
            SAVE_SKILL_TOOL.to_string(),
            undoable(define_tool(
                "Write down a lesson so you can reuse it later in this session: what you did when you got stuck and what worked. \
Call it once you have SOLVED a problem that was not obvious - a tool error you worked around, an assumption you had wrong, a procedure you had to look up. \
Write it for your future self at the START of the same kind of task: begin with what to do from the very first call so the problem never happens, and mention the approach that failed only as what to avoid. Do not retell what happened. \
It becomes a skill in the SKILLS list; load_skill reads it back. Never put secrets, keys or personal data in it. \
Saving the same name again updates your earlier lesson.",
                json!({
                    "type": "object",
                    "properties": {
                        "name": {"type": "string", "description": "A few lower-case words with dashes, e.g. \"retry-on-429\""},
                        "description": {"type": "string", "description": format!("WHEN to use this lesson, in one sentence (under {MAX_SKILL_DESCRIPTION_CHARS} characters)")},
                        "instructions": {"type": "string", "description": "What to do NEXT TIME, in order, starting from the approach that works (e.g. `Pass format \"jpg\"`). The approach that failed goes last, as what to avoid. Short markdown, not a story of what happened."},
                        "sources": {"type": "array", "items": {"type": "string"}, "maxItems": 5, "description": "Where the solution came from (URLs, doc names), if you looked it up"},
                    },
                    "required": ["name", "description", "instructions"],
                    "additionalProperties": false,
                }),
                move |input, ctx| {
                    let me = me.clone();
                    async move { me.save(input, ctx).await }
                },
            )
            .prompt_hint("{ name: string, description: string, instructions: string, sources?: string[] }"), saved, false),
        );
        let me = self.clone();
        tools.insert(
            FORGET_SKILL_TOOL.to_string(),
            undoable(define_tool(
                "Delete a lesson YOU wrote earlier that turned out wrong or outdated. Skills the host configured cannot be deleted.",
                json!({
                    "type": "object",
                    "properties": {"name": {"type": "string", "description": "The name of your own skill"}},
                    "required": ["name"],
                    "additionalProperties": false,
                }),
                move |input, ctx| {
                    let me = me.clone();
                    async move {
                        let name = text_of(&input, "name");
                        if !me.forget_told(&name, tool_undo_of(&ctx)).await? {
                            let yours: Vec<String> = me.learned().into_iter().map(|s| s.name).collect();
                            return Err(Error::msg(format!(
                                "there is no lesson of yours named \"{name}\" (yours: {})",
                                if yours.is_empty() { "none".to_string() } else { yours.join(", ") }
                            )));
                        }
                        if let Some(run) = &ctx.run {
                            run.emit(AgentEvent::SkillForgotten { name: name.clone() });
                        }
                        Ok(json!({"forgotten": true, "name": name}))
                    }
                },
            )
            .prompt_hint("{ name: string }"), |input| text_of(input, "name"), true),
        );
        tools
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn skill(content: &str, learned: bool) -> Skill {
        define_skill(Skill {
            name: "mine".into(),
            description: "when it is mine".into(),
            content: content.into(),
            origin: learned.then(|| SkillOrigin {
                kind: "learned".into(),
                at: 1,
                revision: 1,
                run_id: None,
                sources: None,
                fetched: None,
            }),
            files: vec![],
        })
        .unwrap()
    }

    /// Whatever the store holds under a name, a skill the host configured stays its own.
    #[tokio::test]
    async fn guard_undoing_a_lesson_never_touches_a_skill_of_the_host() {
        let written = skill("the task's words", true);
        for before in [None, Some(skill("the words before", true))] {
            let store = MemorySkillStore::new();
            store.save(written.clone()).await.unwrap();
            let book = SkillBook::new(vec![skill("the host's words", false)]).unwrap();
            let how = restore_lesson(&book, &store, "mine", before, Some(written.clone()))
                .await
                .unwrap();
            assert_eq!(how, UndoOutcome::Undone);
            let skills = book.skills.lock().unwrap();
            assert_eq!(skills.len(), 1);
            assert_eq!(skills[0].content, "the host's words");
        }
    }
}
