# AI Agent by dudko.dev

The Flutter app "AI Agent by dudko.dev" (short name "AI Agent", bundle id `dev.dudko.agent`,
at https://agent.dudko.dev/app-flutter/ on the web, and for Android
[on Google Play](https://play.google.com/store/apps/details?id=dev.dudko.agent)): the chat of [`dudko_agent_flutter`](../../packages/agent-flutter) as an app for Android, iOS,
macOS, Linux, Windows and the web (CanvasKit / skwasm: `flutter build web --wasm`, which falls
back to CanvasKit in a browser without WebAssembly GC).

The app is laid out as [the everyday app](../app) (agent.dudko.dev/app/): its start screen, its
Settings and its chat header, drawn with the package's web-styled widgets in the app's own
palette.

**The start screen** (while nothing is connected): what this is, and a card per provider -
the app's: Google AI, Anthropic, OpenAI, OpenRouter, DeepSeek, Qwen (Alibaba Cloud) and Kimi
(Moonshot AI), the last two with a region, and "Cloudflare AI Gateway" (below), their names,
lines, key pages and regions generated from the app's own definitions (`tool/gen_providers.mjs`
-> `lib/app/providers.g.dart`); "Your server (OpenAI-compatible)" (below); "Chat on this device" (below); and "A server (agent backend)". A card opens that
provider's **Connect** screen; a key is checked by reading the provider's model listing, and,
saved, opens the chat on it. The models are that listing, ranked by the app's tables (the Dart
core's port of them), as the app does - no list of models of its own. Every call goes straight
to the provider. Each key is kept in the device's vault (the platform's secure storage; in a
browser a non-extractable WebCrypto key in IndexedDB), bound to that provider and endpoint (for
Qwen and Kimi: the region's) - several providers' keys side by side.

- **Your servers (OpenAI-compatible)** - several, as in the app: Ollama, LM Studio, vLLM, a
  gateway. Each has a name, an address (https, or plain http; an address without a path gets
  `/v1`), an optional key and extra headers, whether its models call tools
  natively (through instructions is the default) and read pictures, and its image and speech
  models. The key and the header values are in the device's vault only, bound to the address: they
  go in requests to that address and nowhere else, a redirect is not followed, and they are cut out
  of an error before anything reads it. The models are the server's own `GET /models` listing, each
  id sent as listed; a model id can also be typed, and is the only one when the server lists none.
  Settings → Providers: Use for the chat, Models, Edit, Check and Delete on each, and "Add a
  server" (at most 12). A refused call is said in the server's own words. In the browser a server
  has to allow this page (CORS), and the form says how, as the app does. The one "Your server" of
  an earlier version becomes the first of them, with its key and model. Plain http: the apps on a
  device call a server on another computer of your network too (Ollama or LM Studio there), and
  the form says that the key and the chat then travel unencrypted; the web build, as the app, only
  one on this computer, because the browser blocks the rest (mixed content).
- **Which of a server's models are used**, as in the web app: the server's **Models** screen →
  **Choose models** - everything it lists (the default), or whole groups (a model id's text before
  the first "/") and single models, with a search, **All** and **None**. Only what is in use is
  picked by Automatic, offered or used. A server that lists **more than 200 models** is not picked
  from until the person chooses: until then only the models they picked by hand and the ones named
  on its form are used, and the chat says so with a button to the choice. The choice is kept with
  the server, so both apps' backups carry it. A model id typed on the form of the server the chat
  is on becomes the chat's model (this app's field; the web's form has none).
- **Cloudflare AI Gateway** - your own gateway, as in the web app
  ([what is sent where](../app/README.md#cloudflare-ai-gateway)): its address (with or without
  `/compat`), and optionally its token, a Cloudflare Access service token (both halves or
  neither) and a Workers AI picture model, with **Test connection** before **Connect**. Chat and
  search by meaning go to `/compat`; pictures, reading aloud and speech to text to
  `/workers-ai/<model>`. The secrets are in the device's vault only, bound to the address. A
  model Automatic picked that the gateway says is retired, unknown or waiting for a licence is
  marked and the next pick takes over, so the run goes on; one you picked by hand is not
  replaced, and the app never accepts a licence for you. A long list is chosen from first, as a
  server's is. **Change** opens the form again, empty. That a browser cannot call Cloudflare's
  own `gateway.ai.cloudflare.com` is the web build's limit: the apps on a device send no
  preflight. Both apps' backups carry the connection.
- **Chat on this device** - no key, nothing you write leaves the device (below).
- **A server (agent backend)** - the address of an agent that speaks agent-protocol (the swarm
  gateway on any platform, the reference backend, your own). No key in the app. The address is
  https (http only for this computer). A server that asks for one takes an access token: it is
  kept in the vault, bound to that server's address, and sent as `Authorization: Bearer` to that
  server only - never in the address, the settings or a log. The session the server opened is
  remembered per address and asked for again when the app is reopened. What the server decides
  (models, tools, skills, memory, MCP, the files) stays in Settings as "Set by the server".

**The chat**: the app's service bar as its header (a pill, the mark and the name, the Settings
gear at the end), the model menu in the composer, as the app's: Auto (the chat provider's
three roles), Auto across providers (with more than one connected), one model of any connected
provider for everything (planner, every step, the answer - until an Auto is chosen again; kept
across a restart), All models… (every model of every connected provider, your servers among them, searchable, with the pinned and recently chosen ones on top: one pressed answers), then the model on the device.
Switching keeps the conversation; the next run is on the choice.

**Several chats at once**: a chat goes on answering while you read another. Up to three chats
answer at a time, one with a model on this device; one more message is refused in words, with a
button to each chat that is answering, and stays in the box, its attachments with it. With more
than one chat answering, "Stop all" stands beside Send. The list of chats marks each: working,
waits for you, a new answer, failed. A consent card or a question waits in its own chat, under
the chat's name. A change of model or of a
setting does not stop a run: it goes on with the agent it began with, and the next one is on the
new choice. The chats share the files of the workspace: when two of them write the same file, the
last write wins.

What ends the answers is asked about first, and what was answered so far is saved: removing a key,
a server or the gateway, connecting an agent on a server, Restore from a backup, Delete everything,
turning saved chats off while another chat answers or holds typed text (the chat on the screen
goes on), quitting on a computer (closing the window too), Android's Back from the chat, and
closing or reloading the web page (the browser's own question). A background task of
[a conversation by voice](#a-conversation-by-voice) counts as an answer in all of this, and a
withdrawn consent stops the tasks. Connecting a server and turning
saved chats off ask about text typed in the other chats too, answers or none. An agent on a server
goes on without the app, so quitting does not ask about it. An update and a newer web build wait
until no chat answers, the one on screen from a server too, no background task goes, no conversation by voice is on, and nothing is typed and unsent in any
chat. While
everything is deleted the app takes no press. A backup has every chat with what it has so far. On
a phone the chats run in the background as the one on the screen does, and what each has answered
is saved as the app leaves the screen.

**Settings** - a screen above the chat with Back, Close and the app's pill tabs; Back (and the
system's Back) goes one level up, Close (and Esc) back to the chat, and text typed into a form
and not saved (a key, a token, a skill under review) is asked about first. The tabs of what this app
has:

- **Providers**: each provider with "Connected" / "Answers in the chat", Use for the chat,
  Connect / Change and Remove the key (or Disconnect a server); your servers, each its own row.
- **Models**: In use - Smart (plans and answers), Balanced (the steps) and Fast (the light
  steps), picked from the connected providers' listings as the app picks them, each any model of
  any connected provider by hand ("Auto across providers" with several; a failed step is retried
  on Smart), and a note while the chat's menu has one model for everything. A model the key
  cannot use - a free Google key has no quota at all for Gemini 4 Carbon, Argon and Neon, which
  Auto picks for Smart and Balanced - is asked once, never again (`lib/app/unavailable.dart`, the
  app's rule), and the chat says which model, in which role, is not available with this key, with
  "Choose another model"; nothing is switched by itself. What the agent can do: start helper
  agents (`spawn_subagent`: at most 4 per answer, 2 at once), and a decision model for the agent's
  closed questions - does a message need a plan, is the work done (off until turned on; answered
  by any connected provider that has one - Google, OpenAI, OpenRouter, or a model of your own
  server read through token logprobs - or by a classifier downloaded to the device, see
  [Decisions on this device](#decisions-on-this-device)); and Advanced: thinking, tokens / run,
  tool calls / run, steps / run, rounds / step, the steps of a plan and its revisions, other
  models asked per answer, a step's time limit, the context window, auto-compact with the share
  of the window it starts at and who writes the summaries (a chosen provider is allowed first),
  and "skip the replanner and the final answer". In a window of 16,384 tokens or less the
  instructions are shorter and there are no helper agents, lessons notebook or `web_fetch`; and a
  chat too long for the window of a model you switched to is summarised to fit it, by a model
  that can read it, before your next message - the transcript stays whole.
- **Images**: which connected provider makes pictures (Off, one that can, or a model on this
  device - see [Pictures on this device](#pictures-on-this-device)), its image model
  ("Automatic" names the app's pick) and what the assistant does when you ask for a picture (Ask
  me, Always generate, Always draw) - see [Images](#images).
- **Thinking per role**: the Smart and the Balanced cards each have **Thinking** - Auto (nothing
  of its own), Off, Low, Medium, High, and Extra high / Max where the role's model takes them. It
  is used for the role's stages only (Smart: the plan, its revisions and the answer; Balanced: the
  steps), over its model's fine setting, and waits while the chat's own thinking level is not
  Default. It stays with the role when the model changes; a level the new model lacks runs as High,
  and the card shows it. The same setting as the web app's (`roleTuning`), carried by the backups
  of both apps; the assistant cannot change it.
- **Fine settings** of a model ("Fine-tune <model>" under each role): its context window, its
  thinking (a level, or a token budget), the output cap of one call and how it calls tools
  (native, or through instructions) - each empty for Auto, saying what Auto gives, kept on the
  device per provider and model, and applied to the stages that model runs (a window never over
  the one the provider lists; a level the model does not take is High).
- **Helpers on other providers' models** (`ask_model`): with more than one provider connected,
  the agent may hand one self-contained task to another model - `deep` (the strongest of all),
  `fast` (the cheapest capable one) or a provider's own (`gemini`, `claude`, `gpt`, ...), each
  called with its own provider's key. At most 4 per answer, 2 at once, each with a small loop,
  200,000 tokens and three minutes; a helper reads and writes the files through the chat's own
  consent and gets none of the memory, and cannot ask another model.
- **Web search** (shown once a connected provider can search): "Search the web", off until you
  turn it on, as the app's; which connected provider searches (the chat's own when it can) and
  with which of its models (the app's pick from its listing, or yours); what a search sends to
  whom and who bills it. The core's `web_search` through that provider's own search, with its
  own key read from the vault - bound to that provider and its endpoint - at each call
  (`lib/app/search.dart`): Google's grounding (the core's own provider), Anthropic, OpenAI and
  Kimi / Qwen (their Responses API, the region's endpoint), OpenRouter (its `web` plugin). Each
  request goes to that provider's host only, https, POST, no redirect, the answer bounded in size
  and time. The results show under the search's row (a title opens in the browser; an address
  that is not http(s) is dropped); a search that did not run says why under the answer, with
  "Web search settings". DeepSeek has no search.
- **Memory**: "Remember between chats", one switch for the assistant's notes and its lessons, as
  the app's. Notes (`lib/memory/`): short lines it keeps with `remember_fact` / `forget_fact` (no
  consent card; each change is a card in the chat with Undo), or that you add yourself. They are
  checked before they are kept (one clean line, no password or key, no card number, a note kept
  once, at most 300 notes of 300 characters and ~10,000 tokens) and go to the model with every
  request as data, framed - at most a tenth of its context window: past that the newest ones, and
  how many older are not shown. Lessons: the notebook, at most 150, listed with Forget
  (`save_skill` asks first). Also: Delete per note, and Forget everything.
- **Search my files and chats** (Settings → Memory, on by default), as the app's: `search_files`,
  `search_chats` and `read_chat_excerpt` (read-only, no card) over an index of the workspace's
  text files (Markdown, text, CSV, JSON, HTML; up to 2 MB each) and the saved chats, newest first
  up to 8 million characters. Matching is by words: case and accents folded, bigrams for scripts
  written without spaces, a prefix for a longer word, ranked by BM25F (`lib/search/`, held to the
  app's own results by `test/local_search_test.dart`, `tool/gen_search_text.mjs` writing the fold
  table and the cases from the app, and to the storage contract's search fixtures by
  `test/search_contract_test.dart`). Every result is marked as data, its lines cleaned; the chat
  the run is in is left out. The index is brought up to date when a search asks (the app's after
  each change) and kept between launches ("The search index" under [Storage](#storage)). Words
  come from the app's fallback rule (no word segmentation in Dart).
  - **Search by meaning** (under it, off until you turn it on), as the app's: each part of the
    index (cut at 2,000 characters) made into a vector by a connected provider's embedding model
    with its own key - Google (`gemini-embedding-*`, 768 numbers), OpenAI (`text-embedding-3-*`
    at 768, or `ada-002`), OpenRouter (a paid multilingual model by default, any of its embedding
    models by choice), Qwen (`text-embedding-v3` / `v4`) or your Cloudflare AI Gateway
    (`bge-m3` first, else `text-embedding-3-small`, else one you choose) - and a search ranked by
    words and by meaning together (reciprocal rank fusion); a hit found only by meaning is marked
    `"match": "meaning"` for the model. Settings says who would receive the text and how many
    tokens the index takes (with their price only where OpenRouter's listing gives one) before it
    is on, and turning it on first asks you to allow that provider
    (Settings → App and data → Your data): nothing is sent before, and the embedder asks again
    before every request. The provider and model saved then are the only ones used: if either is
    gone it turns itself off and says why, never picking another. The work runs in the
    background within the app's bounds (20 requests and 30,000 tokens a minute, 8,000 vectors, a
    quota answer waited out three times), with its progress, Stop / Resume and Try again; a
    search's own embedding is counted in the run's usage. The vectors stay on the device, kept
    by the text they were made from (so a part whose text is the same is never sent again);
    another model deletes them and starts again, and turning it off deletes them all. Or
    **"On this device"**, as the app's: multilingual-e5-small downloaded once on your request and
    run here - nothing sent, nothing counted; see [Search by meaning on this
    device](#search-by-meaning-on-this-device).
- **Skills**: the app's section - your skills and the built-in ones, each a switch, View (its text
  and files) and Delete. "Add a skill" takes a `.md`, a `.zip` or Anthropic's `.skill` file: read
  by this app's own ZIP reader (`lib/skills/unzip.dart`: no links, no absolute or `..` names, no
  encryption, only stored or DEFLATE, every size bounded while it unpacks, the checksum checked),
  text only, nothing executed, a nested archive never opened. Each skill found is shown for review
  - its name and "When to use it" editable, "Replace" for a name you already have - and nothing is
    kept before Add. Your skills live in their own store on the device (a built-in name is never
    written over). Unlike the app, a file's name is not Unicode-normalised (Dart has no NFC); pasting
    a `SKILL.md` or fetching one from an address, which earlier versions of this app had, is gone:
    the app has neither.
    An imported file is data: at most 20,000 characters, no redirect followed, nothing its text
    names is read, and a text with a credential in it is refused.
- **MCP servers**: first the card "App settings", which is the app's own and not a server (see
  [App settings](#app-settings-the-assistant-changes-settings)); then the switches (MCP servers,
  MCP apps) and your servers - an https address (http
  too without authorization: asked about first unless it is on this device or a private network),
  the protocol, no authorization, a header kept in the vault, or OAuth
  (Sign in opens the server's page in the browser; on the web it comes back through
  `web/auth.html`) - switch them off, connect again, set a rule per tool. Their tools go to an
  agent on this device; their questions show as a card in the chat. To a server the app is "AI
  Agent by dudko.dev": the name it registers under (and tells the server it connects to), and at
  https://agent.dudko.dev/app-flutter/ its own client document,
  `https://agent.dudko.dev/oauth/app-flutter.json`, which a server that reads such documents
  takes as its client ID (`lib/oauth_client.dart`). The other builds have a document of their own,
  `https://agent.dudko.dev/oauth/app-flutter-native.json` - so a server whose sign-in service takes
  only such documents (no registration) works there too - with two ways back and no custom scheme
  (any app could claim one): on Linux, Windows and macOS the sign-in page opens in the system
  browser and comes back to the app on `http://127.0.0.1:<port>/callback` (RFC 8252's loopback
  redirect); on Android and iOS it opens in the system's sign-in sheet and comes back through the
  app link `https://agent.dudko.dev/app-flutter/oauth-native` (an Android App Link, an iOS
  Universal Link). On iOS 16.4 to 17.3, whose sign-in sheet cannot come back to an https address,
  the app signs in the desktop way inside the app: the page opens in the system's sign-in sheet
  over the app, comes back to the app's one-time address on the phone itself
  (`http://127.0.0.1:<port>/callback`, listened to only while that sign-in waits), and the app
  closes the sheet; closing it yourself cancels the sign-in. A server that reads no such
  documents gets a registration, on every platform.
  A server's apps (MCP Apps: "Its apps" in the add form, off until turned on, where the build
  has them - `lib/mcp_apps.dart`) are drawn in the answer: on the web in a frame, on Android, iOS and
  macOS in a web view, on Linux and Windows in a window of its own (the frame says so; closing
  the window stops the app, Reload opens it again) - always on the web app's sandbox page,
  `https://agent-demo-apps.dudko.workers.dev/sandbox/v1/<policy>`, with the device's page on
  `https://agent.dudko.dev`. An app's tool calls and sampling requests wait for the same consent
  as a message. Linux needs WebKitGTK 4.1 (`libwebkit2gtk-4.1-0`), Windows the WebView2 runtime.
- **The layout is kept**: the widths the chats and files panels were given (the handle on their
  inner edge, wide windows) and the folders of the files panel left open or closed are remembered
  on the device (`ChatLayout`, the settings store's `layout` record).
- **Tools**: a tab of Settings with what the assistant can do by itself, as the app's: "Reading
  sites" (`web_fetch` under the core's egress policy, from the sites on a list - a row each, a
  pasted address kept as its host name, the last row never removed - `en.wikipedia.org` and
  `api.github.com` to start with, or "Any" public site, said with a warning; with a list, another
  public `https` site is asked about in the chat, in every mode, with "Once", "Always" and "No",
  and "Always" adds the exact host to the list, marked "added from chat"); a site with a key
  ("Add a key" on its row, or "Add a site with a key"): a "Bearer token" or "My own header"
  (several), sent to that exact host only and over `https` only; a saved value is kept where the
  model keys are (the vault; the settings hold the header names) and is never shown again, and
  "Allow changing data" (off to start with) lets the assistant send changes there, confirmed by
  the chat's approval mode on a card that names the headers; under "Any" the sites with keys have
  a list of their own, and removing one deletes its key. Only you set a key up: the assistant
  neither can nor sees its value (in a browser, a site that accepts no requests from other sites'
  pages refuses them, and the chat says so); "Run JavaScript",
  "SQL tables" and "Files" (below); "Questions to you" (`ask_user`, a question with buttons) -
  each on until you switch it off: off, the assistant does not get the tool at all; "Approvals",
  the chat's own consent modes (Auto / Ask / Ask always / Read only: one setting, applied at once,
  mid-run even; this app starts on "Ask"); and a line saying whether the assistant may change
  settings, leading to its card. For an agent on a server, reading sites and questions are not
  shown.
- **App and data**: the language (the 33 below), the appearance - the app's four looks,
  Standard, Glass (the default), Paper and High contrast, each a combination of the package's
  presets, skin and light / dark; only a look you pick is stored, so Glass reaches everyone who
  never picked one, and Glass is drawn solid (as Standard) while the system asks for more contrast
  or, in a browser, for less transparency -, a switch for every part of the chat (thoughts, tool calls, token
  usage, saved chats, the files panel, the message limit, the thinking chip, attachments,
  dictation, slash commands, `/orchestrate`, the context meter: off takes the feature away),
  Backup (below), Reset the settings, and Delete everything on this device (the keys, the
  settings, the chats, the files, the notes and lessons, the MCP servers; its question offers
  "Back up first"), and last a muted line naming the build: "Version 0.0.2", the version from
  `pubspec.yaml` (no build number), read by `package_info_plus` (`lib/app/version_line.dart`;
  on the web from the build's `version.json`).
- **Backup**, as the app's: one `.zip` with the chats, the settings, the model choice, your
  skills, the MCP servers, the notes, the lessons and - unless "Include files" is unticked - the
  files. The keys (and the header values of MCP servers and of sites with keys) go in ONLY under a passphrase of at least
  12 characters, typed twice: PBKDF2-SHA256 with 600,000 rounds, AES-GCM-256, the backup's id in
  the authenticated data; without one, an MCP server keeps only its header NAMES. MCP sign-ins
  (OAuth tokens) are never in a backup. "Restore from a backup" (in Settings, and on the start
  screen for a new copy of the app) reads the whole file and checks every part before anything
  is written, shows what is in it part by part (a part that fails its checks is left out), and
  needs the backup's passphrase for the keys - a wrong one writes nothing. Each part is restored
  all or nothing, by the app's rules: a chat in both stays in its newer version, a file never
  replaces one (a free name beside it, `notes-2.md`; the very same bytes are skipped), a skill of
  your own is replaced only when you tick it, an MCP server already here (by its address) is
  kept, a key this device has is kept; the settings and the model choice are replaced, but a site
  with a key already here stays as it is (a site's values go only to the same site with the same
  header names). Then
  "Restart the app" reads every store again. Its own format (`agent.dudko.dev/flutter-demo-backup`),
  which the web app (agent.dudko.dev/app) restores too - its parts mapped and checked by the web
  app's own rules (its README's "Backup and restore").
  A backup of the WEB app (agent.dudko.dev/app, `agent.dudko.dev/app-backup` versions 1 to 4) is
  restored here too: its chats, settings (read through the web's own migrations), model choice
  and role choices, skills, MCP servers (a tool's rule under this app's `<server>__<tool>`), notes,
  lessons, files, the sites with keys and - with its passphrase - their values and its keys (the web's scheme, bound to the web format
  and the backup's id; each key bound to its provider's address here, Qwen and Kimi to their
  region's; your servers with their keys and extra headers, beside the ones already here (their
  addresses are with the keys, so they come only with the passphrase); MCP header values bound to
  the server's address). Each part is mapped, then checked whole by this app's own rules; a part
  that fails is left out whole. What this app does not have - MCP App views in chats, a skill
  named as a built-in one, role choices on the device, the web's "Chat on this device",
  cloned voices, a search-by-meaning provider it does not embed with, the web's fine settings -
  is left out and said in the restore's preview. A web backup from a newer version is refused in
  words. The passphrase is NFC-normalised in both apps (one typed with accents composed
  differently opens the same keys). The key derivation runs off the UI thread while the dialog
  says "Working…": on a device on an isolate of its own, in Dart (600,000 rounds took about 9 s in
  a release build on a 4-core x86-64 Linux VM; a phone is likely slower), on the web by the
  browser's WebCrypto (about 0.2 s in desktop Chromium on the same VM).

The settings and the chosen model are kept in the app's database on the device (see "Storage",
below) and come back at the next start (the record is versioned: an older one is read with the
new switches on, a newer one is not guessed at); a key never is - keys are only in the vault.

## Storage

What the app keeps - the chats and their messages, the assistant's session memory and lessons,
the files, the notes, your skills, the settings, the consents, the model listings, the search
vectors, when the last backup was made - is on the device (never sent anywhere by the app; keys
are in the vault, not here), in two places.

**On a device (Android, iOS, macOS, Linux, Windows):** the storage ports (`dudko_agent_store`)
over SQLite (`dudko_agent_store_sqlite`): one file in the app's support directory,
`dudko-agent-demo.sqlite` (`<databaseName>.sqlite`; with the write-ahead log `-wal`, `-shm`), and
a directory of blobs beside it (`dudko-agent-demo.sqlite-blobs`) for what is too big to sit in
the file. The database runs in an isolate of its own. `lib/storage/start_io.dart` opens it.

**On the web:** the same ports over IndexedDB (`dudko_agent_store_indexeddb`): a database of its
own beside the old one, `dudko-agent-demo-store` (`<databaseName without its extension>-store`),
with the blobs in it. `lib/storage/start_web.dart` opens it; it imports neither SQLite nor
`dart:io` (`test/storage_start_test.dart` checks it, and that each platform's start reaches only its
own backend). "On the web" below says what is the web's own; everything else in this section is
both.

**The search index is kept** ("Search my files and chats"; `lib/search/index_store.dart`). A
search writes what it indexes through the ports (`search_docs`, `search_chunks`: a document's
pieces and their words), signing each document with its source's change counter (a file's and a
chat's `changeSeq`). The next launch reads the index back and reads again only the files and chats
whose counter changed; a listing reads no file content and no message. It is derived data, never
in a backup: a document of another format or tokenizer, of an older version of its source, or whose
rows do not add up is made again from the source, and a store that takes no write (it is full)
leaves the search working in memory, without the older version of that document. The work gives
the event loop back every few dozen pieces, so the screen keeps being drawn. "Search by meaning"'s
vectors are read a page at a time (500), for the model in use only, and only those of texts the
index holds stay in memory. **What is deleted or written over leaves the index in the same call**
(`lib/storage/deindexing.dart`: a chat deleted or restored over, a message removed, a file deleted
or written over lose their rows before and after it). On a device the database overwrites what it
frees and empties its log two seconds after its last call; in a browser IndexedDB decides when the
bytes go. Turning the search off deletes every row. On the old database (a move that could not be
finished) nothing is kept: the index is in memory only. Tests: `test/search_store_test.dart`,
`test/web/search_store_web_test.dart`; `benchmark/search_bench.dart` measures what it costs
(`flutter test --enable-vmservice benchmark/search_bench.dart`, not part of `flutter test`).

**The move of an old database (once).** Every release before this one kept everything in a sembast
database, `dudko-agent-demo.db` (`runAgentApp`'s `databaseName`): a file in the app's support
directory on a device, an IndexedDB database of that name in a browser. At start, on the main
isolate and before any store of the app exists:

1. No old file (a fresh install): the new store is marked complete (`markMigrationComplete`) and
   nothing is moved.
2. An old file and the new store not complete: the app shows a small "Updating storage" screen
   with a bar (`lib/storage/update_screen.dart`, its words through `tr('fl.storage.*')` in all 33
   languages) while `migrateFromSembast` moves what the file holds. Nothing writes sembast
   meanwhile, and no store of the app is open yet.
3. Complete: the app opens its stores on the new database and **never writes sembast again**.
   The old file is not touched (not even its modification time; `test/storage_start_test.dart`
   keeps the bytes and the time) and is kept for three releases; it is only read. If it changed
   after the move (an old build ran on this device in between), the log says so once
   (`migrationStatus().legacyChanged`), and it is never moved again over the new store. That look
   is a read of the whole old file, so it is not on the way to the first screen: it runs after the
   first frame, once, and its answer is a note in the new store (`app` / `legacy-check`, which the
   next launches find and skip).

Where the old database is and is not the data (`lib/storage/start_io.dart`; the tests are
`test/storage_blocked_test.dart` and `test/storage_start_test.dart`):

- **The old database is the data only while the move is not complete.** A launch falls back to it
  only when the new file does not exist (it could not be made) or when it opens and is not marked
  complete (the move was cut short). A launch whose new file _exists_ and cannot be opened or
  checked never opens sembast, whatever the reason and whether or not the move had finished: after
  a complete move the old file holds older data than the new store, and working in it would lose
  that work at the next good launch.
- That launch shows a blocking screen instead (`lib/storage/error_screen.dart`, `fl.storage.*` in
  all 33 languages): what the store said, **the folder the data files are in** (`fl.storage.folder`,
  to copy by hand), **Try again**, **Save a copy of the data**, and **Quit** on a computer. The copy
  is a zip made through the app's save dialog (the same one the backups use): the old database, the
  new file with its `-wal` and `-shm`, and the blobs directory. A copy over the size one zip holds
  (`ZipLimits.maxTotalBytes`, 512 MB) is not made: the screen says it is too large and names the
  folder (`fl.storage.exportTooLarge`). Nothing is changed by the screen, and "Try again" opens the
  store again from the files as they are.
- **Nothing a launch hits ends in a hang.** `startStorage` catches every failure that is not "start
  the attempt again" - a lock file that cannot be opened, a full disk on the owner file, a rename
  that fails, the support directory that cannot be made or found - and turns it into the same
  blocking screen with the cause as its words (with no folder or copy where the files are not
  known). The person can always press Try again, and `startStorage` without a way to ask throws
  `StorageUnavailable`.
- The old file is opened only where it is (`DatabaseMode.existing`): it is never created. A
  fresh-install check also looks at sembast's compacting file, `~dudko-agent-demo.db`, and puts it
  back - under the move's lock, so that no window renames it under another - if it is all that is
  left of a compaction that was cut short.
- **A new store that this attempt made and could not finish is removed.** The SQLite opener creates
  the file before it can fail (the log refused, the schema not made), and a half-made file would
  block every later launch. Under the lock, a file that did not exist before the attempt is removed
  with its `-wal`, `-shm`, `-journal` and blobs directory, and the launch falls back to the old
  database. Never a file that was there before the attempt, one with a schema version stamped in
  its header (another window made it), a non-empty log or blobs: those block, as above.

**When the move cannot be done** (a mismatch the report shows, a full disk - any error with a new
store that opens): this launch stays on the old sembast database exactly as every earlier release
ran, nothing is written to the new store, a notice says so once (a snackbar, `fl.storage.failed`,
not blocking), and the report goes to the log. The next launch tries again; what the move wrote is
resumable and re-checked against the old database at every try.

**A save the storage has no room for is told to the person, once per run.** A write the browser
refuses for want of room is not a thing the person can see happen: the chat on the screen is as it
was, the saved copy is not. `StorageFull.report` (`lib/storage/full.dart`) is told of every error
that passes the two handlers (`FlutterError.onError` and `PlatformDispatcher.instance.onError`,
chained by `watchStorageFull`, which hand every error on to the handler that was there, as before)
and of every write the stores of the app refuse (`ToldBackend` under `PortStorage`, the fallback's
`SembastRecords`, a search vector that could not be stored), whoever dropped the error: the browser
build never calls `PlatformDispatcher.instance.onError` (flutter/flutter#100277), so an unawaited
save would otherwise reach nothing but the console. A quota failure (`isQuotaFailure`,
`lib/storage/quota.dart`: the store's `quota_exceeded`, a browser's `QuotaExceededError`, and the
text idb_shim gives it on the fallback's database) shows a snackbar through the same messenger as
the notice above (`fl.storage.full`, in all 33 languages), once. Not recognised: a device's full
disk (SQLite's "database or disk is full" reaches the port as `internal` with the engine's text,
which is not matched) and a fallback transaction the browser aborted at commit (the cause is lost
on the way). Tests: `test/storage_full_test.dart`, `test/web/storage_full_web_test.dart`.

**One window moves, the others wait.** The move holds `MigrationLock.beside(<old file>)` (an OS
file lock, with a heartbeat), and a launch that stays on the old database **keeps that lock for
its whole session**. A second window of the app on a desktop cannot then complete the move under
it and leave the first writing sembast; it waits on its "Updating storage" screen, which says
why (`fl.storage.waiting`: another window of the app is open) - whatever it waits at: the move,
a compaction put back (`~<name>`), or the old database because its own new store could not be
made (the screen is put up for the wait if the move did not already). When the lock is let go the
waiting window **starts its attempt over from the files as they are then** (it closed its own
store before it waited, so that no file is held open under the other window): the first window may
have moved, or deleted everything, in between. The lock is let go when the launch ends or, after
"Delete everything", when the fresh store is made.

**Delete everything on this device** empties what the app keeps, in this order: no chat is saved
any more, every run is stopped and waited for (a tool that does not end is waited for 10 seconds),
the page lets go of the agent (nothing can save a chat into what is being erased), the stored data
goes, and only then the keys and the MCP servers. On a device the new files and the blobs directory (and
sembast's `~<name>` compacting file, and the old database file) are removed, and an empty store
marked complete is opened. **The old database goes first**, while the new store is still open,
complete and untouched: if it cannot be removed (it is in use) the erase stops there and tells so
(`fl.storage.deleteFailed`), and nothing else is removed - the complete store is never moved
into, so a restart cannot bring the deleted chats back from the old file; only then are the new
files removed and a new store made, and if that cannot be done (`StorageLost`) there is no old
database left to move. A **try after `StorageLost`** has no store to keep, so an old file that
cannot be removed does not stop it: it goes on to a new store, marked complete, and tells the
failure after. **A launch that stayed on the old database** lands on the new store (the page is
built again on it), never on a sembast file the next launch does not read: it **makes the fresh
store first, while sembast is still open, and holds the move's lock until the fresh store is
marked**: a window that waits for the lock then finds the new store complete, not a half-erased
state; and if the fresh store cannot be made the page stays on the old database, intact. Once it
is made there is no way back: an old database that cannot be closed is told like a file that
cannot be removed (`fl.storage.deleteFailed`), the old files are removed all the same, the lock is
let go, and the page goes on with the new store - never on sembast again, so nothing is written
there; an old file that stays is never moved into the complete store. The lock file and the owner
file (`.migrate.lock`, `.migrate.owner`) are never removed by an erase: they are the mutex other
windows wait on. A file that cannot be removed does
not end it silently: the app says what failed (`fl.storage.deleteFailed`) and offers **Try again**;
the keys are untouched until the data is gone. If the files are gone and **no new store would
open** (`StorageLost`), nothing is left open under the page: **Try again** erases again, and
leaving the dialog starts the storage again through the start screens (`DemoRoot`'s
`restartStorage`: the same path as the first start, including the blocking screen).

**On the web** (`lib/storage/start_web.dart`; the tests are `test/web/storage_start_web_test.dart`,
run in Chrome by `flutter:test-web`, and `dudko_agent_flutter`'s `test/web/migration_web_test.dart`
and `tool/web_migration_tabs.mjs`, which uses real tabs). The rules above are the same; what
differs is where the old data is and who else can touch it:

- **There are no files.** Both databases are IndexedDB databases, by name. The old one is
  sembast*web's, version 2, and the tabs of the \_previous release* hold it open and do not let go
  (sembast_web ignores `versionchange`; verified in Chromium). So **the move starts by shutting
  them out**: it opens the old database at version 3, which waits until every such tab has closed
  it - the "Updating storage" screen says why (`fl.storage.waiting`) - and after which the previous
  release cannot open it at all (it asks for 2: `VersionError`, so its tab fails on the next open
  rather than writing). A launch that falls back to the old database opens it the same way,
  writable, under the same lock (`MigrationStart.openForWriting`). The browser's `blocked` event is
  told to the person only if the open is still held up after 300 ms: it can fire for a few
  milliseconds while a connection of this very page is closing. A look that has not answered in
  1.5 s (it is queued behind a window of the previous release) is told the same way.
- **The lock is a Web Lock** (`MigrationLock.beside`, one holder across every tab of the origin),
  and **the old database is touched only through `startMove`**: the lock first, then the look at
  whether the old database is there, then the open (`dudko_agent_flutter`'s
  `src/store/migration/start_move.dart`). Nothing is looked at before the lock - what was seen
  before it is not what is there once it is - and the store's own state is read again after it.
  A launch whose store is complete never takes the lock and never opens the old database. A
  browser without Web Locks cannot make the move or even tell a fresh install from an old one (the
  start is blocked, with the screen and Try again), and one window moves while the others wait,
  exactly as above.
- **A move needs room, and does not start without it.** Before the first record is written the app
  asks the browser (`navigator.storage.estimate()`) how much of the quota is free and holds it
  against twice the size of what the old database holds (`lib/storage/old_size.dart`: its records
  as JSON). Less than that, or a browser that will not say, is a move that did not finish: the
  launch runs on the old data (the old database is already shut away from the previous release, and
  is opened for writing under the lock), the person is told, and the next launch asks again. The
  two are told apart, in the log and in the state the app reports (`StorageStart.stopped`,
  `DemoDeps.storageStopped`, a `MoveStopped`): `noRoom` (the browser said, and it is not enough:
  something the person can free) and `noEstimate` (the browser would not say: nothing the person can
  do, and the log says so), against `failed` (the move was tried). The same is true of a move cut
  short by the browser after it began (the quota runs out while the new
  store is written): the old database is the data, and the next launch moves again.
  What the move wrote stays out of the way of that: a part of a move that was cut short for want of
  room (a `QuotaExceededError` of the write, or a check of room that said "not enough") is removed
  before the launch goes on the old data, because it keeps its room, and so would make every later
  check answer "not enough" and leave the person's own saves less room. It is removed only under
  the lock of the old database, only after `@complete` was read again and is absent (a store that
  cannot be read, or that is complete, is never removed), and the room is estimated once more
  afterwards: where it fits now, the move goes on in that very launch. A removal that fails or that
  another window holds back is logged and the launch goes on the old data all the same. A move that
  failed for any other reason keeps what it wrote, and the next launch resumes it. After
  `@complete` the old database is never the data again.
- **A second window waits, and says so.** While a launch runs on the old database (the move did
  not finish) it holds the lock for as long as it lasts; another window finds it held, and after
  400 ms puts up the "Updating storage" screen with the line that says another window is open
  (`fl.storage.waiting`). It waits without a limit (the other window may be open for hours) and
  starts over when the lock is let go.
- **Whatever goes wrong shows a screen.** Any failure of the start - a lock that cannot be taken, a
  browser that refuses storage, a database of a newer schema than this release knows
  (`VersionError`), something thrown raw by the browser (a `DOMException` that cannot even be turned
  into a string) - ends in the screen with the reason and Try again, never a blank page.
- **The browser may not be able to say whether a database is there.** `indexedDB.databases()` is
  missing before Firefox 126 and can throw. `IndexedDbStorage.exists` then says `unknown`, and the
  start treats unknown as "may be there": a store that may be there and does not open is a blocked
  start, never a launch on the old database. The old database is looked for by opening it (an
  open that makes nothing), which needs no list.
- **Another window can take the database from under this one**: a window that deletes the store
  ("Delete everything"), a newer release that upgrades it, the person clearing the site's data. The
  store tells it at once (`onDetached`) and the start passes it on (`StorageStart.detached`): the
  app shows the blocking screen with Try again immediately, instead of failing on the next save.
  Try again closes what is left of this launch and starts the storage again.
- **What another window commits is told to this one** (the chat list reads what another tab saved):
  the backend of the app merges the store's own notices with the ones other tabs broadcast.
- **"Delete everything"** removes the old database first, as above, then the store's database (a
  window that holds it and does not yield is waited for 10 s, then the storage counts as lost: the
  delete is queued in the browser and an open would wait behind it) and opens an empty one marked
  complete.
- **The web app is never rolled back to an older build once this release is deployed.** A user whose
  data has moved has a store the older builds do not know and an old database that is shut away
  from them (`VersionError`): they would see a blank page. Roll forward only; a fault in this
  release is mended by a newer release. This is in the release checklist (see Releasing).
- **Not verified:** what a _reloaded_ tab of the previous release loads under the app's service
  worker (it may be served the old code from its cache, which would open the database at version 2
  and fail with `VersionError`, which is the safe outcome, or be served the new code).

**Backup and restore** read and write the same shared format on either place
(`lib/backup/io.dart` over `AppStorage`): a backup made on sembast restores on the ports and the
other way round, and backups from earlier releases still import (`test/backup_test.dart` runs its
whole suite on both).

The code is in `lib/storage/`: `AppStorage` (what the app keeps, `PortStorage` or
`SembastStorage`), `Records` (the app's keyed records over `kv`, `skills`, `memory` or a sembast
store; the ports have no transaction, so a change that reads and then writes goes through a
`ChangeLock`), `PortVectorStore`, `putChatRecord` (a restored chat is written as it was),
`SwappableBackend` (the backend the stores hold, replaceable for "Delete everything") and
`BlobCollector` (`blob_collect.dart`): the bytes of deleted files are removed by the store's
`blobs.collect`, asked for after the first screen and after a delete. What a delete releases goes
a day or more later (the contract's 24 hour grace); a blob something refers to never does.

## Languages

The whole app - the start screen, the Connect screens, Settings and its tabs, the consents, the
dialogs and notices, a backup's preview, the models on this device - and the chat speak the web
app's 33 languages: English, Russian, Ukrainian, Belarusian, Polish, Czech, Slovak, Croatian,
Serbian (Cyrillic and Latin), Bulgarian, Romanian, Hungarian, German, French, Italian, Spanish,
Portuguese, Dutch, Danish, Swedish, Norwegian Bokmål, Finnish, Greek, Albanian, Catalan, Turkish,
Latin American Spanish, Brazilian Portuguese, Canadian French, Haitian Creole, Quechua and
Guarani. The language is the device's (the first of its languages the app has, matched as the
web app matches a browser's: `es-MX` is Latin American Spanish, `sr-ME` Serbian in Latin
letters, `no` Bokmål; else the nearest - Bosnian → Croatian, Macedonian → Bulgarian -, else
English) until you pick one in Settings → App and data, or the `lang` start-up option names one.
Haitian Creole, Quechua and Guarani are not reviewed by a native speaker yet. None of the 33 is
written right to left; the app lays a language that is out from the right (`appTextDirection`).
Material's own few words (a text field's menu) are English in the three languages Flutter has
none for.

The words are the web app's (`apps/app/src/i18n`): `tool/gen_i18n.mjs` writes them - only the
keys the app uses - with the words only this app has, from `i18n/<tag>.json` (`fl.*` keys; English
in `i18n/en.json`). English is compiled in (`lib/app/i18n/en.g.dart`); every other language is an
asset of its own (`assets/i18n/<tag>.txt`), read when it is picked - before the first screen for
the language the app starts in, as the web app loads a language as a chunk of its own - so a
visitor on the web downloads only theirs. It refuses a key missing in a
language, a placeholder that differs from English's, plural forms other than the language's
(`Intl.PluralRules`) and an `fl.*` key nothing uses. Run it after a change to either (Dart on the
PATH: it formats what it writes); its `--check` is part of `flutter:gen-check`. In code, `tr('key',
{'name': value})` and `trn('key', count)` (`lib/app/i18n.dart`); `test/i18n_test.dart` holds every
language to English's keys, placeholders and plurals, draws the shell in each at 320 px, and
fails on a literal a person reads that does not go through `tr` (text the MODEL reads - tool
descriptions, instructions - stays English, as in the web app, and is named there).

## On the web

The web build is published at **https://agent.dudko.dev/app-flutter/**. `web/index.html` says
what the page is before the app's first frame and to a reader that runs no script;
`web/flutter_bootstrap.js` starts the app (no service worker); `web/auth.html` is where an MCP
server's OAuth sign-in comes back - the one redirect address of the app's client document
(`/oauth/app-flutter.json` on the site); served anywhere else, the web build registers itself. Served under another path, build it with that path:
`flutter build web --wasm --base-href /your/path/`.

## App settings (the assistant changes settings)

Ask for it in words - "use the paper look", "switch web search on", "connect the server at
https://…" - and the assistant proposes the change on a card: the setting's own name and "now →
new", both written by the app, never by the model. Nothing changes until you press **Allow
once**, in every tool consent mode, Autopilot included; the card has no "Always allow". A setting
you changed while the card waited is not overwritten. After a change the answer keeps a line saying
what changed, with **Undo** where it can go back. A change that rebuilds the assistant (language,
models, tools) does not cut the answer being written: it goes on, and the change holds from your
next message.

- **What it can change**: appearance, language, the chat's model and the model per role (only of
  providers you connected, or "Auto"), who makes pictures and what happens when you ask for
  one, web search (the card says it costs money), read aloud and the voice, dictation, memory,
  helper agents, Run JavaScript, SQL tables, Files, each skill.
- **What it can do**: connect an MCP server by its address (when the server wants a key or a
  sign-in, the app's own form opens and you type it there), switch a server off, open the form
  that connects a provider, open a Settings page. While you have something typed and not saved in
  Settings, it opens neither a page nor the server's form over it.
- **Never**: the tool consent mode, per-tool permissions, consent for a server's skills, keys and
  headers, budgets and limits, backup and restore, "Delete everything", and its own switch.

It is on by default. Its switch and the list of what it may do are on **Settings → MCP
servers**, in the card **App settings** - built into the app, not a server: no address, not
counted among your servers, and no server of yours can take its name. Each row there is "Ask
every time" ("Reads only" for looking at the settings) or "Off". Off altogether, the model gets
no tool and no word of it. Settings → Tools says whether it is on and leads
there. It belongs to an agent on this device: with an agent on a server it is not offered.

Why the card: a web page, a file or a tool's result can tell a model to do something - connect a
hostile server, change the model. It can then only propose it, and you see the whole address
(its host set apart, look-alike letters written out) before anything is contacted. The switch and
the list are in a backup with the other settings.

## SQL tables

`run_sql`, `sql_tables` and `sql_load_file`, as the app has them: SQL over an in-memory SQLite
database that lasts for one task (a run), for data in rows and columns - totals, grouping,
ranking -, and a CSV, TSV, JSON or JSON Lines file of the workspace loaded into a table. Read-only
for consent (nothing outside the task's own database changes). The guards are the app's: no
ATTACH, no extensions, no temporary tables, pragmas from a short list, a 64 MB database, a 10 s
call (a call past it ends the task's database), 200 rows and 32,000 characters of answer.

- Off the web: SQLite compiled from source when the app is built, by
  [`dudko_agent_sqlite`](../../packages/agent-dart-sqlite)'s build hook (a C compiler, nothing
  downloaded), each task's database in an isolate of its own.
- On the web: the app's own SQL worker (`apps/app/src/tools/sql/sql.worker.ts` on
  `@sqlite.org/sqlite-wasm`), bundled into `web/sqlite/` by `node tool/sql_worker.mjs` (the nx
  target `flutter:build-web` and the site's build run it first; it needs the monorepo's
  `pnpm install`, and the folder is not committed). A call past its time terminates the worker.

Built and tested: the package's tests on Linux (a test per guard), the switch and the tools in
this app's tests, the web build. Not built here: Android, iOS, macOS and Windows (the same hook
and sources; `flutter-platforms.yml` builds them).

## Files

The workspace, as the app has it (Settings → Tools → Files, on by default): what
you attach (with "+", files dropped onto the chat - on a computer, the web and Android - or pasted into the box:
files copied in the file manager, a screenshot; the same checks for all three, and the
attachments switch turns all three off) is kept in the app's files, the assistant reads and saves files (`fs_*`), and the Files
panel shows them. Off: none of the file tools, nor a tool on a file (`sql_load_file`,
`search_files`; the core's own `transcribe_audio` is excluded too), no Files panel or its button,
an attachment goes with its message only and is not kept (a long text goes whole), no reference
picture for an image model, and the instruction's file lines are the app's "files are off" ones -
a picture is never drawn as SVG, since that writes a file. The pictures an image model makes still
go to `/media` and show under the answer. Turning it off deletes nothing: the files are back when
it is on again. Tested in this app's tests (`test/tools_test.dart`, the switch in
`test/demo_app_test.dart`).

The saved chats' panel and the Files panel each have a search field - the chat library's, on by
default, each switched off under the chat's parts in Settings: plain words matched on this device,
in titles and messages, in names and in the text of text files
([how it searches](../../packages/agent-flutter/README.md#search-in-the-panels)). It is for the
person; the agent's own `search_files` / `search_chats` are the ones under Memory.

## PDFs

As the app has it: EVERY attached PDF is read as text on the device (the composer's
`convert: 'always'`), so the model reads text whatever it is. Up to 40,000 characters it goes into
the message whole (`report.md`); a longer one goes as its beginning (`report.excerpt.md`), which
names where the whole text is - `/attachments/report.md`, read further with `run_js` or, with that
off, `fs_read`. Pages with no text (a scan's) are named at the top of the text; a PDF that is all
scan is refused in words (the app reads such pages as pictures for a model that reads pictures -
not here yet). When the message is SENT, the original (up to 10 MB) and a long document's whole
text are kept in the workspace beside it, all or nothing, and "Search my files" finds the words of
the whole text. Files off: the text goes with the message only, and a long one says that the rest
is not kept. An agent on a server gets the PDF itself.

The bounds (`lib/files/pdf.dart`, a `guard:` test each in `test/pdf_test.dart`, mutation-checked):
50 MB for the original before anything is read, a file that does not start like a PDF refused
without being opened, 2,000 pages read (the text says when there were more), one minute for the
whole reading, the kept text cut to what one file of the workspace holds. A damaged or
password-protected PDF is one sentence - never a crash.

The engine is [pdfrx](https://pub.dev/packages/pdfrx) (MIT) on PDFium, ONE code path on every
platform, off the UI isolate: pdfrx's background isolate on Android, iOS, macOS, Linux and Windows,
a Web Worker on the web (`lib/engines/pdf_engine.dart`). What is downloaded to build it - nothing
at run time:

| What                                                                | Where from                                                                          | When                                                          | Licence                                                                      |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| PDFium chromium/8125 (Android, Linux, Windows)                      | github.com/bblanchon/pdfium-binaries, checked against the hashes `pdfium_dart` pins | `pdfium_dart`'s build hook, on every build and `flutter test` | PDFium BSD-3-Clause / Apache-2.0; the build MIT; the libraries in it below   |
| PDFium's XCFramework chromium/8125 (iOS, macOS)                     | github.com/espresso3389/pdfium-xcframework                                          | `pdfium_flutter`'s pod, at `pod install`                      | the same                                                                     |
| `pdfium.wasm`, `pdfium_worker.js`, `pdfium_client.js` (web, 5.2 MB) | inside the pdfrx package from pub.dev, served from the app's own origin             | with the packages                                             | PDFium's (as above, plus Emscripten's runtime, MIT); the scripts pdfrx's MIT |
| pdfrx, pdfrx_engine, pdfium_dart, pdfium_flutter                    | pub.dev                                                                             | with the packages                                             | MIT                                                                          |

The libraries built into PDFium, each notice on the app's licence page (copied from the pinned
archive into `assets/licences/pdfium/`, registered by `lib/engines/pdf_licences.dart`): Abseil
(Apache-2.0), Anti-Grain Geometry (its permissive licence), Dragonbox (Apache-2.0 with the LLVM
exception, or Boost), fast_float (MIT), FreeType (the FreeType Project Licence), HarfBuzz (MIT),
Highway (Apache-2.0), ICU (Unicode), Little CMS (MIT), libjpeg-turbo (IJG, BSD-3-Clause), OpenJPEG
(BSD-2-Clause), libpng (libpng), LLVM libc (Apache-2.0 with the LLVM exception), simdutf (MIT),
zlib (zlib). The pdfrx packages' MIT notices are there as every package's are. Tested: the guards
with a fake engine, the real engine on PDFs the test writes (a page with no text, the page bound,
damaged files) on Linux, the search finding the kept text, and the notices on the licence page.

## Search by meaning on this device

"On this device" in Search by meaning's provider list, drawn as the app's picker draws it: its model
with its state (`Download · 129.1 MB` - `240.7 MB` on iOS / macOS -, `Downloading 42%`,
`Downloaded`), the download's consent
attached under the picker (the size, where from, where it is kept, the licence with a link; only
its confirm downloads, Cancel or "Keep the current choice" fetch nothing), the progress with Stop,
"Manage downloads" with the size on the device and Delete (asked first). The model is chosen only
once it is whole on the device; turning search by meaning on asks no provider's consent, since
nothing leaves the device. Deleted (or gone), search by meaning turns itself off and says why -
never a provider in its place. Allowed in store builds: nothing is downloaded until you ask.

**The model** (`lib/search/device/catalog.dart`), the app's entry exactly: Xenova's ONNX conversion
of [intfloat/multilingual-e5-small](https://huggingface.co/intfloat/multilingual-e5-small) (MIT),
pinned to revision `761b726dd34fb83930e26aab4e9ac3899aa1fa78`, four files by size and SHA-256 -
`config.json`, `tokenizer_config.json`, `tokenizer.json` (17,082,730 bytes) and
`onnx/model_quantized.onnx` (118,308,185 bytes), 129.1 MB in all - from `https://huggingface.co`
only. Never bundled. On iOS and macOS the same model at the same revision with its float16 weights
in place of the 8-bit ones (`e5SmallFp16`: `onnx/model_fp16.onnx`, 235,336,732 bytes, SHA-256
`0e0fe349…`; 240.7 MB in all, the size its consent says), which CoreML computes on the graphics
chip - no execution provider takes the 8-bit graph; everywhere else (Android, Linux, Windows, the
web) the 8-bit weights, smaller and faster on the CPU, so nobody downloads the larger file to run
it on the CPU (`deviceEmbeddingModelFor`). The float16 vectors are the app's within a cosine of
0.995 (0.9951-0.9970 on `test/fixtures/e5_vectors.json`; the same results ranked first on a set of
queries, similarities within 0.02), and are kept under a key of their own
(`device|multilingual-e5-small@<commit>+fp16|384`): vectors of the other weights are made again,
never mixed. Their download asks its own consent, and deletes the 8-bit weights kept from before
(only that file: `DeviceModel.replaces`).

**The download** (`lib/search/device/download.dart`, a security boundary: a `guard:` test per line
in `test/device_embedding_test.dart`, mutation-checked): only after the consent for this model at
its size; only the model's own address at its revision; every redirect judged (https on
`huggingface.co`, `hf.co` or `*.hf.co`, at most 5), the browser's landing address judged too;
status 200; the bytes counted as they arrive and refused past the file's size, the exact size at
the end; SHA-256 hashed as they arrive; a file kept only whole (a `.part` renamed, or a Cache API
entry put at the end). Stop keeps the files that arrived whole (the next download goes on from
there); another revision's files are deleted, and the same model's other weights the downloaded
ones replace. Off the web the files are under the app's support
directory (`device-models/huggingface.co/…`), on the web in the Cache API
(`dudko-agent-demo-device-models`).

**The model running** - as the app's pipeline: the XLM-R SentencePiece Unigram tokenizer in Dart
(`tokenizer.dart`, with Unicode NFKC from Node's tables, `nfkc.g.dart`), held to the app's own
tokenizer by fixtures (`test/fixtures/e5_tokenizer.json`, written by `tool/gen_e5.mjs` with the
app's transformers.js); `query: ` / `passage: ` prefixes; a part cut at 1,000 characters / 480
tokens, a longer text the mean of its parts; 8 texts a batch; mean pooling over the mask and L2
normalisation; 384 numbers. Each file's SHA-256 is checked again before the session is made (a
file that does not match is deleted: the model is then "not here"). Off the UI isolate: an isolate
over ONNX Runtime's C API through this app's own `dart:ffi` binding (`ort_ffi.dart`: API version
16, telemetry off, threads half the cores up to 4) on Android, iOS, Linux, macOS and Windows; a module Web
Worker on the web (`tool/ort/e5-worker.js`: the runtime's WebAssembly checked by its SHA-256, one
thread, no WebGPU). Measured against the app's vectors (`test/fixtures/e5_vectors.json`): native
ONNX Runtime 1.31.1 cosine > 0.9999 (`test/e5_engine_test.dart`, which runs when
`DUDKO_ORT_LIBRARY` and `DUDKO_E5_ROOT` are set); onnxruntime-web in Chrome 0.997-0.999 against the
vectors made under Node (its WebAssembly kernels round the 8-bit model differently). The 8-bit
model quantizes per batch, so a text's vector moves a little with the batch it is in - the app's
does too. On macOS only on Apple silicon: Microsoft ships no x86_64 macOS library of 1.31.1, so
an Intel Mac does not list "On this device" (the app checks the processor and never loads it).

What is downloaded to build or run it - every binary from Microsoft, pinned:

| What                                                                                                | Where from                                                                                                                                                                                                                                                             | When                                                                                                                                       | Licence                |
| --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------- |
| `libonnxruntime.so` 1.31.1 (Linux x64 / arm64)                                                      | github.com/microsoft/onnxruntime releases, `onnxruntime-linux-{x64,aarch64}-1.31.1.tgz`, SHA-256 `c849e36a…bdc9` / `5317505e…0c78` (the same library as NuGet `Microsoft.ML.OnnxRuntime` 1.31.1)                                                                       | `linux/onnxruntime.cmake`, at `flutter build linux` (cached in `~/.cache/dudko-agents/onnxruntime`)                                        | MIT; ThirdPartyNotices |
| `onnxruntime.dll` 1.31.1 (Windows x64 / arm64)                                                      | the same releases, `onnxruntime-win-{x64,arm64}-1.31.1.zip`, SHA-256 `5869e26b…4b2c` / `817f4129…143f7f`                                                                                                                                                               | `windows/onnxruntime.cmake`, at `flutter build windows`                                                                                    | MIT; ThirdPartyNotices |
| `onnxruntime.xcframework` 1.31.1, the static library of the device's or the simulator's slice (iOS) | NuGet `Microsoft.ML.OnnxRuntime` 1.31.1 from api.nuget.org (159,626,394 bytes, SHA-256 `6871ccbc…7c679a`; NuGet's own SHA-512 of it matches), its `runtimes/ios/native/onnxruntime.xcframework.zip` (SHA-256 `d871ff5f…a3a4`), each slice pinned too                   | `tool/ort_apple.sh`, Runner's build phase "ONNX Runtime", at `flutter build ios`; linked into the app (`ios/Flutter/OnnxRuntime.xcconfig`) | MIT; ThirdPartyNotices |
| `libonnxruntime.dylib` 1.31.1 (macOS, Apple silicon)                                                | the same NuGet package, `runtimes/osx-arm64/native/` (SHA-256 `2685dc29…6fdc`)                                                                                                                                                                                         | `tool/ort_apple.sh`, at `flutter build macos`; copied into the app's `Frameworks/` and signed with the app's identity                      | MIT; ThirdPartyNotices |
| `onnxruntime-android` 1.31.1 AAR (Android)                                                          | Maven Central `com.microsoft.onnxruntime:onnxruntime-android`, SHA-256 `d4d50660…7b49` checked by `checkOnnxRuntime`                                                                                                                                                   | Gradle, at `flutter build apk`                                                                                                             | MIT; ThirdPartyNotices |
| `ort.wasm.bundle.min.mjs`, `ort-wasm-simd-threaded.wasm` (web, 3.8 MB gzipped)                      | npm `onnxruntime-web` 1.31.0-dev.20260914-8d85527a0 - the app's own pinned dependency, nothing new downloaded - copied by `tool/ort_worker.mjs` (each file's SHA-256 pinned) into `web/ort/`, served from the site's own origin, loaded only when the model first runs | with `pnpm install`                                                                                                                        | MIT                    |
| multilingual-e5-small (the four files above)                                                        | huggingface.co, revision-pinned, SHA-256                                                                                                                                                                                                                               | at run time, only on your request                                                                                                          | MIT                    |

ONNX Runtime's LICENSE and ThirdPartyNotices.txt (copied from the NuGet package) are on the app's
licence page (`lib/search/device/licences.dart`, `assets/licences/onnxruntime/`); the model's
licence is named and linked on its row and in its consent. The Android AAR also declares
`ACCESS_NETWORK_STATE` and a telemetry initializer for its Java API; the app removes the
initializer in its manifest and opens the native library itself, telemetry off.

**ONNX Runtime's telemetry is off before its library is loaded.** Microsoft's Linux, macOS and
iOS libraries of 1.31.1 carry its 1DS telemetry client: creating the runtime's environment starts
an uploader to `mobile.events.data.microsoft.com`, queues a "ProcessInfo" event (OS, CPU, memory,
whether it runs in a container) and keeps a device id under `~/.cache/Microsoft/DeveloperTools/`

- before `DisableTelemetryEvents` can be called on that environment. The one full opt-out is the
  process's environment variable `ORT_DISABLE_TELEMETRY=1` (`core/platform/telemetry_1ds.cc`,
  `telemetry_environment.h` at v1.31.1): `ort_ffi.dart`'s `disableOrtTelemetry` sets it through the
  C library inside `OrtLibrary.open`, the one place the library is opened (in the engine's isolate),
  before `DynamicLibrary.open` (on iOS, where the library is linked into the app, before its first
  symbol is looked up: the client starts with the environment, not with the process), and refuses
  to go on when it did not take; `DisableTelemetryEvents`
  is called as well. `test/ort_telemetry_test.dart` holds it (mutation-checked). Measured on Linux
  x64 with a real inference, every proxy pointed at a local sink and `strace -e connect`: without
  the opt-out the process connected to `mobile.events.data.microsoft.com:443` four times within a
  minute and wrote that device id; with it, no connection to Microsoft and no file. Android's
  library has the same client but needs a Java HTTP client that only the AAR's initializer (removed
  above) sets up; the variable is set there too. Windows' DLL has no 1DS client (no collector
  address, no WinHTTP / WinINet / socket imports: only ETW's TraceLogging provider, which stays on
  the machine). onnxruntime-web has no telemetry (its only `fetch` loads its own files, which the
  worker hands it instead).

**Graphics chip and accelerators off the web** (`lib/ondevice/accelerator.dart`): automatic, no
setting. A model's part is opened first on an execution provider that Microsoft's library of the
platform already carries - nothing new is downloaded or pinned - and on the CPU whenever that
provider does not load, does not take the graph or fails a run (the run is made again on the CPU,
and the part stays there): the feature never fails for it. Telemetry stays off as above.

| Model (part)                           | iOS / macOS                               | Android     | Linux / Windows |
| -------------------------------------- | ----------------------------------------- | ----------- | --------------- |
| multilingual-e5-small                  | CoreML, CPU and GPU (its float16 weights) | CPU (8-bit) | CPU (8-bit)     |
| mDeBERTa-v3 XNLI (Decisions)           | CPU                                       | CPU         | CPU             |
| LCM-Dreamshaper v7: text encoder, UNet | CPU                                       | CPU         | CPU             |
| LCM-Dreamshaper v7: VAE decoder        | CoreML, CPU and GPU                       | XNNPACK     | CPU             |
| SANA-Sprint 0.6B (computers only)      | CPU (macOS)                               | -           | CPU             |
| speech to text, voices                 | CPU                                       | CPU         | CPU             |

Why so:

- **The 8-bit models stay on the CPU.** multilingual-e5-small's 8-bit weights, mDeBERTa and LCM's
  UNet are dynamically quantized (their work is `MatMulInteger` / `ConvInteger` after
  `DynamicQuantizeLinear`), which neither CoreML, XNNPACK nor NNAPI takes: an accelerator would
  only cut the graph into pieces around the CPU's kernels. So their numbers - and the Decisions
  role's 0.7 threshold, measured on them - are exactly what they were (a `guard:` test holds every
  one of them to the CPU).
- **multilingual-e5-small on iOS / macOS: its float16 weights on CoreML** (CPU and GPU, its
  dimensions free - the batch and the text's length vary), the CPU when CoreML refuses them or
  fails a run. Not on Android: XNNPACK computes on the
  CPU too, where the 8-bit weights are half the size and faster (on an x86-64 CPU the float16
  graph is about three times slower than the 8-bit one).
- **mDeBERTa's float16 weights were measured and are not offered.** Xenova publishes them
  (`onnx/model_fp16.onnx`, 558,802,560 bytes, at the pinned commit), but they answer as the float32
  model does, not as the app's 8-bit one: the same choice on 21 of the 56 labelled questions
  (`apps/app/tests/fixtures/decision-device/questions.json`), entailment logits up to 5.6 apart.
  The 0.7 threshold does not hold for them: at 0.7 the triage is right on 25 of the 30 questions it
  answers (83 %) and the replan on 9 of 16 (56 %), under the app's 90 %; the triage reaches 90 %
  only from 0.94 and the replan nowhere below 0.994 (8-bit weights: 9 of 9 at 0.7, the replan never
  answering). The Decisions role would need its own threshold, measured in the app first.
- **LCM's VAE decoder** is float32 convolutions - 8.8 s of a 45 s picture on this machine's CPU
  (two threads), about a fifth. On iOS / macOS it is a CoreML ML Program on the CPU and the GPU
  (`MLComputeUnits` `CPUAndGPU`): never the Neural Engine, which computes in float16, and no
  low-precision accumulation. On Android XNNPACK (float32 kernels on the CPU's SIMD, in ONNX
  Runtime's own threads). Its free dimensions are fixed to the one shape the painter runs (a 64 ×
  64 latent), so the provider sees static shapes.
- **Not NNAPI** (in the AAR too): deprecated since Android 15, ONNX Runtime's NNAPI provider refuses
  dynamic shapes, and per vendor driver it drops to the slow `nnapi-reference` CPU or to float16.
- **SANA-Sprint** stays on the CPU: its text encoder is 4-bit (`MatMulNBits`, which CoreML does not
  take) and its 1.2 GB float16 transformer has not been seen to compile under CoreML.
- **Windows stays on the CPU.** DirectML needs Microsoft's `Microsoft.AI.DirectML` redistributable
  (`DirectML.dll`), under the Microsoft Software License Terms - a proprietary licence (Windows and
  Xbox only, no reverse engineering, its own data-collection clause), not an open-source one - and
  `Microsoft.ML.OnnxRuntime.DirectML` stops at 1.24.4, older than the app's 1.31.1. Read again from
  the packages themselves (`Microsoft.AI.DirectML` 1.15.4's `LICENSE.txt`): 1(a) use and
  distribution solely on Windows and Xbox, inside applications; 2(a) the software "may collect
  information about you and your use of the software, and send that to Microsoft" - opting out of
  "many of these scenarios, but not all" -, and features that collect users' data oblige the app
  to notify them; 3 no reverse engineering, no removing Microsoft's notices, no distribution beyond
  1; 4 export restrictions; 6 updates; 7 binding arbitration. And no DirectML build of 1.31.x
  exists (neither on NuGet nor among the GitHub release's archives): it would mean ONNX Runtime
  1.24.4 on Windows. Both are obligations an MIT library does not bring. **Linux** stays on the
  CPU: Microsoft's GPU builds are CUDA's, hundreds of megabytes.

Checked: the choice and the fall back over fakes (`test/ort_accelerator_test.dart`, mutation-checked);
on the real Linux library (`test/ort_accelerator_real_test.dart`, `DUDKO_ORT_LIBRARY`, and
`DUDKO_LCM_VAE` for the decoder, `DUDKO_E5_ROOT` for e5's float16 weights) CoreML and XNNPACK are
refused ("not supported in this build") and the same graph runs on the CPU with the same output
(e5's float16 vectors on the CPU's fall back: the app's float16 pipeline's to a cosine of 0.99999,
`test/e5_engine_test.dart`); on macOS CI's "macOS" job runs it on the app's own dylib: CoreML
opens, LCM's decoder on it is held to the CPU's picture (within a level of 255 on average) and e5's
float16 weights on it to the CPU's vectors (the runner has no GPU, so CoreML computes on its CPU
there). Built only, never run: CoreML on iOS, XNNPACK on Android - nobody has run them on a phone
yet.

## Run JavaScript

`run_js`, as the app has it: the core's sandbox, a small JavaScript program for an exact result
(arithmetic, dates, counting, parsing), with the app's limits - 10 s, 64 MiB, 8,000 characters of
output, 20,000 of code - no network, no packages, and the workspace's files through
`fs.readFile` / `fs.writeFile` / `fs.readdir` and `import` by path, each passing the consent of
`fs_read` / `fs_write`. Off: no sandbox at all, and `run_js` is excluded as well. The instruction's
"How you compute" lines are the app's for the tools that are on.

- Off the web: QuickJS (quickjs-ng, MIT) compiled from source when the app is built, by
  [`dudko_agent_quickjs`](../../packages/agent-dart-quickjs)'s build hook (a C compiler, nothing
  downloaded), each run in an isolate of its own.
- On the web: the app's own sandbox worker (`apps/app/src/sandbox.worker.ts`: the browser core's
  `@dudko.dev/agent-web/sandbox-worker` on quickjs-emscripten, MIT), bundled into `web/sandbox/` by
  `node tool/sandbox_worker.mjs` from the core's source (the nx target `flutter:build-web` and the
  site's build run it first; it needs the monorepo's `pnpm install`, and the folder is not
  committed). QuickJS's debug and asyncify variants are left out, as the app's build leaves them.

Built and tested: the package's tests on Linux (a test per guard), the switch, the limits and the
instruction in this app's tests, a real run on Linux's engine (`test/js_engine_test.dart`: a
program, a workspace file read and written, the time limit), the web build. Not built here:
Android, iOS, macOS and Windows (the same hook and sources; `flutter-platforms.yml` builds them).

## Images

`generate_image`, as the app has it (Settings → Images, on by default): the core's media
(`config.media`) with the image model of a connected provider that makes pictures - the one you
chose, else the chat's provider, else the first that can - picked from its listing as the app
picks it (`lib/app/images.dart`: Google AI's Gemini image models, a released Flash first;
OpenAI's GPT Image before DALL·E; one of your servers' image models, where its listing has one
or its form names it; your gateway's Workers AI picture models, the one typed on its form first,
else FLUX.1 schnell), at most four pictures a run, written to the workspace's
`/media`. Each picture is paid for with your key: the image model reads that provider's key from
the vault at each call, bound to that provider and its endpoint (`ImageKeyStore`, a test per
guard in `test/images_test.dart`). A model that takes reference pictures (Gemini's, GPT Image)
is told it may get your photo with the prompt, and Settings says so. The instruction carries
the app's picture lines - what `generate_image` is, an SVG drawn into `/media` when there is
none or it failed for good - and, with an image model, the rule of your choice (ask once per
chat, always generate, always draw) and the one about your own pictures. Off: no
`generate_image`, and the assistant draws.

Not here, unlike the app: OpenRouter's image models and the router behind the
app's `generate_image` (its list of every image model available now, and a model named in the
chat). The app's pictures made on the device are here, each where it can run (below).

### Pictures on this device

The app's four models, every one listed on every platform with where it runs - "Model on this
device" under "On this device" in Images' Provider; one that does not run here is shown with why
(`lib/pictures/picture_catalog.dart`, `pictureFit`):

| Model                                                                              | Web build               | macOS / Linux / Windows                                  | Android / iOS                                                             |
| ---------------------------------------------------------------------------------- | ----------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------- |
| Janus-Pro-1B (DeepSeek Model License), 384 px, 1.5 GB                              | WebGPU                  | web build only                                           | web build only                                                            |
| LCM-Dreamshaper v7 (CreativeML OpenRAIL-M), 512 px, 1.4 GB                         | processor (WebAssembly) | processor (ONNX Runtime); the decoder on CoreML on macOS | processor (ONNX Runtime); the decoder on CoreML (iOS) / XNNPACK (Android) |
| FLUX.2 klein 4B (Apache-2.0), 512 px, 6.1 GB                                       | WebGPU with shader-f16  | web build only                                           | web build only                                                            |
| SANA-Sprint 0.6B (Apache-2.0; its text encoder under Gemma's terms), 1024 px, 3 GB | WebGPU with shader-f16  | processor (ONNX Runtime), about 6 GB of memory           | computers only                                                            |

On the web the three graphics-chip models run on the web app's OWN code - its `flux.ts`, `sana.ts`
and transformers.js on onnxruntime-web's WebGPU build - bundled by `tool/picture_worker.mjs` into
`web/pictures/` (git-ignored; the build's WebAssembly is the app's pinned one, checked by SHA-256,
6.8 MB with the worker, loaded only when such a model first runs), each stage in a worker of its
own that ends after it (`lib/pictures/gpu_web.dart`): the worker reads only the model's pinned
files, from the same guarded download's store, each checked by size and SHA-256 again. Each consent
is the web app's own words for that model, its licence named and linked, what it forbids said
first, SANA-Sprint's second licence (the Gemma Terms of Use) linked too. Off the web, SANA-Sprint is
the app's `sana.ts` ported (`lib/pictures/sana.dart`): Gemma's tokenizer in Dart
(`lib/pictures/gemma_tokenizer.dart`, held to transformers.js on the real `tokenizer.json` by
`tool/gen_pictures.mjs` and `test/fixtures/sana_tokens.json`), the 4-bit embedding table read row
by row from the file, then the encoder, the transformer's two steps and the decoder, each stage's
runtime started and let go in turn - on a computer only, since its stages need several gigabytes.
Janus-Pro's generation loop is transformers.js' own and FLUX.2 klein's transformer alone is 4.1 GB
of 8-bit weights with 16-bit math for the graphics chip: neither is offered off the web. ONNX
Runtime off the web runs on the CPU but for LCM's decoder (CoreML on iOS / macOS, XNNPACK on
Android: "Graphics chip and accelerators off the web" above). Not run on
a real graphics chip or with SANA-Sprint's real weights from this app yet; the stages, the worker's
protocol, the consents and the guards are tested over fakes (`test/device_picture_models_test.dart`).

"On this device · LCM-Dreamshaper v7" in Images' Provider (`lib/app/images_ui.dart` over
`lib/ondevice/device_option_picker.dart`, the app's device row): not here yet, it downloads first -
its consent attached under the picker (1.4 GB, Hugging Face as the source, where the files are kept,
its licence named with a link, and what CreativeML OpenRAIL-M's Attachment A forbids), only its
confirm downloads -, chosen once it is whole, Delete asked first under "Manage downloads". Chosen and
gone, no picture is made - never a provider in its place - and Settings says so with one click to
download it again. In use, `generate_image`'s model is the device's (`lib/pictures/pictures.dart`,
provider `device`): nothing is sent and it costs nothing; the instruction carries the app's line
about it (one 512 × 512 picture, a few minutes, an English prompt, no reference pictures). Each
picture starts the runtime and lets it go after; the chat's Stop, or its own bound of 15 minutes
(the core's media timeout is 16 for it), closes the runtime at once. While a picture is made, a
line above the composer says how far it is, as the web app's (`lib/pictures/device_image_line.dart`):
"Loading LCM-Dreamshaper v7 on this device…", then "Making the picture on this device: N%" with a
bar - each of the model's four steps and its decoder reported as it ends - and its own Stop, which
stops that picture only: the tool tells the model the person stopped it, and the answer goes on.

**The model** (`lib/pictures/picture_catalog.dart`): the app's entry exactly -
`davidb727/lcm-dreamshaper-v7-int8` @ `d3bc0838…`, the text encoder, the UNet (with its external
data; the one part at int8 - the encoder and the decoder are float32) and the VAE decoder, the CLIP
vocabulary and merges; sizes and SHA-256 pinned, from
`https://huggingface.co` only, through the same guarded download as search by meaning. Licence:
CreativeML OpenRAIL-M (SimianLuo/LCM_Dreamshaper_v7).

**The pipeline**, ported from the app's `lcm.ts` (`lib/pictures/lcm.dart`): CLIP's byte-level BPE
tokenizer (NFC - a generated canonical table, `lib/search/device/nfd.g.dart` -, the JS whitespace,
lowercase), the four LCM steps (999, 759, 499, 259) on the scaled-linear schedule with the guidance
embedding at 8, seeded Gaussian noise, the VAE (latents / 0.18215), RGB and a PNG
(`lib/pictures/png.dart`). The same ONNX Runtime as the other models: an isolate off the web
(`lib/ondevice/parts_native.dart`, every file's SHA-256 checked again before the sessions), the web
worker (`tool/ort/stt-worker.js`, its parts now `text`, `unet`, `vae` too) on the web. Held to the
TypeScript: `tool/gen_device_extras.mjs` runs the app's `lcm.ts` and writes `test/fixtures/lcm_*.json`
(the maths, the tokenizer on every piece reachable; with `--model <root> --lcm` a whole picture from
the app's pipeline on onnxruntime-node, seed 42). **Run for real** on this machine's CPU (Linux x64,
native ONNX Runtime 1.31.1, through the app's isolate): a picture in 73 s (about 30 s to check and
load 1.55 GB, 10.5 s a step, 11 s to decode); the app's own pipeline made the same picture in 31 s
on onnxruntime-node, and the two thumbnails matched to 0/255. Not run in a browser yet (a single
WebAssembly thread will take many minutes), nor on a phone.

## Decisions on this device

"Use a decision model" → "Answered by": a connected provider with a decision model (its key is
read at each question; one the chat is not on is allowed first - `lib/decisions/decision_models.dart`)
or "On this device · mDeBERTa-v3 XNLI" (`lib/decisions/decision_ui.dart`, the same picker and consent
as pictures: 338.6 MB, MIT, MoritzLaurer/mDeBERTa-v3-base-xnli-multilingual-nli-2mil7). On the
device it is the app's Decisions role: the core's `decisionModel` is the classifier
(`lib/decisions/classifier.dart`), `planning` is `auto` (the triage - does a message need a plan -
is asked of it, as the app does) and its answer is used at a probability of **0.7** or more - the
threshold the app measured - else the chat's model decides. The hypotheses, the premise and the
distribution over the options are the app's `nli.ts` (`lib/decisions/nli.dart`); the DeBERTa
Unigram tokenizer (`lib/search/device/tokenizer.dart`, beside e5's) and the batch are held to
transformers.js by fixtures from the same generator. Never used for consent. Chosen and gone, there
is no decision model - never Google's in its place. 2 to 12 options; a question outside that, or a
model not here, never reaches the runtime (the core falls back to the chat's model). The first
question loads the model (5.6 s on this machine with the hash check), so the app loads it as soon
as the agent is built with it; then a question takes about 80 ms. **Run for real** on this
machine's CPU (native ONNX Runtime): the logits match the app's to 1e-6.

The downloads of both models are the same security boundary as search by meaning's (only an
offered model, only after its consent and once, only `huggingface.co` / `*.hf.co`, the exact size,
the SHA-256): a `guard:` test per line in `test/device_decision_test.dart` and
`test/device_pictures_test.dart`, mutation-checked, and the settings in
`test/device_ondevice_settings_test.dart`. The real runs are opt-in tests
(`test/decision_real_test.dart`, `test/pictures_real_test.dart`: `DUDKO_ORT_LIBRARY`,
`DUDKO_MODEL_ROOT`).

## A model on this device

The two packages bring no engine: `dudko_agent` has the seam (`OnDeviceRuntime`),
`dudko_agent_flutter` the controller and the progress bar (`LocalModelController`,
`ModelLoadBar`), and an engine is the app's - here, `lib/engines/`:

- **The web: the browser's built-in model** (`prompt_api_web.dart`; the Prompt API of Chrome and
  Edge on a computer). It is the BROWSER's own model - Chrome's is Gemini Nano, Edge's Phi-4-mini
  -, downloaded, kept and updated by the browser: no package and no download of ours, and what you
  write to it is sent nowhere. The connect screen names it per browser (the browser's brands,
  else its user agent - only to name it; whether it runs is the API's answer;
  `lib/device_chat/built_in.dart`), says whether it is here (`availability()`: on this device /
  not downloaded yet - the browser downloads it on Start / being downloaded / cannot run here) and,
  where the browser has no Prompt API, what is needed in plain words (Chrome 148 or later on a
  computer, the flags of an earlier Chrome and of Edge Canary / Dev; phones have none). Start only
  where it can run. Written against the documented API and tested in Chromium against a scripted
  `LanguageModel` (`test/web/prompt_api_web_test.dart`) and on the screen with a scripted answer
  (`test/built_in_model_test.dart`); **not yet run against a real built-in model**.
- **The web: WebLLM's catalogue on the graphics chip** (`lib/device_chat/`), under the
  browser's own model on the same screen - the web app's "Chat on this device" (`apps/app`'s
  `device-chat/`): the same models, names, builds and licences (`catalogue.g.dart`, GENERATED by
  `tool/gen_device_chat.mjs` from the app's `catalogue-data.ts` / `licence-data.ts`; its
  `--check` is in `flutter:gen-check`), the same short list (about 4B parameters and up; the rest
  under "Show all models"), the same rule of what runs on this graphics chip (`catalogue.dart`,
  held to the app's own answers by `test/fixtures/web_chat_fit.json`), the WebGPU check before
  anything is offered, a consent before a download (its size, the two hosts - `huggingface.co`,
  `raw.githubusercontent.com` -, the licence and its link), the progress with Stop, whether the
  browser keeps it, Delete, and "Use it for the chat". It runs the web app's OWN worker
  (`device-chat.worker.ts`: WebLLM 0.2.89 and `@browser-ai/web-llm` 3.0.4, its fetch gate and
  cache names) and its page code (the WebGPU probe, the models' records in Cache Storage),
  bundled by `tool/device_chat_worker.mjs` into git-ignored `web/device-chat/` with their
  licences (`THIRD-PARTY-LICENSES.txt`: today Apache-2.0, MIT and 0BSD; the script refuses any
  licence but MIT, ISC, Apache-2.0, BSD and 0BSD); the page module is imported when that connect screen first opens, the worker (6.2 MB)
  only at a download or a chat. Its caches are this app's (`dudko-agent-demo-device-chat-`), not
  the web app's on the same origin. `web_chat.dart` is the DOWNLOAD POLICY on the Dart side (only
  a model of the catalogue named to the worker, a download only after the consent's yes for that
  model, once, and only for a model that runs here, the catalogue's window, a chat's load never
  downloading): a `guard:` test per line in `test/web_chat_test.dart`, mutation-checked, over a
  fake worker. The browser's model and these share one device controller
  (`BrowserDeviceRuntime`). Nothing of it in a native build (`web_chat_platform.dart`, a
  conditional export). **Not yet run against a real GPU from the Flutter build** (the worker is
  the web app's own).
- **Android, iOS, macOS, Linux, Windows: llama.cpp**, through
  [`dudko_agent_flutter_llamadart`](../../packages/agent-flutter-llamadart) (an `OnDeviceRuntime`
  over [`llamadart`](https://pub.dev/packages/llamadart): GGUF models, streaming, the model's own
  chat template). `lib/engines/llama_runtime.dart` is this app's side of it - which models, where
  they are kept, what a download may do; `lib/device_models.dart` / `device_models_panel.dart` the
  picker. A conditional import (`lib/engines/llama.dart`) keeps all of it out of the web build.

### The flow off the web

Choose **Chat on this device** on the start screen (or Settings → Providers):

1. **Pick a model.** A list, the models that fit this device's memory first (below), each row with
   the model's licence and what the download weighs, and "A file on this device" for a GGUF of your own (the system's file picker; nothing is
   downloaded for it).
2. **Agree.** Before a byte is fetched the app asks: the size, the host it comes from
   (`huggingface.co`), that it is kept in the app's own storage on the device, that you can stop
   the download and delete the model, and the model's licence. The app does not look at whether
   the connection is Wi-Fi or metered - the text says so. Cancel, or a tap outside, fetches nothing.
   A stopped download asks again before it goes on.
3. **Download.** The progress bar (`ModelLoadBar`) with "Stop the download"; a stop keeps the part
   and "Continue the download" takes it up from there (when the server still serves the same
   file). A failure is said in words under the model, and the button is there to try again.
4. **Start the chat.** The model is loaded, the chat runs on it (the button folds the card): no
   key, nothing you write leaves the device. Tools go through the core's prompted mode; a model
   under about 4B parameters often does not manage them, which is why none is offered.
   One answer at a time is the engine's rule: the chat starts no second run while one goes, and a
   model on the device gets no `/orchestrate` (a graph of agents asks for several answers at once).
5. **Delete.** "Delete the model" on a downloaded model's row (after a question) removes its files;
   a model that is loaded is unloaded first. The list also says how much the models take.

The models are kept under `getApplicationSupportDirectory()/models/<the model's id>/`.

### The models offered

Instruct models in GGUF (Q4_K_M) of about 4B parameters and up, each read on its card for the
licence of the MODEL (the engine's licences are below), and pinned by the repository's commit, the
file's SHA-256 and its exact size - the hub's own record of that file (`lib/device_models.dart`).
"Needs" is the least memory a phone or tablet / a computer should have for it (below):

| Model                                                                                          | File                                      | Size    | Needs (phone / computer) | Licence (the model card)                                                                | Tool call seen in CI                                                   | Commit     |
| ---------------------------------------------------------------------------------------------- | ----------------------------------------- | ------- | ------------------------ | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ---------- |
| [Phi-4 mini Instruct](https://huggingface.co/unsloth/Phi-4-mini-instruct-GGUF)                 | `Phi-4-mini-instruct-Q4_K_M.gguf`         | 2.5 GB  | 8 / 6 GB                 | [MIT](https://huggingface.co/microsoft/Phi-4-mini-instruct/blob/main/LICENSE)           | itself (the job's default)                                             | `78eb92a4` |
| [Qwen3 4B Instruct 2507](https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF)           | `Qwen3-4B-Instruct-2507-Q4_K_M.gguf`      | 2.5 GB  | 8 / 6 GB                 | [Apache-2.0](https://huggingface.co/Qwen/Qwen3-4B-Instruct-2507/blob/main/LICENSE)      | [itself](https://github.com/dudko-dev/agents/actions/runs/50030496798) | `a06e946b` |
| [Qwen3 30B-A3B Instruct 2507](https://huggingface.co/unsloth/Qwen3-30B-A3B-Instruct-2507-GGUF) | `Qwen3-30B-A3B-Instruct-2507-Q4_K_M.gguf` | 18.6 GB | 44 / 29 GB               | [Apache-2.0](https://huggingface.co/Qwen/Qwen3-30B-A3B-Instruct-2507/blob/main/LICENSE) | through Qwen3 4B Instruct 2507                                         | `eea7b2be` |
| [Gemma 3 4B](https://huggingface.co/unsloth/gemma-3-4b-it-GGUF)                                | `gemma-3-4b-it-Q4_K_M.gguf`               | 2.5 GB  | 8 / 6 GB                 | [Gemma Terms of Use](https://ai.google.dev/gemma/terms)                                 | [itself](https://github.com/dudko-dev/agents/actions/runs/50030506019) | `5a3566e7` |
| [Gemma 3 12B](https://huggingface.co/unsloth/gemma-3-12b-it-GGUF)                              | `gemma-3-12b-it-Q4_K_M.gguf`              | 7.3 GB  | 19 / 13 GB               | [Gemma Terms of Use](https://ai.google.dev/gemma/terms)                                 | [itself](https://github.com/dudko-dev/agents/actions/runs/50030567330) | `d15e4c7d` |
| [Gemma 3 27B](https://huggingface.co/unsloth/gemma-3-27b-it-GGUF)                              | `gemma-3-27b-it-Q4_K_M.gguf`              | 16.5 GB | 39 / 26 GB               | [Gemma Terms of Use](https://ai.google.dev/gemma/terms)                                 | through Gemma 3 12B                                                    | `7cd0121f` |
| [Qwen2.5 7B Instruct](https://huggingface.co/bartowski/Qwen2.5-7B-Instruct-GGUF)               | `Qwen2.5-7B-Instruct-Q4_K_M.gguf`         | 4.7 GB  | 13 / 9 GB                | [Apache-2.0](https://huggingface.co/Qwen/Qwen2.5-7B-Instruct/blob/main/LICENSE)         | [itself](https://github.com/dudko-dev/agents/actions/runs/50030524286) | `8911e8a4` |
| [Qwen2.5 14B Instruct](https://huggingface.co/bartowski/Qwen2.5-14B-Instruct-GGUF)             | `Qwen2.5-14B-Instruct-Q4_K_M.gguf`        | 9.0 GB  | 23 / 15 GB               | [Apache-2.0](https://huggingface.co/Qwen/Qwen2.5-14B-Instruct/blob/main/LICENSE)        | through Qwen2.5 7B Instruct                                            | `05244aa5` |
| [Qwen2.5 32B Instruct](https://huggingface.co/bartowski/Qwen2.5-32B-Instruct-GGUF)             | `Qwen2.5-32B-Instruct-Q4_K_M.gguf`        | 19.9 GB | 47 / 31 GB               | [Apache-2.0](https://huggingface.co/Qwen/Qwen2.5-32B-Instruct/blob/main/LICENSE)        | through Qwen2.5 7B Instruct                                            | `2116cbb3` |
| [Llama 3.1 8B Instruct](https://huggingface.co/bartowski/Meta-Llama-3.1-8B-Instruct-GGUF)      | `Meta-Llama-3.1-8B-Instruct-Q4_K_M.gguf`  | 4.9 GB  | 13 / 9 GB                | [Llama 3.1 Community License](https://www.llama.com/llama3_1/license/)                  | [itself](https://github.com/dudko-dev/agents/actions/runs/50030535763) | `bf5b95e9` |
| [Mistral 7B Instruct v0.3](https://huggingface.co/bartowski/Mistral-7B-Instruct-v0.3-GGUF)     | `Mistral-7B-Instruct-v0.3-Q4_K_M.gguf`    | 4.4 GB  | 12 / 8 GB                | [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0)                               | [itself](https://github.com/dudko-dev/agents/actions/runs/50030515073) | `61fd4167` |
| [Ministral 8B Instruct 2410](https://huggingface.co/bartowski/Ministral-8B-Instruct-2410-GGUF) | `Ministral-8B-Instruct-2410-Q4_K_M.gguf`  | 4.9 GB  | 13 / 9 GB                | [Mistral Research License](https://mistral.ai/licenses/MRL-0.1.md)                      | [itself](https://github.com/dudko-dev/agents/actions/runs/50030546450) | `b4e2ea74` |

**How a model gets on the list.** An agent drives its tools through the core's prompted mode, and
a model under about 4B parameters often does not manage it, so none is offered. Above that the
list is held to what was SEEN: `flutter-on-device.yml`'s job "Real tool call" runs the agent's loop
with one tool on llama.cpp on a Linux runner's CPU and asserts the mechanics (the run finished, the
tool ran, its arguments fit its schema, its result reached the model). A runner has about 14 GB of
disk and 16 GB of memory, so it runs ONE member of a family - the smallest of 4B and up it holds
(by hand: the workflow's `tool_model_url` / `tool_model_sha256` inputs, the default unchanged). The
bigger members of a family that passed come in through it ("through ..." above, `checkedVia` in the
data): the same chat template and the same way of writing a tool call, more parameters. A family
whose member did not pass is not offered: Qwen3 8B - the hybrid thinking Qwen3, whose 8B, 14B and
32B share its template - answered from its own imagination instead of calling the tool
([run](https://github.com/dudko-dev/agents/actions/runs/50030557326)), so of Qwen3 only the
Instruct 2507 line is here. Phi-4 mini is Microsoft's model under MIT (the LICENSE of
`microsoft/Phi-4-mini-instruct`); Microsoft publishes no GGUF of it, so the file is unsloth's
conversion (its card: `license: mit`); it is the job's default. A GGUF of your own, of any size,
still loads through "A file on this device".

A model added to the list gets the same: about 4B parameters or more, its family's tool call seen
in `flutter-on-device.yml` FIRST, its licence read on its card and named with a link in the consent
(any licence: a model is downloaded on request and is not part of the app), a commit in the address
(never a branch), the SHA-256 and the size from the hub.

**What fits this device.** The picker reads the device's total memory - `/proc/meminfo` on Linux
and Android, `sysctlbyname("hw.memsize")` on macOS and iOS, `GlobalMemoryStatusEx` on Windows
(`lib/engines/device_memory.dart`; no plugin, no permission) - and counts what a model takes once
loaded as its file, a fifth more for the engine's buffers, and 1 GiB for the context of 4096 tokens
llama.cpp is given. A model may have half of a phone's or tablet's memory (the system ends an app
that takes more) and three quarters of a computer's. When the system does not say, the rule
assumes 4 GB for a phone and 8 GB for a computer - low on purpose. The models that fit come first,
the biggest first; those too big follow, the smallest first, each marked "Too big for this device"
with the memory it needs - listed, never hidden, and still there to download. So a phone of 8 GB
gets the 4B models, a laptop of 16 GB up to 14B, and a Mac of 48 GB every model here.

**A check on the device.** CI saw a family drive a tool on a Linux CPU; a model brought in through
a smaller sibling, or a device that runs it differently, has not been seen. So the first time an
offered model is loaded on a device, the app runs the same check once, on the device and offline:
the agent's loop with one trivial tool, a question only that tool can answer (a code made up at
random), the prompted mode the chat uses (`deviceModelToolCheck` in `lib/device_models.dart`). It
takes a minute or two, says so on the row, and the chat waits for it. Passed: nothing more is
said. Failed: the row says "On this device this model did not call a tool in its check" - the
model stays offered and loads as before. The answers are kept per model in
`<the app's support directory>/models/self-check.json` (`lib/engines/model_checks.dart`); a check
cut short (the model unloaded) is not kept, and runs again on the next load.

### What a download may do

The engine package's guarded download does the checking; this app hands it this policy
(`deviceModelPolicy`, a security boundary - a test per line in `test/llama_runtime_test.dart`):

- only an offered model is ever downloaded, and only by the load that follows your "Download"
  (the consent is used once): any other load takes what is on the disk and makes no request;
- only `huggingface.co` and its file CDN (`*.hf.co`), the first address and every redirect, https;
- not a byte over the model's recorded size;
- the file's SHA-256 must be the recorded one before the engine sees it;
- your own file is a path on the device: an address is never fetched for it.

### What the platforms need (already in this app)

- `pubspec.yaml`: `dudko_agent_flutter_llamadart`, `llamadart_llama_cpp_flutter` (iOS / macOS: the
  llama.cpp XCFramework through Swift Package Manager, with its Apple privacy manifest), and
  `hooks.user_defines` so that llamadart's build hook downloads the llama.cpp runtime only (no
  LiteRT-LM) with its CPU module only on Linux, Windows and Android. **The build downloads
  prebuilt native libraries** from GitHub release assets of `leehack/llamadart-native`: a machine
  without access to github.com cannot build the app, and `flutter test` runs the same hook for
  the machine it runs on.
- **iOS 16.4, macOS 14.0** (`IPHONEOS_DEPLOYMENT_TARGET`, `MACOSX_DEPLOYMENT_TARGET`): llamadart's
  minimums, and the companion's `Package.swift` says the same. They were 15.0 and 12.0.
- No new entitlement and no new permission: the macOS sandbox already has `network.client` (the
  download) and `files.user-selected.read-write` (your own file); llama.cpp needs no JIT.
- Android: nothing added. `minSdk` stays Flutter's; llamadart has llama.cpp builds for `arm64-v8a`
  and `x86_64` only, so on a 32-bit device the entry says that the device has no engine.
- Linux and Windows: nothing added - Flutter bundles the hook's libraries into the app. On Linux
  they link the system's `libgomp.so.1` and `libstdc++.so.6`; on Windows the bundle carries
  Microsoft's Visual C++ runtime DLLs (Microsoft's redistribution terms).

### Licences

The app shows no licence page or "built with" line (the owner's call): the notices ship inside
the app - Flutter's own `NOTICES` asset, and the ones below registered with Flutter's
`LicenseRegistry` from the app's assets and code - without a screen of their own (the model
picker names only each model's own licence). The registry holds the MIT notices of llamadart,
llamadart-native (the prebuilt libraries) and llama.cpp (`lib/engines/llama_licences.dart`,
registered with Flutter's `LicenseRegistry`): the libraries carry no licence file of their own.
A model's licence is the model's - the table above, and the consent names it.

SQLite (public domain) is named there too, and on the web the licence of `@sqlite.org/sqlite-wasm`
(Apache-2.0), read from `sqlite/sqlite-wasm-LICENSE.md` next to the worker
(`lib/engines/sql_licences.dart`).

### What was run, and what was not

- Run: the picker, the consent, the progress, Stop, a failure, Delete and the own-file path as
  widget tests against a scripted runtime (`test/device_models_test.dart`); the download policy
  against a scripted HTTP client and a fake engine (`test/llama_runtime_test.dart`). No test
  downloads a model or runs native code.
- Built in CI: the app with the engine in it for Linux and the web (`ci.yml`), Android, iOS,
  macOS and Windows (`flutter-platforms.yml`). **Built, not run.**
- The engine itself runs a real model in CI on Linux x64 (the engine package's
  `flutter-on-device.yml`), outside this app.
- **Not run by anybody: this app with a model on a real phone, tablet or desktop** - no download
  over a real connection from the app, no answer generated on Android, iOS, macOS or Windows, no
  measurement of speed or memory. A model that is too large for a device's memory is not
  detected beforehand: the load fails, or the system ends the app.
- On Android the system's file picker hands the app a COPY of the chosen file in its cache, so
  a file of your own takes its size twice there.

## Dictation

The composer's microphone button. Settings → Voice → "Recognised by" chooses who turns it into
text, as the app does:

- **The speech-to-text provider, with your key** (the default where there is one): the voice is
  RECORDED on the device (`lib/engines/recorder.dart`, below) and, when you tap the button again,
  sent once to that provider's transcription model (the package's `createRecordingRecognizer`;
  nothing retried). The first dictation asks the provider's consent (the same dialog and record as
  every recipient, Settings → App and data → Privacy); a "no" sends nothing and the composer says
  so. The words go into the box for you to edit.
- **The platform's own service**, through `lib/engines/speech_plugin.dart`: Android's recognizer,
  Apple's Speech framework, Windows' - by the plugin
  [`speech_to_text`](https://pub.dev/packages/speech_to_text) (BSD-3-Clause; it brings no model);
  on the web the browser's `SpeechRecognition`. The platform ends a dictation after a pause; tap
  again for the next phrase.

Linux has no speech recognition the app can use, so there dictation is the provider's only, and
Settings says why; without a provider that transcribes there is no button. The permission is
asked when a button is first tapped, never before. Tested against a scripted platform and a
scripted microphone (`test/speech_plugin_test.dart`, `test/recorder_test.dart`,
`test/demo_app_test.dart`); **not yet run on a device with a microphone**.

### Recording (a provider's dictation)

A provider's dictation records through the plugin [`record`](https://pub.dev/packages/record)
(BSD-3-Clause, its platform packages too) as 16-bit PCM, 16 kHz, mono, streamed into memory and
wrapped as WAV - nothing is written to disk, no encoder is needed, five minutes (the longest) are
about 9.6 MB:

| Platform   | What records                                                                                                                                                      |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web        | `record_web`: `getUserMedia` and an AudioWorklet                                                                                                                  |
| Android    | `record_android`: AudioRecord                                                                                                                                     |
| iOS, macOS | `record_darwin`: AVAudioEngine                                                                                                                                    |
| Windows    | `record_windows`: Media Foundation                                                                                                                                |
| Linux      | `record_linux`: PulseAudio's `parecord`, run as a program (`pulseaudio-utils`; without it the start fails and the composer says the microphone could not be used) |

It asks for nothing new: `record_android`'s manifest declares only `RECORD_AUDIO` (already the
app's), the microphone usage strings and macOS's `audio-input` entitlement are dictation's,
unchanged, and `record_darwin` ships its own privacy manifest with no required-reason API (the
app's `PrivacyInfo.xcprivacy` gains nothing: the app writes no file of it). Store builds
(`STORE=true`) record the same way: the audio goes to a provider only after its consent.

What the platforms need for it (already in this app):

- Android, `AndroidManifest.xml`: `<uses-permission android:name="android.permission.RECORD_AUDIO"/>`
  and, in `<queries>`, `<intent><action android:name="android.speech.RecognitionService"/></intent>`.
- iOS and macOS, `Info.plist`: `NSMicrophoneUsageDescription` and
  `NSSpeechRecognitionUsageDescription` (without them the system ends the app at the first tap).
  iOS's also has `NSLocalNetworkUsageDescription` (an MCP or agent server on the local network)
  and `NSPhotoLibraryUsageDescription` (the picker of pictures).
- macOS, both `.entitlements`: `com.apple.security.device.audio-input`.

### The sound of a voice conversation

`lib/engines/live_audio/`: the microphone as a stream and the loudspeaker that
`package:dudko_agent_flutter/voice_session.dart` asks its host for (`GeminiLiveAudio`,
`platformLiveAudio()`). [Voice turn by turn](#voice-turn-by-turn) and [a conversation by
voice](#a-conversation-by-voice) open the microphone through it.

No dependency was added. `record` streams 16-bit PCM at 16 kHz; `audioplayers` plays whole files
only, so what the agent says goes to each system's own player for raw samples:

| Platform   | Microphone                                      | Echo cancelled by                                  | Loudspeaker (24 kHz)                              |
| ---------- | ----------------------------------------------- | -------------------------------------------------- | ------------------------------------------------- |
| Web        | `getUserMedia` and an AudioWorklet              | the browser                                        | Web Audio                                         |
| Android    | `record_android`, the source and mode of a call | the system (`AcousticEchoCanceler`)                | AAudio by `dart:ffi`; Android 8.0 or newer        |
| iOS, macOS | `record_darwin`                                 | Apple's voice processing                           | Audio Queue Services by `dart:ffi`                |
| Windows    | `record_windows`                                | nothing                                            | `waveOut` by `dart:ffi`                           |
| Linux      | `parecord`                                      | PulseAudio's filter modules; PipeWire: none        | `pacat` (`pulseaudio-utils`, as for the recorder) |

- **A reading on a phone** (the chain of a conversation and voice turn by turn, Android and iOS):
  a provider's voice, asked for WAV, and an on-device model's play through the loudspeaker for
  samples of the table above (`lib/voice_chat/speaker_player.dart`), and the audio session is not
  touched meanwhile. What the microphone hears is held against what is played
  (`speaker_check.dart`): on a loudspeaker it gives silence over a reading until the reading is seen
  to stay out of it - the first seconds of the first reading at least -, and where it is seen to come
  through, nothing said over a reading is taken for the rest of that conversation, and the screen
  says so. The device's own voices, and audio that is not WAV, play by the ordinary player and are
  not checked: on a loudspeaker a voice does not stop them. **Settings → Voice → Sound check** plays
  a test sound both ways, with the system's voice processing and without, and shows the numbers;
  only the numbers are kept, and they leave the device only when copied.
- **Speaking over the agent** (barge-in) lets its voice die away in 150 ms, on the web, Android,
  iOS and macOS, and with a provider's read aloud; on Windows and Linux the streamed voice stops at
  once, as a device's own voice does everywhere. Where nothing cancels the echo the microphone
  would hear the agent and stop it: there what is heard while the agent sounds is replaced by
  silence, `liveAudioBargeIn` is false, and a button stops the agent.
- **An open microphone hears, and the agent is heard.** Five seconds without a sound from the
  microphone (a phone call, another program that took it), or with a loudspeaker that stands still
  in the middle of an answer, end the session. A shorter interruption is waited out.
- Nothing is written to disk. Closing lets the microphone go, also while it is still opening.
- Android: the sound stays in headphones that are there when the conversation starts, and comes from
  the loudspeaker otherwise. Headphones connected during a conversation get the sound from the next
  conversation on: until then it stays on the loudspeaker.
  `MODIFY_AUDIO_SETTINGS` (`AndroidManifest.xml`) is for that and for the mode of a call; it is
  granted with the app. Dictation records by a Bluetooth headset from Android 12 on; before it that
  would take this permission, and the recorder does not use it.
- iOS, macOS: on the loudspeaker the microphone may hear the agent. Apple's voice processing is made
  for the sound of its own unit, and the agent's voice comes from an Audio Queue. Headphones avoid it.
- A provider's text-to-speech for `say` and for questions must give WAV off the web (`decode`).

## Voice turn by turn

The waveform button beside "+" switches the chat into speaking and listening by turns
(`lib/voice_chat/turns.dart` over the package's `VoiceTurns`). You speak; a pause ends the phrase,
and after 2 seconds (**Cancel**, or **Send now**) it goes to the chat as your message, marked for
the assistant as said aloud. The assistant works as in the chat, with the microphone let go, and
the answer is read aloud. Then it listens again. A reading you stop keeps the whole answer, with a
mark where you stopped listening; **Finish reading** (or saying so) reads on, and the next message
tells the assistant how far you heard. A request for approval can be answered "yes" or "no" aloud
or in its card - never "always" -, and with **a spoken yes needs a number** it takes a press.
Typing pauses the mode; sending, or **Continue**, goes on.

It needs speech to text and a reader (the device's voices count): without speech to text the button
says what is missing and leads to the setting. It runs with the limits, autopilot and the strict yes
of [a conversation](#a-conversation-by-voice), whether a conversation is switched on or not, and one
of the two is on at a time. It asks once per chat, naming what recognises speech and what reads;
before the microphone first opens the app asks, as for a conversation, who gets the sound and whom
your messages go to, and a "no" switches the mode off.

By default the microphone is closed while the answer is read, so that a loudspeaker is not taken
for you: the stop button ends the reading, and it listens. **Interrupt the reading by voice**
(Settings → Voice) has two choices:

- **Off** (the default): the microphone is closed over a reading.
- **Always**: your words stop the reading, and the words being read are taken for their echo and
  dropped. Made for headphones. On a phone's loudspeaker it works with a provider's or an on-device
  model's voice where the reading stays out of the microphone ([a reading on a
  phone](#the-sound-of-a-voice-conversation)); where it does not, and with the device's own voices,
  the microphone is closed over a reading, the screen says that a voice cannot stop it there, and the
  button does.

The web build keeps the screen awake where the browser can; the others do not keep it on.

It ends when you press the button again, when you open Settings or another screen over the chat,
when you leave the app (not the web build), when a conversation starts, when the sound would go to
another provider or something to one you have not allowed, and by its silence and length limits. It
works with an agent on this device, not with a server you connected.

## A conversation by voice

Speak to the agent and hear it answer, with the chat going on underneath: your words and its
answers are ordinary messages of the chat. It is on from the start: wherever one of the two ways
below can work, its button stands in the message box in Send's place while there is nothing to
send ("/voice" does the same), and Settings → Voice → Conversation switches it off. Nothing
listens before you press it, a press meant for Stop or Send never counts, a bar says that it
listens for as long as it does, and no sound is stored. It works with an agent on this device, not with a server
you connected.

Two ways, chosen there:

- **Streaming** (with your Google key): the microphone goes to Google's live model, which hears,
  answers and speaks in one voice.
- **Recognition and read aloud**: your speech to text turns what you say into words (a provider
  with your key, your own server, or a model on this device, which sends nothing), the chat's
  agent answers, and your read aloud choice reads the answer (the device's voices, a model on
  this device, or a provider, which receives the text).

The settings also have the name it answers to, how long a silence ends it (3 minutes; silence
counts only while the agent and its helpers are idle), the longest it may run (30 minutes), and
two switches: **autopilot** (on: actions run at once while you talk, ones that cannot be undone
too - writing or deleting a file of the app's workspace keeps no earlier version -, a badge says
so, and a warning is shown before the first time if the chat's own mode asks) and **a spoken yes
needs a number** (to allow an action by voice you say yes and the number you hear).

Still asked on autopilot: a change of the app's own settings, a site off your list, a server's
skill and code run under it, an action you have a rule for, and a request older than the
conversation. A question is short - what will be done and the one thing that tells which - and the
card on screen has everything. A "yes" said over the question has it asked once more, words that
only say yes are never taken for a request, and the question heard back through the microphone is
no answer. The first 2.5 seconds of the assistant's sound cannot be spoken over (the echo canceller
needs them), and a streamed voice starts 0.2 s later, up to 0.4 s where it keeps running out.

**Several things at once** (on; Settings → Voice → Conversation): each request is worked on as a
task of its own, up to 3 at once (1 with a model on this device), so a new one can be said while
the others go on. The tasks are listed on the voice screen and over the conversation's bar (beside
the chat on a wide window) with their state, their steps and a Stop, and the card that asks for an
approval names the task. A task asks before it changes something as the chat's run does; an action
with an address, a link or a number that you did not say, and a request of a task started in
another chat, are asked even on autopilot. Its result is told and kept in the chat it was asked in.
**Token budget of the tasks** (1M) is for all of them together: when it is used up you are asked
whether to go on. Switched off, one request runs at a time, as the chat's own run.

Tasks go on when the conversation ends, when another screen covers the chat or another chat is
read, while the app is open; they can be stopped from the list, and their questions are answered
in the chat. On a phone they run while the system lets the app run in the background, as the
chat's answer does. Whatever ends the chat's answers ends them too: removing a key, a server or an
MCP server, switching an MCP server (or its skills or apps) off or signing out of it, connecting an
agent on a server, a restore, Delete everything, a withdrawn consent and quitting.

Before the first conversation that sends sound to a provider the app asks, naming who gets the
sound and who reads the answers. That permission is kept in this setting, apart from the consent
for your messages; for your own server it holds for its address only. It is forgotten when you
switch the conversation off, or withdraw that provider under Your data. Those questions, like the
start dialog's own buttons, take no press for their first 700 ms: a double tap agrees to nothing.

The conversation's settings go into a backup and come back from one, between this app and the web
app in both directions, the permissions for cloud providers included. A permission for your own
server is never taken from a backup: it is asked again. The app still asks its own consent before
your messages go to a provider.

It ends when you press End, when you open Settings or another screen over the chat, when you open
or start another chat (a request still being answered goes on in the chat you left), and - on
Android, iOS, macOS, Linux and Windows - when you leave the app, which includes a phone locking its
screen: the app does not keep the screen on. The web build keeps it while the tab is hidden. A model
picked from the chat's menu keeps it going, unless the new one would get your words or your voice
without your permission: then the conversation ends, and starting it again asks first. Other programs' sound is not paused for a
conversation. Where nothing cancels the echo (see
[The sound of a voice conversation](#the-sound-of-a-voice-conversation)) you stop the agent with a
button instead of speaking over it.

Android needs 8.0 or newer for it: on Android 7 the button shows and starting fails.

**Not yet run on a device with a microphone**, nor against Google's servers.

## Voice

Settings → Voice, as the app has it (`lib/app/voice.dart`, `lib/app/voice_ui.dart`):

- **Audio files**: one you attach is turned into text by a connected
  provider's speech-to-text first - the one you chose, else the chat's provider, else the first
  that can (Google's Gemini transcription models, OpenAI's GPT transcribe models and Whisper,
  your gateway's Whisper large v3 turbo), picked from its listing as the app picks it
  (`gpt-transcribe` first at OpenAI; never a live one). That is the core's `media.transcriptionModel`,
  reading that provider's key from the vault at each call, bound to it (`ImageKeyStore`). It
  shares the four media calls a run with `generate_image`. Where nothing transcribes, an audio file
  is sent as a file.
- **Dictation**: the composer's microphone button (below), recognised by the platform's own
  service, a provider's speech to text, or a model on this device (below).
- **Listen** (on by default): a button under each finished answer reads it aloud - by the
  device's voices (free; the default), by a provider's voice you choose (Google's Gemini TTS
  models, OpenAI's speech models where your key lists one; one of your servers' speech model; your
  gateway's Deepgram Aura voices, which each have one speaker; the answer's text goes to that
  provider with your key at each press), or by a voice model on this device (below). Code blocks
  are not read. Pause, Resume and Stop.

A call refused because the model is no longer served, or is not your key's, goes to the next one
the provider lists; nothing else is retried. A provider with no speech model left is not offered to
read by: Listen reads with another provider's voice, else the device's, and says so. Your own
servers and your gateway are asked for the chosen model, and what they say of a refusal is shown.

Consent (Settings → App and data → Privacy): the speech-to-text provider is one of the recipients
the consent gate asks about before a run - a chat on a model on this device too -, and a provider's
voice asks before the first answer's text goes to it; a "no" sends nothing and Listen says so.

### Speech to text on this device

"On this device" in "Recognised by", as the app's picker draws it (`lib/speech/stt_ui.dart`): every
speech model with its state (`Download · 76 MB`, `Downloading 42%`, `Downloaded`, `Needs download`),
a model not here yet downloaded first - its consent (size, source, where it is kept, licence)
attached under the picker, only its confirm downloads - and chosen once it is whole; the note of
what happens to your voice (Whisper and Canary are told the app's language and detect no other;
Moonshine and Parakeet CTC understand English only; Parakeet TDT and Nemotron find the language by
themselves among their own); "Manage downloads" with Delete asked first. Chosen and gone, it says so
with one click to download it again: there is no speech to text until then, never a provider
instead. With it, dictation, voice turn by turn and attached audio go through the model: nothing is sent, no provider is
asked (the consent gate has no recipient for it), the text goes into the message.

**The models** (`lib/speech/stt_catalog.dart`), the app's entries exactly - files, sizes and SHA-256
at a pinned revision, from `https://huggingface.co` only, never bundled, downloaded through the same
guarded download as search by meaning's model:

| Model                                                         | Repository @ revision                                                       | Size     | Licence              |
| ------------------------------------------------------------- | --------------------------------------------------------------------------- | -------- | -------------------- |
| Whisper base (the default)                                    | `onnx-community/whisper-base` @ `27a07b4b…`                                 | 76 MB    | Apache-2.0 (OpenAI)  |
| Whisper small                                                 | `onnx-community/whisper-small` @ `36050c46…`                                | 240.2 MB | Apache-2.0 (OpenAI)  |
| Moonshine base (English)                                      | `onnx-community/moonshine-base-ONNX` @ `b1e9b6aa…`                          | 63.8 MB  | MIT (Useful Sensors) |
| Parakeet CTC 0.6B (English)                                   | `onnx-community/parakeet-ctc-0.6b-ONNX` @ `7df2cab7…`                       | 584.3 MB | CC-BY-4.0 (NVIDIA)   |
| Parakeet TDT 0.6B v3 (25 European languages, found by itself) | `istupakov/parakeet-tdt-0.6b-v3-onnx` @ `8f23f0c0…`                         | 639.6 MB | CC-BY-4.0 (NVIDIA)   |
| Canary 1B v2 (25 European languages, told the app's)          | `istupakov/canary-1b-v2-onnx` @ `5ebc1520…`                                 | 981.6 MB | CC-BY-4.0 (NVIDIA)   |
| Nemotron 3.5 ASR (35 languages, found by itself)              | `jeffpeng3/nemotron-3.5-asr-streaming-0.6b-onnx-int4-dynamic` @ `7382e961…` | 823.7 MB | OpenMDW-1.1 (NVIDIA) |

Every row and every consent names the model's licence and links its text (CC-BY-4.0 at
creativecommons.org, OpenMDW-1.1 at openmdw.ai, Apache-2.0, MIT - `licenceTexts` in
`lib/search/device/catalog.dart`; any other at the model's own licence file), with the model's card
beside it. A model downloaded on request is not part of the app, so it has no entry on the app's
licence page: only what is built in (ONNX Runtime, misaki-js) has one.

These are the app's speech models that run on WebAssembly (on the CPU). The ones the app runs on
the graphics chip only (WebGPU) - Whisper large v3 turbo, Cohere Transcribe, Granite Speech,
Voxtral Mini Realtime - are not offered: this app has no WebGPU runtime. Moonshine Streaming and
Qwen3-ASR run on WebAssembly in the app too, and are not here yet.

**The model running** - transformers.js 4.3.2's pipeline, ported (`lib/speech/`): Whisper's log-mel
features (`mel.dart`: reflect padding, a periodic Hann window, a mixed-radix FFT of 400, Slaney
filters), the 8-bit encoder and the merged decoder with its key / value cache, greedy decoding with
the generation config's suppressed tokens, 30 s windows with 5 s of overlap merged by the longest
common sequence, the byte-level tokenizer (`asr.dart`, `stt_tokens.dart`); Moonshine on the raw
samples, six tokens a second at most. Each file's SHA-256 is checked again before the sessions are
made (one that does not match is deleted: the model is then "not here"). The runtime is search by
meaning's ONNX Runtime: an isolate off the web (`stt_engine_native.dart`), a module Web Worker on the
web (`tool/ort/stt-worker.js`, the same pinned WebAssembly); a stop, or a run past its bound (a
minute plus 3 / 8 / 2 times the recording), ends it. Recordings are 16 kHz mono WAV (`wav.dart` also
takes any PCM / float WAV of your own, averaged and resampled); another format is refused - this app
has no decoder of compressed audio. Held to the app's own output: `tool/gen_stt.mjs` runs the app's
transformers.js on the same inputs and writes `test/fixtures/stt_*.json` - the features, the
decoding and merging, and the exact text of a public-domain recording once and three times over
(`test/stt_engine_test.dart`, which runs when `DUDKO_ORT_LIBRARY`, `DUDKO_STT_ROOT` and
`DUDKO_STT_AUDIO` are set: the native runtime gives the app's text exactly for both architectures).
The web worker gives the same texts in Chrome, compiled by dart2js and by dart2wasm (the models put
into the Cache API from a local mirror): Whisper base 5.0 s for the first run including loading, 8.6 s three times over;
Moonshine base 2.6 s and 4.2 s - native ONNX Runtime 2.2 / 2.5 s and 1.9 / 1.2 s on the same machine.

**NVIDIA's models** run on the app's own code for them, ported (`lib/speech/nemo_asr.dart`,
`nemo_mel.dart`, `nemo_tokens.dart`), each in 30-second pieces joined with a space: Parakeet CTC as
transformers.js' pipeline runs it (its feature extractor - pre-emphasis 0.97, a symmetric Hann window
of 400 in 512 points, 80 Slaney bands, the natural log of x + 2^-24 in float32, each band normalised
over the recording -, the one graph with its weights in a file of their own, the most likely token
of every frame decoded by its tokenizer, nothing folded); Parakeet TDT, Canary and Nemotron as the
app's `nemo.ts`: TDT's own preprocessor graph, its encoder and greedy TDT over the joint (durations
0-4, at most ten tokens a frame); Canary on NeMo's 128 bands made here, its encoder once, then its
decoder greedy on its own memories after Canary 2's prompt in the app's language; Nemotron chunk by
chunk (9 frames of context, 112 new, time first, its three caches carried), its prediction network
and joint, the language found by itself (its tag left out of the text). The runtime loads each
model's parts by name (`DeviceSpeechModel.parts`) and a graph's weights kept apart beside it (off
the web ONNX Runtime reads them from the file's folder; on the web the worker hands them over under
the name the graph gives them, each checked by SHA-256 first). Held to the app's own code:
`tool/gen_stt_nemo.mjs` imports the app's `nemo.ts` and transformers.js and writes
`test/fixtures/stt_nemo*.json` - the features of three signals, the vocabularies' decoding, and the
four models' exact text of the same recording once and three times over (the app's loaders on
onnxruntime-node), which `test/stt_engine_test.dart` gets exactly from the native runtime: Parakeet
CTC 9.8 s for the first run including loading, then 3.1 s three times over; Parakeet TDT 11.1 / 3.0 s;
Canary 17.1 / 10.5 s; Nemotron 12.7 / 8.5 s (4 CPU threads).
On the web the worker was checked graph by graph in Chromium against onnxruntime-node on the same
inputs (TDT's preprocessor with its int64 lengths, its joint with int32 targets, Nemotron's joint
with its weights in a file apart): the same outputs. A whole recording through these four models in
a browser has not been run.

### Reading aloud on this device

"On this device" in "Read by", as the app's picker draws it (`lib/tts/tts_ui.dart`): every voice
model with its state, a model not here yet downloaded first - its consent attached under the picker
(the size, Hugging Face as the source, where the files are kept, the model's licence named with a
link to it, and that you take the model under that licence; for Supertonic 3 also what its licence
forbids), only its confirm downloads - and chosen once it is whole; its voices; "Manage downloads"
with Delete asked first. Chosen and gone, it says so with one click to download it again; until
then the device's voices read. With it, Listen reads each answer through the model and plays the
audio through the same player as a provider's voice (`audioplayers`): nothing is sent, no provider
is asked. A piece in a language the model does not speak is read by the device's voices, and a bar
above the composer says so once.

**The models** (`lib/tts/tts_catalog.dart`), the app's entries exactly - files, sizes and SHA-256 at
a pinned revision, from `https://huggingface.co` only, never bundled, through the same guarded
download (now also for files of another repository, each at its own pinned commit: misaki's
lexicons from the dataset `hexgrad/misaki` and the G2P fallback from `PeterReid/graphemes_to_phonemes_en_us`
/ `_gb`, downloaded with the model that reads phonemes; Delete keeps what another voice model still
reads):

| Model             | Repository @ revision                               | Size     | Licence                | Languages, voices                      |
| ----------------- | --------------------------------------------------- | -------- | ---------------------- | -------------------------------------- |
| Supertonic 3      | `open-world-group/Supertonic-3-ONNX` @ `0642207f…`  | 198.3 MB | OpenRAIL-M (Supertone) | 31 languages, 10 voices                |
| Kokoro-82M        | `onnx-community/Kokoro-82M-v1.0-ONNX` @ `1939ad2a…` | 119.8 MB | Apache-2.0 (hexgrad)   | English, 28 voices (American, British) |
| Kitten TTS 2 Mini | `KittenML/kitten-tts-2-mini` @ `8e89ae2a…`          | 93.1 MB  | Apache-2.0 (KittenML)  | English, 11 voices                     |
| Phonon 31M        | `onnx-community/phonon-31m-en-ONNX` @ `4f0cda7c…`   | 160.3 MB | Apache-2.0 (Gradium)   | English, 25 voices                     |

Each voice file was checked on its own card: Kokoro's English voices, Kitten's voice packs, Phonon's
(`gradium/phonon-voices`) are Apache-2.0, Supertonic's ten are in its repository under its
OpenRAIL-M. Not offered: Kokoro's Japanese and French voices (CC BY), Kitten's other languages
(their phonemes are eSpeak NG's - GPL), the app's Qwen3-TTS and VoxCPM2 (the graphics chip only,
which this app has no runtime for) and its voice clones. No eSpeak NG anywhere: Kokoro and Kitten
read misaki's phonemes, from a Dart port of misaki-js (`lib/tts/g2p/`: the normaliser, spaCy's
tokenizer rules, the tagger, the lexicons with their rules and the BART fallback), its tokenizer
rules and tagger shipped as assets (`assets/g2p/`, 2.8 MB; Apache-2.0 and MIT, their notices on the
licence page). Supertonic reads the text itself (its own tokenizer, ported: NFKD and its rules).

**The models running** - the app's adapters, ported (`lib/tts/sayers.dart`, `lib/tts/supertonic.dart`):
Kokoro's phonemes and style row, Kitten's voice pack and trim, Phonon's flow with its caches and
its Mimi decoder, Supertonic's text encoder, five denoising steps and vocoder at 44.1 kHz; an answer
cut into pieces of 300 characters (120 in Korean and Japanese), written as one WAV. The runtime is
the same ONNX Runtime: an isolate off the web (`tts_engine_native.dart`, every file's SHA-256
checked again before the sessions are made), a module Web Worker on the web (`tool/ort/tts-worker.js`).
A stop, or a piece past its bound (90 s and a second a character), ends it. Held to the app's own
output: `tool/gen_tts.mjs` runs the app's code (misaki-js, transformers.js, the adapters) on the same
inputs and writes `test/fixtures/tts_*.json` - misaki's phonemes for a corpus in both accents, each
model's ids, and real runs; with the native runtime (`DUDKO_ORT_LIBRARY`, `DUDKO_TTS_ROOT`) this
app's audio matches the app's sample by sample within 5e-7 for Kokoro, Phonon and Supertonic (the
same seeded noise), and in length and loudness for Kitten, whose graph draws its own noise. Tested
with a fake engine and player in the widget tests; **not yet heard on a device's speakers**, and the
web worker has not run these models in a browser yet.

What reads and plays, per platform:

| Platform   | The device's voices                                                  | A provider's voice is played by           |
| ---------- | -------------------------------------------------------------------- | ----------------------------------------- |
| Web        | the browser's `speechSynthesis` (no package)                         | `audioplayers_web` (an `<audio>` element) |
| Android    | `dudko_agent_flutter_tts` (the system's TextToSpeech)                | `audioplayers` (MediaPlayer)              |
| iOS, macOS | `dudko_agent_flutter_tts` (AVSpeechSynthesizer)                      | `audioplayers` (AVPlayer)                 |
| Windows    | `dudko_agent_flutter_tts` (WinRT SpeechSynthesizer)                  | `audioplayers` (Media Foundation)         |
| Linux      | `spd-say` (speech-dispatcher), run as a program when it is on `PATH` | `audioplayers` (GStreamer)                |

On Linux the plugin has no implementation, so the device's voices are speech-dispatcher's,
through its `spd-say` command (`lib/engines/spd_say.dart`: the text always after `--`, a language
or voice name passed only when it has their shape - a test per guard in `test/voice_test.dart`).
Without `spd-say`, Settings says the device cannot read and offers only a provider's voice.
On iOS, macOS and Linux the player reads a file: each piece is written to a file of its own with
a random name under the temporary directory and deleted when it has played or stopped
(`lib/engines/speech_out_native.dart`).

What the platforms need for it (already in this app):

- Android, `AndroidManifest.xml`: in `<queries>`,
  `<intent><action android:name="android.intent.action.TTS_SERVICE"/></intent>` (Android 11+; not a
  permission). Neither plugin adds a permission.
- Linux build: the GStreamer development packages (`libgstreamer1.0-dev
libgstreamer-plugins-base1.0-dev`), in CI's apt line. GStreamer (LGPL) is a system library,
  linked dynamically; nothing of it is in the app.

The plugin is this repository's own
([`packages/agent-flutter-tts`](../../packages/agent-flutter-tts)). `audioplayers` and its platform
packages are MIT; their notices ship inside the app with every other package's (Flutter's
`LicenseRegistry`). `audioplayers` ships no Apple privacy manifest and the plugin uses no API that
needs one; the microphone strings are dictation's.

Tested with a scripted engine, player and provider (`test/voice_test.dart`,
`test/demo_app_test.dart`); `integration_test/tts_test.dart` reads with the system's voices on
macOS and Windows in CI.

## Run

```bash
flutter pub get
flutter run -d chrome      # or linux, macos, windows, an emulator, a device
node tool/sql_worker.mjs   # web/sqlite/: the SQL worker of the web build (once, and when the
                           # app's SQL sources change)
node tool/sandbox_worker.mjs   # web/sandbox/: run_js's worker of the web build (once, and when
                               # the core's sandbox sources change)
flutter build web --wasm   # build/web
flutter test               # the shell and its settings, the model picker, the engines against scripted
                           # platforms (it runs llamadart's build hook: see below)
flutter test --platform chrome test/web   # the web's model engine, in Chrome
flutter build linux        # needs clang, cmake, ninja, pkg-config, libgtk-3-dev, libsecret-1-dev,
                           # libwebkit2gtk-4.1-dev (the MCP sign-in's web view)
flutter build apk --debug  # Android SDK 36, JDK 17+; minSdk 24
flutter build ios --no-codesign   # Xcode; iOS 16.4+ (the model engine's minimum)
flutter build macos        # Xcode; macOS 14+ (the model engine's minimum)
flutter build windows      # Visual Studio's C++ desktop workload with ATL (the vault's plugin);
                           # the WebView2 SDK comes from NuGet at build time
```

The same commands are the nx targets `flutter:build-web`, `-linux`, `-android`, `-ios`, `-macos` and
`-windows`. CI builds every one: web and Linux in `ci.yml`'s "Flutter" job, the other four in
`.github/workflows/flutter-platforms.yml` (a job per platform on its own runner; nothing is signed
or uploaded, and the repository holds no keystore or signing identity - a release build of your
own needs yours).

What the platform folders set for the plugins:

- **Android** (`android/app/src/main/AndroidManifest.xml`): `flutter_web_auth_2`'s
  `CallbackActivity` for the MCP sign-in's App Link - exactly
  `https://agent.dudko.dev/app-flutter/oauth-native`, `autoVerify` (verified against the site's
  `/.well-known/assetlinks.json`) -, and `android:allowBackup="false"` (`flutter_secure_storage`: the vault's keys
  never leave the device, so a restored backup could not be read).
- **iOS** (`ios/Runner/Runner.entitlements`): Associated Domains, `applinks:agent.dudko.dev`
  and `webcredentials:agent.dudko.dev` - the MCP sign-in's Universal Link (the site's
  `/.well-known/apple-app-site-association`).
- **macOS** (`macos/Runner/*.entitlements`): the sandbox with `network.client` (the provider, the
  server, the web views), `network.server` (the MCP sign-in's loopback listener, 127.0.0.1 only) and `files.user-selected.read-write` (`file_picker`: attach a file, save
  one). The site's download has no sandbox and keeps that last one all the same: `file_picker`
  shows no dialog in an app signed without it. No `keychain-access-groups`: the vault's data protection keychain takes its access group
  from the application identifier of a provisioning-profile signature (Apple's TN3137). The store
  build has one and uses that keychain; every other macOS build - the site's download is signed
  with Developer ID and no profile, where that keychain fails with `-34018` - keeps the vault in
  the login keychain (`macOsDataProtectionKeychain: storeBuild` in `lib/main.dart`, held by
  `test/store_files_test.dart`).
- **iOS**: nothing beyond the template (a custom scheme needs no entry for
  `ASWebAuthenticationSession`).

Start-up options, for a link or a screenshot - the web page's query string, or `--dart-define` on
any platform: `backend` (connect to that server at once), `ask` (send this first message),
`preset`, `theme` (`auto` | `light` | `dark`), `lang`, `mcp` (`open` opens Settings → MCP servers;
an address adds it as the server `demo` and opens that tab), `mcpTry` (with `mcp`: call that tool
of `demo` once it is connected), and in the WEB build the page context of a chat embedded in a host
page (off by default; the composer's "Sharing: …" chip shows what goes): `context` (the collectors
by name: `path title selection focus ...` - a field's value never) and `contextFrom` (the exact
origins of the host page around an iframe whose posted context is taken) - both `--dart-define`
only, never from the address: what the chat shares and who may post into it is the deployer's
choice, and the site's own build sets neither.

Anybody can write a link, so what its `backend` and `mcp` ask for is not done by itself
(`--dart-define` is): a `backend` other than the saved one is shown and connected to only on a
yes, and is never kept as your choice (pressing Connect yourself keeps it); an `mcp` address is
shown and added only on a yes; `mcpTry` from a link picks the tool and waits for your press:

```
http://localhost:8080/?backend=http://127.0.0.1:4000&ask=Hello&preset=paper
flutter run -d linux --dart-define=backend=http://127.0.0.1:4000 --dart-define=preset=graphite
flutter build web --dart-define="context=path title selection" --dart-define=contextFrom=https://shop.example
```

A server to try it on without a key: the reference backend of
[`agent-protocol`](../../packages/agent-protocol) (`reference/serve.ts --model <an OpenAI-compatible
model>`).

## Store builds

`--dart-define=STORE=true` makes the build that goes to Google Play and the App Store. It is read in
one place, `lib/distribution.dart` (`Distribution`); without it nothing changes.

- **No agent on a server.** The "server" choice is gone from the connect screen and the model menu,
  the `backend` start-up option is ignored, and nothing connects to one: every call goes from the
  device to the provider the person connected.
- **MCP Apps**: off by default on Android, iOS and macOS (the setting starts off, and each
  server's apps switch is off until the person turns it on); the switches stay.
- **`run_js`**: off by default (its setting's default; the person can turn it on).

The bar names the app "AI Agent" on every device (iOS, Android, macOS, Windows, Linux), store
build or not, and "Agent Flutter" on the web (the site's `/app-flutter/`). The stores' screenshots
are taken from a web build, so one more define names that build as the apps are:
`--dart-define=BRAND_NATIVE=true`, honoured only together with `STORE=true` (the site is never built
with either):

```bash
flutter build web --wasm --release --dart-define=STORE=true --dart-define=BRAND_NATIVE=true
```

The tests run both ways: `flutter test` (the default) and `flutter test --dart-define=STORE=true
test/privacy_test.dart test/store_files_test.dart` (the nx target `flutter:test-store`, in CI's
"Flutter" job).

In every build, store or not:

- **Consent before a message leaves the device.** Before the first message to a provider, to your
  own OpenAI-compatible server or to an MCP server, a dialog says what is sent and to whom (with the
  provider's privacy policy). Cancel sends nothing; the answer is kept on the device. The check is in
  the send path (`lib/privacy/consent.dart`, `ConsentedAgentController`), not only in the UI.
- **Settings → App and data → Your data**: what the app keeps and sends (no server of ours), the
  privacy policy (https://agent.dudko.dev/privacy/), and who may receive your messages, each with
  Withdraw.

The platform files the stores read are held by `test/store_files_test.dart`: the privacy manifests
(`ios/Runner/PrivacyInfo.xcprivacy`, `macos/Runner/PrivacyInfo.xcprivacy`: no tracking, no data
collected, the required-reason APIs - file timestamps and disk space, from the compiled-in SQLite),
`ITSAppUsesNonExemptEncryption` false, the Mac's category (productivity), and the icons.

The icons come from one source, the site's mark (`apps/site/public/favicon.svg`):
`node tool/gen_icons.mjs` renders every platform's set (Playwright's Chromium) and writes the PNGs
and the Windows ICO; the iOS ones have no alpha channel. `--check` fails when one is missing, has
the wrong size or an iOS one has alpha.

## Updates of the site's builds

The macOS, Windows and Linux apps downloaded from the site update themselves (`lib/update/`). A
store build (`Distribution.selfUpdates`), the web, Android, iOS and a debug or profile build never
offer it. No `--dart-define` is needed: a release build without `STORE` has it.

**The web build** (`lib/update/web_update.dart`) has no service worker: loading the page again is
always the newest. A window left open asks the server when it is shown again and every half hour
while it is: the site's build names itself in the page (`<meta name="app-build">`, written by
`apps/site/scripts/flutter-app.mjs`). A newer build is loaded at once when nothing would be lost;
while something would (an answer being written, a draft, a typed field, a dialog, a recording, a
conversation by voice, a download) a band offers **Reload**, and the page is loaded by itself as soon as that has gone.

**What the person sees.** At each launch the app asks
`https://agent.dudko.dev/api/version`; a failure then is silent. A newer version shows a band over
the screens with **Update** and **Skip this version**. Settings → App and data → Updates has the
switch that turns the checks off and **Check for updates**, which says why when it fails. **Update**
downloads, verifies, unpacks, quits and starts the new version. It does not quit while a chat (any
of them) is being answered, a conversation by voice is on, something is typed or attached and not
sent in any chat, or a model is downloading: the band says so and waits for **Restart now**.

**What the server publishes.** `/api/version` answers
`{"version", "released", "artifacts": [{"name", "url", "sha256", "bytes"}]}`, `url` on the same
host. The names and what each archive holds:

| Name                              | Holds                                                                                                                          |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `ai-agent-<version>-macos.zip`    | one `.app`, signed with Developer ID (made with `ditto -c -k --keepParent`)                                                    |
| `ai-agent-<version>-windows.zip`  | the bundle's files at the root                                                                                                 |
| `ai-agent-<version>-linux.tar.gz` | the bundle's files at the root, with `dev.dudko.agent.desktop`, `dev.dudko.agent.png` and the bundle's own `data/app_icon.png` |

The version inside the build (macOS `CFBundleShortVersionString`, Windows the executable's product
version, Linux `data/flutter_assets/version.json`) must be the manifest's.

**What an update is held to**, or the running app stays as it is (there is no "install anyway"):
HTTPS to the pinned host, every redirect included; the manifest's size and SHA-256; an archive with
nothing that leaves its folder (`..`, absolute names, links out, hard links, devices); a version
newer than the running one; on macOS `codesign --verify` and this app's own Team ID, before the
swap and again in the helper at the swap. The checksum comes from the same server as the file, so
on Windows and Linux it guards the transfer, not against whoever controls the site.

**The swap.** A running app cannot replace itself, so the new version is unpacked into
`.ai-agent-update` beside the app and a detached helper (`lib/update/scripts.dart`: `sh`, on
Windows PowerShell) waits for the app to quit, renames the old version away and the new one into
place, puts the old one back if that fails (the next launch says so), removes the folder and starts
the app. What an interrupted update left is removed at a later launch.

**Where it refuses, and says what to do:**

- The folder of the app, or the one above it, cannot be written (Program Files).
- **Windows and Linux: the app's folder holds other files.** The whole folder is replaced, so a
  build unpacked straight into Downloads is left alone. The app's names are the Flutter bundle's,
  the new version's, what the updater recorded when it installed the running one
  (`data/.ai-agent-installed.json`, so a file a later release drops is no obstacle) and, on
  Windows, any `.dll`; only the root and `data/` are looked at.
- **macOS:** a sandboxed or unsigned app is offered nothing, and one that runs translocated
  (opened where it was downloaded) is asked to be moved to Applications.

The tests are `test/update_*_test.dart`. `update_swap_test.dart` runs the real helpers against
made-up builds: Linux's and macOS's (with stand-ins for `codesign`, `ditto` and `open`) on Linux
and macOS, the Windows one on Windows only - no CI job runs the app's tests on Windows today.

## Releasing

`.github/workflows/flutter-release.yml`, run by hand (Actions → Flutter release builds → Run
workflow; an optional build number, the run number otherwise). It makes no GitHub release and no
tag. Each job builds with `STORE=true` and uploads only when its secrets are set; without them it
builds what it can, keeps it as the run's artifact and says the upload was skipped.

| Job            | Result                                                                      | Upload, when the secrets are set                  |
| -------------- | --------------------------------------------------------------------------- | ------------------------------------------------- |
| Android        | the App Bundle (`.aab`), an artifact                                        | Google Play, the internal track (a draft release) |
| iOS            | the signed `.ipa`, an artifact (unsigned build without the signing secrets) | App Store Connect (TestFlight)                    |
| macOS          | the signed `.pkg`, an artifact (unsigned build without the signing secrets) | App Store Connect (TestFlight)                    |
| Linux, Windows | the release bundles, artifacts (not STORE)                                  | -                                                 |

**To the stores' review.** `.github/workflows/store-submit.yml` (Actions → Submit the app to the
stores → Run workflow, from `main`), with the same keys. `status` only reads: the App Store's
versions and their states, the build, Google Play's tracks. `submit` takes the build number of the
upload and the version (`pubspec.yaml`): the App Store version that can be edited takes the build
(it is made, or renamed) and goes to App Review; on Google Play the version code becomes the
production track's full release, which Google reviews. A version already sent with the same build
is skipped. A version that waits for review is left alone unless "cancel pending" is on, and one
that is in review is never withdrawn. The store listing (texts, screenshots, the privacy answers)
is not touched. The App Store Connect key needs the App Manager role, the Play service account
the right to release to production.

**Release checklist (web).** Once the web release with the storage switch (the one whose
`lib/storage/start_web.dart` opens the IndexedDB store) is deployed, **the web app must not be
rolled back to an older build**: the people whose data has been moved would see a blank page (the
older build asks for the old database at a version it can no longer open, and knows nothing of the
new store). **Roll forward only.** A fault in a release is mended by the next one. The old
database stays in the browser for three releases after the switch.

By hand, after the deploy: **reload the app under its service worker.** In a browser that already
has the previous build installed (its service worker and its cache), reload the tab twice - the
first reload may still be served by the previous worker from its cache, the second runs the new
build - and check that the app starts on its data (the chats are there), that a tab of the previous
release that was open meanwhile fails with its message instead of writing (`VersionError` in the
console), and that no tab is left on a blank page. No automated test runs this: what a reloaded
old tab loads under the service worker is not verified here.

The repository's secrets (Settings → Secrets and variables → Actions):

| Secret                               | What it is                                                                                                          |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `ANDROID_KEYSTORE_BASE64`            | the upload keystore, base64                                                                                         |
| `ANDROID_KEYSTORE_PASSWORD`          | its password                                                                                                        |
| `ANDROID_KEY_ALIAS`                  | the key's alias (`upload` below)                                                                                    |
| `ANDROID_KEY_PASSWORD`               | the key's password                                                                                                  |
| `PLAY_SERVICE_ACCOUNT_JSON`          | a Google Cloud service account's JSON key with release rights in Play Console                                       |
| `APPLE_TEAM_ID`                      | the developer team's ID                                                                                             |
| `APPLE_CERTIFICATE_P12`              | the "Apple Distribution" certificate with its private key, `.p12`, base64                                           |
| `APPLE_CERTIFICATE_PASSWORD`         | that `.p12`'s password                                                                                              |
| `IOS_PROFILE`                        | the App Store provisioning profile for `dev.dudko.agent` (`.mobileprovision`), base64                               |
| `MAC_INSTALLER_CERTIFICATE_P12`      | the "Mac Installer Distribution" certificate (its legacy name: "3rd Party Mac Developer Installer"), `.p12`, base64 |
| `MAC_INSTALLER_CERTIFICATE_PASSWORD` | that `.p12`'s password                                                                                              |
| `MACOS_PROFILE`                      | the Mac App Store provisioning profile for `dev.dudko.agent` (`.provisionprofile`), base64                          |
| `APP_STORE_CONNECT_API_KEY_P8`       | the App Store Connect API key's `.p8` file, its text (the upload only)                                              |
| `APP_STORE_CONNECT_KEY_ID`           | that key's ID                                                                                                       |
| `APP_STORE_CONNECT_ISSUER_ID`        | the issuer ID (Users and Access → Integrations)                                                                     |

**The Android upload key** (once; keep the file and the passwords outside the repository - Play App
Signing holds the key that signs what people install):

```bash
keytool -genkeypair -v -keystore upload-keystore.jks -alias upload \
  -keyalg RSA -keysize 2048 -validity 10000
base64 -w0 upload-keystore.jks   # → ANDROID_KEYSTORE_BASE64 (macOS: base64 -i upload-keystore.jks)
```

Locally, `android/key.properties` (git-ignored) or the environment variables
`ANDROID_KEYSTORE_PATH`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`
sign the release build:

```properties
storeFile=/absolute/path/upload-keystore.jks
storePassword=...
keyAlias=upload
keyPassword=...
```

Without all four the release is signed with the debug key - Gradle says so - and Google Play
refuses it.

**Google Play**: create the app in Play Console (package `dev.dudko.agent`), upload the first App
Bundle by hand (the API cannot create the first release) and accept Play App Signing. Then in
Google Cloud create a service account and a JSON key for it, enable the Google Play Android
Developer API, and in Play Console → Users and permissions invite the service account's address
with "Release to testing tracks" for this app. The key's JSON is `PLAY_SERVICE_ACCOUNT_JSON`.

**App Store Connect**: create the app (bundle ID `dev.dudko.agent`, iOS and macOS). The workflow
signs MANUALLY - no cloud signing, no Admin key: in Certificates, Identifiers & Profiles make an
"Apple Distribution" certificate (and, for the Mac, a "Mac Installer Distribution" one), export each
from Keychain Access as a `.p12` with a password, and make an App Store profile (iOS) and a Mac App
Store profile (macOS) for `dev.dudko.agent` with that distribution certificate; `base64 -i file`
gives each secret's value. Each platform's set is all or nothing - iOS: `APPLE_CERTIFICATE_P12`,
`APPLE_CERTIFICATE_PASSWORD`, `IOS_PROFILE`, `APPLE_TEAM_ID`; macOS: the same certificate and team,
`MAC_INSTALLER_CERTIFICATE_P12`, `MAC_INSTALLER_CERTIFICATE_PASSWORD`, `MACOS_PROFILE`. None of a
set: that platform is built unsigned and says so; part of one: the job fails and names what is
missing. The certificates go into a keychain of the run and the profile where Xcode reads it, all
removed at the end; only the Runner target is signed (the workflow writes `Signing.xcconfig`, which
only the Runner's Release xcconfig includes - git-ignored). The App Store Connect API key
(Users and Access → Integrations → App Store Connect API, the App Manager role; the `.p8` downloads
once) is used for the upload only (`xcrun altool --upload-app`); without it the signed `.ipa` /
`.pkg` stays in the run's artifacts. Nothing is ever submitted for review.

**The MCP sign-in's app link** (`https://agent.dudko.dev/app-flutter/oauth-native`): the iOS app
claims Associated Domains (`ios/Runner/Runner.entitlements`), so the App ID `dev.dudko.agent` has
the Associated Domains capability and `IOS_PROFILE` is a profile made after it was turned on - the
iOS job stops with an error naming it when the profile lacks it. The site vouches for the app from
`app-links.json` here: `appleTeamId` (the Team ID) publishes
`/.well-known/apple-app-site-association`, `androidSha256CertFingerprints` (Play Console → App
integrity → App signing: the app signing key's SHA-256 AND the upload key's, as `AA:BB:...`)
publishes `/.well-known/assetlinks.json`. While one is empty its file is not published (the site's
build says so) and that platform's sign-in cannot come back to the app.

**The store images** come from `.github/workflows/store-screenshots.yml` (by hand): it takes five
scenes on the iOS / iPadOS simulators and macOS and `store/compose.py` puts each under its caption
(`store/captions.json`, English and Russian), all in its artifact `store-screenshots`. For the App
Store: `final/<lang>/{iphone,ipad,mac}/` and `assets/{featured,header}.png`. Google Play takes a
phone screenshot of at most 2:1 (the iPhone's are 2.17:1), so the same shots and words make
`final/<lang>/android/` at 1080 x 1920; the iPad images are within Play's limits (each side 320 to
3840 px, at most 2:1) and serve as the 7" and 10" tablet screenshots; `assets/play-feature.png`
(1024 x 500) is the feature graphic and `final/assets/play-icon-512.png` the 512 x 512 icon, from
the 1024 one. All PNG without alpha, the icon's with it.

Before a submission the store listings need what only the owner can give: the privacy answers
(Play's Data safety, Apple's App Privacy - "no data collected" matches the manifests), the content
rating, screenshots and the support address.

## Desktop downloads

The builds of the app for a computer, outside the stores, are served from
https://agent.dudko.dev: the page `/download/` and the app's own updater read them.
`.github/workflows/publish-desktop.yml` makes and publishes them, run by hand from `main` (Actions →
Publish desktop downloads). They are not store builds (no `STORE`). The version is
`pubspec.yaml`'s.

| Platform              | File                              | What it is                                                                                                    |
| --------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| macOS 14+             | `ai-agent-<version>-macos.zip`    | `AI Agent.app`, signed with Developer ID (hardened runtime, no sandbox), notarized and stapled                |
| Windows 10 / 11 (x64) | `ai-agent-<version>-windows.zip`  | the app's folder, with the Visual C++ runtime's DLLs beside `ai_agent.exe`; **not code signed** (SmartScreen) |
| Linux (x86-64)        | `ai-agent-<version>-linux.tar.gz` | the Flutter bundle, a `.desktop` file and an icon; glibc 2.38+                                                |

On an Intel Mac the models that need ONNX Runtime are not offered (Microsoft ships it for Apple
silicon only). What a Linux system needs is listed on the `/download/` page
(`apps/site/src/pages/download.astro`).

They are kept in the Cloudflare R2 bucket `agents-builds` (`<version>/<file>` and `version.json`)
and served by the site's Worker (`apps/worker/src/downloads.ts`): `GET /api/version` answers
`{"version", "released", "artifacts": [{"name", "url", "sha256", "bytes"}]}`, and each `url` is
`/builds/<version>/<file>`. Until the first release it answers 404.

**Releasing a version**: raise `version` in `pubspec.yaml` (a pull request), merge it, run the
workflow with all three platforms. `dry_run` builds, signs and notarizes, and uploads nothing.

- A published file is never replaced: to change anything, raise the version.
- A new version is published only with all three platforms.
- `version.json` is uploaded last, then the workflow downloads every file from the site and compares
  its SHA-256.
- If the publish job fails, use "Re-run failed jobs": it publishes the files already built (kept for
  3 days). A whole new run makes other bytes, which is refused for a version already announced.

**One-time setup**, in this order:

1. **The bucket, before the site is deployed with it** (`wrangler.jsonc` names it, and a deploy
   that names a missing bucket fails): `npx wrangler r2 bucket create agents-builds`, or the
   dashboard → R2 → Create bucket. It needs no public access and no domain of its own.
2. **The secrets of the environment `release`** (Settings → Environments → release; limit its
   deployment branches to `main`):

   | Secret                              | What it is                                                                                                               |
   | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
   | `CLOUDFLARE_API_TOKEN`              | R2 → Manage API tokens → **Object Read & Write**, for the bucket `agents-builds` only (the token value, not the S3 keys) |
   | `CLOUDFLARE_ACCOUNT_ID`             | the account's ID                                                                                                         |
   | `DEVELOPER_ID_CERTIFICATE_P12`      | the "Developer ID Application" certificate with its private key, `.p12`, base64 (`base64 -i developer-id.p12`)           |
   | `DEVELOPER_ID_CERTIFICATE_PASSWORD` | that `.p12`'s password                                                                                                   |

   The publisher uploads through R2's S3 API: a token limited to one bucket works there only. It
   derives the S3 keys from the token's value. The run with `dry_run` checks that the token opens
   the bucket.

3. **The certificate**: only the team's Account Holder can make a Developer ID one. In Certificates,
   Identifiers & Profiles add "Developer ID Application" (with a request made by Keychain Access),
   install it, and export it with its private key from Keychain Access → My Certificates.
4. Notarization uses the store workflow's secrets above: `APPLE_TEAM_ID`,
   `APP_STORE_CONNECT_API_KEY_P8`, `APP_STORE_CONNECT_KEY_ID`, `APP_STORE_CONNECT_ISSUER_ID`.
   The macOS job needs all six of its secrets, or it fails before building and names them.
5. Merge, wait for the site to be deployed, run the workflow with `dry_run`, then without.

The publisher is `.github/scripts/desktop-publish.mjs`, tested against a local stand-in of the site
and of Cloudflare's API (`node --test .github/scripts/desktop-*.test.mjs`). What only a real run
shows: the macOS signing and notarization, the app's first start under the hardened runtime, the
Windows folder on a Windows without the Visual C++ runtime, and the token's permissions.
