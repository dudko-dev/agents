//! The workspace: a virtual file system ([`vfs`]) and the file tools over it ([`tools`]) - the
//! Dart port's `files/` (the browser core's `files/`). A host mounts the tools in
//! `AgentConfig.tools`; with `config.sandbox` the guest of `run_js` is bound to the same files
//! (`import` / `require` of workspace modules, `fs.readFile` / `fs.writeFile` / `fs.readdir`),
//! each operation under the consent gate of the file tool that grants it.

pub mod tools;
pub(crate) mod undo;
pub mod vfs;

pub use tools::{FileToolBinding, FileToolsOptions, create_file_tools, file_tool_binding_of};
pub use vfs::{
    MemoryVfsStore, VfsContent, VfsStore, VirtualFile, VirtualFileInfo, VirtualFileSystem,
    compare_paths, is_text_mime, mime_from_path, normalize_path,
};
