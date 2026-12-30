//! Steering a run that is already going (`agent/control.ts`): `control.send(text)` puts a
//! message in front of the model at the next boundary (the next tool-calling round inside a
//! step, or the end of the step, where it also makes the replanner look at the plan); a message
//! that came too late comes back in `RunResult::undelivered`. A message never cuts a tool call
//! short. `control.stop_subagent(id)` stops ONE running helper: its delegation fails with a
//! message the parent model can route around, and the run carries on.

use super::journal::JournalTold;
use crate::events::AgentEvent;
use crate::tools::wrap::Emit;
use serde::Serialize;
use std::sync::{Arc, Mutex};

/// A message waiting for its boundary.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct QueuedMessage {
    pub id: String,
    pub text: String,
    /// The page context sent with it, as given (the run cleans it against its config).
    pub context: Option<crate::page_context::PageContext>,
    /// The nodes of the graph that read it while it waits here for the wave's boundary
    /// ([`NodeSteer`]).
    pub(crate) told: Vec<String>,
    /// Tools that change something, called with success by such a node after it read this: the
    /// node and their names.
    pub(crate) acted: Vec<(String, Vec<String>)>,
}

/// One running subagent, as the host sees it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SubagentInfo {
    pub id: String,
    /// The subagent tool's name.
    pub name: String,
    pub task: String,
    /// The profile the parent model chose (a host-defined subagent with profiles).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub profile: Option<String>,
    /// Milliseconds since the epoch.
    pub started_at: u64,
    /// The subagent that started it; absent when the run itself did.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parent_id: Option<String>,
    /// 1 for the run's own subagents, 2 for theirs, ...
    #[serde(skip_serializing_if = "Option::is_none")]
    pub depth: Option<u32>,
    /// Set for a helper the model started with `spawn_subagent`.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub dynamic: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub role: Option<String>,
}

#[derive(Default)]
struct State {
    seq: u64,
    queue: Vec<QueuedMessage>,
    emit: Option<Emit>,
    ended: bool,
    children: Vec<(SubagentInfo, Arc<dyn Fn() + Send + Sync>)>,
}

/// The control of one run: hand a clone to `RunOptions::control` and keep one. Cheap to clone;
/// every clone is the same control.
#[derive(Clone, Default)]
pub struct RunControl(Arc<Mutex<State>>);

impl std::fmt::Debug for RunControl {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("RunControl")
            .field("pending", &self.pending())
            .finish_non_exhaustive()
    }
}

/// A new control for one run.
pub fn create_run_control() -> RunControl {
    RunControl::default()
}

/// What the person has sent and one visit of a node was not told yet, each message once; and a
/// note on the messages it read of each tool it then called that changed something, for the graph
/// editor (`steerOf`).
pub(crate) struct NodeSteer {
    control: RunControl,
    node: String,
    /// The ids of the messages it was told.
    told: Mutex<Vec<String>>,
}

impl NodeSteer {
    pub(crate) fn new(control: RunControl, node: &str) -> Self {
        NodeSteer {
            control,
            node: node.to_string(),
            told: Mutex::default(),
        }
    }

    /// The messages it was not told yet, left in the run's queue.
    pub(crate) fn take(&self) -> Vec<JournalTold> {
        let mut told = self.told.lock().unwrap();
        let fresh = self.control.peek_as(&self.node, &told);
        told.extend(fresh.iter().map(|m| m.id.clone()));
        fresh
            .into_iter()
            .map(|m| JournalTold {
                id: m.id,
                text: m.text,
            })
            .collect()
    }

    /// It called `tool`, which changed something.
    pub(crate) fn acted(&self, tool: &str) {
        let told = self.told.lock().unwrap();
        let mut s = self.control.0.lock().unwrap();
        for m in s.queue.iter_mut().filter(|m| told.contains(&m.id)) {
            let at = match m.acted.iter().position(|(n, _)| *n == self.node) {
                Some(at) => at,
                None => {
                    m.acted.push((self.node.clone(), vec![]));
                    m.acted.len() - 1
                }
            };
            let by = &mut m.acted[at].1;
            if !by.iter().any(|t| t == tool) {
                by.push(tool.to_string());
            }
        }
    }
}

/// Takes a helper off its control's list when dropped.
pub(crate) struct Registered(RunControl, String);

impl Drop for Registered {
    fn drop(&mut self) {
        let mut s = self.0.0.lock().unwrap();
        s.children.retain(|(info, _)| info.id != self.1);
    }
}

impl RunControl {
    pub fn new() -> Self {
        Self::default()
    }

    /// Queue a message for the run. `false` when there is nothing to deliver it to (an empty
    /// text, or the run is over).
    pub fn send(&self, text: &str) -> bool {
        self.queue(text, None)
    }

    /// [`RunControl::send`] with what the user is looking at as they send it (see
    /// `RunOptions::context`): it replaces the run's page context when the message is
    /// delivered. A value that is not an object is ignored.
    pub fn send_with_context(&self, text: &str, context: &serde_json::Value) -> bool {
        self.queue(text, crate::page_context::copy_page_context(context))
    }

    fn queue(&self, text: &str, context: Option<crate::page_context::PageContext>) -> bool {
        let clean = text.trim();
        let (emit, message) = {
            let mut s = self.0.lock().unwrap();
            if clean.is_empty() || s.ended {
                return false;
            }
            s.seq += 1;
            let message = QueuedMessage {
                id: format!("msg-{}", s.seq),
                text: clean.to_string(),
                context,
                told: vec![],
                acted: vec![],
            };
            s.queue.push(message.clone());
            (s.emit.clone(), message)
        };
        // Outside the lock: a handler of the event may call back into this control.
        if let Some(emit) = emit {
            emit(AgentEvent::MessageQueued {
                id: message.id,
                text: message.text,
            });
        }
        true
    }

    /// Messages sent and not yet delivered. Once the run is over: the ones it never got to show
    /// a model, a graph's node included (the same list as `RunResult::undelivered`).
    pub fn pending(&self) -> Vec<String> {
        let s = self.0.lock().unwrap();
        s.queue.iter().map(|m| m.text.clone()).collect()
    }

    /// The subagents running under this run right now (a snapshot; `subagent.*` events are the
    /// stream), oldest first.
    pub fn subagents(&self) -> Vec<SubagentInfo> {
        let s = self.0.lock().unwrap();
        let mut out: Vec<SubagentInfo> = s.children.iter().map(|(i, _)| i.clone()).collect();
        out.sort_by_key(|i| i.started_at);
        out
    }

    /// Stop ONE running subagent. `false` when no subagent with that id is running.
    pub fn stop_subagent(&self, id: &str) -> bool {
        let stop = {
            let s = self.0.lock().unwrap();
            s.children
                .iter()
                .find(|(info, _)| info.id == id)
                .map(|(_, stop)| stop.clone())
        };
        match stop {
            Some(stop) => {
                stop();
                true
            }
            None => false,
        }
    }

    // ── the runner's side ──

    /// The run starts reading: from now on `send` announces itself.
    pub(crate) fn attach(&self, emit: Emit) {
        let queued = {
            let mut s = self.0.lock().unwrap();
            if s.ended {
                s.queue.clear();
                s.children.clear();
            }
            s.emit = Some(emit.clone());
            s.ended = false;
            s.queue.clone()
        };
        for m in queued {
            emit(AgentEvent::MessageQueued {
                id: m.id,
                text: m.text,
            });
        }
    }

    /// The run is over: whatever is still queued is returned. One that a node read is not
    /// undelivered, though the run ended before its wave did.
    pub(crate) fn detach(&self) -> Vec<String> {
        let mut s = self.0.lock().unwrap();
        s.queue.retain(|m| m.told.is_empty());
        s.emit = None;
        s.ended = true;
        s.children.clear();
        s.queue.iter().map(|m| m.text.clone()).collect()
    }

    /// Take every queued message, oldest first.
    pub(crate) fn drain(&self) -> Vec<QueuedMessage> {
        std::mem::take(&mut self.0.lock().unwrap().queue)
    }

    /// Take those of `ids` that are still queued, oldest first.
    pub(crate) fn drain_only(&self, ids: &[String]) -> Vec<QueuedMessage> {
        let mut s = self.0.lock().unwrap();
        let (taken, left) = std::mem::take(&mut s.queue)
            .into_iter()
            .partition(|m| ids.contains(&m.id));
        s.queue = left;
        taken
    }

    /// The messages still queued, left in the queue: what the graph editor is asked about (they
    /// leave the queue once its decision is on record).
    pub(crate) fn peek(&self) -> Vec<QueuedMessage> {
        self.0.lock().unwrap().queue.clone()
    }

    /// Messages a resumed run's checkpoint had still queued, put back first in line. Not
    /// announced again; one the host sent this control anew is not doubled.
    pub(crate) fn restore(&self, texts: &[String]) {
        let mut s = self.0.lock().unwrap();
        let mut sent: Vec<String> = s.queue.iter().map(|m| m.text.clone()).collect();
        let mut queue = vec![];
        for text in texts {
            if let Some(again) = sent.iter().position(|t| t == text) {
                sent.remove(again);
                continue;
            }
            s.seq += 1;
            queue.push(QueuedMessage {
                id: format!("msg-{}", s.seq),
                text: text.clone(),
                context: None,
                told: vec![],
                acted: vec![],
            });
        }
        queue.append(&mut s.queue);
        s.queue = queue;
    }

    /// The messages still queued, left in the queue: what a node at work is told.
    fn peek_as(&self, node: &str, seen: &[String]) -> Vec<QueuedMessage> {
        let mut s = self.0.lock().unwrap();
        let mut fresh = vec![];
        for m in s.queue.iter_mut().filter(|m| !seen.contains(&m.id)) {
            if !m.told.iter().any(|n| n == node) {
                m.told.push(node.to_string());
            }
            fresh.push(m.clone());
        }
        fresh
    }

    /// A subagent started under this run; dropping what is returned unregisters it.
    pub(crate) fn register_subagent(
        &self,
        info: SubagentInfo,
        stop: Arc<dyn Fn() + Send + Sync>,
    ) -> Registered {
        let id = info.id.clone();
        self.0.lock().unwrap().children.push((info, stop));
        Registered(self.clone(), id)
    }
}
