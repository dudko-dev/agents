//! One call to a model: text, streamed text, a JSON object of a schema (`llm/generate.ts`).

use crate::error::{Error, Result};
use crate::llm::model::{
    CallOptions, FinishReason, JsonResponseFormat, LanguageModel, ModelMessage, ModelResponse,
    StreamPart,
};
use crate::loop_types::Usage;
use crate::providers::http_util::retry_delay;
use crate::tools::schema::validate_json_schema;
use futures::StreamExt;
use serde_json::{Map, Value};
use std::future::Future;
use std::time::Duration;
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

/// The wait before a reply whose stream failed with `err` is asked for again, `retries` asks
/// after the first. `None`: it is not - the failure would not pass, the model's retries are
/// spent, or the model has none.
pub(crate) fn stream_retry_wait(
    model: &dyn LanguageModel,
    err: &Error,
    retries: u32,
) -> Option<Duration> {
    let policy = model.stream_retry()?;
    (err.is_retryable() && retries < policy.max_retries)
        .then(|| retry_delay(None, retries, policy.base_ms))
}

/// One reply, streamed: `on_part` gets every text and reasoning delta as it arrives. A stream
/// that fails before the first delta is asked for again ([`LanguageModel::stream_retry`]); one
/// that fails later is an error, since what `on_part` was given cannot be taken back.
pub async fn stream_text(
    model: &dyn LanguageModel,
    options: &GenerateOptions,
    on_part: &mut (dyn FnMut(&StreamPart) + Send),
) -> Result<GenerateResult> {
    stream_retrying(model, options, &mut |event| match event {
        Streaming::Part(part) => {
            on_part(part);
            matches!(part, StreamPart::TextDelta(d) | StreamPart::ReasoningDelta(d) if !d.is_empty())
        }
        Streaming::Retry(..) => false,
    })
    .await
}

/// What [`stream_retrying`] tells its caller.
pub(crate) enum Streaming<'a> {
    Part(&'a StreamPart),
    /// The stream failed with nothing shown and the reply is asked for again (the retry's
    /// number, the failure): what the parts so far built up is to be dropped.
    Retry(u32, &'a Error),
}

/// [`stream_text`] for a caller that shows only some of what arrives: `on` answers whether it
/// showed the part to anyone, and until it did, a failed stream is asked for again.
pub(crate) async fn stream_retrying(
    model: &dyn LanguageModel,
    options: &GenerateOptions,
    on: &mut (dyn FnMut(Streaming<'_>) -> bool + Send),
) -> Result<GenerateResult> {
    let run = async {
        let mut retries = 0;
        loop {
            let mut stream = model.do_stream(call_options(options)).await?;
            let mut out = ModelResponse::default();
            let (mut shown, mut broke) = (false, None);
            while let Some(part) = stream.next().await {
                match part {
                    Ok(part) => {
                        shown |= on(Streaming::Part(&part));
                        out.push(part);
                    }
                    Err(err) => {
                        broke = Some(err);
                        break;
                    }
                }
            }
            drop(stream);
            let Some(err) = broke else {
                return Ok(result_of(out));
            };
            let Some(wait) = stream_retry_wait(model, &err, retries).filter(|_| !shown) else {
                return Err(err);
            };
            retries += 1;
            on(Streaming::Retry(retries, &err));
            // A stop ends the wait with the rest of the call (`guarded`).
            tokio::time::sleep(wait).await;
        }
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
    generate_structured_seen(model, options, schema, name)
        .await
        .0
}

/// [`generate_structured`], and whether the reply shows the model reasoned: reasoning text came
/// back, or nothing was written. A server may report no reasoning tokens for either.
pub(crate) async fn generate_structured_seen(
    model: &dyn LanguageModel,
    options: &GenerateOptions,
    schema: &Value,
    name: &str,
) -> (Result<StructuredResult>, bool) {
    let mut call = call_options(options);
    call.response_format = Some(JsonResponseFormat {
        schema: schema.clone(),
        name: name.to_string(),
        description: None,
    });
    match guarded(&options.cancel, options.timeout_ms, model.do_generate(call)).await {
        Ok(r) => {
            let reasoned = !r.reasoning.is_empty() || r.text.trim().is_empty();
            (object_of(r, schema), reasoned)
        }
        Err(err) => (Err(err), false),
    }
}

/// The reply's object, checked against `schema`.
fn object_of(r: ModelResponse, schema: &Value) -> Result<StructuredResult> {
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
