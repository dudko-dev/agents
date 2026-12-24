//! Saving a chat that another window may have saved too: the contract's rules
//! (`storage/reference/merge.ts`, ported), and what they come to as rows - a plan any backend
//! runs inside its transaction, so that no two backends write a chat differently.

use super::error::{StorageError, StorageResult};
use super::types::*;
use serde_json::{Map, Value};
use std::collections::{BTreeSet, HashMap, HashSet};

pub(crate) const USAGE_KEYS: [&str; 6] = [
    "inputTokens",
    "outputTokens",
    "totalTokens",
    "reasoningTokens",
    "cachedInputTokens",
    "cacheWriteTokens",
];

const TITLE_MAX: usize = 60;

/// JSON values that say the same: numbers by value (`1` is `1.0`), object keys in any order.
pub fn json_eq(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => match (x.as_i64(), y.as_i64()) {
            (Some(i), Some(j)) => i == j,
            _ => match (x.as_u64(), y.as_u64()) {
                (Some(i), Some(j)) => i == j,
                _ => x.as_f64() == y.as_f64(),
            },
        },
        (Value::Array(x), Value::Array(y)) => {
            x.len() == y.len() && x.iter().zip(y).all(|(a, b)| json_eq(a, b))
        }
        (Value::Object(x), Value::Object(y)) => {
            x.len() == y.len()
                && x.iter()
                    .all(|(k, v)| y.get(k).is_some_and(|w| json_eq(v, w)))
        }
        _ => a == b,
    }
}

fn text_of<'a>(message: &'a Value, key: &str) -> &'a str {
    message.get(key).and_then(Value::as_str).unwrap_or("")
}

/// What ECMAScript calls white space - spelled out, as Rust's own idea of it differs (U+0085,
/// U+FEFF).
fn is_space(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200a}'
                | '\u{2028}'
                | '\u{2029}'
                | '\u{202f}'
                | '\u{205f}'
                | '\u{3000}'
                | '\u{feff}'
    )
}

fn one_line(text: &str) -> String {
    text.split(is_space)
        .filter(|w| !w.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

/// A message of attachments only, in words.
fn attachments_text(attachments: &[Value], voice_message: Option<&str>) -> String {
    let audio = |a: &Value| {
        text_of(a, "mediaType")
            .to_ascii_lowercase()
            .starts_with("audio/")
    };
    if attachments.iter().all(audio) {
        voice_message.unwrap_or("Voice message").to_string()
    } else {
        attachments
            .iter()
            .map(|a| text_of(a, "name"))
            .collect::<Vec<_>>()
            .join(", ")
    }
}

/// A chat's title: its first user message on one line (attachments only: what the next answer
/// transcribed of them, else `voice_message` for audio, else the files' names), `New chat` when
/// there is nothing; longer than 60 UTF-16 units it is cut to 59 and `…`.
pub fn chat_title(messages: &[&Value], voice_message: Option<&str>) -> String {
    let at = messages.iter().position(|m| text_of(m, "role") == "user");
    let user = at.map(|i| messages[i]);
    let mut first = one_line(user.map_or("", |m| text_of(m, "content")));
    let attachments = user
        .and_then(|m| m.get("attachments"))
        .and_then(Value::as_array)
        .filter(|a| !a.is_empty());
    if let (true, Some(attachments), Some(at)) = (first.is_empty(), attachments, at) {
        let heard = messages[at + 1..]
            .iter()
            .find(|m| text_of(m, "role") == "assistant")
            .and_then(|m| m.get("transcripts"))
            .and_then(Value::as_array)
            .and_then(|t| t.iter().find(|t| text_of(t, "source") == "attachment"));
        first = one_line(heard.map_or("", |t| text_of(t, "text")));
        if first.is_empty() {
            first = one_line(&attachments_text(attachments, voice_message));
        }
    }
    if first.is_empty() {
        return "New chat".into();
    }
    if first.encode_utf16().count() <= TITLE_MAX {
        return first;
    }
    let mut units = 0;
    let mut cut: String = first
        .chars()
        .take_while(|c| {
            units += c.len_utf16();
            units < TITLE_MAX
        })
        .collect();
    cut.push('…');
    cut
}

fn number(x: f64) -> Value {
    if x.fract() == 0.0 && x.abs() <= 9_007_199_254_740_991.0 {
        Value::from(x as i64)
    } else {
        Value::from(x)
    }
}

/// The stored total plus the usage of the given messages, per key; other keys of the total stay.
fn sum_usage(base: &Value, more: &[&Value]) -> Value {
    let mut out: Map<String, Value> = base.as_object().cloned().unwrap_or_default();
    for key in USAGE_KEYS {
        let mut sum = out.get(key).and_then(Value::as_f64).unwrap_or(0.0);
        for usage in more {
            sum += usage.get(key).and_then(Value::as_f64).unwrap_or(0.0);
        }
        out.insert(key.into(), number(sum));
    }
    Value::Object(out)
}

/// `count` ids past the highest `msg-<n>` of the messages (n: up to 15 digits).
fn next_ids(after: &[&Value], count: usize) -> Vec<String> {
    let top = after
        .iter()
        .filter_map(|m| text_of(m, "id").strip_prefix("msg-"))
        .filter(|n| (1..=15).contains(&n.len()) && n.bytes().all(|b| b.is_ascii_digit()))
        .filter_map(|n| n.parse::<u64>().ok())
        .max();
    let from = top.map_or(0, |n| n + 1);
    (0..count as u64)
        .map(|i| format!("msg-{}", from + i))
        .collect()
}

/// When a message's turn began, if it says.
fn turn_at(message: &Value) -> Option<f64> {
    message.get("startedAt").and_then(Value::as_f64)
}

/// Where a message of a merge came from: an index into the stored messages or the view's.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Placed {
    Stored(usize),
    View(usize),
}

/// The stored messages with the own ones among them, each where its turn belongs: after every
/// stored message, except a stored turn that began later, which it goes before. A stored message
/// without a time is never passed, nor is one of the same time.
fn place_by_turn(stored: &[&Value], own: &[(usize, Value)]) -> Vec<Placed> {
    let mut i = stored.len();
    while i > 0 && turn_at(stored[i - 1]).is_some() {
        i -= 1;
    }
    let mut out: Vec<Placed> = (0..i).map(Placed::Stored).collect();
    for (index, message) in own {
        let at = turn_at(message);
        while i < stored.len() {
            let pass = match (at, turn_at(stored[i])) {
                (None, _) => true,
                (Some(at), Some(theirs)) => theirs <= at,
                (Some(_), None) => false,
            };
            if !pass {
                break;
            }
            out.push(Placed::Stored(i));
            i += 1;
        }
        out.push(Placed::View(*index));
    }
    out.extend((i..stored.len()).map(Placed::Stored));
    out
}

/// A chat as a window sees it, its messages any JSON values.
#[derive(Clone, Debug)]
pub struct ChatView {
    pub title: String,
    pub created_at: Millis,
    pub content_at: Millis,
    pub usage: Value,
    pub source: Option<String>,
    pub messages: Vec<Value>,
}

/// A live chat as the store holds it.
#[derive(Clone, Debug)]
pub struct StoredChat {
    pub title: String,
    pub created_at: Millis,
    pub content_at: Millis,
    pub usage: Value,
    pub source: Option<String>,
    pub change_seq: u64,
    /// The live messages in reading order (`ord`, then `msg_id`).
    pub messages: Vec<StoredMessage>,
}

#[derive(Clone, Debug)]
pub struct StoredMessage {
    pub msg_id: String,
    pub ord: f64,
    pub json: Value,
    /// The blobs the message holds.
    pub refs: BTreeSet<BlobHash>,
}

impl StoredMessage {
    /// The message as the rules read it: known by its row's id.
    fn as_message(&self) -> Value {
        match self.json.as_object() {
            Some(object) if object.get("id").and_then(Value::as_str) == Some(&self.msg_id) => {
                self.json.clone()
            }
            object => {
                let mut object = object.cloned().unwrap_or_default();
                object.insert("id".into(), Value::String(self.msg_id.clone()));
                Value::Object(object)
            }
        }
    }
}

/// The chat to save, and where each of its messages came from.
#[derive(Clone, Debug)]
pub struct Merged {
    /// Another window saved the chat since.
    pub merged: bool,
    pub title: String,
    pub created_at: Millis,
    pub content_at: Millis,
    pub usage: Value,
    pub source: Option<String>,
    pub messages: Vec<(Value, Placed)>,
}

/// `mergeChat` of the contract. A turn the window only followed (`remote`) is never saved from
/// it. When the chat was saved since the window saw it (the stored `changeSeq` is greater than
/// the base's, or there is no base) the stored chat is the truth for everything that is not the
/// window's own: its new messages - those not in `base.known` - go after it, renumbered, each
/// before a stored turn that began after its own. Otherwise the view is saved as it is. Either
/// way `contentAt` is the greater of the two.
pub fn merge_chat(
    view: &ChatView,
    stored: Option<&StoredChat>,
    base: Option<&MergeBase>,
    voice_message: Option<&str>,
) -> Merged {
    let local: Vec<usize> = (0..view.messages.len())
        .filter(|&i| view.messages[i].get("remote") != Some(&Value::Bool(true)))
        .collect();
    let content_at = stored.map_or(view.content_at, |s| s.content_at.max(view.content_at));
    let saved_since = stored.filter(|s| base.is_none_or(|b| s.change_seq > b.change_seq));
    let Some(stored) = saved_since else {
        return Merged {
            merged: false,
            title: view.title.clone(),
            created_at: view.created_at,
            content_at,
            usage: view.usage.clone(),
            source: view.source.clone(),
            messages: local
                .into_iter()
                .map(|i| (view.messages[i].clone(), Placed::View(i)))
                .collect(),
        };
    };
    let own: Vec<usize> = local
        .into_iter()
        .filter(|i| base.is_none_or(|b| !b.known.contains(i)))
        .collect();
    let theirs: Vec<Value> = stored
        .messages
        .iter()
        .map(StoredMessage::as_message)
        .collect();
    let theirs: Vec<&Value> = theirs.iter().collect();
    let renumbered: Vec<(usize, Value)> = own
        .iter()
        .zip(next_ids(&theirs, own.len()))
        .map(|(&i, id)| {
            let mut object = view.messages[i].as_object().cloned().unwrap_or_default();
            object.insert("id".into(), Value::String(id));
            (i, Value::Object(object))
        })
        .collect();
    let by_index: HashMap<usize, &Value> = renumbered.iter().map(|(i, m)| (*i, m)).collect();
    let messages: Vec<(Value, Placed)> = place_by_turn(&theirs, &renumbered)
        .into_iter()
        .map(|placed| {
            let json = match placed {
                Placed::Stored(i) => theirs[i].clone(),
                Placed::View(i) => by_index[&i].clone(),
            };
            (json, placed)
        })
        .collect();
    let added: Vec<&Value> = own
        .iter()
        .map(|&i| &view.messages[i])
        .filter(|m| text_of(m, "role") == "assistant")
        .filter_map(|m| m.get("usage"))
        .collect();
    let list: Vec<&Value> = messages.iter().map(|(m, _)| m).collect();
    Merged {
        merged: true,
        title: chat_title(&list, voice_message),
        created_at: stored.created_at,
        content_at,
        usage: sum_usage(&stored.usage, &added),
        source: view.source.clone(),
        messages,
    }
}

/// A position (`ord`) for each message of a chat, in order. `have` is the position each has now
/// (none: a new one). The ones that stay keep theirs while they are strictly increasing; new ones
/// take positions after the last, before the first or evenly between; when the doubles run out,
/// every message is numbered 1..n again (`true`).
pub fn place_ords(have: &[Option<f64>]) -> (Vec<f64>, bool) {
    let n = have.len();
    let renumber = || ((1..=n).map(|i| i as f64).collect(), true);
    let mut last = f64::NEG_INFINITY;
    for &h in have.iter().flatten() {
        if h <= last || h.is_nan() {
            return renumber();
        }
        last = h;
    }
    let mut ords = vec![0.0; n];
    let mut i = 0;
    while i < n {
        if let Some(h) = have[i] {
            ords[i] = h;
            i += 1;
            continue;
        }
        let mut j = i;
        while j < n && have[j].is_none() {
            j += 1;
        }
        let k = j - i;
        let before = (i > 0).then(|| ords[i - 1]);
        let after = have.get(j).copied().flatten();
        for m in 1..=k {
            ords[i + m - 1] = match (before, after) {
                (None, None) => m as f64,
                (Some(p), None) => p + m as f64,
                (None, Some(q)) => q - (k - m + 1) as f64,
                (Some(p), Some(q)) => p + ((q - p) * m as f64) / (k + 1) as f64,
            };
        }
        i = j;
    }
    if ords.windows(2).any(|w| w[1] <= w[0]) {
        return renumber();
    }
    (ords, false)
}

/// A message row to write.
#[derive(Clone, Debug)]
pub struct MessageWrite {
    pub msg_id: String,
    pub ord: f64,
    pub json: Value,
    /// The blobs it holds from now on; none: keep what it holds.
    pub refs: Option<BTreeSet<BlobHash>>,
}

/// The chat header to write.
#[derive(Clone, Debug)]
pub struct HeaderWrite {
    pub title: String,
    pub created_at: Millis,
    pub content_at: Millis,
    pub usage: Value,
    pub source: Option<String>,
}

/// What saving a chat writes. A backend checks `blobs` (each complete, else `blob_missing` and
/// nothing is written), then runs `remove`, `write` and `header` in this order, in one
/// transaction - each row taking the owner's next `changeSeq` as it is written, so the order is
/// part of the answer. A write of a message or header keeps the `legacyKey` of the row it
/// replaces (live or a tombstone) and makes it live.
#[derive(Clone, Debug)]
pub struct SavePlan {
    pub merged: bool,
    pub blobs: BTreeSet<BlobHash>,
    /// Stored messages to tombstone, releasing their blobs.
    pub remove: Vec<String>,
    pub write: Vec<MessageWrite>,
    pub header: Option<HeaderWrite>,
    /// The ids of the chat's messages after the save, in reading order (for the answer).
    pub order: Vec<String>,
}

impl SavePlan {
    /// Nothing is written: no row, no `changeSeq`, no notice.
    pub fn is_noop(&self) -> bool {
        self.remove.is_empty() && self.write.is_empty() && self.header.is_none()
    }
}

fn header_differs(stored: &StoredChat, header: &HeaderWrite) -> bool {
    stored.title != header.title
        || stored.created_at != header.created_at
        || stored.content_at != header.content_at
        || !json_eq(&stored.usage, &header.usage)
        || stored.source != header.source
}

fn removed_ids(stored: &[StoredMessage], keep: &HashSet<&str>) -> Vec<String> {
    let mut removed: Vec<String> = stored
        .iter()
        .filter(|m| !keep.contains(m.msg_id.as_str()))
        .map(|m| m.msg_id.clone())
        .collect();
    removed.sort();
    removed
}

/// The plan of `messages.saveChat`. `stored` is the live chat of this id (none: absent or
/// deleted).
pub fn plan_save(stored: Option<&StoredChat>, chat: &SaveChat) -> StorageResult<SavePlan> {
    let mut seen = HashSet::new();
    for m in chat.messages.iter().filter(|m| !m.message.is_remote()) {
        if !seen.insert(m.message.id()) {
            return Err(StorageError::invalid(format!(
                "two messages have the id {}",
                m.message.id()
            )));
        }
    }
    let known = chat.base.as_ref().map(|b| &b.known);
    if let Some(at) = known.and_then(|k| k.iter().find(|&&at| at >= chat.messages.len())) {
        return Err(StorageError::invalid(format!(
            "base.known: no message at index {at}"
        )));
    }
    let view = ChatView {
        title: chat.title.clone(),
        created_at: chat.created_at,
        content_at: chat.content_at,
        usage: chat.usage.clone(),
        source: chat.source.clone(),
        messages: chat
            .messages
            .iter()
            .map(|m| m.message.json().clone())
            .collect(),
    };
    let merged = merge_chat(
        &view,
        stored,
        chat.base.as_ref(),
        chat.voice_message.as_deref(),
    );
    let stored_messages = stored.map_or(&[][..], |s| &s.messages);
    let live: HashMap<&str, &StoredMessage> = stored_messages
        .iter()
        .map(|m| (m.msg_id.as_str(), m))
        .collect();
    let ids: Vec<String> = merged
        .messages
        .iter()
        .map(|(json, _)| text_of(json, "id").to_string())
        .collect();
    let have: Vec<Option<f64>> = ids
        .iter()
        .map(|id| live.get(id.as_str()).map(|m| m.ord))
        .collect();
    let (ords, _) = place_ords(&have);
    let keep: HashSet<&str> = ids.iter().map(String::as_str).collect();
    let mut blobs = BTreeSet::new();
    let mut write = Vec::new();
    for (i, (json, placed)) in merged.messages.iter().enumerate() {
        // The references the window gives: only for a message taken from its view.
        let refs = match placed {
            Placed::View(at) => Some(chat.messages[*at].blob_refs.clone()),
            Placed::Stored(_) => None,
        };
        blobs.extend(refs.iter().flatten().cloned());
        let same = live.get(ids[i].as_str()).is_some_and(|prev| {
            json_eq(&prev.json, json)
                && prev.ord == ords[i]
                && refs.as_ref().is_none_or(|r| *r == prev.refs)
        });
        if !same {
            write.push(MessageWrite {
                msg_id: ids[i].clone(),
                ord: ords[i],
                json: json.clone(),
                refs,
            });
        }
    }
    let remove = removed_ids(stored_messages, &keep);
    let header = HeaderWrite {
        title: merged.title,
        created_at: merged.created_at,
        content_at: merged.content_at,
        usage: merged.usage,
        source: merged.source,
    };
    let header_needed = stored.is_none_or(|s| header_differs(s, &header))
        || !remove.is_empty()
        || !write.is_empty();
    Ok(SavePlan {
        merged: merged.merged,
        blobs,
        remove,
        write,
        header: header_needed.then_some(header),
        order: ids,
    })
}

/// The plan of `messages.patchChat`.
// One answer, never held in bulk: boxing it would only be noise for a backend.
#[allow(clippy::large_enum_variant)]
#[derive(Clone, Debug)]
pub enum PatchPlan {
    /// The chat is not as the window thinks: nothing is written.
    Stale,
    /// As [`SavePlan`] (`merged` is false).
    Apply(SavePlan),
}

/// The plan of `messages.patchChat`. `stored` is the live chat of this id (none: absent or
/// deleted).
pub fn plan_patch(stored: Option<&StoredChat>, patch: &PatchChat) -> StorageResult<PatchPlan> {
    let mut given = HashSet::new();
    for p in &patch.put {
        if p.message.is_remote() {
            return Err(StorageError::invalid("a remote message cannot be put"));
        }
        if !given.insert(p.message.id().as_str()) {
            return Err(StorageError::invalid(format!(
                "two messages have the id {}",
                p.message.id()
            )));
        }
    }
    if let Some(id) = patch.remove.iter().find(|id| given.contains(id.as_str())) {
        return Err(StorageError::invalid(format!(
            "{id} is both put and removed"
        )));
    }
    let Some(stored) = stored.filter(|s| s.change_seq == patch.since) else {
        return Ok(PatchPlan::Stale);
    };
    let live: HashMap<&str, &StoredMessage> = stored
        .messages
        .iter()
        .map(|m| (m.msg_id.as_str(), m))
        .collect();
    if patch
        .remove
        .iter()
        .any(|id| !live.contains_key(id.as_str()))
    {
        return Ok(PatchPlan::Stale);
    }
    let removed: HashSet<&str> = patch.remove.iter().map(Id::as_str).collect();
    // The view: what is stored without the removed, each new message right after its `after`.
    let mut view: Vec<&str> = stored
        .messages
        .iter()
        .map(|m| m.msg_id.as_str())
        .filter(|id| !removed.contains(id))
        .collect();
    for p in &patch.put {
        let id = p.message.id().as_str();
        if view.contains(&id) {
            continue;
        }
        let at = match &p.after {
            None => 0,
            Some(after) => match view.iter().position(|v| *v == after.as_str()) {
                Some(i) => i + 1,
                None => return Ok(PatchPlan::Stale),
            },
        };
        view.insert(at, id);
    }
    let misplaced = patch.put.iter().any(|p| {
        let at = view.iter().position(|v| *v == p.message.id().as_str());
        let before = at.and_then(|i| i.checked_sub(1)).map(|i| view[i]);
        before != p.after.as_ref().map(Id::as_str)
    });
    if misplaced {
        return Ok(PatchPlan::Stale);
    }
    let have: Vec<Option<f64>> = view.iter().map(|id| live.get(id).map(|m| m.ord)).collect();
    let (ords, renumbered) = place_ords(&have);
    if renumbered {
        return Ok(PatchPlan::Stale);
    }
    let puts: HashMap<&str, &PatchChatMessage> = patch
        .put
        .iter()
        .map(|p| (p.message.id().as_str(), p))
        .collect();
    let write = view
        .iter()
        .zip(&ords)
        .filter_map(|(id, &ord)| {
            let p = puts.get(id)?;
            let same = live.get(id).is_some_and(|prev| {
                json_eq(&prev.json, p.message.json()) && prev.refs == p.blob_refs
            });
            (!same).then(|| MessageWrite {
                msg_id: id.to_string(),
                ord,
                json: p.message.json().clone(),
                refs: Some(p.blob_refs.clone()),
            })
        })
        .collect::<Vec<_>>();
    let mut remove: Vec<String> = patch.remove.iter().map(|id| id.to_string()).collect();
    remove.sort();
    remove.dedup();
    let header = HeaderWrite {
        title: patch.title.clone(),
        created_at: patch.created_at,
        content_at: stored.content_at.max(patch.content_at),
        usage: patch.usage.clone(),
        source: patch.source.clone(),
    };
    let header_needed = header_differs(stored, &header) || !remove.is_empty() || !write.is_empty();
    Ok(PatchPlan::Apply(SavePlan {
        merged: false,
        blobs: patch
            .put
            .iter()
            .flat_map(|p| p.blob_refs.iter().cloned())
            .collect(),
        remove,
        write,
        header: header_needed.then_some(header),
        order: view.into_iter().map(String::from).collect(),
    }))
}
