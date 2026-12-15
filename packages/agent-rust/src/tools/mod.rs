//! Tools: the shape (`tool`), the JSON Schema subset checker (`schema`), the consent gate
//! (`approval`), the per-run wrapper (`wrap`), `ask_user`, `find_tools` and the tool mode.

pub mod approval;
pub mod ask_user;
pub mod mode;
pub mod safe_fetch;
pub mod schema;
pub mod search;
pub mod tool;
pub mod wait_clock;
pub mod web_fetch;
pub mod web_search;
pub mod wrap;
