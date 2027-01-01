//! The way back of a change of a workspace file (the browser core's `files/undo.ts`;
//! [`crate::undo`] says what the rules are): the file as it was is read before the change, under
//! the path's turn, and put back only while the file is still what the change left - its text and
//! the time it was written, so another task that wrote the same words keeps its work.

use crate::error::Result;
use crate::files::vfs::{VirtualFile, VirtualFileSystem, normalize_path};
use crate::undo::{TaskUndoKind, ToolUndo, UndoOutcome, UndoRoom, UndoableChange};
use crate::util::len16;
use serde_json::Value;
use std::future::Future;
use std::sync::{Arc, Mutex};

fn same_file(a: &VirtualFile, b: &VirtualFile) -> bool {
    a.content == b.content && a.encoding == b.encoding && a.mime_type == b.mime_type
}

/// Put a version back. It is written with a new time: the file system remembers the times it had,
/// so that an earlier change of the task still knows it for its own.
async fn restore(vfs: &VirtualFileSystem, path: &str, file: &VirtualFile) -> Result<()> {
    vfs.write(
        path,
        file.content.as_str(),
        Some(&file.mime_type),
        Some(&file.encoding),
    )
    .await?;
    if let Ok(Some(now)) = vfs.read(path).await {
        vfs.note_put_back(&now, file.updated_at);
    }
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

/// Make one change of a file, telling `undo` of it first. Call it inside the path's turn
/// ([`VirtualFileSystem::turn`]). `body`: the text the file will hold; `None` for a deletion.
/// `told`: what the question about this very change said, where it had one.
pub(crate) async fn change_file<T>(
    vfs: &Arc<VirtualFileSystem>,
    path: &str,
    body: Option<&str>,
    undo: Option<&ToolUndo>,
    told: Option<bool>,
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
        Ok(before) => before,
        Err(_) => {
            undo.record_told(UndoableChange::lost(TaskUndoKind::File, path), told)?;
            return change.await;
        }
    };
    if before.is_none() && body.is_none() {
        return change.await;
    }
    let size = before.as_ref().map_or(0, |f| len16(&f.content)) + body.map_or(0, len16);
    // When the change wrote it. Unknown (the write failed, or was not seen): never taken for ours.
    let written_at: Arc<Mutex<Option<u64>>> = Arc::default();
    let way_back = {
        let (vfs, path) = (vfs.clone(), path.clone());
        let (before, body) = (before.map(Arc::new), body.map(Arc::<str>::from));
        let written_at = written_at.clone();
        move || {
            let (vfs, path) = (vfs.clone(), path.clone());
            let (before, body) = (before.clone(), body.clone());
            let written_at = written_at.clone();
            async move {
                let _turn = vfs.turn(&path).await;
                let at = *written_at.lock().unwrap();
                back(&vfs, &path, before.as_deref(), body.as_deref(), at).await
            }
        }
    };
    undo.record_told(
        UndoableChange::new(TaskUndoKind::File, path.clone(), size, way_back),
        told,
    )?;
    let out = change.await;
    if out.is_ok()
        && let Some(body) = body
        && let Ok(Some(now)) = vfs.read(&path).await
        && now.text() == body
    {
        *written_at.lock().unwrap() = Some(now.updated_at);
    }
    out
}

/// Can this write (`write`) or deletion be undone, as the file is now?
pub(crate) async fn can_undo_file(
    vfs: &VirtualFileSystem,
    input: &Value,
    room: &UndoRoom,
    write: bool,
) -> bool {
    let Some(path) = input.get("path").and_then(Value::as_str) else {
        return false;
    };
    let Ok(file) = vfs.read(path).await else {
        return false;
    };
    let before = file.map_or(0, |f| len16(&f.content));
    if !write {
        return room.fits(before);
    }
    let Some(content) = input.get("content").and_then(Value::as_str) else {
        return false;
    };
    // An appended file holds the version before and, in what is written, that version again.
    let again = match input.get("append") {
        Some(Value::Bool(true)) => before,
        _ => 0,
    };
    room.fits(before + len16(content) + again)
}
