//! The low-level primitives over a model: text, streamed text, structured output and the tool
//! loop (native function calling and the prompted fallback).

pub mod context_editing;
pub mod generate;
pub mod model;
pub mod tool_loop;
