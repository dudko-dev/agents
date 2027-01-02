//! The way back of a change of a workspace file (the browser core's `files/undo.ts`;
//! [`crate::undo`] says what the rules are): the file as it was is read before the change, under
//! the path's turn, and put back only while the file is still what the change left - its text and
//! the time it was written, so another task that wrote the same words keeps its work. Changes of
//! one file with nothing written between them are kept as one: from before the first to after the
//! last.

use crate::error::Result;
use crate::files::vfs::{VirtualFile, VirtualFileInfo, VirtualFileSystem, normalize_path};
use crate::undo::{
    FileToolNames, TaskUndoKind, ToolUndo, UndoMade, UndoOutcome, UndoRoom, UndoableChange,
};
use crate::util::len16;
use serde_json::Value;
use std::future::Future;
use std::sync::{Arc, Mutex};
use tokio_util::sync::CancellationToken;

fn same_file(a: &VirtualFile, b: &VirtualFile) -> bool {
    a.content == b.content && a.encoding == b.encoding && a.mime_type == b.mime_type
}

/// Put a version back. It is written with a new time: the file system remembers the times it had,
/// so that an earlier change of the task still knows it for its own.
async fn restore(vfs: &VirtualFileSystem, path: &str, file: &VirtualFile) -> Result<()> {
    let written = vfs
        .write(
            path,
            file.content.as_str(),
            Some(&file.mime_type),
            Some(&file.encoding),
        )
        .await?;
    // The time of this very write: read back, another's of the same words could be taken for it.
    let mut now = file.clone();
    (now.path, now.updated_at) = (written.path, written.updated_at);
    vfs.note_put_back(&now, file.updated_at);
    Ok(())
}

async fn back(
    vfs: &VirtualFileSystem,
    path: &str,
    before: Option<&VirtualFile>,
    body: Option<&str>,
    written_at: Option<u64>,
) -> Result<UndoOutcome> {
    let Some(now) = vfs.read(path).await? else {
        return Ok(match (body, before) {
            (Some(_), Some(_)) => UndoOutcome::Changed,
            (None, Some(before)) => {
                restore(vfs, path, before).await?;
                UndoOutcome::Undone
            }
            (_, None) => UndoOutcome::Already,
        });
    };
    let ours = body.is_some_and(|body| now.text() == body)
        && written_at.is_some_and(|at| vfs.was_written_at(&now, at));
    if !ours {
        return Ok(match before {
            Some(before) if same_file(&now, before) => UndoOutcome::Already,
            _ => UndoOutcome::Changed,
        });
    }
    match before {
        Some(before) => restore(vfs, path, before).await?,
        None => {
            vfs.delete(path).await?;
        }
    }
    Ok(UndoOutcome::Undone)
}

/// One change of a file, or several with nothing written between them.
#[derive(Clone)]
struct FileChange {
    before: Option<Arc<VirtualFile>>,
    /// The text the file holds afterwards; `None`: it is deleted.
    body: Option<Arc<str>>,
    /// When it was written. Unknown (the write failed, or was not seen): never taken for ours.
    written_at: Arc<Mutex<Option<u64>>>,
}

/// The way back of `change`. `read`: the file as it was just before it, which tells whether it
/// goes on from an earlier change of the task.
fn way_back(
    vfs: &Arc<VirtualFileSystem>,
    path: &str,
    read: Option<Arc<VirtualFile>>,
    change: FileChange,
    names: &FileToolNames,
) -> UndoableChange {
    let size = change.before.as_ref().map_or(0, |f| len16(&f.content))
        + change.body.as_deref().map_or(0, len16);
    let undo = {
        let (vfs, path, change) = (vfs.clone(), path.to_string(), change.clone());
        // While this way back is held, every change of the workspace's files takes its turn.
        let watching = vfs.watch();
        move |gave_up: CancellationToken| {
            let _watching = watching.clone();
            let (vfs, path, change) = (vfs.clone(), path.clone(), change.clone());
            async move {
                let _turn = vfs.turn_when_free(&path, &gave_up).await?;
                let at = *change.written_at.lock().unwrap();
                let before = change.before.as_deref();
                back(&vfs, &path, before, change.body.as_deref(), at).await
            }
        }
    };
    // A file that was not there is deleted again: that takes what the delete tool takes.
    let inverse = match (&change.before, &change.body) {
        (Some(_), _) => names.write.clone(),
        (None, Some(_)) => names.delete.clone(),
        (None, None) => None,
    };
    let join = {
        let (vfs, path, names) = (vfs.clone(), path.to_string(), names.clone());
        let (body, written_at) = (change.body.clone(), change.written_at.clone());
        move |earlier: &UndoableChange| {
            let first = earlier.data::<FileChange>()?;
            // Nothing was written between: the file is exactly what the earlier change left.
            let at = *first.written_at.lock().unwrap();
            let between = match (&first.body, &read, at) {
                (None, read, _) => read.is_some(),
                (Some(left), Some(read), Some(at)) => {
                    read.text() != **left || !vfs.was_written_at(read, at)
                }
                _ => true,
            };
            let both = FileChange {
                before: first.before.clone(),
                body: body.clone(),
                written_at: written_at.clone(),
            };
            (!between).then(|| way_back(&vfs, &path, read.clone(), both, &names))
        }
    };
    let mut out = UndoableChange::new(TaskUndoKind::File, path, size, undo)
        .with_key(vfs.thing_key(path))
        .with_workspace(vfs.known_workspace())
        .joining(change, join);
    out.inverse = inverse;
    out
}

/// What came of a change that failed, by the file as it is now: nothing where it is plainly as it
/// was, the write where it plainly holds its text, else not known. A deletion that failed is never
/// taken as made: a file that is gone may be the person's own doing, and is not brought back.
async fn came_of(
    vfs: &VirtualFileSystem,
    path: &str,
    before: Option<&VirtualFile>,
    body: Option<&str>,
) -> (UndoMade, Option<u64>) {
    let Ok(now) = vfs.read(path).await else {
        return (UndoMade::Unknown, None);
    };
    let as_it_was = match (before, &now) {
        (Some(before), Some(now)) => same_file(now, before) && now.updated_at == before.updated_at,
        (None, None) => true,
        _ => false,
    };
    if as_it_was {
        return (UndoMade::NotMade, None);
    }
    match (body, now) {
        (Some(body), Some(now)) if now.text() == body => (UndoMade::Made, Some(now.updated_at)),
        _ => (UndoMade::Unknown, None),
    }
}

/// Whether what the file system answered says that something changed.
pub(crate) trait Happened {
    fn happened(&self) -> bool {
        true
    }

    /// When it wrote the file, where the answer says.
    fn written_at(&self) -> Option<u64> {
        None
    }
}

impl Happened for VirtualFileInfo {
    fn written_at(&self) -> Option<u64> {
        Some(self.updated_at)
    }
}

/// A deletion: `false` where there was nothing to delete.
impl Happened for bool {
    fn happened(&self) -> bool {
        *self
    }
}

fn made(out: &impl Happened) -> UndoMade {
    if out.happened() {
        UndoMade::Made
    } else {
        UndoMade::NotMade
    }
}

/// Make one change of a file, telling `undo` of it first. Call it inside the path's turn
/// ([`VirtualFileSystem::turn`]). `body`: the text the file will hold; `None` for a deletion.
/// `told`: what the question about this very change said, where it had one. `names`: what the
/// rules know the file tools by.
pub(crate) async fn change_file<T: Happened>(
    vfs: &Arc<VirtualFileSystem>,
    path: &str,
    body: Option<&str>,
    undo: Option<&ToolUndo>,
    told: Option<bool>,
    names: &FileToolNames,
    change: impl Future<Output = Result<T>>,
) -> Result<T> {
    let Some(undo) = undo else {
        return change.await;
    };
    // A path the file system refuses is refused by the change itself.
    let Ok(path) = normalize_path(path) else {
        return change.await;
    };
    let before = match vfs.read(&path).await {
        Ok(before) => before.map(Arc::new),
        Err(_) => {
            let key = vfs.thing_key(&path);
            let lost = UndoableChange::lost(TaskUndoKind::File, path)
                .with_key(key)
                .with_workspace(vfs.known_workspace());
            let kept = undo.record_told(lost, told)?;
            let out = change.await;
            if let Ok(out) = &out {
                kept.settle(made(out));
            }
            return out;
        }
    };
    if before.is_none() && body.is_none() {
        return change.await;
    }
    let written_at: Arc<Mutex<Option<u64>>> = Arc::default();
    let this = FileChange {
        before: before.clone(),
        body: body.map(Arc::from),
        written_at: written_at.clone(),
    };
    let kept = undo.record_told(way_back(vfs, &path, before.clone(), this, names), told)?;
    match change.await {
        Ok(out) => {
            // A file that holds something else by now was overtaken: what the task wrote is not
            // there. The time is the write's own: read back, another's of the same words could be
            // taken for it.
            if let Some(body) = body
                && let Ok(Some(now)) = vfs.read(&path).await
                && now.text() == body
            {
                *written_at.lock().unwrap() = Some(out.written_at().unwrap_or(now.updated_at));
            }
            kept.settle(made(&out));
            Ok(out)
        }
        Err(err) => {
            let (how, at) = came_of(vfs, &path, before.as_deref(), body).await;
            *written_at.lock().unwrap() = at;
            kept.settle(how);
            Err(err)
        }
    }
}

/// Can this write (`write`) or deletion be undone, as the file is now?
pub(crate) async fn can_undo_file(
    vfs: &Arc<VirtualFileSystem>,
    input: &Value,
    room: &UndoRoom,
    write: bool,
    names: &FileToolNames,
) -> bool {
    let Some(path) = input.get("path").and_then(Value::as_str) else {
        return false;
    };
    let content = input.get("content").and_then(Value::as_str);
    if write && content.is_none() {
        return false;
    }
    let Ok(path) = normalize_path(path) else {
        return false;
    };
    let Ok(now) = vfs.read(&path).await else {
        return false;
    };
    let now = now.map(Arc::new);
    // An appended file holds the version before and, in what is written, that version again.
    let body: Option<Arc<str>> =
        content
            .filter(|_| write)
            .map(|content| match (&now, input.get("append")) {
                (Some(now), Some(Value::Bool(true))) => format!("{}{content}", now.content).into(),
                _ => content.into(),
            });
    // The change as it would be recorded: its size and what it takes count with the earlier ones.
    let this = FileChange {
        before: now.clone(),
        body,
        written_at: Arc::default(),
    };
    let probe = way_back(vfs, &path, now, this, names);
    room.fits_of(probe.size, &probe)
}
