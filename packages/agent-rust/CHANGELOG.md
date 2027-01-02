# Changelog

## Unreleased

- **Undoing what a task did** (off by default), as in the browser and Node cores: an `UndoDesk`
  (`create_undo_desk`) keeps a journal per task, `RunOptions.undo` gives a run one, and
  `desk.undo(id, plan, denies)` stops the task and puts back what it changed - workspace files (`fs_write`,
  `fs_delete`, what `run_js` writes), lessons (`save_skill`, `forget_skill`) and the changes of
  your own tools marked `with_undo` - leaving what was changed since and reporting the rest as one
  that cannot be undone. A consent request says `undoable: true` for a call that can be undone.
  A change that was not made is not undone and one that may not have been made is never acted on;
  writes of one file with nothing between them go back as one; what your rules refuse
  (`UndoDenies`) is kept back with the earlier changes of its thing. An undo waits at most
  `wait_ms` for any one thing, holds up no other change while it waits, and puts the rest back. Kept in memory only; without
  a journal nothing is kept and what a model is sent is unchanged (README, "Undoing what a task
  did").
- `SkillStore::removes_only_what_it_saved` (default `false`, `true` for `MemorySkillStore`): a new
  or forgotten lesson is undoable only in a store that says so.
- **Breaking**, so the release that carries this is a minor: for code that builds or matches these
  public types field by field, `RunOptions` gains `undo`, `ToolApprovalRequest` gains `undoable`,
  `AgentEvent::ToolApprovalRequested` gains `undoable`, and `JournalApproval` gains `undoable`.
- Task undo: a run with no journal is not held behind a task's change of a file or a lesson that is
  only waiting for its turn: it goes first. A task's change and a way back take their turns in the
  order they ask, each as soon as the file or lesson is let go. What an undo put back is known by
  what it holds too. A way back whose runtime was dropped is `busy` for the undo that was waiting,
  and the next one starts it anew.

## 0.7.0

_2026-12-31_

- Compaction works with a model that thinks, as in the browser core. The summary call had a small
  output cap that the reasoning counts against (OpenAI, Gemini), so the summary came back empty,
  the conversation was left as it was with nothing said, and the same paid call was made again
  before every step and every run. The call now asks for no thinking where the provider takes
  that, a model that reasons gets no default cap, and an empty or failed summary is asked for once
  more. Without a summary what the run sends is shortened without a model, the text says so and
  `context.compacted` carries `fallback: true`; the stored conversation stays whole and the next
  run tries the summary again. A run asks a failing summary model once.
- Compaction leaves room for the answer. The automatic threshold counted the prompt alone, so a
  long answer or deep thinking could overflow a small window it called fine. The threshold is now
  lower where the next answer (the stages' output cap, plus thinking when on) would not fit,
  keeping at most half the window, and is acted on only where folding can get under it; an
  explicit `threshold_tokens` is unchanged. `Agent::compaction_threshold_tokens` and
  `compaction_threshold_tokens` give the number.
- For code that builds or matches these public types field by field:
  `AgentEvent::ContextCompacted` gains `fallback`, and `memory::compress::CompressOptions` gains
  `default_max_tokens`, `thinking_max_tokens`, `reasons`, `on_reasoned`, `skip_model`,
  `on_summary_failed` and `on_fallback`.
- A thinking level is sent to DeepSeek and to an OpenAI-compatible server of your own as the other
  cores send it. DeepSeek (`deepseek`) was sent levels it does not have (`medium`, `xhigh`); it now
  gets `thinking` on with an effort of `low`, `high` or `max`, or `thinking` off for `none`.
  `none` reaches an `openai-compatible` endpoint as `reasoning_effort: "none"` (it was left out),
  so one that honours it stops thinking. New: `providers::reasoning::resolve_deepseek_reasoning`.
- **A site off the allow list can be put to the person** (`EgressPolicy.ask`, off by default):
  `ToolApprovalRequest.site` and `tool.approval-requested` carry `{ host, url }`; a yes is for that
  call and address, "Always" for that host for the agent's life (`on_allow_host` is told), a no is
  kept for the run. A redirect to another host off the list is asked about the same way; private,
  internal and otherwise refused addresses are never asked about (README, "Asking about a site, and
  a site's own headers").
- **A site's own headers** (`EgressPolicy.site_headers`, off by default): headers that `web_fetch`
  adds to its requests to one exact host over https and the model never sees. An echoed value is
  masked and no redirect is followed; `write: true` permits POST, PUT, PATCH and DELETE to that
  host, asked as a write (`ToolApprovalRequest.site_write`, header names only). A write that a
  lent `web_fetch` makes for a subagent is put to the calling run's approval too. Where `web_fetch`
  can write to no site, a call with another method or a body is refused with nothing sent and
  nobody asked, with or without `site_headers`.
- For code that builds or matches these public types field by field: `EgressPolicy` gains
  `site_headers`, `ask` and `on_allow_host`, `ResolvedEgressPolicy` gains `ask` and private fields
  (it cannot be built outside the crate), `ToolApprovalRequest` and
  `AgentEvent::ToolApprovalRequested` gain `site` and `site_write` (boxed in the event), and
  `EgressErrorCode` gains `BadRequest`, `SiteHeaders` and `Network`.
- A message can reach the graph's nodes at work: `OrchestratorConfig.steer_nodes: Some(true)` (off
  by default) lets the running nodes of the Orchestrator mode read `RunControl::send` at their next
  tool-calling round, not only at the end of the wave. A node is told to change only its own task
  and start no new work; the graph editor is told which nodes read it and which tools that change
  something they called since. That is an instruction, not a guarantee: a small model may still act
  on the message in several nodes. With a call journal, what a node was told is on record
  (`JournalModelEntry::told`, a new optional field): a resume tells it the same at the same round
  and repeats no write. The text of the message is in the journal, once for each node that read
  it. In the gateway a restart or a failed turn can still run a read message again as a turn of its
  own (README, "Steered messages and `steer_nodes`").
- Change to events: `step.tool-call` / `step.tool-result` carry `call_id` (`callId` on the wire),
  the id the tool was called with (`None` in the prompted tool mode). A host that compares or
  stores these events whole sees one more field. `ToolLoopObserver` gains `tool_call_id`, which
  does nothing by default.
- For code that builds or matches these public types field by field: `OrchestratorConfig` gains
  `steer_nodes`, `AgentEvent::StepToolCall` and `AgentEvent::StepToolResult` gain `call_id`,
  `ExecutorPromptContext`, `ReplannerPromptContext`, `SynthesizerPromptContext` and
  `llm::tool_loop::ToolLoopOptions` gain `updates_shared`, `prompts::render_user_messages` takes a
  second argument (`shared`), and `QueuedMessage` can no longer be built outside the crate.
- A message sent to a graph's run is no longer lost with the graph editor's call. In the
  Orchestrator mode it was marked delivered, and the wave over, before the editor was asked: a stop
  during that call or its approval, a call that failed, or a node of the wave that parked the run
  lost it. Now the message stays queued until the editor decided; the decision and the snapshot come
  first, then `message.delivered`. A stop before that leaves it `undelivered`, a failed call asks
  again at the next wave (after two failures in a row a message alone does not make the editor
  asked), and a checkpoint of the running graph keeps the messages still waiting
  (`orchestrator.queued`), so that a run resumed after a crash queues them again. Those are in the checkpoint's
  `user_updates` too, at its end (`reconciled: false`, one for each entry of `queued`): with
  `queued` present, `user_updates` is no longer only what was delivered. With `Message` out
  of `revise_on`, or no edits left, its `at` is `final`, not `step`. `steer_nodes: Some(true)` takes
  messages as before.
- A graph's node that parks the run (a deferred result, a question or an approval answered from
  outside) is no longer recorded as a visit that failed: after the resume its model goes on with
  the answer. A host's in-process subagent as a node's worker can park too. A snapshot parked by
  the previous version has that failed visit on record: its answer is dropped on the resume, as
  before.
- Gateway: after a restart, a takeover by another gateway or a failed attempt, the snapshot of the
  turn's run says which steered messages it took. One it has is not run again as a turn of its own,
  as every message was before; one told in a model call that no snapshot followed is run again,
  never lost (README, "Steered messages and `steer_nodes`").
- A stop no longer waits for a snapshot write of the graph that does not end: it gives the write a
  second, then the closing record is written. `RunPersistence` says what that asks of a store: the
  last snapshot it was handed stays. The gateway's file store numbers the writes of a file, so that
  one given up on never replaces a newer one.
- With a call journal, a resumed graph finds the graph editor's recorded answer after the first one
  instead of asking again.
- "no edits left" is logged once per run, not at every wave.
- A name or path in the record of a turn (`[done: ...]`) loses every invisible character, the
  variation selectors and tags outside the BMP too.
- `WhenThinking::Ceiling` asks for at most half the context window, as the Node package does, so
  that a server with a small window does not refuse the request.

## 0.6.0

_2026-12-28_

- A thinking model on a server with a small limit of its own gets room to answer. Some
  OpenAI-compatible servers answer 256 tokens when asked for no limit and return the reasoning as
  text, with no count of reasoning tokens.
  - A call counts as reasoning when reasoning tokens were reported, reasoning text came back or
    the answer came back empty, so a call the default cap cut off is made again on such servers
    too. A stage seen to reason has no default cap from then on, whether that call was cut off
    or not (before, only a cut-off call marked its stage).
  - `limits.when_thinking: WhenThinking::Ceiling` sends a stage that thinks that stage's largest
    default cap instead of no limit (`Provider`, the default); the cut-off notice names it.
    Helpers and the nodes of a graph keep the setting.
  - A step the default cap cut off before it wrote a word or called a tool is made once more (a
    resume makes it again too). When every step of a run was cut off with nothing said, the run
    fails with the cap notice instead of answering "Step produced no output".
  - The note the agent adds to a cut-off or timed-out step for its model is no longer quoted in
    an answer made of the steps' own words.
- For code that builds these public structs field by field: `TokenLimits` gains
  `when_thinking`, `config::OutputCap` gains `thinking`, `llm::tool_loop::ToolLoopResult` gains
  `reasoned`.

## 0.5.1

_2026-12-27_

- A refused model call is the run's error, not its answer. When every step of a run ended in its
  model's error and called no tool, the run ends with that error (an `error` event of phase `run`,
  no `final` event) instead of answering with the error quoted as if the assistant had said it.
  When the answering stage writes an answer of its own, that answer stands.

## 0.5.0

_2026-12-25_

- Storage: a merged chat's total (`messages.saveChat` of a chat another window saved meanwhile)
  lacked the media and decision calls of the turns merged in (`mediaCalls`, `imagesGenerated`,
  `speechCharacters`, `transcriptionSeconds`, `decisionCalls`): only the token counts were added
  up. Every number a usage holds is summed now.
- Storage: a chat title made from a message has no control characters (escape codes of pasted
  terminal output, stray bytes of a PDF's text).
- MCP OAuth: stored tokens and the registered client name the authorization server that issued
  them (`issuer`, as the MCP SDK stamps it) and are used with that server only; after a discovery
  that names another one they are read as absent. Records saved before this are bound to the
  authorization server of the discovery stored with them - nobody has to sign in again for the
  change itself. Authorization server metadata must now name the issuer it was read for (RFC 8414
  section 3.3): metadata with no `issuer`, or another one, is refused. For an issuer with a path,
  the root well-known document is taken only when it names that issuer.
- MCP OAuth, parallel calls with an expired token: renewals of one store and server take turns
  in the process, as in the Node and Dart cores, and the tokens are read again inside the turn -
  a call whose token was replaced meanwhile uses the new one. A refused refresh token removes
  stored tokens only while they still hold it; a token request finishes when the call that started
  it is cancelled; a turn is given up after 30 s (that call fails, the request goes on and its
  answer is stored); none is held while a person signs in; `reset` waits for the turn.
- MCP, enterprise-managed authorization: parallel refusals of one token ask for one grant, and the
  redaction of the grant in flight is kept per call.
- MCP OAuth, `FileOAuthStorage`: writes through two stores of one file could drop one of them,
  and a file that could not be read, or was not JSON, was taken as empty, so the next write
  replaced it and its tokens. Stores of one file now take turns in the process, as in the Node
  core; such a file fails the call and is left as it is (a missing or blank file, and JSON that
  is not an object, still read as empty).
- `McpTransportAuth` gains `unauthorized_after(sent, challenge)` and `McpOAuthStorage` gains
  `location()`, both with defaults. `FileOAuthStorage` answers `location()` with its path, so two
  of them on one file take turns.
- MCP over stdio: a message is written whole by a task that owns the server's stdin, so a call
  given up midway leaves no half line in the pipe.
- A run whose future is dropped stops renewing its run lease and gives it up.
- The model providers' default HTTP client follows no redirect (a request carries the API key):
  a 3xx is an error that names where it pointed. A `HttpSettings::client` of your own keeps its
  own redirect policy.
- A subagent in a worker sends with its config's `http.client` instead of a new default one, on
  the calling run's runtime.
- Amazon Bedrock: when fetching new AWS credentials ahead of the expiry fails, the held ones are
  used until they expire.
- Fixed, the gateway on a shared store: a session whose take-over failed half-way (a read of the
  database that failed, a request that went away) stayed held and unserved until a restart. The
  lease is given up, and the take runs to its end.
- Fixed: an open event stream of a session that left this process's memory stayed open and
  silent. It closes, and the client connects again with its cursor.
- Fixed: one failed write to the store made `/readyz` answer 503 until a restart, and the write
  was lost. It is kept, with the session's later writes behind it, and tried again until the
  store takes it. `FileGatewayStore`: an event written after a line cut short no longer joins it.
- Changed: to make room, a gateway with a store no longer deletes a session from it. The session
  leaves memory and is read back on its next use. Sessions nobody streams leave first, the ended
  ones and then the longest idle; a streamed one only when there is no other (it was the first one
  made). New `GatewayStore::load_session` (a default implementation reads it from
  `load_sessions`; override it for a large store). A gateway opened on a store keeps
  `max_sessions` of its sessions in memory.
- One visitor holds at most a quarter of `sse_max_connections` (4 at least).
- On a shared Postgres store a notification names its session and wakes only the streams and the
  command loop it concerns, not every one in every process. Processes of the previous version
  can run beside it. New `SharedGatewayStore::session_changes` / `command_changes` (both default
  to `changes`).
- Fixed: a steered message could be queued twice when the turn ended as it arrived.
- Fixed: a subagent or pipeline started again after a second restart took a run id that was
  already used.
- Fixed: `GatewayStore::remove_session` of the file and Postgres stores left the conversations of
  the session's subagents and pipelines behind.
- Changed: `admit` is asked after the caller's own rate buckets (visitor, address, network) and
  before the buckets all visitors share, so a request it refuses uses up nothing of those. New
  `GatewayBuilder::admit_with_give_back` (`AdmitGiveBackHook`, `AdmissionGiveBack`) for a hook
  that counts: its count is given back when a shared bucket then refuses.
- **Breaking for a `VisitorAuth` written as a full literal:** it has a new public field,
  `allow_thinking`. A visitor's `thinking` is now ignored unless that is set (off by default); an
  operator's is always taken.

Speed of the storage backends; the ports answer as before.

- Postgres: a page of a list in the order of names (files, settings, records, search documents,
  chunks, vectors) reads its own rows only - it read and sorted the owner's every row, or the
  table's, each time. `open` / `migrate` adds a computed column and an index to eight tables of a
  schema made before, once, in one transaction that holds those tables while it rewrites them;
  `connect` refuses a schema not migrated yet. The schema's version stays 1, and an earlier release
  works on the migrated schema.
- Postgres: `list_files` no longer reads the contents of the files it lists.
- Postgres and SQLite: `patch_chat` reads the JSON and the blobs of the messages it puts, not of
  the whole chat, and nothing of the messages when the chat was saved since the patch's `since`.
- SQLite: saving, patching and deleting a chat read its messages' blob references once, not once
  for each message.
- Postgres: `get_blob` and `has_blob` ask S3 for a blob of one part with a `HEAD`, not a listing
  (`ByteStore::size`, a new method with a default).
- `S3ByteStore`: a request answered `429` is sent again, as one answered `5xx` is; a large body is
  hashed off the runtime's threads.
- Postgres: an operation fails when no connection of the pool is free within
  `PostgresOptions::connection_wait` (30 s; `Duration::MAX` waits as long as before). The field is
  new: a `PostgresOptions` written out field by field has to name it.
- Fixed: a step without executor tiers that failed after its tool calls had run forgot them.
  Its `StepResult.tool_calls` (and `applied` and the trace) now has them, a step cut off by its
  time limit included; its summary names the writes it made and those started with no result,
  whose outcome is unknown; and if the replanner revises the plan, the first step of the new one
  gets the result of an identical write from the record instead of running it again.
- Fixed: a reply stream that broke, or carried an error event after the 200, ended the step or
  the answer at once. The same round is now asked again within `max_retries`, before anything of
  it was handed on, and not for a 400-class error; a `retry` event says so.
- Fixed: a file made by a helper, a subagent or a graph node was removed when that inner run
  ended, before its caller could use it. They write into the directory of the run the host
  started, which alone removes it (a worker subagent still running after that run has ended
  removes what it made again).
- Fixed: `Agent::reconnect` with every configured server unreachable replaced the working tools
  with none and answered `Ok`. It now returns an error and keeps the old connections; with only
  some unreachable it warns with their names.
- Fixed: the `openai` provider sent a reasoning model `max_tokens`, which it refuses, and a
  temperature it does not take. It gets `max_completion_tokens`, and `temperature` only where the
  model takes one (the rules of `@ai-sdk/openai` 4.0.134). Other compatible endpoints are sent
  what they were.
- Fixed: a line or an event of a provider's stream that never ends was buffered without limit.
  Past 64 MiB (`MAX_SSE_EVENT_BYTES`) the reply is refused; `SseParser::refused` says so.

## 0.4.1

_2026-12-25_

- The first published version of the 0.4 line: 0.4.0 was tagged and not published (the checks
  before a publish had no pgvector to run the Postgres tests with). What 0.4.0 lists below is in
  this version; the crate's code is the same.

## 0.4.0

_2026-12-25, not published: see 0.4.1_

- `dudko_agent::storage`: the storage layer's ports of the shared storage contract - traits for
  chats, messages, session context, runs, files, blobs, records, settings, the search index and
  vectors (every operation per owner), `MemoryStorage`, and `storage::conformance`, which puts a
  backend through the contract's scenarios.
- Cargo feature `storage-sqlite` (off by default): `storage::sqlite::SqliteStorage`, the storage
  ports over one SQLite file (compiled in through `rusqlite`), with blobs as files beside it. The
  schema is the Dart SQLite store's, so one file opens in both.
- `storage::search`: search of files and past chats over the storage ports - the contract's words
  (`t1-basic`) and pieces, BM25F, fusion with a ranking by vectors - with the order of results the
  contract's fixtures hold (`StoredSearch`, `SearchIndex`).
- `storage::PortContextStore`: the agent's session context (`AgentConfig::memory`) on the storage
  ports, which can still read the conversations `FileGatewayStore` kept in files (`with_files`).
  Nothing changes unless you set it: `MemoryStore` and the gateway's stores are as they were.
- The cargo feature `storage-postgres`: `storage::postgres::PostgresStorage`, the storage ports in
  Postgres for many users in one database - row level security by owner on every table, a separate
  connection for what goes over all owners, the schema's own migrations, blobs' bytes in a
  directory (`FsByteStore`) or an S3 bucket (`S3ByteStore`), vectors in pgvector tables when the
  extension is there and as bytes when it is not.
- The gateway can keep its runs, call journal and session context in the storage ports
  (`GatewayBuilder::storage`, opt-in), each row under the visitor's or the operator's owner; what
  an installation already has stays readable and is not changed.
- Fixed, the gateway on a shared store: a session this process had to take over (its holder
  stopped or let it go) could run a turn twice - the message or the answer that brought it here
  started the turn, and the recovery of the take-over started it again, so an approved tool call
  ran twice.
- `serde_json` is built with `float_roundtrip`: a number is read back as exactly the double it was
  written from (it could differ in the last bit).
- `p521` 0.14 (`crypto-bigint` 0.7), for RUSTSEC-2026-0387: some constant-time operations of the
  `crypto-bigint` 0.5 that `p521` 0.13 brought can branch on secret values. Only a host that signs
  enterprise client assertions with a held P-521 key (ES512) uses that code; the public API is the
  same.
- `FileGatewayStore`: a gateway opened on the directory while the last one still wrote the run it interrupted could end that turn as failed (`cannot write ... .tmp: No such file or directory`) instead of going on with it. Each write has a temporary file of its own now.
- A worker subagent's last model call is always told to `shared_limits.after_model_call`: its end could be lost when the child finished right after it, so the calling run's limits counted less than was used. A hook that takes its time is no longer cut off when the child is done.

## 0.3.2

_2026-12-18_

- README: a picture of the package at work, links to the live demo, the apps and the docs pages on agent.dudko.dev.

## 0.3.1

_2026-12-18_

- Amazon Bedrock's own credential sources do what the AWS SDK does with a profile, without the
  AWS SDK: a role assumed through STS (`role_arn` with `source_profile` - chained, at most 8
  hops, a cycle refused - or `credential_source`; AssumeRole signed with SigV4 by the source's
  credentials; `role_session_name`, `duration_seconds`, `external_id`; the regional STS endpoint,
  `AWS_ENDPOINT_URL_STS`), a web identity (`web_identity_token_file`, and
  `AWS_WEB_IDENTITY_TOKEN_FILE` + `AWS_ROLE_ARN` in the default chain - `WebIdentityCredentials`;
  AssumeRoleWithWebIdentity unsigned, the token read at every call), an `sso_session`'s token
  refreshed through SSO OIDC when it is about to expire (the cache file's client and refresh
  token; the new token written back atomically; `AWS_ENDPOINT_URL_SSO_OIDC`), and a profile's
  `credential_process` (`providers::aws_process`: split into words and run without a shell, no
  stdin, a time limit with its process group killed, an output cap, the SDK's JSON). A role with
  `mfa_serial` is refused by name. Assumed credentials are cached until five minutes before they
  expire.
- `providerOptions.credentialProcess` (`CredentialProcessPolicy`; `with_credential_process` on
  `ProfileCredentials` and `CredentialChain`): on by default, as in the AWS SDK; `false` refuses
  a profile's program by name, and `{ "enabled", "allow", "deny", "timeoutMs" }` narrows it by
  patterns on the program (its resolved path or its name) and its exact argv - deny wins, a
  non-empty allow is exclusive.

- MCP skills in a graph's node (Orchestrator mode) or a helper the model started: a skill by URI
  is loaded from the RUN's servers (`SkillBook::for_helper` keeps its caller's sources), not only
  from the servers of the tools the node or helper was given - as a skill by name already was.
  Loading one mounts none of the server's tools; a server the run does not have, or a skill the
  person refused, stays refused.

## 0.3.0

_2026-12-17_

- Amazon Bedrock finds its own AWS credentials (`providers::aws_credentials`, no AWS SDK): a
  shared profile (`provider_options.profile` or `AWS_PROFILE`; its keys or IAM Identity Center
  through the AWS CLI's SSO token cache), `credentialProvider: "default"` for the AWS SDK's chain
  (the environment, the profile, a container's role, an EC2 instance's role through IMDSv2), and
  `BedrockAuth::Provider` for a host's own `AwsCredentialProvider`; credentials that expire are
  fetched again before they do (`CachedCredentials`). Each endpoint: no redirect, a size cap, a
  time limit, its status only in an error, the SSO and container tokens in a header only. A
  profile's `credential_process`, `role_arn` and `web_identity_token_file` are refused by name.
  `BedrockModel::request_headers` is async now (it may ask the provider).
- Amazon Bedrock reads documents and pictures by S3 location: an `s3://bucket/key` attachment
  (`attachments::is_s3_attachment`; a bucket and a key, no port, query or fragment) or a tool's
  file part goes as `s3Location`. An `s3://` attachment is refused before a token is spent
  unless every model that sees it is Bedrock's.

- Speech and transcription for xAI and an OpenAI-compatible server (`config.media`'s
  `speech_model` / `transcription_model`): xAI's own `/tts` (`XaiSpeechModel`: `voice_id` - `eve`
  by default -, `language` - `auto` -, the codec) and `/stt` (`XaiTranscriptionModel`, a form);
  a compatible server's OpenAI routes at its `base_url` (`/audio/speech`,
  `/audio/transcriptions`, named `openai-compatible.speech` / `.transcription`). The key in a
  header only, no redirect followed, an error by its status only.

- Workspace files and `run_js` bound to them, as the browser core has them (through the Dart
  port): `dudko_agent::files` - `VirtualFileSystem` (a `VfsStore`, `MemoryVfsStore`, paths that
  never leave the root, a size limit) and `create_file_tools` (`fs_list`, `fs_read`, `fs_write`,
  `fs_delete`; the events `file.written` / `file.deleted`; the turn's `[done: ...]` record names
  the paths written). With file tools mounted, the sandbox's guest imports or requires
  workspace modules by path and calls `fs.readFile` / `fs.writeFile` / `fs.readdir`, and
  `run_js` takes `entry`: each operation only when its file tool is mounted and under that
  tool's consent gate (`ToolRun::approve`), the cores' caps (64 modules, 2,000,000 characters
  of them, 1,000,000 a read or a write, 500 calls a run), the guest's wall clock and the hard
  stop paused while a call is served, the time inside the guest still counted.
  `SandboxConfig::files` (`Some(false)`: never bound), `create_sandbox_tool_with` /
  `create_sandbox_tools_with`, `sandbox::files`. A security boundary: a `guard_*` test per
  guard in `tests/sandbox_files.rs`, each mutation-checked.

- MCP sampling and roots: `AgentConfig.mcp_sampling` / `ConnectMcpOptions.sampling`
  (`McpSamplingOptions`) lets a server ask the agent's model to write something during a tool
  call (`sampling/createMessage`), every request approved by a person first (`on_request`:
  `Approve` / `Deny`; an error, the time limit or a stop is a denial and nothing reaches the
  model), checked before anyone is asked and rate-limited, the model given the server's messages
  alone with no tools; a server's `roots` (`McpRoot`, local `file:///` URIs) answer
  `roots/list`. Both revisions (a 2025 request, a 2026-07-28 `input_required` answered and the
  call sent again). Without them no capability is declared, as before. The Node core has the
  same (`mcpSampling`, `roots`).

- A model's own context window and a tier's, as the browser core has them:
  `LanguageModel::context_window_tokens` (`None` by default; the wrappers pass it on) lets a model
  that knows its window say it. The run's window is the stated one capped by the smallest window
  of the models in play, the executor tiers' included, with every size derived from it fitted
  (`context_window::fit_compaction_to_window`; a known window compacts by tokens), and each tier
  writes into its own window (`context_window::tier_window`): its executor calls' default output
  cap and the cap's notice are a share of that window.

- A subagent in a worker no longer runs out of time while the calling run waits for a person: the
  calling run tells the worker when its clock stops and runs again (the cores' `tool-wait`), and
  while a host tool the child called is in flight the child's clock follows it, so the child's
  step limit stands still as the cores' does (it ran on). `ToolRun::pause_clock`: a host tool that
  asks a person itself stops the run's clock for as long as it waits; `WaitClock::watch` /
  `is_paused` and `follow_clock` (the cores' `followClock`).

- The Orchestrator mode's skills, as the cores have them: a graph's node is given the run's
  skills as they are when it runs - the host's, the lessons the run holds and the MCP servers'
  (the same entries, never made again from a config) - so the ones its brief names can be
  loaded, an MCP server's only after the person's consent (a node had the host's skills only,
  so a lesson or an MCP skill the graph named could not be loaded). A dynamic subagent
  (`spawn_subagent`) is given them the same way: an MCP server's skill in its caller's catalog
  no longer makes the helper fail to start. A skill by URI is loaded from the helper's own
  tools' servers.

## 0.2.1

_2026-12-17_

- The documentation builds as docs.rs builds it (`-D warnings`): two doc links fixed (0.2.0 was
  never published: its release stopped at this step).

## 0.2.0

_2026-12-17_

- The gateway: an orchestrated turn's graph is a child of the session and each node visit a
  child of the graph, with the swarm's ids and markers - `pipeline.node.started` names the
  visit's child (`workflowId` `graph-<session>-<turn>.<node>.<visit>`) and its stream
  (`events`), the engine's events carry `runId` `graph-<turn>`, a visit's stream
  (`/pipelines/graph-<turn>/nodes/<node>/<visit>/events`) opens with the swarm's
  `turn.started` (`pipeline: "orchestrator"`, `from`, `parent`, `itemId`, `workflowId`,
  `version`) and ends with its `turn.ended`, the visit's run is on that stream only, a stop of
  the turn ends every visit at work `stopped`, and the turn's `turn.ended` is the graph's
  (`runId` `graph-<session>-<turn>`). On a shared store the next holder goes on with the graph
  without running its finished visits again.
- Several gateway processes on one store, behind the new cargo feature `gateway-postgres`
  (tokio-postgres, rustls): `dudko_agent::gateway::postgres::PostgresGatewayStore` and
  `GatewayBuilder::shared_store` - sessions, streams, runs, the call journal, memory, the runs'
  lease and the visitors' rate buckets (`PostgresRateLimiter`) in Postgres. A session is held by
  one process at a time under a fenced lease; any process answers for any session (its state and
  streams read from the database, a write forwarded to the holder); a session whose holder died
  is taken over once its lease runs out. `Gateway::shutdown` gives the sessions up at once. The
  seam is `SharedGatewayStore`. The `gateway` binary takes `GATEWAY_POSTGRES_URL` and
  `--lease-ttl-ms`.
- The pipeline document format (`dudko_agent::pipeline::format`, the ui package's
  `pipeline-format`): `validate_pipeline_document` (every issue with a JSON Pointer, a code and
  the TypeScript's sentence; the same bounds; a secret value refused and never echoed),
  `document_to_definition` / `definition_to_document`, `canonical_pipeline_document`,
  `pipeline_documents_equal`, `pipeline_name_of`, `pipeline_references` /
  `unresolved_references`, a node's `settings.agent` (`node_agent_settings_of`,
  `with_node_agent_settings`, `apply_node_agent_settings`) and the format's JSON Schema. Its
  tests ask the TypeScript itself, run by Node, and compare every answer.
- Human steps in pipelines (`settings.human`, `dudko_agent::pipeline::human`): the visit waits
  for a person's answer through the run's `PipelineControl` (`waiting()`, `answer(node, visit,
  body)`, `restore(record)`), or its timeout's outcome; the events `human.waiting`,
  `human.answered` and `human.timeout`. `create_pipeline` refuses a step that is not valid.
- `run_js` (the sandbox), behind the new cargo feature `sandbox` (off by default):
  `AgentConfig.sandbox = Some(SandboxConfig { .. })` mounts the cores' tool - JavaScript the
  model wrote, run in a fresh QuickJS runtime (quickjs-ng through `rquickjs`, MIT) on a thread
  of its own per call, under the cores' time, memory, stack and output limits, with no files,
  network, process or environment; the result and error shapes, the description and the stage
  prompts' sentences are the cores'. `dudko_agent::sandbox` also exports
  `create_sandbox_tool`, `run_sandboxed`, `resolve_sandbox_limits`, `resolve_module_path` and
  `sanitize_sandbox_result`.

## 0.1.0

_2026-12-16_

The first release on crates.io: the Rust port of the `@dudko.dev` agent core, 1:1 with the Dart
port and held to agent-protocol's core conformance scenarios.

- The planning loop (plan -> execute -> replan -> synthesize, triage, executor tiers and
  escalation) with native and prompted tool calling, structured output, thinking, prompt
  caching, context editing, compaction and the run-level limits; events serialize to exactly
  agent-protocol's `events.schema.json` objects.
- Providers over plain HTTP: OpenAI-compatible, Anthropic, Google Gemini and Amazon Bedrock
  (SigV4); a provider registry with per-stage overrides and a credential store; decision models.
- Tools: `define_tool`, the consent gate and approval modes, `ask_user`, tool search, the call
  budget and output cap; `web_fetch` behind a safe fetch (`config.egress`) and `web_search`;
  image, speech and transcription tools (`config.media`).
- MCP client: Streamable HTTP (both revisions), HTTP+SSE with reconnect, stdio, OAuth 2.1 (DCR /
  CIMD, PKCE), enterprise authorization (ID-JAG), MCP skills and elicitation.
- Subagents (in process, in a worker, remote; host-defined profiles), skills and learned
  lessons, the pipeline engine and the Orchestrator mode.
- Run persistence (snapshots, resume, the call journal, parking), `RunControl`, the run lease
  and shared limits for many workers.
- Behind the `gateway` feature: agent-protocol's HTTP + SSE gateway (sessions, parked turns,
  subagent children, visitor auth, a file store).
