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
pub mod frontmatter;
pub mod listen;
pub mod oauth;
pub mod shared;
pub mod skills;
pub mod sse_reconnect;
pub mod transport;

pub use connect::*;
pub use elicitation::*;
pub use enterprise::*;
pub use listen::*;
pub use oauth::*;
pub use shared::*;
pub use skills::*;
pub use sse_reconnect::*;
pub use transport::*;
