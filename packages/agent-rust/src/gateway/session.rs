//! A session of the gateway, in memory: its inbox, its turns (one `Agent::run` each, in this
//! process), the items a turn waits for a person on, and its event log. One lock per session,
//! never held across an await: the single writer of everything the session is.

use super::rules::{
    Cursor, HttpError, Incoming, ParkedKind, TURN_END_ATTEMPT, TURN_START_ATTEMPT, answer_kind_of,
    answer_problem,
};
use crate::agent::{Agent, RunControl, RunOptions, create_run_control};
use crate::error::{Error, Result};
use crate::events::EventEnvelope;
use crate::thinking::ThinkingConfig;
use crate::util::now_ms;
use indexmap::IndexMap;
use serde_json::{Map, Value, json};
use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex};
use tokio::sync::{oneshot, watch};
use tokio_util::sync::CancellationToken;

/// Ids of accepted messages kept to refuse a repeat.
const SEEN_KEPT: usize = 200;
/// Turn records kept in the state.
const TURNS_KEPT: usize = 20;
/// Items (answered or cancelled) kept to answer a late or repeated answer exactly.
const ITEMS_KEPT: usize = 256;
/// Answers held for a running turn before their item is on record.
const HELD_MAX: usize = 16;

/// The limits of a session.
#[derive(Debug, Clone, Copy)]
pub(crate) struct SessionLimits {
    pub max_queued_messages: usize,
    pub history_max_chars: usize,
    /// The event log: rows at most, and their JSON's bytes at most.
    pub max_events: usize,
    pub max_event_bytes: usize,
}

#[derive(Debug, Clone)]
struct Message {
    id: String,
    text: String,
    at: u64,
    thinking: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ItemState {
    Pending,
    Answered,
    Cancelled,
}

struct Item {
    kind: ParkedKind,
    turn: u32,
    state: ItemState,
    question: Value,
    answer: Option<oneshot::Sender<Map<String, Value>>>,
}

struct Running {
    turn: u32,
    message_ids: Vec<String>,
    started_at: u64,
    run_id: String,
    cancel: CancellationToken,
    control: RunControl,
    /// Steered messages offered to the run, in order.
    steering: Vec<Message>,
    /// Their ids, until the run's `message.queued` names each.
    awaiting_queued: VecDeque<String>,
    /// The run's own id of a steered message -> the client's.
    by_control: HashMap<String, String>,
    delivered: Vec<String>,
    held: IndexMap<String, Map<String, Value>>,
    attempt: u32,
    /// The run's own `error` event of phase `run`: the turn failed.
    failed: Option<String>,
}

#[derive(Default)]
struct State {
    turn: u32,
    inbox: Vec<Message>,
    seen: VecDeque<String>,
    dropped: u32,
    running: Option<Running>,
    stopping: bool,
    ending: bool,
    ended: bool,
    history: Vec<(String, String)>,
    turns: Vec<Value>,
    rows: VecDeque<(Cursor, Arc<str>)>,
    /// The size of `rows` as JSON.
    rows_bytes: usize,
    /// The newest cursor the log dropped: nothing at or before it is written again.
    dropped_to: Option<Cursor>,
    items: IndexMap<String, Item>,
}

/// What became of a message.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Accepted {
    Queued,
    Steered,
    Duplicate,
    Full,
}

pub(crate) struct Session {
    pub id: String,
    limits: SessionLimits,
    state: Mutex<State>,
    /// Bumped on every new row: what an event stream waits on.
    rows: watch::Sender<u64>,
}

/// How a session gets the agent of a turn (the gateway builds one per session).
pub(crate) type AgentOf = Arc<
    dyn Fn(Arc<Session>) -> futures::future::BoxFuture<'static, Result<Arc<Agent>>> + Send + Sync,
>;

fn ended(id: &str) -> HttpError {
    HttpError::new(409, "session_ended", format!("session {id} has ended"))
}

impl Session {
    pub fn new(id: String, limits: SessionLimits) -> Arc<Self> {
        Arc::new(Session {
            id,
            limits,
            state: Mutex::new(State::default()),
            rows: watch::channel(0).0,
        })
    }

    fn append(&self, s: &mut State, cursor: Cursor, event: &Value) {
        // A cursor is written once: a frame is never served twice - one the log has dropped
        // included.
        let at = s.rows.partition_point(|r| r.0 < cursor);
        if s.rows.get(at).is_some_and(|r| r.0 == cursor)
            || s.dropped_to.is_some_and(|d| cursor <= d)
        {
            return;
        }
        let json: Arc<str> = event.to_string().into();
        s.rows_bytes += json.len();
        s.rows.insert(at, (cursor, json));
        // The log is bounded: the oldest rows go first, the newest always stays.
        while s.rows.len() > 1
            && (s.rows.len() > self.limits.max_events || s.rows_bytes > self.limits.max_event_bytes)
        {
            let Some((old, json)) = s.rows.pop_front() else {
                break;
            };
            s.rows_bytes -= json.len();
            s.dropped_to = Some(old);
        }
        self.rows.send_modify(|n| *n += 1);
    }

    /// The rows after `after`, at most `limit`. A cursor older than the kept rows gets them
    /// from the oldest one: every stored row after the cursor, and no word about the rest.
    pub fn rows_after(&self, after: Cursor, limit: usize) -> Vec<(Cursor, Arc<str>)> {
        let s = self.state.lock().unwrap();
        let from = s.rows.partition_point(|r| r.0 <= after);
        s.rows.iter().skip(from).take(limit).cloned().collect()
    }

    pub fn subscribe(&self) -> watch::Receiver<u64> {
        self.rows.subscribe()
    }

    pub fn is_idle_or_ended(&self) -> bool {
        let s = self.state.lock().unwrap();
        s.ended || (s.running.is_none() && s.inbox.is_empty())
    }

    // ── the routes ──

    pub fn accept_message(
        self: &Arc<Self>,
        m: Incoming,
        steer: bool,
    ) -> std::result::Result<Accepted, HttpError> {
        let message = Message {
            id: m.id,
            text: m.text,
            at: now_ms(),
            thinking: m.thinking,
        };
        let offered = {
            let mut s = self.state.lock().unwrap();
            if s.ended || s.ending {
                return Err(ended(&self.id));
            }
            if s.seen.contains(&message.id) {
                return Ok(Accepted::Duplicate);
            }
            let waiting = s.inbox.len() + s.running.as_ref().map_or(0, |r| r.steering.len());
            if waiting >= self.limits.max_queued_messages {
                s.dropped += 1;
                return Ok(Accepted::Full);
            }
            s.seen.push_back(message.id.clone());
            while s.seen.len() > SEEN_KEPT {
                s.seen.pop_front();
            }
            // Into the RUNNING turn only: never one being stopped, never a turn to come.
            let stopping = s.stopping;
            match s.running.as_mut().filter(|_| steer && !stopping) {
                Some(running) => {
                    running.steering.push(message.clone());
                    running.awaiting_queued.push_back(message.id.clone());
                    Some(running.control.clone())
                }
                None => {
                    s.inbox.push(message.clone());
                    None
                }
            }
        };
        // Outside the lock: the control announces the message through the turn's event sink.
        if let Some(control) = offered {
            if control.send(&message.text) {
                return Ok(Accepted::Steered);
            }
            // The run was over already: an ordinary message after all.
            let mut s = self.state.lock().unwrap();
            if let Some(running) = s.running.as_mut() {
                running.steering.retain(|x| x.id != message.id);
                running.awaiting_queued.retain(|x| *x != message.id);
            }
            s.inbox.push(message);
        }
        Ok(Accepted::Queued)
    }

    /// The answer to an item. `Ok(held)`: taken - `held` when its item is not on record yet.
    pub fn accept_answer(
        &self,
        request_id: &str,
        value: Map<String, Value>,
    ) -> std::result::Result<(ParkedKind, bool), HttpError> {
        let mut s = self.state.lock().unwrap();
        let missing = || {
            HttpError::not_found(format!(
                "no parked turn of session {} waits for {request_id}",
                self.id
            ))
        };
        let invalid = |problem: String| HttpError::new(400, "invalid_answer", problem);
        if let Some(item) = s.items.get_mut(request_id) {
            return match item.state {
                ItemState::Cancelled => Err(missing()),
                ItemState::Answered => Err(HttpError::new(
                    409,
                    "already_answered",
                    format!("{request_id} is answered already"),
                )),
                ItemState::Pending => {
                    if let Some(problem) = answer_problem(item.kind, &value) {
                        return Err(invalid(problem));
                    }
                    item.state = ItemState::Answered;
                    if let Some(tx) = item.answer.take() {
                        // The turn that waited is gone: nothing to do with the answer.
                        let _ = tx.send(value);
                    }
                    Ok((item.kind, false))
                }
            };
        }
        if s.ended {
            return Err(ended(&self.id));
        }
        // No item of that id. While the turn RUNS the event naming an item can reach the
        // client before the item is on record: the answer is held for the turn, and checked
        // against the real item when it comes. A turn that waits on other items has none.
        let turn = s.running.as_ref().map(|r| r.turn);
        let parked = turn.is_some_and(|t| {
            s.items
                .values()
                .any(|i| i.turn == t && i.state == ItemState::Pending)
        });
        let Some(running) = s.running.as_mut().filter(|_| !parked) else {
            return Err(missing());
        };
        let kind = answer_kind_of(&value).ok_or_else(|| {
            invalid(
                "an answer is { \"approved\": true | false, \"reason\"?: \"...\" } or { \"output\": <JSON> } / { \"error\": \"...\" }"
                    .into(),
            )
        })?;
        if let Some(problem) = answer_problem(kind, &value) {
            return Err(invalid(problem));
        }
        if running.held.len() >= HELD_MAX && !running.held.contains_key(request_id) {
            return Err(missing());
        }
        running.held.insert(request_id.to_string(), value);
        Ok((kind, true))
    }

    pub fn accept_stop(
        self: &Arc<Self>,
        end: bool,
        agent_of: &AgentOf,
    ) -> std::result::Result<(), HttpError> {
        {
            let mut s = self.state.lock().unwrap();
            if s.ended {
                return Err(ended(&self.id));
            }
            s.inbox.clear();
            if end {
                s.ending = true;
            }
            if let Some(running) = &s.running {
                running.cancel.cancel();
                s.stopping = true;
            }
        }
        self.pump(agent_of);
        Ok(())
    }

    /// The session's state as the API shows it (swarm-shared's `view`).
    pub fn view(&self) -> std::result::Result<Value, HttpError> {
        let s = self.state.lock().unwrap();
        if s.ended {
            return Err(ended(&self.id));
        }
        let of_turn = |turn: u32| -> Vec<(&String, &Item)> {
            s.items.iter().filter(|(_, i)| i.turn == turn).collect()
        };
        let waiting = s
            .running
            .as_ref()
            .map(|r| of_turn(r.turn))
            .filter(|items| items.iter().any(|(_, i)| i.state == ItemState::Pending));
        let status = match (&s.running, &waiting) {
            (Some(_), _) if s.stopping => "stopping",
            (Some(_), Some(_)) => "parked",
            (Some(_), None) => "running",
            (None, _) => "idle",
        };
        let mut view = json!({
            "sessionId": self.id,
            "status": status,
            "turn": s.turn,
            "queued": s.inbox.iter().map(|m| json!({"id": m.id, "at": m.at})).collect::<Vec<_>>(),
            "dropped": s.dropped,
            "history": s.history.iter().map(|(role, content)| json!({"role": role, "content": content})).collect::<Vec<_>>(),
            "turns": s.turns,
        });
        if let Some(r) = &s.running {
            view["running"] = json!({
                "turn": r.turn,
                "messageIds": r.message_ids,
                "startedAt": r.started_at,
            });
            if !r.steering.is_empty() {
                view["steering"] = r
                    .steering
                    .iter()
                    .filter(|m| !r.delivered.contains(&m.id))
                    .map(|m| json!({"id": m.id, "at": m.at}))
                    .collect();
            }
            if let (Some(items), false) = (&waiting, s.stopping) {
                let live = |i: &&(&String, &Item)| i.1.state != ItemState::Cancelled;
                view["parked"] = json!({
                    "turn": r.turn,
                    "runId": r.run_id,
                    "requests": items.iter().filter(live).map(|(id, i)| json!({
                        "requestId": id,
                        "kind": i.kind.as_str(),
                        "question": i.question,
                    })).collect::<Vec<_>>(),
                    "answered": items.iter().filter(|(_, i)| i.state == ItemState::Answered).map(|(id, _)| (*id).clone()).collect::<Vec<_>>(),
                });
            }
        }
        Ok(view)
    }

    // ── a turn's questions ──

    /// A turn asks a person: the item goes on record and the turn waits for its answer - or
    /// takes the one that came early, when it fits the item.
    pub async fn ask(
        &self,
        id: &str,
        kind: ParkedKind,
        question: Value,
        cancel: CancellationToken,
    ) -> Result<Map<String, Value>> {
        let waiting = {
            let mut s = self.state.lock().unwrap();
            let Some(running) = s.running.as_mut() else {
                return Err(Error::aborted());
            };
            let turn = running.turn;
            // An answer that came before the item: taken only if it is one to an item of this
            // kind (it was checked by its own shape, which the client chose).
            let early = running.held.shift_remove(id).filter(|held| {
                answer_kind_of(held) == Some(kind) && answer_problem(kind, held).is_none()
            });
            let (tx, rx) = oneshot::channel();
            let answered = early.is_some();
            s.items.insert(
                id.to_string(),
                Item {
                    kind,
                    turn,
                    state: if answered {
                        ItemState::Answered
                    } else {
                        ItemState::Pending
                    },
                    question,
                    answer: (!answered).then_some(tx),
                },
            );
            while s.items.len() > ITEMS_KEPT {
                let Some(old) = s
                    .items
                    .iter()
                    .position(|(_, i)| i.state != ItemState::Pending)
                else {
                    break;
                };
                s.items.shift_remove_index(old);
            }
            match early {
                Some(value) => return Ok(value),
                None => rx,
            }
        };
        tokio::select! {
            answer = waiting => answer.map_err(|_| Error::aborted()),
            _ = cancel.cancelled() => Err(Error::aborted()),
        }
    }

    // ── turns ──

    /// Start the next turn when there is one to start; end the session when it is to end.
    pub fn pump(self: &Arc<Self>, agent_of: &AgentOf) {
        let (turn, input, thinking, cancel, control, run_id) = {
            let mut s = self.state.lock().unwrap();
            if s.running.is_some() || s.ended {
                return;
            }
            if s.ending {
                s.ended = true;
                s.inbox.clear();
                return;
            }
            if s.inbox.is_empty() {
                return;
            }
            let batch: Vec<Message> = s.inbox.drain(..).collect();
            s.turn += 1;
            let turn = s.turn;
            let input = batch
                .iter()
                .map(|m| m.text.as_str())
                .collect::<Vec<_>>()
                .join("\n\n");
            let message_ids: Vec<String> = batch.iter().map(|m| m.id.clone()).collect();
            // Several queued messages, one turn: the latest message's thinking wins.
            let thinking = batch.iter().rev().find_map(|m| m.thinking.clone());
            let (cancel, control) = (CancellationToken::new(), create_run_control());
            let run_id = format!("run-{}-{turn}", self.id);
            self.append(
                &mut s,
                (turn, TURN_START_ATTEMPT, 0),
                &json!({"messageIds": message_ids, "input": input, "type": "turn.started", "turn": turn}),
            );
            s.running = Some(Running {
                turn,
                message_ids,
                started_at: now_ms(),
                run_id: run_id.clone(),
                cancel: cancel.clone(),
                control: control.clone(),
                steering: vec![],
                awaiting_queued: VecDeque::new(),
                by_control: HashMap::new(),
                delivered: vec![],
                held: IndexMap::new(),
                attempt: 1,
                failed: None,
            });
            s.stopping = false;
            (turn, input, thinking, cancel, control, run_id)
        };
        let (session, agent_of) = (self.clone(), agent_of.clone());
        tokio::spawn(async move {
            let outcome = session
                .run_turn(
                    &agent_of,
                    turn,
                    &input,
                    thinking,
                    cancel.clone(),
                    control,
                    run_id,
                )
                .await;
            session.finish_turn(turn, &input, outcome, cancel.is_cancelled());
            session.pump(&agent_of);
        });
    }

    #[allow(clippy::too_many_arguments)]
    async fn run_turn(
        self: &Arc<Self>,
        agent_of: &AgentOf,
        turn: u32,
        input: &str,
        thinking: Option<String>,
        cancel: CancellationToken,
        control: RunControl,
        run_id: String,
    ) -> Result<crate::agent::RunResult> {
        let agent = agent_of(self.clone()).await?;
        let on_event = {
            let (session, run_id) = (self.clone(), run_id.clone());
            Arc::new(move |e: &EventEnvelope| session.record(turn, &run_id, e))
        };
        agent
            .run(
                input,
                RunOptions {
                    on_event: Some(on_event),
                    cancel: Some(cancel),
                    session_id: Some(self.id.clone()),
                    run_id: Some(run_id),
                    control: Some(control),
                    thinking: thinking.map(ThinkingConfig::level),
                    ..Default::default()
                },
            )
            .await
    }

    /// One event of the turn's run, into the session's log: tagged with its run, and - for a
    /// steered message - with the id the client sent.
    fn record(&self, turn: u32, run_id: &str, envelope: &EventEnvelope) {
        let Ok(mut event) = serde_json::to_value(envelope) else {
            return;
        };
        let mut s = self.state.lock().unwrap();
        let Some(running) = s.running.as_mut().filter(|r| r.turn == turn) else {
            return;
        };
        event["runId"] = json!(run_id);
        running.attempt = envelope.attempt;
        let own_id = event["id"].as_str().map(str::to_string);
        match (event["type"].as_str(), own_id) {
            (Some("message.queued"), Some(id)) => {
                if let Some(message_id) = running.awaiting_queued.pop_front() {
                    event["messageId"] = json!(message_id);
                    running.by_control.insert(id, message_id);
                }
            }
            (Some("message.delivered"), Some(id)) => {
                if let Some(message_id) = running.by_control.get(&id).cloned() {
                    event["messageId"] = json!(message_id);
                    running.delivered.push(message_id);
                }
            }
            (Some("error"), _) if event["phase"] == "run" => {
                running.failed = Some(event["error"].as_str().unwrap_or("the run failed").into());
            }
            _ => {}
        }
        self.append(
            &mut s,
            (turn, envelope.attempt, envelope.seq as u32),
            &event,
        );
    }

    fn finish_turn(
        &self,
        turn: u32,
        input: &str,
        outcome: Result<crate::agent::RunResult>,
        stop_asked: bool,
    ) {
        let mut s = self.state.lock().unwrap();
        let Some(running) = s.running.take().filter(|r| r.turn == turn) else {
            return;
        };
        s.stopping = false;
        // Nothing waits for this turn's items any more.
        for item in s.items.values_mut().filter(|i| i.turn == turn) {
            if item.state == ItemState::Pending {
                item.state = ItemState::Cancelled;
                item.answer = None;
            }
        }
        let (status, text, error, usage) = match &outcome {
            Ok(r) if r.stopped || (stop_asked && running.failed.is_some()) => {
                ("stopped", None, None, Some(r.usage))
            }
            Ok(r) => match &running.failed {
                Some(why) => ("failed", None, Some(why.clone()), None),
                None => ("completed", Some(r.final_text.clone()), None, Some(r.usage)),
            },
            Err(_) if stop_asked => ("stopped", None, None, None),
            Err(err) => ("failed", None, Some(err.to_string()), None),
        };
        // The steered messages the run took stay with the turn; the rest become ordinary
        // messages, in place - or are dropped with a stopped turn.
        let (taken, left): (Vec<Message>, Vec<Message>) = running
            .steering
            .into_iter()
            .partition(|m| running.delivered.contains(&m.id));
        if status != "stopped" {
            s.inbox.splice(0..0, left);
        }
        let steered: Vec<String> = taken.iter().map(|m| m.id.clone()).collect();
        if status == "completed" {
            let mut said = vec![input.to_string()];
            said.extend(taken.iter().map(|m| m.text.clone()));
            s.history.push(("user".into(), said.join("\n\n")));
            s.history
                .push(("assistant".into(), text.clone().unwrap_or_default()));
            let size = |h: &[(String, String)]| h.iter().map(|t| t.1.len()).sum::<usize>();
            while s.history.len() > 2 && size(&s.history) > self.limits.history_max_chars {
                s.history.drain(0..2);
            }
        }
        let mut record = json!({
            "turn": turn,
            "status": status,
            "messageIds": running.message_ids,
            "startedAt": running.started_at,
            "endedAt": now_ms(),
        });
        let mut end = json!({"type": "turn.ended", "turn": turn, "status": status});
        let mut both = |key: &str, value: Value| {
            record[key] = value.clone();
            end[key] = value;
        };
        if status != "failed" {
            both("runId", json!(running.run_id));
            both("attempt", json!(running.attempt));
        }
        if let Some(text) = text {
            both("text", json!(text));
        }
        if let Some(error) = error {
            both("error", json!(error));
        }
        if let (Some(usage), true) = (usage, status != "failed") {
            both("usage", json!(usage));
        }
        if !steered.is_empty() {
            both("steered", json!(steered));
        }
        s.turns.push(record);
        if s.turns.len() > TURNS_KEPT {
            let extra = s.turns.len() - TURNS_KEPT;
            s.turns.drain(0..extra);
        }
        self.append(&mut s, (turn, TURN_END_ATTEMPT, 0), &end);
    }

    /// Stop what runs (the gateway closes).
    pub fn close(&self) {
        let mut s = self.state.lock().unwrap();
        s.ending = true;
        s.inbox.clear();
        if let Some(running) = &s.running {
            running.cancel.cancel();
            s.stopping = true;
        }
    }
}

/// The parts of a session no request can reach on purpose: an item's id is the run's own (a
/// time and a counter), so a client cannot name one before it exists. Each `guard_*` test here
/// has a mutation check, like those of `tests/gateway.rs`.
#[cfg(test)]
mod tests {
    use super::*;
    use futures::FutureExt;
    use std::time::Duration;

    /// A session whose first turn runs and never ends (its agent is never built).
    fn running() -> Arc<Session> {
        let session = Session::new(
            "s".into(),
            SessionLimits {
                max_queued_messages: 10,
                history_max_chars: 1000,
                max_events: 1000,
                max_event_bytes: 1_000_000,
            },
        );
        let message = Incoming {
            id: "m".into(),
            text: "hello".into(),
            thinking: None,
        };
        assert_eq!(session.accept_message(message, false), Ok(Accepted::Queued));
        let never: AgentOf = Arc::new(|_| futures::future::pending().boxed());
        session.pump(&never);
        assert!(session.state.lock().unwrap().running.is_some());
        session
    }

    fn object(value: Value) -> Map<String, Value> {
        value.as_object().cloned().unwrap()
    }

    fn approve() -> Map<String, Value> {
        object(json!({"approved": true}))
    }

    fn held(session: &Session) -> usize {
        let s = session.state.lock().unwrap();
        s.running.as_ref().map_or(0, |r| r.held.len())
    }

    fn code(result: std::result::Result<(ParkedKind, bool), HttpError>) -> &'static str {
        result.err().map_or("", |e| e.code)
    }

    #[tokio::test]
    async fn an_answer_that_came_early_is_the_items_answer_when_it_fits() {
        let session = running();
        assert_eq!(
            session.accept_answer("a1", approve()),
            Ok((ParkedKind::Approval, true))
        );
        let answer = session
            .ask(
                "a1",
                ParkedKind::Approval,
                json!({}),
                CancellationToken::new(),
            )
            .await
            .unwrap();
        assert_eq!(answer, approve());
        // Taken once: the item is answered, and nothing is held any more.
        assert_eq!(held(&session), 0);
        assert_eq!(
            code(session.accept_answer("a1", approve())),
            "already_answered"
        );
    }

    #[tokio::test]
    async fn guard_a_held_answer_of_the_wrong_kind_is_dropped_not_given_to_the_item() {
        let session = running();
        // Held as a tool result (its shape says so) ...
        assert_eq!(
            session.accept_answer("x1", object(json!({"output": {"approved": true}}))),
            Ok((ParkedKind::Tool, true))
        );
        // ... and the item of that id turns out to be an approval: the question is asked for
        // real, the held answer decides nothing.
        let asking = {
            let session = session.clone();
            tokio::spawn(async move {
                session
                    .ask(
                        "x1",
                        ParkedKind::Approval,
                        json!({}),
                        CancellationToken::new(),
                    )
                    .await
            })
        };
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert!(!asking.is_finished(), "the held answer answered the item");
        assert_eq!(held(&session), 0, "a dropped answer is not kept");
        {
            let s = session.state.lock().unwrap();
            assert!(s.items["x1"].state == ItemState::Pending);
        }
        // Still not an answer to an approval when it is sent again ...
        assert_eq!(
            code(session.accept_answer("x1", object(json!({"output": 1})))),
            "invalid_answer"
        );
        // ... and the person's own decides it.
        let refuse = object(json!({"approved": false}));
        assert_eq!(
            session.accept_answer("x1", refuse.clone()),
            Ok((ParkedKind::Approval, false))
        );
        assert_eq!(asking.await.unwrap().unwrap(), refuse);

        // The other way round: an approval held for what turns out to be a question.
        assert_eq!(
            session.accept_answer("x2", approve()),
            Ok((ParkedKind::Approval, true))
        );
        let asking = {
            let session = session.clone();
            tokio::spawn(async move {
                session
                    .ask("x2", ParkedKind::Tool, json!({}), CancellationToken::new())
                    .await
            })
        };
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert!(!asking.is_finished());
        asking.abort();
    }

    #[tokio::test]
    async fn guard_at_most_sixteen_answers_are_held_for_a_turn() {
        let session = running();
        for i in 0..HELD_MAX {
            assert_eq!(
                session.accept_answer(&format!("h{i}"), approve()),
                Ok((ParkedKind::Approval, true)),
                "{i}"
            );
        }
        assert_eq!(HELD_MAX, 16);
        assert_eq!(held(&session), 16);
        // One more id has no place: it is not an answer to anything.
        let refused = session.accept_answer("one-more", approve());
        assert_eq!(refused.as_ref().err().map(|e| e.status), Some(404));
        assert_eq!(held(&session), 16);
        // An id already held is answered again in place, not counted twice.
        let other = object(json!({"approved": false}));
        assert_eq!(
            session.accept_answer("h0", other.clone()),
            Ok((ParkedKind::Approval, true))
        );
        assert_eq!(held(&session), 16);
        // A held answer that is taken frees its place.
        let answer = session
            .ask(
                "h0",
                ParkedKind::Approval,
                json!({}),
                CancellationToken::new(),
            )
            .await
            .unwrap();
        assert_eq!(answer, other);
        assert_eq!(
            session.accept_answer("one-more", approve()),
            Ok((ParkedKind::Approval, true))
        );
        // And the refused one was never held: its item, when it comes, waits for a person.
        let session = running();
        for i in 0..=HELD_MAX {
            let _ = session.accept_answer(&format!("h{i}"), approve());
        }
        let last = format!("h{HELD_MAX}");
        let asked = session.ask(
            &last,
            ParkedKind::Approval,
            json!({}),
            CancellationToken::new(),
        );
        assert!(
            tokio::time::timeout(Duration::from_millis(100), asked)
                .await
                .is_err(),
            "the seventeenth answer was held after all"
        );
    }

    #[tokio::test]
    async fn guard_at_most_256_items_are_kept_and_one_that_waits_is_never_dropped() {
        let session = running();
        // An item that waits for its person, older than everything that follows.
        let waiting = {
            let session = session.clone();
            tokio::spawn(async move {
                session
                    .ask(
                        "waits",
                        ParkedKind::Approval,
                        json!({}),
                        CancellationToken::new(),
                    )
                    .await
            })
        };
        tokio::time::sleep(Duration::from_millis(50)).await;
        // Then more answered items than are kept.
        for i in 0..ITEMS_KEPT + 40 {
            let id = format!("i{i}");
            // (Sent to the item itself: nothing is held while the turn waits for a person.)
            let asking = {
                let (session, id) = (session.clone(), id.clone());
                tokio::spawn(async move {
                    session
                        .ask(
                            &id,
                            ParkedKind::Approval,
                            json!({}),
                            CancellationToken::new(),
                        )
                        .await
                })
            };
            while !session.state.lock().unwrap().items.contains_key(&id) {
                tokio::task::yield_now().await;
            }
            assert_eq!(
                session.accept_answer(&id, approve()),
                Ok((ParkedKind::Approval, false))
            );
            asking.await.unwrap().unwrap();
        }
        assert_eq!(ITEMS_KEPT, 256);
        {
            let s = session.state.lock().unwrap();
            assert_eq!(s.items.len(), 256);
            // The oldest answered ones went; the newest are on record.
            assert!(!s.items.contains_key("i0") && !s.items.contains_key("i40"));
            assert!(s.items.contains_key("i41"));
            assert!(s.items.contains_key(&format!("i{}", ITEMS_KEPT + 39)));
            assert!(s.items["waits"].state == ItemState::Pending);
        }
        // A kept one still says it was answered; a dropped one is nothing the turn waits for.
        let newest = format!("i{}", ITEMS_KEPT + 39);
        assert_eq!(
            code(session.accept_answer(&newest, approve())),
            "already_answered"
        );
        assert_eq!(code(session.accept_answer("i0", approve())), "not_found");
        // The one that waited all along is answered now.
        assert_eq!(
            session.accept_answer("waits", approve()),
            Ok((ParkedKind::Approval, false))
        );
        assert_eq!(waiting.await.unwrap().unwrap(), approve());
    }
}
