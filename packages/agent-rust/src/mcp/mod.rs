//! MCP over HTTP (the cores' `mcp/`): remote servers as the agent's tools. Hand-written, no
//! SDK: the wire of both protocol revisions and the deprecated HTTP+SSE transport
//! (`transport`), the reconnection of a dropped HTTP+SSE stream (`sse_reconnect`), the
//! 2026-07-28 listen stream (`listen`), OAuth 2.1 (`oauth`) and enterprise-managed
//! authorization (`enterprise`), elicitation (`elicitation`: a server's questions to the user,
//! answered by the host), the Skills extension (`skills`, `frontmatter`) and the
//! connector that mounts the tools (`connect`).

pub mod connect;
pub mod elicitation;
pub mod enterprise;
pub mod enterprise_key;
pub mod frontmatter;
pub mod listen;
pub mod oauth;
pub mod oauth_file;
pub mod sampling;
pub mod shared;
pub mod skill_directory;
pub mod skills;
pub mod sse_reconnect;
pub mod stdio;
pub mod transport;

pub use connect::*;
pub use elicitation::*;
pub use enterprise::*;
pub use enterprise_key::*;
pub use listen::*;
pub use oauth::*;
pub use oauth_file::*;
pub use sampling::*;
pub use shared::*;
pub use skill_directory::*;
pub use skills::*;
pub use sse_reconnect::*;
pub use stdio::{
    MCP_STDIO_CLOSE_GRACE_MS, MCP_STDIO_INHERITED_ENV, MCP_STDIO_MAX_MESSAGE_BYTES,
    MCP_STDIO_PROBE_TIMEOUT_MS, MCP_STDIO_STDERR_LINE_MAX_BYTES, MCP_STDIO_STDERR_MAX_LINES,
    McpStdioCommand, McpStdioStderr, mcp_stdio_environment,
};
pub use transport::*;
