//! One call to a model: text, streamed text, a JSON object of a schema (`llm/generate.ts`).

use crate::error::{Error, Result};
use crate::llm::model::{
    CallOptions, FinishReason, JsonResponseFormat, LanguageModel, ModelMessage, ModelResponse,
    StreamPart,
};
use crate::loop_types::Usage;
use crate::tools::schema::validate_json_schema;
use futures::StreamExt;
use serde_json::{Map, Value};
use std::future::Future;
use tokio_util::sync::CancellationToken;

/// What every primitive takes.
#[derive(Debug, Clone, Default)]
pub struct GenerateOptions {
    pub system: Option<String>,
    pub cache_system: bool,
    /// The user's message. Ignored when `messages` is given.
    pub prompt: Option<String>,
    pub messages: Option<Vec<ModelMessage>>,
    pub max_output_tokens: Option<u32>,
    pub temperature: Option<f64>,
    pub reasoning: Option<String>,
    pub provider_options: Map<String, Value>,
    pub cancel: CancellationToken,
    /// A time limit for the whole call, in ms.
    pub timeout_ms: Option<u64>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct GenerateResult {
    pub text: String,
    pub reasoning: String,
    pub usage: Usage,
    pub finish_reason: FinishReason,
}

/// `fut`, ended early by a stop (`Error::Aborted`) or by the time limit (`Error::Timeout`).
pub async fn guarded<T>(
    cancel: &CancellationToken,
    timeout_ms: Option<u64>,
    fut: impl Future<Output = Result<T>>,
) -> Result<T> {
    let limit = async {
        match timeout_ms.filter(|ms| *ms > 0) {
            Some(ms) => {
                tokio::time::sleep(std::time::Duration::from_millis(ms)).await;
                ms
            }
            None => futures::future::pending().await,
        }
    };
    tokio::select! {
        biased;
        _ = cancel.cancelled() => Err(Error::aborted()),
        out = fut => out,
        ms = limit => Err(Error::Timeout(format!("The operation timed out after {ms} ms"))),
    }
}

fn call_options(o: &GenerateOptions) -> CallOptions {
    CallOptions {
        system: o.system.clone(),
        cache_system: o.cache_system,
        messages: o
            .messages
            .clone()
            .unwrap_or_else(|| vec![ModelMessage::user(o.prompt.clone().unwrap_or_default())]),
        max_output_tokens: o.max_output_tokens,
        temperature: o.temperature,
        reasoning: o.reasoning.clone(),
        provider_options: o.provider_options.clone(),
        cancel: o.cancel.clone(),
        ..Default::default()
    }
}

fn result_of(r: ModelResponse) -> GenerateResult {
    GenerateResult {
        text: r.text,
        reasoning: r.reasoning,
        usage: r.usage,
        finish_reason: r.finish_reason,
    }
}

/// One reply, whole.
pub async fn generate_text(
    model: &dyn LanguageModel,
    options: &GenerateOptions,
) -> Result<GenerateResult> {
    let call = model.do_generate(call_options(options));
    guarded(&options.cancel, options.timeout_ms, call)
        .await
        .map(result_of)
}

/// One reply, streamed: `on_part` gets every text and reasoning delta as it arrives.
pub async fn stream_text(
    model: &dyn LanguageModel,
    options: &GenerateOptions,
    on_part: &mut (dyn FnMut(&StreamPart) + Send),
) -> Result<GenerateResult> {
    let run = async {
        let mut stream = model.do_stream(call_options(options)).await?;
        let mut out = ModelResponse::default();
        while let Some(part) = stream.next().await {
            let part = part?;
            on_part(&part);
            out.push(part);
        }
        Ok(result_of(out))
    };
    guarded(&options.cancel, options.timeout_ms, run).await
}

#[derive(Debug, Clone, PartialEq)]
pub struct StructuredResult {
    pub object: Value,
    pub usage: Usage,
    pub finish_reason: FinishReason,
}

/// A JSON object of `schema`, through the provider's structured output. Fails with
/// [`Error::NoObjectGenerated`] when the reply is empty, is not JSON or does not fit the schema.
pub async fn generate_structured(
    model: &dyn LanguageModel,
    options: &GenerateOptions,
    schema: &Value,
    name: &str,
) -> Result<StructuredResult> {
    let mut call = call_options(options);
    call.response_format = Some(JsonResponseFormat {
        schema: schema.clone(),
        name: name.to_string(),
        description: None,
    });
    let r = guarded(&options.cancel, options.timeout_ms, model.do_generate(call)).await?;
    let fail = |what: &str| Error::NoObjectGenerated {
        message: format!("No object generated: {what}"),
        usage: Box::new(r.usage),
        finish_reason: Some(r.finish_reason.as_str().to_string()),
    };
    if r.text.trim().is_empty() {
        return Err(fail("the model did not return a response."));
    }
    let Ok(object) = serde_json::from_str::<Value>(&r.text) else {
        return Err(fail("could not parse the response."));
    };
    if let Some(problem) = validate_json_schema(schema, &object, "") {
        return Err(fail(&format!("response did not match schema. ({problem})")));
    }
    Ok(StructuredResult {
        object,
        usage: r.usage,
        finish_reason: r.finish_reason,
    })
}
