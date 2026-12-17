//! The workspace (`dudko_agent::files`): the virtual file system and the file tools over it, as
//! the browser core (through the Dart port) has them.

use dudko_agent::files::{
    FileToolsOptions, VirtualFileSystem, create_file_tools, file_tool_binding_of, mime_from_path,
    normalize_path,
};
use dudko_agent::{ToolCallContext, ToolSet};
use serde_json::{Value, json};
use std::sync::Arc;

async fn call(tools: &ToolSet, name: &str, input: Value) -> dudko_agent::Result<Value> {
    (tools[name].execute)(input, ToolCallContext::outside_run()).await
}

#[test]
fn paths_are_normalized_and_never_leave_the_root() {
    assert_eq!(normalize_path("a/./b//c.txt").unwrap(), "/a/b/c.txt");
    assert_eq!(normalize_path("\\a\\..\\b.md").unwrap(), "/b.md");
    assert_eq!(
        normalize_path("/a/../../etc").unwrap_err(),
        "path \"/a/../../etc\" escapes the root"
    );
    assert_eq!(normalize_path("/").unwrap_err(), "a file path is required");
    assert_eq!(mime_from_path("/x/report.MD"), "text/markdown");
    assert_eq!(mime_from_path("/x/data.json"), "application/json");
}

#[tokio::test]
async fn the_file_system_writes_reads_lists_and_deletes() {
    let vfs = VirtualFileSystem::new().with_max_file_bytes(10);
    let info = vfs.write("b/two.txt", "two", None, None).await.unwrap();
    assert_eq!(
        (info.path.as_str(), info.mime_type.as_str(), info.size),
        ("/b/two.txt", "text/plain", 3)
    );
    vfs.write("/a.txt", "one", None, None).await.unwrap();
    let all: Vec<String> = vfs
        .list("/")
        .await
        .unwrap()
        .into_iter()
        .map(|f| f.path)
        .collect();
    assert_eq!(all, ["/a.txt", "/b/two.txt"]);
    let under: Vec<String> = vfs
        .list("/b")
        .await
        .unwrap()
        .into_iter()
        .map(|f| f.path)
        .collect();
    assert_eq!(under, ["/b/two.txt"]);
    assert_eq!(vfs.read("/a.txt").await.unwrap().unwrap().content, "one");
    let too_big = vfs
        .write("/big.txt", "x".repeat(11), None, None)
        .await
        .unwrap_err()
        .to_string();
    assert_eq!(too_big, "\"/big.txt\" is 11 bytes; the limit is 10");
    assert!(vfs.delete("/a.txt").await.unwrap());
    assert!(!vfs.delete("/a.txt").await.unwrap());
    assert!(vfs.read("/a.txt").await.unwrap().is_none());
    assert!(vfs.write("../x.txt", "x", None, None).await.is_err());
}

#[tokio::test]
async fn the_tools_read_write_append_and_delete() {
    let vfs = Arc::new(VirtualFileSystem::new());
    let tools = create_file_tools(vfs.clone(), &FileToolsOptions::default());
    let names: Vec<&String> = tools.keys().collect();
    assert_eq!(names, ["fs_list", "fs_read", "fs_write", "fs_delete"]);
    assert!(tools["fs_list"].read_only && tools["fs_read"].read_only);
    assert!(!tools["fs_write"].read_only && !tools["fs_delete"].read_only);
    for (name, op) in [
        ("fs_list", "list"),
        ("fs_read", "read"),
        ("fs_write", "write"),
        ("fs_delete", "delete"),
    ] {
        let binding = file_tool_binding_of(&tools[name]).unwrap();
        assert_eq!(binding.op, op);
        assert!(Arc::ptr_eq(&binding.vfs, &vfs));
    }
    assert_eq!(
        call(
            &tools,
            "fs_write",
            json!({"path": "/n.md", "content": "a\nb"})
        )
        .await
        .unwrap(),
        json!({"written": "/n.md", "size": 3})
    );
    call(
        &tools,
        "fs_write",
        json!({"path": "/n.md", "content": "\nc", "append": true}),
    )
    .await
    .unwrap();
    assert_eq!(
        call(&tools, "fs_read", json!({"path": "/n.md"}))
            .await
            .unwrap(),
        json!("a\nb\nc")
    );
    assert_eq!(
        call(
            &tools,
            "fs_read",
            json!({"path": "/n.md", "startLine": 2, "endLine": 3})
        )
        .await
        .unwrap(),
        json!("[/n.md, lines 2-3 of 3]\nb\nc")
    );
    assert_eq!(
        call(&tools, "fs_list", json!({})).await.unwrap(),
        json!([{"path": "/n.md", "mimeType": "text/markdown", "size": 5}])
    );
    let missing = call(&tools, "fs_read", json!({"path": "/x.md"}))
        .await
        .unwrap_err()
        .to_string();
    assert_eq!(missing, "no file \"/x.md\"; files: /n.md");
    assert_eq!(
        call(&tools, "fs_delete", json!({"path": "/n.md"}))
            .await
            .unwrap(),
        json!({"deleted": true})
    );
    let read_only = create_file_tools(
        vfs,
        &FileToolsOptions {
            read_only: true,
            prefix: "ws_".into(),
            ..Default::default()
        },
    );
    let names: Vec<&String> = read_only.keys().collect();
    assert_eq!(names, ["ws_list", "ws_read"]);
}
