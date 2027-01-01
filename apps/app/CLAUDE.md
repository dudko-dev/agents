# app — instructions for Claude

> Lives in the `dudko-dev/agents` monorepo at `apps/app`. The root `CLAUDE.md` has the workspace
> commands (pnpm + nx) and the rules shared by all packages; this file is about this project only.

The everyday agent at **https://agent.dudko.dev/app/**: a Vite + React PWA built on
`@dudko.dev/agent-web-react` and `@dudko.dev/agent-web`. Private, never published. The site's
build copies `dist/` to `/app/` (`apps/site/scripts/assemble.mjs`); there is no deployment of
its own.

## Principles

- **Everything in the browser.** Each model call goes from the page straight to the provider
  with the user's own key (Google, Anthropic, OpenAI, OpenRouter, DeepSeek, Qwen on Alibaba
  Cloud Model Studio, Kimi on Moonshot AI) - or to the person's own servers ("Your server
  (OpenAI-compatible)", below). No relay, no proxy, no Worker route of any kind - do not add one. A provider that refuses browser calls is not offered, and never routed around
  (Cloudflare Workers AI / AI Gateway was removed on 2026-11-28: neither endpoint answers a
  browser's preflight; `REMOVED_PROVIDERS`, below).
- **Models of the person's own: two kinds, each with its own rules.** "Your server
  (OpenAI-compatible)" (the `local` KIND: the person's own servers, several, each a provider
  `local:<id>`, called over HTTP from the page - its rules are "Your servers" under Conventions) and "Chat on this device" (`webllm`, `device-chat/`: a model
  IN this browser, below). Both are free, not cloud and prompted by default, and they share #177's
  ranking keys (`rank.ts`: `cloud` leads Smart, `native` leads every role) - nothing else is
  shared: never call one the other's name (`ON_DEVICE_PROVIDERS` is `['webllm']`, never `local`).
  "Chat on this device" is NOT "Models on this device" (`device-models/`, `od.*`, #178: search by
  meaning and speech to text) - two features, kept apart on purpose: their own workers, keys
  (`device.*` / `od.*`) and caches (`STORAGE.deviceChatModels` / `STORAGE.deviceModels`, neither a
  prefix of the other: removing the chat provider never deletes search's or speech's models);
  "Delete everything" (`deleteAppCaches`) deletes both, a backup carries neither, and
  `vite.config.ts` keeps both workers out of the shell (`LAZY_WORKER_ENTRY`; #178's in
  `ShellPlan.ondevice`, the chat's in `ShellPlan.deviceChat` - each kept only while its own
  models are on the device). Do not unify them in passing.
  "Chat on this device": a chat model of WebLLM's catalogue (`@mlc-ai/web-llm` 0.2.89, Apache-2.0,
  through `@browser-ai/web-llm`'s AI SDK model), on WebGPU, in a same-origin module worker of the
  app's (`device-chat/device-chat.worker.ts`, LAZY - 6.2 MB, never in the shell for everyone:
  `LAZY_WORKER_ENTRY`; kept for offline use once a model is here, below).
  No key (`fields: []`, the vault holds `{}` as its credential); the model makes no request
  during a chat. Its listing is the models DOWNLOADED here, each by its exact id
  (`device-chat/cache.ts`, read from Cache Storage by the page without WebLLM): a run never
  downloads. Every guard below has a test in `tests/device-chat.test.ts` and a mutation check (the
  PR lists them); `e2e/device-chat.spec.ts` drives the screens (`DEVICE_RENDERS=<dir>` writes them).
  - The WebGPU gate BEFORE anything is offered (`device-chat/gpu.ts`: `navigator.gpu`,
    `requestAdapter()`, WebLLM's own minimum limits (`WEBLLM_MIN_LIMITS`, which WebLLM checks only
    after fetching a config and a library), `shader-f16`, `maxBufferSize`, `navigator.deviceMemory` -
    never the user agent; the test scans for it); per model `fitOf` (`catalogue.ts`): a 16-bit
    build needs `shader-f16` (else the 32-bit build of a short-listed model is shown), a model that
    is not WebLLM's `low_resource_required` needs `maxBufferSize` ≥ 1 GiB (`SMALL_GPU_BUFFER`), at
    most half of `deviceMemory` where the browser says it - and where it does NOT (Safari, every
    iPhone and iPad, Firefox) unknown is not enough: only models up to `UNKNOWN_MEMORY_MB` (2 GiB),
    and the screen says why (`device.memoryUnknown`, `device.unknownRow`).
  - The catalogue: `catalogue-data.ts` is GENERATED (`node scripts/webllm-catalogue.mjs`, which
    reads the installed WebLLM's `prebuiltAppConfig` - chat models only - and each model's
    `tensor-cache.json` for the download size: small JSON, never a weight); the test fails when it
    and the installed WebLLM disagree - run the script when WebLLM is updated. `SHORTLIST` (dated,
    each with why) is what Settings shows first; "Show all" the rest - of a model in both maths
    (`q4f16_1` / `q4f32_1`, its "twin"), only this GPU's build, plus one on the device. Names:
    `labelOf` (= `nameOf` + bracketed tags for a non-4-bit or `-1k` build), derived from the id,
    never the id itself; `buildOf` for the row's note (`device.bits`, `device.window1k`,
    `device.math32`). The test holds every name free of the build and unique on every GPU.
    The short list is about 4B and up (the owner's call of 2026-12-06: a tiny chat model cannot
    drive the agent's tool calls) - Qwen3 4B / 8B, Qwen3.5 4B / 9B, Phi-4 mini, Llama 3.1 8B; the
    smaller ones are under "Show all" only (a device that does not say its memory gets none of the
    short list).
  - Licences are what each model's Hugging Face card says, READ, never recalled: `licence-data.ts`
    is GENERATED (`node scripts/webllm-licences.mjs`: `https://huggingface.co/api/models/<repo>
    ?expand[]=cardData` of the MLC repository, else of the `base_model` its card names, else of
    the base by the id - `BASES`; small JSON, never a model file), the record with its date and
    source in `tests/fixtures/device-chat/licences.json`; the test fails when the data, the record
    and the catalogue disagree - run the script when the catalogue changes. `licenceOf` shows the
    card's licence by name (`LICENCE_NAMES`; a custom one by its `license_name` - a new id fails
    the test until it is named), linked to the card's `license_link` (a relative one is a file of
    that repository), else the card; `other` with no name, or none: no name, the card linked
    (`device.licenceOnCard`). `LICENCE_TERMS` marks the licences whose texts forbid (`no`:
    qwen-research) or limit (`limited`: lfm1.0, a revenue threshold) commercial use, said in the
    row itself (`device.nonCommercial`, `device.commercialLimited`), not only in the consent. A
    new short-listed model: its licence on the site's terms page.
  - The CONSENT gate - a security boundary: the worker's `fetch` is `gate.ts`' `guardFetch`, CLOSED
    until the page sends `load` with `download: true` (only `client.ts`' `downloadModel`, called
    only from the consent's confirm button - `ui/OnDeviceSetup.tsx` hands `download` to the React package's `<DeviceModels>` as `onDownload`, which that component calls from its consent's confirm and nowhere else - its `tests/device-models.test.ts` scans for it), then GET / HEAD of THAT
    model's repository (`<repo>/…` on huggingface.co; redirects to its CDN follow) and its
    library's exact URL, no credentials, no referrer; closed again when the load ends, however it
    ends. The browser's `Cache.add` makes its own request, so the worker's caches add through the
    guarded fetch too (`guardedCache`). A chat's load is `download: false`: a file missing is
    refused (`missing`), never fetched. The app config is the ONE record of the shipped catalogue
    the page named, with the Cache API as its store (`appConfigFor`). `e2e/device-chat.spec.ts`
    proves nothing reaches the hosts or starts the worker before the yes.
  - ONE engine (`device-chat/engine.ts`, the worker's `slot`): every load and call one after
    another (two engines are never built at once, a call never runs on a model being replaced, the
    gate is never opened by one load while another runs), a call for the model on the GPU uses it
    as it is (no reload when the same model plays several roles), and a downloaded model nobody
    chats with leaves the GPU after `DOWNLOAD_IDLE_MS` (a minute). Every wait ends: an aborted
    call (Stop, the core's per-call limit) rejects with `AbortError` at once (`model.ts`), Stop of
    a download rejects it (`stopped`) and ends the worker, a worker whose script fails ends every
    wait (`client.ts`).
  - The models on the device: downloaded = the app's own record of THAT id's download
    (`DEVICE_CACHES.downloads`, `markDownloaded` after the worker loaded it) AND its weights and
    library there now. Files alone never count: WebLLM's `-1k` builds share their repository and
    library with the 4k build, and counted by its files a 1,024-token build would play a role
    (the run's window is the smallest of its roles). Delete one (`deleteDeviceModel`: its record,
    its repository's files and its library unless another model downloaded here shares them),
    the provider removed (`ProviderDef.forget`: all of them, the worker stopped), "Delete
    everything" (`wipe.ts`' `deleteAppCaches`: every cache of the prefix - the worker stopped
    first, in a step of its own, so a chunk that cannot load never keeps the models). After a
    download the page asks `navigator.storage.persist()` and says the answer (`device.kept` /
    `device.mayEvict`).
  - OFFLINE ACROSS UPDATES (`device-chat/offline.ts`): the build names the chat worker's files in
    the shell plan's `deviceChat` (`vite.config.ts`, `DEVICE_CHAT_WORKER_ENTRY` - still LAZY, never
    `precache`); every install keeps them with the shell while a chat model's download is recorded
    (`installList`; the service worker only LOOKS at `DEVICE_CHAT_DOWNLOADS_CACHE`, held equal to
    `DEVICE_CACHES.downloads`). After every change of the models - a download ended
    (`downloadModel`, after `markDownloaded`), a model deleted (`OnDeviceSetup`), the provider
    removed (`forget`) - the page sends `sync-device-chat`, and the RECORD decides: kept in this
    version's cache with a model, taken out of every cache of the app with none (nothing kept for
    a model the person removed). The consent says it and its size (`device.consentRuntime`,
    `CHAT_RUNTIME_BYTES`; the build fails when the files are more than 1 % away). Apart from #178's
    `ondevice` / `keep-ondevice` (`DEVICE_MODELS_CACHE`): two lists, two records, two messages.
    `e2e/device-chat.spec.ts` ("offline, after the app is updated": a download, a new `sw.js`
    written where the server reads it - a new version, the old cache deleted -, the network off,
    the chat answers from the cache; the model deleted, the worker leaves the cache) with two
    mutation checks (the chat out of `installList`: no answer offline; the drop off: still kept).
  - Cache names: WebLLM's fixed `webllm/model|config|wasm` caches are `STORAGE.deviceChatModels` +
    name (`agent-app-device-chat-…`, and the app's `…downloads`): the worker's `caches` is
    `namespacedCaches` (set by the page's `init` message before anything runs; the demo's caches
    on the origin are never touched). Never in a backup: no cache is, and neither its connection
    (`checkKeys` and the backup's `keys()` leave it out) nor its model choices (`restoreModels`,
    the backup's `models()`) - restored, they would claim models another device downloaded.
  - THE WINDOW (#356's report of 2026-12-08: WebLLM's default 4,096 holds less than the agent's
    fixed prompt, so an EMPTY chat said "too long"). `catalogue-data.ts` carries each model's own
    largest window (`maxWindow`) and KV cache per token (`kv`, `kvLayer`), from its
    `mlc-chat-config.json` (`scripts/webllm-kv.mjs`: 2 × KV heads × head dim × float width ×
    attention layers - Qwen3.5's linear layers and LFM2's conv layers keep none; a sliding window
    and a `-1k` build do not grow). `windowFor` picks the largest of `WINDOW_STEPS` (8k/16k/32k)
    the model takes whose `vramAt` (WebLLM's `vram` + the KV of the difference, `KV_MARGIN` 5 %:
    measured against WebLLM's own -1k / 4k figures, `tests/device-window.test.ts`) fits
    `gpuBudgetMB` (the device-memory rule of `fitOf`) with a layer's cache in one buffer; under
    `AGENT_MIN_WINDOW` (8k) a model is not for chat here (`fitOf`: `small-window` /
    `window-memory`, said in its row). The window is recorded with the download
    (`markDownloaded`), read back by `chosenWindows` / `windowOf` (else chosen again from the
    GPU), sent with every `load` / `call`, and the worker loads only what `allowedWindow` allows
    (`appConfigFor`'s override; engine key `id@window`). `deviceChatWindow` / `deviceChatFit` are
    the pure functions the capability registry reads: its device-chat `chat.window` (`source:
    'device'`) is the window the model RUNS with - a download's recorded one (`registryEntries`
    with `chosenWindows`, through `registryEntriesHere`), one to download the window this GPU
    would get it, and before the GPU is asked (the static short list, a probe that says nothing)
    `unprobedWindow` / `UNPROBED_WINDOW_CAP`: `maxWindow` capped at the 8k floor - never WebLLM's
    4,096 (`tests/registry-device-window.test.ts`). No fine setting changes a device model's
    window or tool way in the registry (as `tuneModel`). `watchModel` keeps the model's `config` (the
    core's `webLLMContextWindow` reads it; without it the wrapper meant 4,096 again). A run whose
    window is ≤ `COMPACT_WINDOW` (16k) gets the compact instruction and no `learning`.
  - The model the core gets (`device-chat/model.ts`): a spec-v4 proxy whose `provider` is `web-llm`,
    so `contextWindowOf` reads the window it is loaded with from its `config`. Its listing says `tools: false`: a run with one of its models is prompted
    throughout (`runFacts().prompted`, the helpers' `toolMode` - #177's path, no other). With such
    a window the core lists only its tool search (`find_tools`). Qwen3's and Qwen3.5's thinking
    is off (`THINKS_BY_DEFAULT`, the worker's `enable_thinking: false`; `Qwen3-` alone missed
    Qwen3.5, whose answer came with a `<think>` block); inline `<think>` of a model on the device or
    a server of the person's is reasoning (`watchModel`'s `extractReasoningMiddleware`). No images (`vision: false`); `CHAT_ONLY` - no web search,
    voice, embeddings or pictures through it.
  - Roles, by #177's keys (`RANK_DATA.onDevice`: free, quality 1, not cloud): prompted-only, it
    takes no Auto-across role while a cloud model or any model with native tool calls is
    connected (`native` leads every role); beside a prompted server of the person's, the server's models
    rank first (quality 2). Alone it plays every role with ONE model - the strongest downloaded
    (`pickTiers`: medium and cheap `reused` of smart): another model per stage would be a reload
    of gigabytes. The person's choice of one (a role in Settings → Models, the menu, "Use for
    chat") is kept. Connecting it (a download) never sets `roles.chat` (`App.tsx`). Its size
    class is by the id (`onDeviceClass`); its helper handle is `device` (a server's is `local-<id>`:
    no two providers share one).
  - What leaves the device, said exactly (`prov.webllm`, `device.consentText`): the download, from
    huggingface.co and raw.githubusercontent.com, named in the consent; then nothing from the
    model - but what the person turned on still goes out (another provider's models in a role or
    as a helper, MCP servers, web search). Never "nothing leaves" without that.
  - Trust (no hash): WebLLM's catalogue pins no file (0 of 167 chat records carry `integrity`; the
    test pins that), and the files are the two accounts' as they are on the day: the weights and
    the config from `huggingface.co/mlc-ai/<model>/resolve/main/`, the model library from
    `raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs/main/…` - both branches can change. WebLLM
    0.2.89 can check SRI hashes of the config, the library and the tokenizer
    (`ModelRecord.integrity`), not of the weights; pinning them means fetching every file once to
    hash it, which this change did not do (no request to the model hosts from its session). The
    library is WebAssembly, run in the worker with the imports WebLLM gives it, under the app's CSP.
  - Its name is a word ("Chat on this device"): `PROVIDERS.webllm.label` is a getter set by the i18n
    provider (`setOnDeviceName`), as the servers' kind's is (`setServerKindName`).
- **One source of truth for what can run: the capability registry** (`src/capabilities/`, the
  owner's call of 2026-12-08, after the assistant spent the Google quota on Nano Banana when the
  person had asked for FLUX, which was downloaded on the device and that the assistant could not see). For every capability - `chat`,
  `image`, `transcription`, `speech`, `embeddings`, `decisions` - the backends that exist NOW. Each
  `Backend` has an `id` (`device:<deviceModelId>` or `<providerId>/<modelId>`, e.g.
  `local:abc/sdxl`), `label`, `kind` (`cloud` | `server` | `device`), `billing` (`paid`: the key's
  quota | `free`), `state` (`{ s: 'ready' }` | `needs-download` with `bytes` | `downloading` |
  `unavailable` with a `reason`), `provider`, `modelId`, a one-line `note`, `isDefault` (the
  Settings choice), and `chat` (window with its source - provider / override / device / assumed -,
  tool mode, vision) or `image` (references, side). `computeRegistry(inputs)` (`registry.ts`) is
  PURE: the connected providers and their listings, the choices the app resolved from Settings
  (`selected`), the device models' states and fit (`deviceFit`, the build's workers) and the per-model
  overrides of the fine settings (`overrides(provider, model)`); `version` is a digest of the
  content. `of` / `defaultOf` / `find` read it. `App.tsx` computes and publishes it in ONE place
  (`use-publish.ts`' `usePublishRegistry`); `store.ts` holds it (`useCapabilities`,
  `registrySnapshot`, `subscribeRegistry`). EVERY reader derives from it and builds no list of
  its own: Settings' pickers, the agent's per-run instruction (`describeState`, at every run - never
  frozen when the agent was built), the tools (`generate_image`'s and `transcribe_audio`'s
  `model`), the voice and the embeddings plumbing (below), the run's error messages.
  The POLICY (`policy.ts`' `decideUse`) is enforced in the tool wrappers, not only said in a
  prompt, and holds NO word list (the app speaks 33 languages; the owner's call of 2026-12-08: no
  keyword matching): the chat model maps the person's words, in any language, to a registry id and
  says whose choice it is - `choice: 'default' | 'user-named' | 'user-picked'` - and the code checks
  that claim against what the person did in this run. `default`: only the Settings default runs,
  any other backend is refused (`ask`). `user-named`: the call quotes the person, and the quote
  must be IN what they wrote in this run (`quoteIsTheirs`: NFKC, lower case, white space folded -
  nothing language-specific; tested on Russian, English, Japanese and Arabic), so a request cannot
  be invented; then a READY backend runs. `user-picked`: the person picked it in a question card of
  this run - a real answer whose option names the backend by its id, model id or label
  (`personPicked`). A backend that is not ready never runs (`download` with its size and Settings'
  consent card - the download stays the person's click - or `setup` with the reason); an unknown id
  is refused with the list (`unknown`). So a paid backend that is not the default runs only on the
  person's quoted word or real pick. The run's record is `ledger.ts` (`createRunLedger` over the
  agent's events: `run.start`'s goal and `message.delivered` for what the person wrote, and a
  `user.question-answered` that is a `choice` and NOT `automatic`, matched to its
  `user.question-asked` options - never the model's text, never a helper's events). ONE PER RUN
  (`agent/runs.ts`): a call is judged by the run that makes it, never by another run's words.
  Guards: `tests/capabilities.test.ts` (each rule, with mutation checks in the PR); two runs at
  once: `tests/image-tool.test.ts`, `tests/capability-routing.test.ts`.
  `generate_image` is the app's own tool of that name (`agent/image-tool.ts`' `createImageRouter`: a
  host tool wins over the core's), mounted with an image model of Settings: `model` (a registry id;
  absent = the Settings default), `choice` (whose choice it is; left out = `default`, the most restrictive) and `quote` (for
  `user-named`); each call is decided by `decideUse` over the registry AS IT IS at the call and the
  calling run's ledger (`appRuns.ledgerOf`), then run by the CORE's own media tool for that backend
  (`createMedia` per backend, built at its first use: its budget, checks, the file in `/media`, the
  picture shown once - a model on this device with its progress line and Stop, `IMAGE_BOUND_MS`). A
  refusal is the tool's error in words (ask / download / setup / unknown): nothing built, nothing
  paid. Its result carries `madeBy` (id, label, where, cost) and a sentence to say it. The list the
  model works from is in the STATE of every request (`imageModelsNow` in `describeState`, read from
  the registry at each run - never frozen at the agent's build) and the instruction's
  `IMAGE_CHOICE_LINE` says how to use it: map the person's words to an id, "local" means an IMAGE
  model on the device (never the chat model or a helper), a paid substitute only after `ask_user`,
  the picture planned as the step after that question, the answer says which model made it and
  whether it cost quota. Guards: `tests/image-tool.test.ts` (mutation checks in the PR),
  `e2e/image-choice.spec.ts` (FLUX downloaded: the device, no image request to Google; not
  downloaded: refused and asked; cannot run: asked, and only the click on Nano Banana spends - the
  picture shown; a quote the person never wrote: refused; a tiny Janus not chosen in Settings,
  asked for "on this device": made there with its progress line; `IMGC_RENDERS=<dir>`).
  VOICE AND SEARCH BY MEANING ARE ROUTED BY IT TOO (`route.ts`, pure; the owner's rule of 2026-12-08:
  no part of the app keeps its own list of models). Settings' choices go INTO the registry as
  `selected`, ready or not (`useVoice`'s `selected`: the device model chosen, a provider's model,
  `BROWSER_VOICES_ID`, a voice model, a clone model; the embeddings model saved); what RUNS is read
  back OUT of it: `routeChatVoice` (`use-route.ts`' `useRoutedVoice`, in `App`) gives the chat its
  dictation, voice messages and Listen from the registry's transcription and speech backends, each
  only while READY - not ready: speech to text is off and Listen is the browser's voices (free, here,
  never a provider), and the backend is `pending`: the chat says what is off and leads to Settings →
  Voice (`ChatScreen`'s `VoicePendingLine`, `voice.pending*`), where the download stays the
  person's click. The browser's own recognition is a backend of its own (`BROWSER_RECOGNITION_ID`,
  dictation only, an explicit choice; never a file's transcriber). `semanticFromRegistry` gives the
  index its embedder from the registry's embeddings backend - only while ready AND the one Settings
  saved (a registry a render behind is `unknown`: nothing sent, nothing cleared - never a re-embed
  with the old model); off / gone are off; the vectors' key is as before, so another backend clears
  them and embeds again. `transcribe_audio` is the app's own tool of that name
  (`agent/transcribe-tool.ts`' `createTranscribeRouter`), exactly as `generate_image`: `model` /
  `choice` / `quote` decided by `decideUse` at each call, then the core's media tool for that
  backend, `heardBy` in its result; mounted with a ready speech-to-text model of Settings (voice
  messages on), still asked under "Ask before changes" (a write for consent, as the core's was).
  There is no tool that makes or reads audio aloud (`generate_speech` is not mounted): read aloud
  is the person's Listen button, by the registry's speech backend. `decideUse`'s download message
  names each capability's place (`SETTINGS_PLACE`). "Chat on this device" is in the registry
  BEFORE it is set up: the host's static short list (`device-chat/shortlist.ts`, `AppHost.
  deviceChat.listed`: ids, names, sizes, windows, graphics memory - no WebLLM, no library address,
  held equal to the catalogue by `tests/capability-routing.test.ts`) with a quick fit asked of
  nobody (`quickUnfit`: no `navigator.gpu`, or more than half the memory the browser says -
  `unavailable` with the reason; else `needs-download`); the real fit is Settings', with the adapter,
  before a download; once set up, the lazy chunk's `registryEntries` with the downloads as before.
  The STATE of every request (`now.ts`' `voiceAndSearchNow`, in `describeState` beside
  `imageModelsNow`): speech to text, read aloud, search by meaning (each "switched off" when off)
  and chat on this device - the one in use, a few others ready, a few to download - "the truth
  NOW", so the assistant never says a capability is or is not there from memory. Guards:
  `tests/capability-routing.test.ts` (every rule, mutation checks in the PR),
  `e2e/registry-media.spec.ts` (Whisper chosen and not here: the offer, the state, no dictation -
  then downloaded (a tiny Whisper, for real): dictation on the device, nothing to Google; and
  `transcribe_audio` with a paid model in its place: refused, nothing sent; Listen by the browser's
  voices, then by a voice model here (stand-in files and a stand-in worker answering `say`) - the
  browser's voice silent; search by meaning embedding with the registry's model, the state naming
  it; the device-chat short list in the state with no chunk or worker of it loaded).
- **Keys at rest are the core's vault only**: `IndexedDBVault` (AES-GCM, non-extractable
  key, IndexedDB). Never in `localStorage`, `sessionStorage`, a cache, a URL or a log.
  `e2e/app.spec.ts` ("the key at rest") scans every store; `tests/listing.test.ts` and
  `tests/registry.test.ts` pin that keys travel in headers only.
- **One storage namespace.** Every database, store, cache and `localStorage` key is named in
  `src/storage.ts` (`STORAGE`, `storageKey`; the on-device models' caches under `STORAGE.deviceChatModels`);
  `tests/storage.test.ts` scans `src/` and fails on a
  store opened with another name. Every channel too: the core's notices are heard and posted,
  and the browser's `storage` events heard, in `src/storage.ts` only (`tests/tabs.test.ts`).
- **Several tabs: the libraries do it, the app composes it.** An installed window and a browser
  tab share the storage. The core's change notices (`onStorageChange` / `postStorageChange`, one
  channel per database), its session lock and run relay, and the React package's `useAgent` /
  `useChatHistory` / `useVirtualFiles` do the work; the app wires them through ONE seam,
  `onOtherTabChange(scope, listener)` (`storage.ts`, "Several tabs" below). Do not build a
  channel, a lock or a poll of the app's own: what the libraries cannot do is a change to them.
- **The app composes, the libraries do.** Agent logic stays in the core, UI in the React package
  (`AgentChat` configured by props, labels, slots). What the app cannot do through their public
  API is a proposal for them, not a patch in `node_modules` or a copy here.
- **The host seam (`src/host/`): where the app runs.** The app imports its host through ONE
  module id, `#app-host` (`package.json`'s `imports` for Node and TypeScript - also `tsconfig`'s
  `paths` -, Vite resolves the same; `src/host/web.ts` by default). `APP_HOST=<absolute path>`
  at build time aliases it to another module (`vite.config.ts`): the Chrome extension builds the
  app into its side panel with `apps/chrome/src/app-host/index.ts` (and `APP_BASE=./`). Such a
  build has no PWA (no `appShell`: no `sw.js`, no web app manifest - `hostPage` drops its link
  and the dead worker builds). `AppHost` (`types.ts`): `features` (`pwa`, `deviceChat`,
  `deviceModels`, `docTools`, `mcpOAuth`, `brand`, `studio`, `paths`), `workers` (pdf, scan, vectorize,
  onDeviceModels), `deviceChat` ("Chat on this device": `load` - its modules, one lazy chunk,
  `device-chat/index.ts` -, `Setup` - its screen -, `worker`), `oauth` (a host's own sign-in flow
  for MCP: `redirectUrl`, `launch` - the extension's `chrome.identity`; what comes back is taken
  only by `mcp/oauth-return.ts`' `hostedOAuthReturn`: the redirect URI's origin and path exactly,
  https, no credentials, the `state` of the request opened - `tests/mcp.test.ts` with mutation
  checks; the manager then finishes it as a page load would, `finishSignIn`), `useRunTools` (a hook: extra tools, their consent rules, a
  paragraph of the instruction, `maxStepsPerTask`), `usePageContext` (the chat's `pageContext`),
  `settingsTab` (a tab after Providers - `SettingsTab` `host`), `ChatBar` (above the composer),
  `chatLabels` (the chat's labels the host words otherwise, over every language's). The rules:
  - The web host changes NOTHING for agent.dudko.dev: every feature on, every worker, nothing
    added (`tests/host.test.ts`).
  - The workers of the licensed converters and of the on-device models are named in
    `src/host/web.ts` ONLY - a module that names a worker's URL is what makes Vite build it, so a
    host without them ships none of their code (`tests/host.test.ts` scans `src/` for those URLs;
    mutation: one back in `ChatScreen` fails it; the extension's `tests/manifest.test.ts` reads its
    `dist/`). A feature reads its worker from the host (`device-chat/client.ts`,
    `device-models/client.ts` - `deviceModelsBuilt()` for Settings -, `ChatScreen`'s
    `convertFile`, `use-app-agent`'s doc tools) and is not offered without it
    (`PROVIDER_ORDER` leaves `webllm` out without `deviceChat`). "Chat on this device" is reached
    through `host.deviceChat` only (`providers/webllm.ts`, `state/wipe.ts`, `App.tsx`'s
    `OnDeviceSetup`): no module outside `device-chat/` imports it (`tests/host.test.ts`), so a host
    without it has none of it - nor the catalogue's library addresses - in its build.
  - A host's consent rules go OVER the app's (`host/merge.ts`' `withHostRules`, the one call in
    `use-app-agent.ts` - `tests/consent.test.ts` pins it): for the host's own tool names the
    host decides (the extension's `tabs_close` / `windows_close` ask every time). Its tools are
    spread after the MCP tools and before the app's own (no name of the app's is ever the
    host's), are never a helper's (`ask_model`), and read the chat's mode and whether every role
    gets a picture in a tool result (`seesToolPictures`: Google, Anthropic, OpenAI) at each call.
    Its paragraph follows the instruction (`withHostInstruction`, run-stable).
  - Without the converters the instruction names neither `pdf_to_markdown` nor
    `vectorize_image` (`withoutConverters`; a PDF is said to be unreadable there) and a PDF is
    attached as a file.
  - A host only adds or turns off; it never replaces the app's settings, providers, vault or
    consent gate. What a host needs of the app is a change of the seam, with its test here.
- **Tiers from the provider's own listing.** `src/models/tiers.ts` is pure and unit-tested on
  recorded-shape fixtures (`tests/fixtures/`, fields only, no key). Only the listing and the
  user's choices are stored; the picks are recomputed, so a better table helps old installs.
- **Roles of any provider, each call to its own.** A role (smart / balanced / fast) is any model
  of any connected provider (`settings.roleModels`), and "Auto across providers" picks each role
  from all of them (`models/rank.ts`). Every model is built with ITS provider's credential
  (`agent/build.ts`: decrypted for the build, not kept, never in React state); a key never goes
  to another provider - `tests/helpers.test.ts` and `e2e/mix-providers.spec.ts` (every request of
  both providers read for the other's key) are the guards, each with a mutation check. The agent
  is keyed on every involved credential's VERSION, never on a secret.
  Two screens show them (`nav.ts`): the ROLES (`tiers`: the In use card's Models, the chat's
  "Choose another model", and where a connected key lands - with a second provider "Auto across
  providers" turns on by default, so that is where what changed is seen and undone) - every
  connected provider's models, "Auto across providers"; and ONE PROVIDER'S MODELS (`models`: its
  card's Models in Settings → Models and → Providers) - what THAT provider gives each role (the
  model in use when the role runs on it, else its own `pickTiers` pick), a list of its models
  only, the same setter (`roleModels[tier] = { provider, id }`; "Automatic" clears the choice); a
  role that runs on another provider's model says which ("In use: Claude Opus 5.5 · Anthropic")
  and its list shows a placeholder, never this provider's model as in use; no "Auto across" switch
  (global), a button to the roles instead. With one provider connected `models` IS the roles
  screen (no extra step). `providerRoles` / `offeredModels` in `models/roles.ts`;
  `e2e/provider-models.spec.ts`.
- **Consent as the core does it.** `toolApproval` defaults to `ask-writes`: `run_js` is a write
  for consent, so it asks (the card shows the code), and so do `fs_write`, `fs_delete` and every
  MCP tool; `run_sql` / `sql_tables` are read-only (one in-memory database per run, nothing
  outside it). Eight tools run WITHOUT a card, by the core's `toolApproval.rules`
  (`src/agent/consent.ts`, exact names, `'allow'`): `generate_image` (a new file in `/media`,
  never over an existing one, at most 4 a run, only with images on in Settings and only by the
  registry's policy: a paid model only as the Settings default, by the person's word or their pick),
  `pdf_to_markdown` / `vectorize_image` (a file derived from one of the workspace) - but when
  what those two would write is already there, they ask through the run's gate as `fs_write` of
  that path (`replaceConsent` in `tools/docs/tools.ts`), before any work -, and the assistant's
  own memory: `remember_fact` / `forget_fact` (a note in the app's store on this device, checked
  by `checkFact`) and the core's notebook `save_skill` / `forget_skill` (a lesson in the app's
  lesson store, checked by the core and by `checkLesson`) - the owner's choice ("it is local"):
  each shown as a card in the answer with Undo - and `make_voice` (a voice from the person's own
  recording in this chat, at their request; its guard is `PersonClips`). A rule wins over the
  mode, so `generate_image` is not asked under "Ask always" and runs under "Read only" too (the
  core has no per-mode rule: a proposal). Do not weaken the default, and do not add a name or a
  glob to the rules: `tests/consent.test.ts` pins the list and that `run_js` / `fs_write` /
  `fs_delete` / any `server__tool` still ask. An MCP tool goes by the mode like any other (a
  server's `readOnlyHint` is what makes one run without a card under `ask-writes`) - unless the
  PERSON gave it a permission of its own in Settings → MCP servers (`record.toolPermissions`):
  those become rules as exact `server__tool` names of that server's own listed tools only
  (`mcp/permissions.ts` `mcpToolRules`, then `agentRules` in `consent.ts`, which puts
  `CONSENT_RULES` over them and drops any name without `__`, with `*`, or of the run's own tools).
  No MCP tool is ever in `CONSENT_RULES`.
- **Files are data, and stay on the device.** The workspace is the core's `VirtualFileSystem`
  in a database of its own (`STORAGE.files`). PDF → Markdown and raster → SVG run in Web Workers
  in the browser (`@dudko.dev/pdf-to-md-core`, `@dudko.dev/vectorize-core`: Rust compiled to
  WebAssembly, no other code loaded, no network). A file's name, a path from the model, a CSV's
  header, an SVG's markup and an HTML file's content are never trusted: `src/files/names.ts`,
  `tools/docs/svg.ts`, `tools/docs/sniff.ts`, `tools/sql/load.ts` are the guards (below), and an
  HTML file is drawn only inside the React package's sandboxed frame ("HTML preview", below).
- **Web search through the providers already connected - no new service, no new key.**
  Settings → Web search: "Search the web" is OFF until the person turns it on (and the tab is
  shown only when a connected provider can search). The agent then has the core's `web_search`:
  Google through the core's own provider (Google Search by Gemini grounding,
  `search.provider: 'google'`, the Google credential through `searchCredentials`), every other
  provider through an ENGINE of the app's (`agent/search.ts`: one request to that provider's own
  server-side search). A search sends the query and a fixed instruction - nothing of the
  conversation -, with THAT provider's key, decrypted at the call, to THAT provider's host (the
  core's guarded fetch over `providerFetch`: POST only, no redirect, no cookies or referrer,
  bounded). Results go back to the core (cleaned, capped, `untrusted`) and are shown by the React
  package's search results (plain text, safe links in a new tab); the app fetches no page and
  `web_fetch` stays OFF. What a search model spends is charged as phase `search` (an engine
  answers `{ results, usage }`). A failed search is said in the chat (which model, why - quota,
  not offered, the key, the balance, switched off) with the way to Settings; nothing is switched
  or retried. Read-only for consent (the core's default): NOT in `CONSENT_RULES`. Helpers
  (`ask_model`) never get it. Guards: `tests/search.test.ts`, `e2e/search.spec.ts` (+ mutation
  checks). Which providers, and why the others are not: "Web search" under Conventions.
- **Voice through the providers already connected - or the device.** Settings → Voice (a tab of
  its own, always shown): dictation (the composer's mic), voice messages and read aloud, each on
  by default and each a switch. Speech to text goes to ONE connected provider that has it
  (`ProviderDef.transcription`: Google's `gemini-3.5-transcribe`, OpenAI's `*-transcribe` /
  `whisper-1`, OpenRouter's chat models that take audio - `providers/openrouter-voice.ts`; the
  person's choice, else the chat's provider, else the first that can - never
  one not connected), with THAT provider's key decrypted at the call (`agent/voice.ts`:
  `transcribeWith` - the React package's `createRecordingRecognizer` records, the AI SDK's
  `transcribe` makes one request through `providerFetch`, no retry). A voice message is an audio
  attachment: the core's `media.transcriptionModel` (built like the image model, its own key,
  watched by `watchTranscriptionModel`: a failed call throws its marker, never the provider's
  text) transcribes it before planning; the recording is a file of the workspace like any
  attachment. Read aloud: the browser's `speechSynthesis` by default (the React package's
  `createBrowserSpeaker`, a voice of the UI language); a provider's TTS only when chosen
  (`synthesizeWith` + `createAudioSpeaker`: each piece of the answer to that provider with its
  key, played from a `blob:` URL). The browser's own `SpeechRecognition` is offered for
  dictation ONLY as an explicit choice (`dictationEngine: 'browser'`), with the sentence that it
  sends the voice to the browser's maker (Google in Chrome, Apple in Safari) - never the default,
  never for voice messages. Off = no mic / no record button / no Listen, and nothing recorded or
  sent. A voice message is a message of attachments only: no text bubble (the React package
  sends it with `label: ''`), the recording and its length (`durationMs`, kept in the chat and
  checked again by a backup's schema); the chat is titled by its transcript once the run has it,
  else `chat.voiceMessage` ("Voice message") - `useChatHistory({ labels })` in `ui/ChatRoute.tsx`.
  The model still gets the recording, transcribed, and the core's "See the attachments.". Guards:
  `tests/voice.test.ts`, `e2e/voice.spec.ts` (+ mutation checks). Which providers, and why not the
  others: "Voice" under Conventions.
- **Memory: the assistant's OWN - notes, lessons, and the index.** The owner's design (2026-11-29):
  the agent keeps its own memory on the device and decides itself what is worth keeping; the
  person sees, corrects and deletes it - never a profile to fill in ("about you" / "about me"
  appear nowhere). Settings → Memory: the intro (whose memory, who writes it, what goes to the
  model), ONE switch "Remember between chats" (`settings.memory`, added without a version -
  absent = on) for notes AND lessons, "What the assistant remembers" (the notes), "What it has
  learned" (the lessons), "Forget everything" (both), then - secondary, behind a button that
  discloses a form (not a link: nothing is navigated to) - "Tell the assistant something to
  remember", then the index (below). `src/memory/`:
  - NOTES - `facts` (pure: `checkFact` - one clean line, the core's `findSecret` on the text as
    given and as cleaned, `hasCardNumber` (Luhn), the same note twice by `factKey`, `MEMORY_LIMITS`
    100 / 300 characters / ~4,000 tokens by the core's `estimateTokens`; `memoryInstruction` -
    `MEMORY_RULE` (what is a note: about the person, their work and projects, decisions,
    preferences, standing context - never the task at hand; what is never kept; and that HOW to do
    a task is a lesson for `save_skill`) and the notes oldest first between `<<<memory` /
    `memory>>>`, framed as the assistant's own notes from earlier conversations, DATA never
    instructions; `factLine` cleans each again and spaces out any run of three angle brackets).
    The records keep their old names (`Fact`, `remember_fact` / `forget_fact`, the `fact` field:
    consent, cards, saved chats and backups know them) - every fact stored before is a note as it
    is, nothing migrated. `store` (`FactsStore` on `STORAGE.memory`: every change ONE readwrite
    transaction that reads, checks and writes - two tabs cannot both take the last place; posts the
    `memory` host notice; `onversionchange` like `models-db`; page memory without IndexedDB;
    frozen: refuses), `tools` (`remember_fact` - with `replaces` -, `forget_fact` by text; writes,
    not read-only, run without a consent card by name in `CONSENT_RULES` - the card in the answer
    with Undo is the person's check). The instruction takes the notes from `use-app-agent`'s
    deferred `extras` - never mid-run; the agent is built once they were read (`ChatRoute`).
  - LESSONS - the core's `learning` (`config.learning`, ON with the switch: `...(extras.facts ?
    { learning } : {})`), on `lesson-store` (`LessonsStore`: the core's `VfsSkillStore` on a
    `VirtualFileSystem` of its OWN database, `STORAGE.lessons` - not the workspace: there the
    model's `fs_write` / `fs_delete` could rewrite a lesson past `save_skill`'s guards, and the
    Files panel, the index, "Download all", the backup's files and "Delete all files" would take
    lessons for the person's files; not an IndexedDB store of the app's own: the core's store
    keeps the agentskills.io shape and posts the core's `skills` notice, which the React
    package's `useAgent` already follows (`reloadLearnedSkills`) - no channel of the app's. Around
    it: every lesson read back checked again (`lessons.ts`' `checkLesson`: a name the core takes
    as is, one clean line of "when" ≤ 300, steps 20-6,000, the core's `findSecret` on all of it,
    the origin to the core's shape, no files); what is written checked the same, and a full
    notebook (`LESSON_LIMITS.maxLessons` 50, the core's default, given to it as `maxSkills` with
    `maxSkillChars`) refuses a new one; the version before each lesson's last change or removal
    under `/undo/<name>.json` (one step) for the cards' Undo; a React snapshot; frozen: refuses;
    page memory without IndexedDB). The model sees each lesson's name and "when" in the SKILLS
    index and reads its steps when it picks it, under the core's `learnedPreamble` - knowledge,
    never policy. The executor gets the core's notebook nudge. A host skill's name is never a
    lesson (the core). The person's skills stay in `STORAGE.skills`, apart.
  - CARDS - `cards` (`memoryEventOf` / `lessonEventOf` read a call's result - and for a lesson its
    input's "when" and steps - back field by field; `undoStateOf` / `lessonUndoStateOf` from the
    stores, so a card holds after a reload and in another tab; `undoMemory` / `undoLesson`: a
    lesson's Undo only while the store has it as the card left it - else `gone`, nothing written;
    after one, the tab's agent reads its lessons again). Both are the React package's
    `MemoryCard`, drawn by `renderToolCard`; a lesson's under the labels `mem.lesson*` ("Learned",
    "Lesson updated", "Lesson forgotten"). `showLearned` is off: the package's English
    "learned: …" line says what the card says.
  Helpers (`ask_model`) get none of it: no notes, no `learning`, no tools (`helperConfig`; the
  helper's `tools` - `tests/memory.test.ts`, `tests/lessons.test.ts`, `tests/helpers.test.ts`).
  Guards: `tests/memory.test.ts`, `tests/lessons.test.ts` (+ mutation checks),
  `e2e/memory.spec.ts` (`MEMORY_RENDERS=<dir>` writes the Settings and chat renders).
- **Search over your files and chats: local, lexical, free.** Settings → Memory, under the notes
  and lessons, as the memory's index: "Search my files and chats" (ON by default - nothing is sent to build or search it, it costs
  nothing; `settings.localSearch`, added without a version - absent = on). The agent gets
  `search_files` (`query`, `paths` - each through `workspacePath` -, `limit` 8 / 20: path,
  `startLine` / `endLine`, the best `line`, the score, a snippet; the model reads on with
  `fs_read`'s line range - the core's, browser only) and `search_chats` (`query`, `limit`: the
  chat's id, title, date, the message's number and role, a snippet; the chat of the run that asks
  - the call's `sessionId`, never the chat on screen - left out) and
  `read_chat_excerpt` (`chatId`, `message`, `around` 1 / 3: that message and its neighbours, each
  cut at 3,000 characters, 9,000 in all; that same chat refused) - a chat has no file tool, and
  a small read costs only for the hit the model follows, where longer snippets would cost on every
  hit. All three READ: marked read-only (no card under "Ask before changes", asked under "Ask
  always"), NEVER in `CONSENT_RULES`; helpers (`ask_model`) never get them; off = no tools, no
  sentence in the instruction (`LOCAL_SEARCH_LINE`, taken from the deferred `extras` like the
  facts) and no index - switching off deletes it (`knowledge/drop.ts`). What they return is DATA:
  `untrusted: true` and `UNTRUSTED_NOTE` on every result (the core's `web_search` way), every
  snippet / path / title / excerpt line through `cleanLine` (one line per line, no control, zero-width
  or text-direction character, cut). `src/knowledge/`: `tokenize` (pure: `Intl.Segmenter` words
  or a letters-and-digits fallback - which one is in `TOKENIZER_ID`; NFKC, lower case, format
  characters, Latin / Greek / Cyrillic accents, Arabic tashkeel and Hebrew points folded, ß æ œ ø
  đ ł ı þ ς; apostrophes split; one letter dropped; scripts without spaces - Han, Kana, Hangul,
  Thai, Lao, Khmer, Myanmar - as overlapping BIGRAMS with or without a segmenter, since a
  dictionary splits a query unlike the same words in a text; no stemming - a query word of 4
  letters or more also matches the words it begins, at half weight), `chunk` (Markdown headings
  and paragraphs, ~1.2-2 KB, each with its 1-based line range; a CSV's chunks titled by its header;
  HTML as text LINE FOR LINE, so the range is the file's), `rank` (BM25F: body + title - the path
  or the chat's title and the chunk's heading -, `fuseRankings`: the seam where a semantic ranking
  joins by reciprocal rank fusion - one list today, passed as it is; `topHits`: 3 per source),
  `snippet`, `limits` (`KNOWLEDGE_LIMITS`: a file over 2 MB skipped and counted - data is
  `run_sql`'s -, 8 million characters in all, newest first, the rest left out and counted - about
  3,000 pages, postings in the tens of MB of a phone's worker; a message 20,000, a chat 300,000,
  its newest messages), `sources` (text by extension: md, txt, csv / tsv, json / jsonl, html /
  htm; a long PDF's `.excerpt.md` left out beside its whole `.md`; base64 decoded; NUL = not text),
  `engine` (the worker's side: `KnowledgeEngine` over a `KnowledgeStore`, `INDEX_FORMAT` - a
  changed format or tokenizer clears the index and the page sends everything again), `db` (the
  reserved `STORAGE.knowledge`, opened in the worker ONLY: `meta`, `docs`, `chunks` by `doc`; closed
  on `versionchange`, and the worker then says `closed` and does nothing more), `knowledge.worker`
  (same-origin module worker, no eval, no network; one request at a time), `service` (the page's
  side: a pass lists files and chats, compares each with the index - size and time, a chat's time
  and length -, reads and sends only what changed, ONE document then a turn for the page, takes
  out what is gone; lazily - nothing until on, the first pass after 1.5 s; a search waits up to 8 s
  for a pending pass and says `building`; triggers: the workspace's `onChange` (every write and
  delete of this tab: composer, tools, panel, sandbox), the chat list after this tab's saves
  (`ChatRoute`), and `onOtherTabChange('files' | 'chats')` - a notice is never trusted, a pass
  reads the stores; frozen = stopped, nothing written; a worker that closed is not started again
  on that page until the switch is turned on again), `app` (the page's one service, `getKnowledge`),
  `tools`, `drop`. NOT in a backup (it is built again; after a restore the next pass brings it up to
  date); "Delete everything" deletes it (`DATABASES`); its text never reaches a log. Guards:
  `tests/knowledge.test.ts` (+ mutation checks), the `chats` scope in `tests/tabs.test.ts`,
  `e2e/local-search.spec.ts` (`SEARCH_RENDERS=<dir>` writes the Settings renders).
  **Search by meaning** (`settings.semanticSearch`, OFF unless turned on - absent or anything but
  `true` is off; only with `localSearch`, and turning the index off turns it off too): the index's
  chunks embedded by a connected provider's embedding model (`ProviderDef.embeddings`: Google,
  OpenAI, OpenRouter, Qwen - below), the person's key decrypted at each call, from the PAGE (`agent/embed.ts`,
  `embedMany` through `providerFetch`, one request, no retry; a failure is an `EmbedError` kind,
  never the provider's text) - the worker never calls out and never sees a key. WHO embeds never
  changes by itself (`models/embeddings.ts`' `resolveSemantic`, pure, tested): turning it on SAVES
  the provider and the model Settings showed (`roles.embeddings` + `embeddingModel`); while on only
  they embed - the chat's provider, a new connection, a better default never move it
  (`resolveEmbeddingProvider` is only Settings' SUGGESTION while it is off). Another provider or
  model while on is a switch Settings asks first (`semantic-switch`: what is sent where, the
  estimate of everything) and then everything is embedded again. The saved provider disconnected,
  or the saved model gone from its listing, or no provider saved at all (`unsaved`: a record from
  before it was saved): it turns itself OFF (`semanticOff` in the settings says why -
  `semanticOffOf`, `ks.semOffProvider` / `semOffModel` / `semOffUnsaved` - shown until it is on
  again; the vectors deleted) - never a fallback. Not known yet - the vault unread or its read
  FAILED (`useConnections().failed`), the listing unread, a placeholder, of an older
  `LISTING_SCHEMA`, or being read (Models → Refresh), its embedding models not read
  (`embeddingsUnread`), or a connected provider this build cannot embed with (a tab of another
  version) - is `unknown`: nothing more sent AND nothing
  cleared; a batch already out is not aborted (it is paid for). Known again with the SAME model
  (`chosenKey`, which a moment of not known does not forget) it carries on AS IT WAS: Stopped
  stays stopped until Resume, a failure until Try again, a quota wait waits the rest with its
  count; only another key is a new start. `App` turns that into ONE setting (`knowledge/progress.ts`' `setSemanticChoice`: a
  choice - provider, model, the vectors' key `provider|model|dimensions`, the credential's version
  - `'off'` or `'unknown'`); the page's index follows it (`app.ts` → `service.setSemantic(embedder
  | undefined | 'unknown')`); only an explicit off clears the vectors. The work (`service.ts`, after each pass): the worker
  hands out the text of chunks it HOLDS without a vector (`pending`: newest first, a random start
  among the first few batches so two tabs mostly take different ones, each checked against the
  database first - another tab's vector is loaded, not sent again), the embedder sends them, the
  worker keeps a vector only for that model and a chunk it still holds with the hash of that text
  (`putVectors`). Bounds (`EMBEDDING_LIMITS` in `knowledge/limits.ts`, each justified there): 32
  texts a request (and the provider's own: Qwen 10), 2,000 characters a text (cut by the worker AND
  the page), 20 requests and 30,000 tokens a minute - the queries counted too (one over the bound
  answers by words, never waits) - 8,000 vectors, a 429 waits 60 s three times at most (the wait
  is the service's - `quotaUntil` - so a change during it never leaves the work `waiting`: it
  restarts and waits the rest), a query 10 s. Tokens are ESTIMATED by `knowledge/tokens.ts` (the
  core's `estimateTokens`, by kind of character, errs high: Cyrillic / CJK 2-4x English - never
  characters / 4); the worker keeps each chunk's (`VectorStatus.tokens` / `pendingTokens`). One
  tab embeds at a time: the loop runs under the Web Lock `EMBED_LOCK` (`exclusive`, injectable).
  The per-minute bounds are the LOCK HOLDER's own: the lock changes hands whenever the holder's
  loop ends for a pass (a file or a chat changed), and the new holder counts only what it sent
  itself - across tabs a minute can reach about twice the bound, at each hand-over; a search's
  query is not under the lock and counts only in its own tab's minute. The loop (`embedLoop`):
  `fresh()` (no change waiting) before anything is SENT; after a batch came back `kept()` - the
  model still the one chosen (`chosenKey`: a newer credential of it, or a moment not known, is
  the same model), not aborted (off, another model, Stop abort), the same worker - so a batch
  paid for is kept whatever changed meanwhile and never sent again (`putVectors` drops only
  chunks whose text changed); a quota answer is noted under `kept()` too, a failure only while
  `going()` (an old credential refused is not this choice's failure);
  `done` only when the worker reports nothing pending (a batch that came back empty because
  another tab made it is drawn again); a loop that ends because its embedder was replaced (a newer
  credential, another model) starts again with the new one. Stop / Resume / Try again in Settings
  (`progress.ts`' controls; a stop lasts until Resume or the next start of the page - not known
  for a moment does not end it): stopped, failed or waiting after a 429 (`quotaUntil`), NO query
  is sent either; off, another model or Stop aborts a query in flight and its answer is not
  used. Vectors (`vectors.ts`: unit length, `textHash`, `VectorIndex`, the cut - 60
  candidates within 0.8 of the best AND over the model's absolute floor, `semanticFloor` in
  `limits.ts` - each provider's value a JUDGMENT from the ranges its models are reported to give,
  not measured (no recorded similarities in the tests), erring high: a query that means nothing
  in the index finds nothing, a relevant part just under the floor only by its words) in the index's database (`db.ts` version 2: `vectors` by `doc`, the model in
  `meta`): another model clears them all, a replaced or removed chunk drops its own in the same
  transaction (`keptVectors`). Off deletes them in every case: through the worker when the index
  runs, and from the page directly (`drop.ts`' `dropKnowledgeVectors`: the reserved name, NO
  version, never makes the database, closes on `versionchange` - the one place outside the worker
  that opens it, pinned by `tests/knowledge.test.ts`), so a tab whose index never started deletes
  them too; a vector is written only while the model stored is still the one it was made for,
  checked in the write's own transaction (`putVectors(model, …)`), and `pending` hands nothing out
  once another tab turned it off or changed it. A KNOWN WINDOW, left as is: the model the vectors
  are of is last-writer-wins (`engine.vectorModel` → `resetVectors`, no compare-and-set) - a tab
  whose settings have not caught up yet (the storage event's delay) and whose loop starts in that
  moment records its old model again and may send one batch for it, until its settings follow.
  The upgrade from version 1: blocked by a tab of the older app, it waits `blockedWaitMs` (that
  app closes on `versionchange`, so it is short), then fails as `Blocked` - and until that tab
  lets go the WHOLE index waits, word search too: the service keeps its worker, asks again after
  `waitMs` or at the next search, always over the ONE open request still queued (`db.ts`'
  `request`: never a second beside it), and the tools say that another tab of an older app holds
  the index (reload or close it).
  A search embeds its query once (`embedQuery`), the worker fuses BM25F's list with the cosine one
  (`fuseRankings`) and marks a hit found by meaning ALONE (`match: 'meaning'` - the tools pass it
  on, pinned for both, their descriptions say it is approximate and that `score` only orders);
  without a query vector - off, not known, stopped, failed, waiting after a 429, no vectors, over
  the bound, a failed or slow call - BM25F's alone, as before. The query's tokens are charged to the run as phase `search`
  (`toolRunContextOf(options).addUsage`); the building's tokens are shown in Settings (no run to
  charge; Gemini reports none - estimated). Settings (`MemorySection.tsx`' `SemanticSearch`): the
  suggestion (off) or the saved provider and model (on), what is sent where, the estimate (the
  estimated tokens, the provider's dated price), the progress, the switch to confirm, why it turned
  itself off; without a provider that embeds, the switch is disabled and says why. Not in a backup (derived: the README says so), "Delete
  everything" deletes them with the index. Guards: `tests/semantic.test.ts` (+ mutation checks),
  `e2e/semantic-search.spec.ts` and `e2e/openrouter-embeddings.spec.ts` (scripted Gemini, OpenAI and OpenRouter embedding models - a toy embedding of
  concepts, at the size the request asks for -; the chat moved to another provider sends nothing to it, the key removed turns it
  off, an explicit switch asks and re-embeds, off deletes from a tab whose index never started;
  `SEMANTIC_RENDERS=<dir>` writes the Settings renders).
- **Decisions** (`agent/decision.ts`, `ui/DecisionRole.tsx`, `settings.decisionRole`; the owner's
  decision 2026-12-08): a role in Settings → Models, OFF by default (absent = off). One picker: a
  connected provider's Decisions API (`DECISION_MODELS`: Google, OpenAI, OpenRouter - never
  Anthropic, whose decision model gives no probabilities), a model of a server card (the core's
  `openai-compatible` logprobs spec, `allowPrivateNetwork` as its chat calls), or "On this device"
  as a provider of its own (`device-models/decision.ts`: mDeBERTa-v3 XNLI through the worker's
  `classify`, the hypotheses and the premise in `device-models/nli.ts`). The key is read from the
  vault AT EACH QUESTION (`providerDecisionModel`, a one-key store) and never kept; the agent is
  keyed on the credential's version. With a role the config adds `planning: 'auto'`. The device's
  threshold `DEVICE_DECISION_THRESHOLD` (0.7) is MEASURED (`tests/decision-device.test.ts`, the
  live part under `DEVICE_DECISION_LIVE=1` with the real weights; the numbers in
  `decision-threshold.ts`): change the hypotheses or the threshold only with a new measurement.
  Picking the device before it is downloaded shows its `<DeviceModel>` card (its consent is the
  one caller of the download) and selects it only when ready; Cancel keeps the previous choice.
  In the capability registry: the providers' decision models are `decisionBackends(...)`
  (`usePublishRegistry`'s `decisionBackends`), the classifier is the registry's own device backend
  (`classifier` → `decisions`), the role's choice is `selections.decisions`; the picker is the shared `CapabilityPicker`
  (`testId` `decision`) over `of(useCapabilities(), 'decisions')`, and the agent asks the model only while
  `defaultOf(registrySnapshot(), 'decisions')` is that backend and ready (`inUse`, read at each
  question). `e2e/decisions.spec.ts`: each kind with a scripted endpoint, the fallback, the usage.
- **Models on this device** (`src/device-models/`, the owner's phase B of local models; checked
  2026-11-30). Search by meaning and speech to text can run on the device: "On this device" in
  Settings → Memory's provider select and Settings → Voice's "Recognised by". transformers.js
  (`@huggingface/transformers` pinned EXACTLY at 4.3.2 - the settings below were checked on it;
  Apache-2.0; it carries `@huggingface/tokenizers`, Apache-2.0, and `@huggingface/jinja`, MIT) on
  onnxruntime-web (MIT; the app's own dependency, the same dev build transformers.js names) in a
  worker of the app's own (`device-models.worker.ts`, lazy - `LAZY_WORKER_ENTRY`, not in the shell).
  Sizes - here, in the README and in Settings, as `formatBytes` says every size of the app: a kB
  is 1,024 bytes, a MB 1,048,576 and a GB 1,024 MB (from 1,024 MB on a size is said in GB, one decimal), as Chrome's and Firefox's storage pages count (`MB` in
  `models.ts`; Safari's settings count by thousands, about 5 % more) - of the build (2026-11-30):
  the worker 15.7 kB, transformers.js with the runtime's JS a chunk of 525 kB (146 kB
  gzip), the WebAssembly 13.6 MB (3.5 MB gzip): 14.2 MB in all (`RUNTIME_BYTES`, what the consent
  says; the build fails when its files are more than 1 % away from it) - fetched at the first use
  only; nothing for a person who never chooses it. The models: e5 129.1 MB, Whisper base 76 MB,
  small 240.2 MB, large v3 turbo 726.6 MB (4-bit, `q4`: on WebGPU, below) (`modelBytes`); the 200 MB / 100 MB bounds of `deviceFit` / `fitTogether` are in
  the same MB.
  `models` (pure): the catalogue - multilingual-e5-small (Xenova's ONNX, 8-bit, 384 dimensions,
  `query: ` / `passage: ` - `e5Input`, applied by the worker), Whisper base (default) and small
  (onnx-community, 8-bit; never a `.en` model) - each with a PINNED commit and every file's size
  AND SHA-256 (the HF API's `tree` at that commit: `size`, `lfs.oid` for the weights; for a small
  git file the SHA-256 of the file as served, whose git blob id matched the tree's `oid`), the
  licence; `E5_WINDOW` (what one e5 input may carry so the tokenizer cuts NOTHING: 1,000
  characters AND 480 tokens by the core's estimate - measured with the pinned tokenizer over the
  app's own catalogs, 1,000 characters are 261-464 tokens in its 30 languages, Chinese 691: the
  estimate bounds that); `deviceFit` (said before the download: an iPhone warns for every model and
  is not offered over 200 MB, nor a device of 2 GB or less; no WebAssembly with SIMD - iOS before
  16.4, `SIMD_PROBE` -, Worker or Cache API: not offered) and `fitTogether` (two models resident at
  once on such a device only within 200 MB together - e5 and Whisper base are not); `whisperLanguage`
  (the app's language, else English - transformers.js has no detection; Settings says so, with the
  language and where to change it); `transcribeBoundMs` (a bound, not a measurement).
  `download` (in the worker; THE guards - `tests/device-models.test.ts`, each with a mutation check, 28
  run 2026-11-30): `downloadModel` needs a `DownloadConsent` naming the model and the size shown
  (`consentHolds`) or throws before any request; every address checked before the first request
  (`isModelFileUrl`: https, huggingface.co, `/<owner>/<name>/resolve/<40-digit commit>/<path>`,
  plain segments - a catalogue entry of another shape stops it all); `credentials: 'omit'`, no
  referrer, redirects followed and the answer must have LANDED on huggingface.co or `*.hf.co` over
  https (`landedOnHub`; HF sends LFS files to `us.aws.cdn.hf.co`, its git files to its own
  `/api/resolve-cache/`); the bytes counted as they arrive and refused past the listed size, then
  EXACTLY the listed size and the pinned SHA-256 (`sha256.ts`: hashed as they arrive, no second
  copy - checked against `node:crypto`); `content-length` never read (HF sends its JSON gzip / br,
  checked 2026-11-30); a status other than 200 refused; a file put in the cache only once whole and
  checked, so Stop keeps whole files only; the repository's other revisions cleared. The cache:
  `STORAGE.deviceModels` (Cache Storage, not under the shell's prefix), keyed by `modelFileUrl` -
  the PINNED commit's address, which the runtime is given too (`revision`), so a catalogue bump
  finds nothing kept and downloads again; the vectors' key carries the commit too
  (`device|multilingual-e5-small@<commit>|384`), so it embeds everything again. "Delete the
  downloaded model" (asked first, `od.deleteAsk*`: it turns its feature off) deletes every revision
  of the repository; "Delete everything" deletes the cache (`state/wipe.ts`); a backup never carries
  it (`backup/` reads only `BackupSource`'s list and opens no cache - `tests/storage.test.ts`).
  The worker's NETWORK: it takes its real `fetch` once, first (`network`), for `downloadModel`
  alone; then replaces the global one with `gate.ts`' `assetsOnlyFetch` (GET of its own `/assets/`
  only, else 404 with no request) BEFORE importing the runtime - transformers.js binds the global at
  import, onnxruntime-web fetches its WebAssembly with it; and `env.fetch` is `runtimeFetch`, which
  has no network at all: it answers from the cache the one probe transformers.js makes
  (`Range: bytes=0-0` of `tokenizer_config.json` at `main` - 4.3.2 asks it whatever revision it is
  given) and 404 to anything else. `allowRemoteModels` stays true only because it refuses to load
  with remote and local both off; `allowLocalModels` false, `useWasmCache` false (else the factory
  would be a `blob:` import - the CSP), `experimental_useCrossOriginStorage` false (its hash lookup
  is the one global `fetch` call of transformers.js - pinned by the test), `remoteHost`
  huggingface.co, `cacheKey` the app's, `wasmPaths` the app's own hashed
  `ort-wasm-simd-threaded-*.wasm` (`?url` import) - and FAIL CLOSED: no `env.backends.onnx.wasm`, or
  not ours after setting it, and nothing loads (never transformers.js's jsDelivr default); one
  thread, device `m.device`; the pipelines built from their parts at the pinned revision.
  WEBGPU (checked 2026-12-06): TWO builds of one worker module (`worker-main.ts`, `serveDeviceModels`):
  `device-models.worker.ts` (device `wasm`) and `device-models-gpu.worker.ts` (device `webgpu`) - a
  worker runs only its own device's models (`RuntimeRefused` otherwise), the page starts the one the
  model needs (`makeWorker(device)`; a job whose next model is of the other device gets a fresh
  worker) and the host names both (`onDeviceModels` / `onDeviceModelsGpu` - the Chrome extension
  names only the first: no model for the graphics chip there). transformers.js imports
  `onnxruntime-web/webgpu` itself: `vite.config.ts`' `ortForTransformers` resolves that import to the
  `/wasm` bundle in every bundle BUT the GPU worker's (read from the bundle's entry). The WebGPU
  build's WebAssembly (`ort-wasm-simd-threaded.asyncify.wasm`, 25.6 MiB) is over Cloudflare's 25 MiB
  a static asset: the build gzips the installed file (checked against `WEBGPU_WASM`, size and
  SHA-256) into `node_modules/.cache/ort-webgpu/` and the GPU worker imports it as `#ort-webgpu-wasm?url`
  (a hashed asset, 6.3 MB); its plain copy is never emitted (`WEBGPU_WASM_RAW`), and the build fails
  on any file over 25 MiB. The GPU worker asks `navigator.gpu.requestAdapter()` first (`NoGpu` →
  `no-gpu`), fetches the .gz through `assetsOnlyFetch`, and `gate.ts`' `ownWebgpuWasm` (unpacks a
  gzip answer, refuses past the size, then EXACTLY the size and SHA-256 - tested with mutation
  checks) gives the bytes to `onnx.wasm.wasmBinary`, with `wasmPaths` the app's own address - both
  checked after setting, or nothing loads. (Handing transformers.js another runtime through
  `Symbol.for('onnxruntime')` does NOT work in 4.3.2: it then lists no device at all -
  "Unsupported device".) Per model `device` (`models.ts`): e5, Whisper base / small `wasm`;
  Whisper large v3 turbo `webgpu` only - never on WebAssembly instead (`deviceFit` → `no-webgpu`
  without an adapter, `od.gpuOnly`; the screen leaves it out - `hideGpuOnly` -, Voice's select too).
  The page's probe: `probeWebgpu` (an adapter, never the user agent), `useWebgpu` (with the host's
  GPU worker). `WEBGPU_RUNTIME_BYTES` (7 MB: worker, transformers.js with the WebGPU build, the
  .gz; held within 1 % by the build) is the GPU model's runtime (`runtimeBytesOf`), and the consent
  of the FIRST model for the graphics chip says it (`od.gpuFirst`, `firstOnGpu`). The service
  worker keeps it (`ShellPlan.ondeviceGpu`) only while a model under `plan.gpuModels` is on the
  device (`gpuModelAmong`, `runtimeFilesOf`); `assetTypeOk` takes `application/gzip`. e2e:
  `device-models.spec.ts` runs the GPU path FOR REAL in a browser of its own with Chromium's
  software adapter (`--enable-unsafe-webgpu --enable-features=Vulkan --use-angle=swiftshader
  --use-webgpu-adapter=swiftshader`: the tiny Whisper under turbo's addresses), and the no-adapter
  path in the default headless browser (`navigator.gpu` there, `requestAdapter()` null). No CSP
  change: the workers are same-origin, `'wasm-unsafe-eval'` was there, HF is `https:`.
  PICTURES (checked 2026-12-06): `generate_image` "On this device" - Janus-Pro-1B
  (`janus-pro-1b`, kind `image`, group `images`; onnx-community's ONNX at a pinned commit, its six
  parts - transformers.js 4.3.2 loads all six for `MultiModalityCausalLM`, the text head too -
  1.5 GB; the weights under the DeepSeek Model License, its Attachment A's use restrictions said in
  the consent - `od.imageLicence` - and on `/terms/`; the code MIT). Chosen over SD-Turbo: the
  Stability AI Community License (a revenue cap, registration for commercial use, "Powered by
  Stability AI", an AUP; the web ONNX builds still say non-commercial) and a UNet that needs
  `shader-f16` to fit - SwiftShader has none. Per-part `dtype` and device (`DeviceModel.dtype` as a
  record, `sessions`): the language model, `gen_head`, `gen_img_embeds`, `image_decode` at `q4` on
  WebGPU, `prepare_inputs_embeds` at `q8` and `lm_head` at `q4` on the CPU of the SAME runtime
  (the WebGPU build carries the WebAssembly backend) - `gate.ts`' `sessionDevices` refuses a part
  on any device but the worker's or `wasm` (tested, mutation-checked). The worker's `painterOf`
  (kept first, then `loadRuntime(m.device)`), `unconditionalAsJanus` (CFG as DeepSeek's code: the
  unconditional row is the prompt's first and last token with pads between, ATTENDED - 4.3.2 masks
  the whole row, which onnxruntime's CPU GroupQueryAttention refuses, "seqlens_k = -1"), guidance
  5, progress by image tokens (`op: 'progress'`), the PNG back as bytes (`MAX_IMAGE_BYTES`). The
  page: job `image`, `generateImageOnDevice` (Stop / the bound `IMAGE_BOUND_MS` TERMINATE its
  worker, `useDeviceImageProgress` / `stopDeviceImage` for `ChatScreen`'s `DeviceImageLine`);
  `adapters.ts`' `deviceImageModel` (the core's image model: one 384 × 384 picture, size / ratio as
  warnings, no references; failures `[device image stopped|missing|timeout|no-gpu|failed]` in
  words for the model); `settings.imageEngine` (`provider` | `device`), `models/image.ts`'
  `resolveImageSource` (device chosen: the device while it can run, else NOBODY; Auto: a provider
  first, the device when none makes images); `App.tsx` offers it only while the model is `ready`,
  the host builds the GPU worker and `useWebgpu(deviceImageHere)` answered yes (asked only once
  the model is here); `use-app-agent.ts` - `ImageChoice` is a provider's or `{ device }`, the
  core's `media.timeoutMs` the bound + a minute, `pictureRule(..., 'device')` and
  `DEVICE_PICTURE_LINE` (no key or quota; English prompts; square only). Settings → Images:
  "On this device · Janus-Pro-1B" in the provider select, and `ui/settings/ImagesOnDevice.tsx`
  (lazy: the card, `img.device*`). Measured: SwiftShader ~23 s an image token (hours a picture);
  native CPU ~3 min a good picture; a real GPU not measured here. Guards: `tests/device-images.test.ts`;
  e2e `e2e/device-images.spec.ts` runs a TINY Janus (`tiny-models.ts`) for real on SwiftShader -
  consent, download, a picture in the chat, the progress line, Stop (`DIMG_RENDERS=<dir>`).
  LCM-DREAMSHAPER V7 (checked 2026-12-07): `lcm-dreamshaper-v7` (kind `image`, `painter: 'lcm'`, group
  `images` beside Janus-Pro; davidb727's copy of SimianLuo's ONNX export at a pinned commit - the
  UNet's weights at 8 bits (dynamic int8: `MatMulInteger` / `ConvInteger`, CPU kernels) with its
  `.data`, the CLIP text encoder and the VAE decoder as exported, the CLIP vocabulary and merges -
  1.4 GB on WebAssembly; CreativeML OpenRAIL-M, the copy's own LICENSE and NOTICE (the upstream says
  MIT, its weights derive from OpenRAIL-M models): `useRestrictions` → `od.imageLicenceRail` in the
  consent (Attachment A, no "military use" - that is DeepSeek's), `/terms/`). NOT on the graphics
  chip, checked 2026-12-07: the 16-bit builds are without a licence (aislamov's) or made for
  DirectML (the Olive build's `com.microsoft.GroupNorm`, which neither onnxruntime's CPU nor its
  WebGPU backend has - both refused the session), and the 32-bit UNet's 3.4 GB of weights do not
  fit the 4 GB of a WebAssembly runtime's memory. `lcm.ts` is the app's OWN pipeline, written from
  diffusers' `LCMScheduler` / `LatentConsistencyModelPipeline`: CLIP's tokenizer (`clipTokenizer`:
  byte-level BPE with `</w>`, lower case, 77 ids with the end token kept on a long prompt - held to
  transformers.js' `CLIPTokenizer` by `tests/fixtures/device-lcm/`), LCM's four timesteps (999, 759,
  499, 259), the guidance as the UNet's `timestep_cond` (8.5 - its pipeline's default; no
  unconditional pass), the boundary condition (`lcmScalings`, timestep × 10), the VAE on latents /
  0.18215 → a 512 × 512 PNG (`tf.RawImage`), progress by step. The worker's `lcmOf` (kept first,
  then the runtime, then `ortPartsOf`); Janus-Pro's `painterOf` refuses it. The choice:
  `DEVICE_IMAGE_MODELS`, `settings.deviceImageModel` (absent = Janus-Pro; `deviceImageModelOf`),
  `App.tsx` asks an adapter only for a model of the graphics chip, Settings → Images'
  `image-device-model` (the models that can run here and the one chosen; `img.deviceModel`), its
  words `img.deviceNoteCpu` / `img.deviceOfferCpu` / `od.consentImagesCpu`; `imageSizeOf` for the
  core's size warning; `DEVICE_PICTURE_LINE` says 384 or 512. Ran FOR REAL in Node (onnxruntime-node,
  4 threads, the pinned files): "a red fox sitting in the snow, watercolor painting" → a watercolour
  of a red fox in a snowy wood, 4 steps in 54 s, the decoder 11 s. Guards: `tests/device-lcm.test.ts`
  (19 mutation checks in the PR); e2e `e2e/device-lcm.spec.ts` (stand-in bytes; `T1_RENDERS=<dir>`).
  FLUX.2 KLEIN 4B (checked 2026-12-07; NOT run on the real weights here): `flux2-klein-4b` (kind
  `image`, `painter: 'flux'`, group `images` beside Janus-Pro and LCM; Black Forest Labs' FLUX.2
  [klein] 4B, Apache-2.0, its text encoder Qwen3-4B, Apache-2.0; cgb's export for onnxruntime-web's
  WebGPU backend at a pinned commit, Apache-2.0: the text encoder (28 of 36 layers, 4-bit), the
  transformer `transformer_q8_v2` (8-bit weights, DP4A matmuls, 16-bit math), the VAE decoder (32-bit,
  its batch norm and unpatchify folded in), the Qwen tokenizer - 6.1 GB; the external data in SHARDS,
  each under the 2 GiB an ArrayBuffer holds: `partData` names them, `ortPartsOf` hands each to its
  session under its own name). `f16` (16-bit math: offered only with `shader-f16`; Settings → Images
  lists it only where it can run - `cannotRunHere`). Its three stages EACH IN A WORKER OF ITS OWN,
  ended after its stage (`client.ts`' `fluxPicture` / `fluxStage`): onnxruntime's WebGPU backend
  does not free the graphics memory of a session that ran (its card); the worker's `fluxPartOf`
  builds only its stage's part; what a stage gives goes to the next through the page (`stage` and
  `tensor` in `protocol.ts`, at most `MAX_TENSOR_BYTES`). `flux.ts` is the app's OWN pipeline, from
  diffusers' `Flux2KleinPipeline` and the card: Qwen3's chat template without thinking
  (`fluxPrompt`), 512 ids padded with `<|endoftext|>` and masked (`fluxIds`), the encoder's 7680-wide
  16-bit embeddings; noise over the DYNAMICALLY SHIFTED sigmas of its scheduler config (`fluxSigmas`:
  `mu` linear from 0.5 at 256 image tokens to 1.15 at 4096 - at 1024 and 4 steps 1, 0.849, 0.652,
  0.385, 0, the card's; diffusers' pipeline computes another `mu`, `compute_empirical_mu`, the export
  follows the config), sigma as the timestep, `x += (σ_next − σ) × v`, no guidance (distilled);
  positions (0, 0, 0, i) for the text and (0, y, x, 0) for the picture; the tokens unpacked channel
  first into the VAE, 512 × 512. Its words: `od.consentImages512`, `img.deviceNote512` (the GPU
  sentences with 512). DeepSeek's Attachment A (`od.imageLicence`) is shown for Janus-Pro's licence
  only. `gpuMemory` 4.5 GB (the largest stage: the transformer's 4.1 GB of weights): over half of
  the 8 GB Chrome's `navigator.deviceMemory` says at most (its cap, `DEVICE_MEMORY_CAP_GB`). The
  owner's call (2026-12-07): a model with `f16` that `gpuMemoryFits` refuses is OFFERED where the
  browser says 8 GB or more (`gpuMemoryPastCap`; never with no report, never under a 1 GB
  `maxBufferSize`) - `deviceFit` → `gpu-unsure`, shown as the component's `heavy` with
  `od.gpuMemoryUnsure` (the catalogue's `gpuMemory` by `formatBytes`: it may not start on a weaker
  graphics chip) on its row and in its consent. Every model without `f16` keeps `gpuMemoryFits`
  exactly; below the cap an `f16` model is `too-big` as before. Tests in `tests/device-flux.test.ts`
  ("the memory rule at the browser's cap", 9 mutation checks in its PR); the e2e reports 8 GB. Checked: every file's size and SHA-256 at the commit,
  the three graphs' inputs and outputs (read from their protobuf). Guards: `tests/device-flux.test.ts`
  (fake sessions, the page's three workers; mutation checks in the PR); e2e `e2e/device-flux.spec.ts`
  (stand-in bytes, a fake adapter with `shader-f16`; `T1_RENDERS=<dir>`).
  SANA-SPRINT 0.6B (checked 2026-12-07): `sana-sprint-0.6b` (kind `image`, `painter: 'sana'`, group
  `images` beside the others; NVlabs' SANA-Sprint 0.6B 1024px, Apache-2.0; UtopiaIA's export for
  onnxruntime-web's WebGPU backend at a pinned commit, Apache-2.0 (its card and NOTICE read): Gemma 2 2B
  IT as the text encoder (4-bit weights, 32-bit math) with its token embeddings as a 4-bit TABLE of its
  own (two values a byte, the even column low, stored + 8, a 16-bit scale per 32 - `sanaEmbeddings`
  reads only the prompt's rows), the transformer and the DC-AE decoder in 16-bit; the Gemma tokenizer
  from the ORIGINAL repository at the commit the export names (`ModelFile.from`) - 3 GB). Its text
  encoder is under the Gemma Terms of Use and Prohibited Use Policy: `gemmaTerms` →
  `od.imageLicenceGemma` in the consent, `/terms/`. `f16` (offered only with `shader-f16`),
  `gpuMemory` 2 GB. Its three stages each in a worker of its own, as FLUX.2 klein's (`client.ts`'
  `stagedPicture`, the worker's `stagedPartOf`; progress out of 4). `sana.ts` is the app's OWN
  pipeline, from diffusers' `SanaSprintPipeline` / `SCMScheduler`: the pipeline's
  `complex_human_instruction` before the prompt (lower case), `<bos>`, the caption = row 0 and every
  row from the instruction's last token on, cut at the instruction + 298 (`sanaIds` - its padding left
  out: the graph takes no mask); TrigFlow in two steps (π/2 as 1.5708, 1.3, 0): the input `x / σ_d ×
  √(c² + (1−c)²)` with `c = sin s / (sin s + cos s)` as its time, guidance 4.5 × 0.1, the flow
  `((1−2c)·in + (1−2c+2c²)·out) / √(…) × σ_d`, `x0 = cos s · x − sin s · flow`, then `cos t · x0 + sin t
  · noise × σ_d`; the DC-AE on `x0 / σ_d / 0.41407` → 1024 × 1024. Its words `od.consentImages1024`,
  `img.deviceNote1024`; `imageSizeOf` 1024; `DEVICE_PICTURE_LINE` says 384, 512 or 1024. Ran FOR REAL in
  Node (onnxruntime-node CPU, the pinned files fetched into memory): "a red fox sitting in the snow,
  watercolor painting" → a watercolour of a red fox in the snow, the encoder 17 s, two steps 22 s, the
  decoder 25 s on 4 cores; not in a browser here (SwiftShader has no `shader-f16`). Guards:
  `tests/device-sana.test.ts` (mutation checks in its PR); e2e `e2e/device-sana.spec.ts` (stand-in
  bytes - the minifier writes `294912e3`, which its stub swap matches; `T2_RENDERS=<dir>`).
  YOUR VOICE (checked 2026-12-06): Chatterbox (`chatterbox`, kind `speech`, group
  `text-to-speech`; onnx-community's English ONNX at a pinned commit, its four parts with their
  `.onnx_data`, `fp32` except the language model's `q4`, all on WebGPU - 1.4 GB; MIT; character
  BPE, no phonemizer). The multilingual ONNX ships no transformers.js config and needs CFG that
  4.3.2 lacks: English only (`cloneSpeaks`). Worker `speakerOf` / op `speak` (the clip's speaker read
  ONCE per voice - `encode_speech`, kept by the voice's name - then `generate`, at most
  `MAX_SPEECH_TOKENS`); the page's `speakOnDevice` (job `speech`; Stop / `speakBoundMs` terminate);
  `agent/voice.ts`' `synthesizeOnDeviceWith` (pieces of `SPEAK_MAX_CHARS`, one WAV) and
  `byCloneLanguage` (English pieces in the clone, the rest the device's voice, `voice.cloneOther`
  said once); `voice-clone/device-voices.ts` (the clip kept under `device:<name>` in the voices'
  database - apart from the server voices' -, 24 kHz, 10 s); `settings.deviceVoices` / `cloneVoice`
  / `readAloudEngine` `clone` (`use-voice.ts`: the clone only while its model is here, else the
  device's voice); Settings → Voice: `ui/settings/DeviceVoices.tsx` (WebGPU only; #293's one
  instruction line `own.consent`, record or pick, nothing sent; `dv.*`). Measured: SwiftShader 48 min
  for 1.4 s of speech (decoder 39 min); real GPU not measured. No watermark on this path. Guards:
  `tests/device-voice.test.ts`; e2e `e2e/device-voice.spec.ts` (a TINY Chatterbox for real on
  SwiftShader: consent, a voice from a picked clip, Listen PLAYED, no speech synthesis, no host;
  `DVOICE_RENDERS=<dir>`).
  CHATTERBOX-TURBO (checked 2026-12-06): `chatterbox-turbo` (kind `speech`, no `tts`; Resemble AI's
  OWN ONNX `ResembleAI/chatterbox-turbo-ONNX` at a pinned commit, every part `q4` on WebGPU - 691.3
  MB; MIT; English), a second model of "Your voice on this device" beside Chatterbox
  (`DEVICE_CLONE_MODELS`, `deviceCloneModelOf`, `settings.cloneModel` - absent = Chatterbox; Settings'
  `device-clone-model`). The same `ChatterboxModel` of transformers.js 4.3.2 runs it (its config is
  `chatterbox` with a GPT-2 text model; its embeddings take the ids alone) through the same `speak`
  op; the clips are the voices, so either model reads every voice made here; the chat reads with the
  chosen one (`ChatVoice.readAloud.model`). Ran FOR REAL in Node on its pinned weights: two English
  sentences, and Moonshine base transcribed both back word for word. Guards:
  `tests/device-voice.test.ts` (12 mutation checks in the PR); e2e `e2e/device-clone-turbo.spec.ts`
  (stand-in bytes, a fake adapter; `T0_RENDERS=<dir>`).
  CHATTERBOX MULTILINGUAL (checked 2026-12-07): `chatterbox-mtl` (kind `speech`, `clone: 'mtl'`, a third
  model of "Your voice on this device"; Resemble AI's Multilingual V3, MIT, Masterx's ONNX with
  onnx-community's V2 graph contract at a pinned commit - the speech encoder, the embeddings, the
  language model at 4 bits, the conditional decoder, each with its `.onnx_data` (`ortPartsOf` takes
  `<part>.data` or `<part>_data`) - 1.4 GB on WebGPU; `languages` the 20 that need no front-end: not
  Hebrew (poor, its card), Chinese or Japanese (Cangjie / kana conversion the app does not have) -
  `cloneLanguagesOf` / `cloneSpeaksIn`, `byCloneLanguage`'s `speaks`; a piece's language goes with
  `speak` (`protocol.ts`: two letters only). `chatterbox-mtl.ts` is the app's OWN loop, written from
  Resemble AI's `mtl_tts.py` / `t3.py` (MIT) and the card: the reference's `punc_norm`, `[<lang>]text`
  inside the prompt its tokenizer names (`cbmPrompt`: those ids are outside the tokenizer's vocabulary,
  so the app writes them), TWO rows in one batch - the unconditional one's text embeddings zero but
  for their learned positions, read from the embedding graph's own `text_pos_emb.weight`
  (`externalTable`: the initializer's offset in its external data) -, per token `cond + 0.5 × (cond -
  uncond)`, repetition penalty 1.2 (the reference's 2 ran past the text without its attention-based
  stop, which needs attention maps the graph does not give), temperature 0.8, min-p 0.05 (a NaN or
  -Infinity of the guidance never drawn), at most `cbmMaxTokens`, the clip's tokens before the new
  ones into the decoder, the last token's samples dropped. Speakers: transformers.js' `speakerOf`
  refuses it, the worker's `mtlOf` (kept first, then the runtime) runs it, the clip read once per
  voice. Settings: `dv.leadMany`, `od.consentSpeechMany`, its languages on its row. Ran FOR REAL in
  Node (onnxruntime-node CPU, the pinned files, the repository's reference clip): English, German,
  Russian word for word by Whisper base, Spanish and French with a word or two misheard. Guards:
  `tests/device-chatterbox-mtl.test.ts` (21 mutation checks in the PR); e2e
  `e2e/device-clone-mtl.spec.ts` (stand-in bytes; `T1_RENDERS=<dir>`).
  SPEECH TO TEXT, MANY MODELS (the owner's "every model that can run, each a separate option",
  checked 2026-12-06): besides Whisper - Moonshine base (`moonshine-base`, MIT, English, 8-bit, wasm)
  and Moonshine Streaming small (below),
  Parakeet CTC 0.6B (`parakeet-ctc-0.6b`, CC-BY-4.0, English, 8-bit with external data, wasm -
  `attribution`: on its row, in its consent - `device-attribution` - and on `/terms/`), Cohere
  Transcribe 03-2026 (`cohere-transcribe`, Apache-2.0, 14 languages, q4, webgpu), Granite Speech
  5.0 2B (`granite-speech-2b`, Apache-2.0, 6 languages, `q4` encoder + `q4f16` embeddings and
  decoder: `f16` - offered only where the adapter has `shader-f16`: `deviceFit` → `no-f16`,
  `od.f16Only`; the GPU worker's `needsF16` asks the adapter again before anything loads, `no-gpu`
  otherwise) and Voxtral Mini 4B Realtime (`voxtral-mini-realtime`, Apache-2.0, 13 languages, q4,
  3 GB). Each entry names `arch` (how it runs), `languages` (the row's note: `od.englishOnly`,
  `od.languages` - names by `Intl.DisplayNames` -, `od.languagesMany` for Whisper) and, when heavy,
  `gpuMemory` (the row's "needs X of graphics memory"; `gpuMemoryFits`: judged as a chat model's -
  not under a 1 GB `maxBufferSize`, at most half of `deviceMemory`, at most `UNKNOWN_GPU_MEMORY`
  (2 GB) where the browser says none, in the chat screen's words `device.tooBig` /
  `device.unknownRow`). The probe reads `shader-f16` and `maxBufferSize` from the adapter
  (`webgpuAbility`, `abilityWith`). `stt.ts` holds the ADAPTERS (pure but for the runtime handed
  in; `tests/device-stt.test.ts` runs each on a fake runtime): Whisper / Moonshine / Parakeet /
  Cohere through transformers.js's `AutomaticSpeechRecognitionPipeline` (Moonshine and Parakeet
  given 30-second pieces, Cohere the language - `sttLanguage`: the app's when one of its 14, else
  English); Granite through its processor + `generate` (its card's prompt, each piece padded with
  silence to whole encoder blocks - `paddedToBlocks`: its ONNX graph reshapes the frames into
  blocks of `context_size` and refused 11 s on the tiny model; only the tokens it wrote decoded);
  Voxtral through its streaming `generate`, fed the recording chunk by chunk as its processor counts
  them (`voxtralChunkStarts`) plus the silence it needs to say the last words. Ran FOR REAL in Node
  on 2026-12-06 (transformers.js 4.3.2 with onnxruntime-node): Moonshine base and Parakeet CTC on
  their pinned weights transcribed the JFK clip (11 s: 0.6 s and 2.1 s on 4 CPU cores); Granite and
  Voxtral end to end on onnx-internal-testing's tiny models; Cohere, Granite and Voxtral's real
  weights NOT run here (no GPU, no room on the disk) - nor any of them in a browser. Voice's picker
  (`stt-device-model`) lists the models ON this device and the one chosen (`useDeviceModelStates`);
  the others are downloaded from "Other models of speech to text" under it (`stt-device-more`:
  `DeviceModel ids` - the same rows, a list keyed by the choice); its note says what the chosen
  model hears (`sttHears`: `od.sttNote` for Whisper, `od.sttNoteGiven`, `od.sttNoteEnglish`,
  `od.sttNoteAuto`). e2e `e2e/device-stt.spec.ts` (stand-in bytes through the same seam, nothing
  run; `T0_RENDERS=<dir>` writes the renders).
  PARAKEET TDT 0.6B V3 (checked 2026-12-07): `parakeet-tdt-0.6b-v3` (kind `transcription`, `arch`
  `parakeet-tdt`; istupakov's ONNX for onnx-asr at a pinned commit - the 8-bit encoder, the joint
  network, `nemo128.onnx` for the log-mel features, `vocab.txt` - 639.6 MB on WebAssembly;
  CC-BY-4.0 with its `attribution`; 25 European languages, found by itself - `sttHears` `auto`).
  transformers.js 4.3.2 has no TDT class: `nemo.ts` is the app's OWN adapter on onnxruntime-web
  itself - `ServedRuntime.ort`, the very module transformers.js uses in that worker build (the wasm
  entry imports `onnxruntime-web/wasm`, which `ortForTransformers` makes transformers.js's too; the
  GPU entry `onnxruntime-web/webgpu`), set up by `loadRuntime` first. The worker's `nemoTranscriber`
  reads each part (`DeviceModel.nemoParts`, each one of `files`) from the cache at its pinned
  address and makes a session on the model's own device - no request. Greedy TDT as NVIDIA's (the
  token's argmax over the vocabulary with `<blk>` last, the duration's over 0-4, at most
  `TDT_MAX_SYMBOLS` a frame), in 30-second pieces. Ran FOR REAL: in Node (onnxruntime-node) the JFK
  clip word for word with punctuation and a Russian sentence; and in Chromium (a local run, not a
  test: the files put in the cache from a local server - Playwright cannot route 600 MB) a dictation
  of the JFK clip, transcribed in 11 s on one thread. Guards: `tests/device-nemo.test.ts` (15
  mutation checks in the PR); e2e in `e2e/device-stt.spec.ts` (stand-in bytes).
  CANARY 1B V2 (checked 2026-12-07): `canary-1b-v2` (`arch` `canary`; istupakov's ONNX at a pinned
  commit - the 8-bit encoder and decoder, `vocab.txt` - 981.6 MB on WebAssembly; CC-BY-4.0 with its
  `attribution`; 25 European languages, TOLD the app's language when it is one of them, else English
  - `sttLanguage`, `sttHears` `given`). Its repository ships no preprocessor, so the app makes the
  log-mel features itself (`nemo.ts`' `nemoFeatures`: NeMo's 128 bands, reflected edges - held by
  `tests/fixtures/device-nemo/nemo128.json`, recorded from onnx-asr's `nemo128.onnx`). `loadCanary`:
  Canary 2's prompt (`canaryPrompt`), then the decoder greedy on its own memories until
  `<|endoftext|>`, at most `CANARY_MAX_TOKENS`, in 30-second pieces. Ran FOR REAL in Node (the JFK
  clip and a Russian sentence, word for word) and in Chromium (a local run: a dictation of the JFK
  clip in 17 s). Guards: `tests/device-nemo.test.ts` (14 mutation checks in its PR); e2e in
  `e2e/device-stt.spec.ts`.
  QWEN3-ASR 0.6B (checked 2026-12-07): `qwen3-asr-0.6b` (`arch` `qwen3-asr`; Qwen's Qwen3-ASR 0.6B,
  Apache-2.0; rhasspy's export for onnxruntime with a MERGED decoder at a pinned commit, Apache-2.0 -
  the audio encoder and the Qwen3 decoder at 4 bits (MatMulNBits) with their `.data`, the 16-bit
  embedding table the caller reads (`halfRow`), the tokenizer - 749 MB on WebAssembly; 30 languages,
  found by itself - `sttHears` `auto`; `yue` and `fil` are three letters, which `Intl.DisplayNames`
  names). transformers.js has no class for it: `qwen-asr.ts` is the app's OWN loop, written from
  rhasspy's card and andrewleech's export tool (Apache-2.0): the prompt (`qwenAsrPrompt`: an empty
  system turn, the user turn with one `<|audio_pad|>` per encoder row, the assistant's start), the
  encoder's rows in place of the pads, the decoder greedy with its KV cache (`causalMask`, positions
  from 0), until `<|im_end|>` / `<|endoftext|>` or `QWEN_ASR.maxTokens`, the text after `<asr_text>`,
  30-second pieces. Its features are the app's own (`qwen-asr-mel.ts`' `whisperMel`: Whisper's
  128-band log-mel, reflected edges, Slaney bands, no padding to 30 s, the last frame dropped - held
  to transformers.js' `WhisperFeatureExtractor` by `tests/fixtures/device-qwen-asr/mel.json`). Ran FOR
  REAL in Node (onnxruntime-node, the pinned files): the JFK clip (11 s in 3.8 s on 4 cores), a
  Russian, a Chinese and a German sentence, word for word. Guards: `tests/device-qwen-asr.test.ts`
  (mutation checks in its PR); e2e in `e2e/device-stt.spec.ts` (`T2_RENDERS=<dir>`).
  MOONSHINE STREAMING (checked 2026-12-07): `moonshine-streaming-small` (`arch`
  `moonshine-streaming`; Workmind's ONNX for transformers.js at a pinned commit - the 8-bit encoder
  and merged decoder, 161.7 MB, wasm; MIT, the weights Moonshine AI's / Useful Sensors', MIT; English
  only). Its config says `model_type: moonshine`, so it runs through the Moonshine pipeline; its
  front end reads 5 ms frames and refuses a part of one, so every piece is padded to whole frames
  (`MOONSHINE_FRAME`, `paddedToBlocks`). Of the other exports (all MIT): Mazino0's split decoders,
  Mer0vin8ian's copy of them, Immortalizer's merge - onnxruntime-only, no transformers.js config. Ran
  FOR REAL in Node (the JFK clip word for word, 0.9 s on 4 cores; unpadded, its encoder refuses it).
  Guards in `tests/device-stt.test.ts`; e2e in `e2e/device-stt.spec.ts`.
  NEMOTRON 3.5 ASR (checked 2026-12-07): `nemotron-3.5-asr` (`arch` `nemotron`; jeffpeng3's ONNX
  with a DYNAMIC chunk at a pinned commit - the 4-bit encoder, the prediction network, the joint,
  each with its `.data` - 823.7 MB on WebAssembly; OpenMDW-1.1, its card read 2026-12-07 - any use,
  commercial too; the conversion MIT; 35 languages, found by itself). Its multi-encoder repository
  (jeffpeng3/…-multi-encoder-int4) is NOT usable here: its encoders' time dimension is fixed at 0.
  `loadNemotron`: features not normalised (its preprocessor), the encoder fed `NEMOTRON.cache` frames
  of context then `NEMOTRON.chunk` new ones, time first, its three caches carried chunk to chunk,
  `lang_id` 101 (found by itself; its tag, `<ru-RU>`, left out of the text), greedy RNN-T. A part
  with its weights apart gets them as `externalData` by name (the worker's `session`). Ran FOR REAL
  in Node (the JFK clip and a Russian sentence, word for word) and in Chromium (a local run: a
  dictation of the JFK clip in 42 s on one thread). Guards: `tests/device-nemo.test.ts` (14
  mutation checks in its PR); e2e in `e2e/device-stt.spec.ts`.
  READ ALOUD IN A MODEL'S OWN VOICES (checked 2026-12-06): Supertonic 3 (`supertonic-3`, kind
  `speech` with `tts: 'supertonic'`, group `text-to-speech`; open-world-group's ONNX at a pinned
  commit - the denoiser `q8`, text encoder and vocoder `fp32`, on WebAssembly, 198.3 MB; 31
  `languages`, ten `voices` - each `voices/<id>.bin` among its pinned files; OpenRAIL-M:
  `useRestrictions` → `od.ttsLicence` in the consent, `/terms/`; no phonemizer). The device TTS job
  is #310's (`job 'speech'`): a second op beside the clone's, `say` (`protocol.ts`: a piece of at most
  `SAY_MAX_CHARS`, a voice by its NAME only - `/^[A-Za-z0-9_]{1,32}$/` -, a language code; the
  answer's `rate` 8-48 kHz and at most two minutes of samples at it); the worker's `sayerOf`
  (`tts.ts`' adapter: `TextToAudioPipeline`, the text in `<lang>…</lang>` - `na` for one it lacks,
  tags inside the text taken out -, the preset as `speaker_embeddings`, 5 steps, speed 1.05 - its
  card's) and `presetVoice` (only a voice the catalogue lists, read from the cache at the pinned
  address); `speakerOf` refuses a model with `tts`, `sayerOf` one without. The page: `sayOnDevice`
  (Stop / `sayBoundMs` terminate), `agent/voice.ts`' `synthesizeWithModel` (pieces of
  `SAY_MAX_CHARS`, 120 for ko / ja, one WAV at the model's rate) and `byModelLanguage` (a language
  the model lacks → the device's voice, `voice.modelOther` once); `settings.readAloudEngine`
  `model` + `readModel` (`DEVICE_TTS_MODELS`) + `readModelVoice`; `use-voice.ts`: the model only
  while it is on this device, else the device's voice - never a provider. Settings → Voice: "A voice
  model on this device" in "Read by" once one is downloaded (`read-model` lists the DOWNLOADED ones,
  `read-model-voice` its voices, `voice.modelNote`), and "Voice models on this device"
  (`tts-device-more`) to download them. Ran FOR REAL in Node (transformers.js 4.3.2,
  onnxruntime-node): English, Russian and an unknown language read at 44.1 kHz (4 s of speech in
  ~2 s on 4 cores, 3.7 s to load), and Moonshine base transcribed the English back word for word;
  not run in a browser here. Guards: `tests/device-tts.test.ts` (15 mutation checks in the PR); e2e
  `e2e/device-tts.spec.ts` (stand-in bytes; `T0_RENDERS=<dir>`).
  KOKORO, ENGLISH (checked 2026-12-06): `kokoro-82m-en` (kind `speech`, `tts: 'kokoro'`; onnx-community's
  ONNX at a pinned commit, `model_quantized` on WebAssembly + its 28 English voices `a*` / `b*` -
  102 MB; Apache-2.0; `languages: ['en']`, the rest read by the device's voice). Phonemes: misaki-js
  0.2.0 (npm, Apache-2.0, pinned exactly; its NOTICE / THIRD_PARTY_NOTICES read: a port of misaki,
  spaCy's rules MIT, "No eSpeak NG or other GPL code") - NEVER the npm `phonemizer` (eSpeak NG in
  WebAssembly, GPL-3.0 whatever npm says), `kokoro-js` or `kitten-tts-webgpu`.
  `tests/device-kokoro.test.ts` is THE GUARD: no such package in `pnpm-lock.yaml`, the app's
  dependencies or an import of `src/`, and no eSpeak name in the build (`dist/`, read when built:
  `GPL_SPEECH_IN_CODE` - `googleSpeaks` / misaki's "bespeak" are not hits) - mutation-checked.
  `device-models/kokoro-g2p.ts` (a chunk of the worker, imported only for Kokoro): misaki-js's
  `createEnglishG2P` on its `data/` as `?url&no-inline` assets of THIS site (each under 25 MiB,
  `KOKORO_G2P_BYTES` 27 MB held within 1 % by the build), read through the worker's gated fetch; a
  name not listed fails. `tts.ts`' Kokoro adapter: the accent by the voice (`a*` US, `b*` GB),
  `StyleTextToSpeech2Model` on the token ids with the voice's style row for that many tokens
  (`kokoroStyle`), speed 1, 24 kHz; the worker passes the voice's NAME (`say`'s 4th argument).
  Its consent's runtime is the models' runtime plus the phoneme data (`runtimeBytesOf`). OFFLINE:
  the data is the plan's `ondeviceG2p`, kept only while Kokoro is on the device (`g2pModels`,
  `g2pModelAmong`), and `planFileTypeOk` takes JSON / bytes for those files only. Settings names a
  voice "Heart · American English" (`presetVoiceLabel`). Ran FOR REAL in Node (pinned weights,
  misaki-js 0.2.0): af_heart and bm_george read a sentence with a year in it, and Moonshine base
  transcribed both back word for word; not in a browser here. e2e: `e2e/device-tts.spec.ts`.
  KITTEN TTS 2 MINI, ENGLISH (checked 2026-12-07): `kitten-tts-2-mini-en` (kind `speech`, `tts: 'kitten'`;
  KittenML's own int8 ONNX - one graph for its 16 languages - at a pinned commit with `voices_en.npz` and
  `vocab.json`, 84.4 MB on WebAssembly; Apache-2.0, the models, voice packs and G2P files - its card;
  `languages: ['en']`, eleven voices). ENGLISH ONLY: it was trained on misaki's English phonemes, which
  misaki-js gives (`kokoro-g2p.ts`, the same chunk and data as Kokoro's - `usesMisaki`: its consent's
  runtime and the plan's `g2pModels`); its other languages need eSpeak NG (GPL). `kitten.ts` is the
  app's OWN adapter on onnxruntime-web, from its card and the reference package's description of the
  recipe (kittenml, Apache-2.0): `readVoicePacks` (the `.npz` as stored `.npy` float32 (510, 256), anything
  else refused), `kittenTokens` (`[0] + ids + [10, 0]`, `(` `)` as a comma, `g` → `ɡ`, `ʉ` dropped - the
  family's first vocabulary), the voice's row for the token count less one, speed 1, the end token's
  frames cut, 5 ms fades, 24 kHz, a piece at most 350 phonemes; `presetVoice` passes the name. Settings
  names a voice "Eleanor · American English". Ran FOR REAL in Node (onnxruntime-node, the pinned files,
  misaki-js 0.2.0): Eleanor and Otis read a sentence with a year in it, and Whisper base transcribed both
  back word for word. Guards: `tests/device-kitten.test.ts` (mutation checks in its PR); e2e in
  `e2e/device-tts.spec.ts` (stand-in bytes; `T2_RENDERS=<dir>`).
  PHONON 31M, ENGLISH (checked 2026-12-07): `phonon-31m-en` (kind `speech`, `tts: 'phonon'`; Gradium's
  Phonon 31M, Apache-2.0 - built on Kyutai's Pocket TTS and Mimi; Gradium's 40M models are CC BY-NC,
  not offered - in onnx-community's export at the commit its card's streaming snippet describes
  (`flow_lm` + `mimi_decoder`, 32-bit on WebAssembly - faster there than its 4-bit build; the next
  commit changed the graphs without its card), its tokenizer and 25 voices of gradium/phonon-voices
  (Apache-2.0: the card's English (US) and (UK) ones, by name → file, `PHONON_VOICES`; `presetVoice`
  reads `phononVoiceFile`) - 160.3 MB; `languages: ['en']`). No phonemizer: a Unigram tokenizer, with
  the byte fallback transformers.js does not apply (`withByteFallback`). `phonon.ts` is the app's OWN
  loop, from its card and transformers.js' Phonon pull request (#1811, Apache-2.0): the voice prompted
  once (reused per piece), per sentence (`phononText`: spaces collapsed, a capital, a final stop;
  chunks of at most 50 ids cut where a word starts) its text, then a latent a frame from NaN with
  noise of variance 0.3, until the end logit passes 4 and 1 frame more (3 for four words or fewer),
  at most (tokens / 3 + 2) s; `mimi_decoder` on the chunk's latents from an empty state, 24 kHz.
  Settings names a voice "Maeve · British English". Ran FOR REAL in Node (onnxruntime-node, the pinned
  files): Zoey, Easton and Maeve read a sentence with a year in it, and Whisper base transcribed all
  three back word for word. Guards: `tests/device-phonon.test.ts` (mutation checks in its PR); e2e in
  `e2e/device-tts.spec.ts` (`T2_RENDERS=<dir>`).
  QWEN3-TTS 0.6B (checked 2026-12-07): `qwen3-tts-0.6b` (kind `speech`, `tts: 'qwen3'`; Qwen's
  Qwen3-TTS 12Hz 0.6B CustomVoice, Apache-2.0, in danyalmalik's split for onnxruntime-web's WebGPU
  backend - its WEIGHTS only (Apache-2.0): the app it was made for is under PolyForm Noncommercial
  and none of its code is used or read - at a pinned commit: the text and codec embedding tables
  (4-bit), the talker (28 layers, 4-bit weights, 32-bit math and KV cache) and the code predictor
  (8-bit), each with its `.data`; and the speech decoder from the CODEC's own repository
  (`danyalmalik/Qwen3-TTS-Tokenizer-12Hz-ONNX-WebGPU`, pinned too) - 658 MB; ten `languages`, nine
  `voices` - its speakers, in the model: no voice file, `presetVoice` passes the name). A file of
  ANOTHER repository: `ModelFile.from` (repo + commit), `fileSource` / `modelSources` /
  `modelPrefixes` - `isModelFileUrl` holds it to the same shape at ITS commit, `clearOtherRevisions`
  and "Delete" cover every repository (tested, mutation-checked). `qwen-tts.ts` is the app's OWN loop,
  written from the reference `qwen_tts` (Apache-2.0) and the ONNX card: the reference's non-streaming
  CustomVoice prompt (`qwenPrompt`, `qwenCodecPrefix` - a dialect speaker reading Chinese takes its
  dialect's id; a language it lacks: "auto"), per 80 ms frame code 0 from the talker (temperature
  0.9, top-k 50, repetition penalty 1.05, the control ids masked but the stop code, no stop in the
  first two frames), codes 1-15 from the code predictor with a fresh cache, the next input the sum
  of the 16 codes' embeddings plus tts-pad, at most `QWEN_MAX_FRAMES`; the decoder in chunks of 300
  frames with 25 of context; 24 kHz. The worker builds its sessions with NeMo's builder
  (`ortPartsOf`: `nemoParts` names the parts) and its tokenizer from its own `tokenizer.json`
  (`PreTrainedTokenizer`). WebGPU ONLY - not a choice: its GroupQueryAttention carries the fused
  Q/K RMS norm, which onnxruntime runs on WebGPU and CUDA only (its CPU refuses it, checked
  2026-12-07); no `shader-f16`; `gpuMemory` 1 GB. Settings names a voice "Uncle Fu · Chinese"
  (`presetVoiceLabel`, `QWEN_SPEAKER_LANGUAGE`). Voice's list of voice models is keyed by its ids
  (`VoiceSection`: a hook per row - the list changes when the WebGPU probe answers). Ran FOR REAL on
  the pinned weights in Node with onnxruntime-node's WebGPU backend on SwiftShader (Chromium's
  `vk_swiftshader_icd.json` as `VK_ICD_FILENAMES`; ~38 s a frame there - a real GPU not measured):
  ryan read "Hello there. This answer is read aloud on this device." (7.7 s) and Whisper base
  transcribed it back word for word (Moonshine base gave nothing back on the same file).
  Guards: `tests/device-qwen-tts.test.ts` (20 mutation checks in the PR); e2e in
  `e2e/device-tts.spec.ts` (stand-in bytes, a fake adapter; and not offered without one).
  VOXCPM2 (checked 2026-12-07): `voxcpm2` (kind `speech`, `tts: 'voxcpm'`; OpenBMB's VoxCPM2, 2B,
  Apache-2.0, in danyalmalik's split for onnxruntime-web's WebGPU backend at a pinned commit - its
  WEIGHTS and its card's description of the generation only (Apache-2.0); the app it was made for is
  PolyForm Noncommercial and none of its code is used or read: the text embedding, the base LM (28
  layers) and the residual LM (8) with their KV caches, the bridge, the patch encoder, one DiT step
  (all 4-bit, 32-bit math) and the AudioVAE decoder (8-bit convolutions) - 1.5 GB, the largest file
  821 MB; 30 `languages` (its card's), no language tag; `gpuMemory` 2 GB, no `shader-f16`).
  `voxcpm.ts` is the app's OWN loop, from the ONNX card and OpenBMB's card: the text with its voice's
  DESCRIPTION in parentheses first (voice design - no voice ships with it; four, named F1 / F2 / M1 /
  M2 as Supertonic's, `VOXCPM_VOICES`; a voice may differ a little from piece to piece), its
  tokenizer's one change (`cjkSplits` / `splitCjk`: a token of several Chinese characters read as
  its characters), no BOS, `<|audio_start|>` (101); the prompt through base → bridge (mask 0) →
  residual, the last rows kept; per 160 ms patch the DiT from noise over ten swayed timesteps (`t =
  s + cos(πs/2) − 1 + s`), Euler from the second (CFG-zero*), CFG 2, conditioned on the patch before;
  no stop before the fourth patch, then the stop head of the state the patch was made from; at most
  `min(6 × tokens + 10, 2000)` patches; the patch encoded and fed back one row on; the AudioVAE on
  all the latents, 48 kHz. Every part has CPU kernels too, but at 2B it is offered on the graphics
  chip only. Ran FOR REAL in Node (onnxruntime-node CPU, the pinned files): English word for word by
  Whisper base (4.3 s of speech in 21 s on 4 cores), Russian, German and Chinese with a word or two
  lost; every part also builds on onnxruntime-node's WebGPU backend (SwiftShader). Guards:
  `tests/device-voxcpm.test.ts` (mutation checks in the PR); e2e in `e2e/device-tts.spec.ts`
  (stand-in bytes, a fake adapter; `T1_RENDERS=<dir>`).
  EMBEDDINGGEMMA 2 (checked 2026-12-06): `embeddinggemma-2` (kind `embeddings`, `textOnly`;
  onnx-community's ONNX at a pinned commit, its text model `model_q4` with its `.onnx_data` on
  WebAssembly - 197.1 MB; Apache-2.0; 768 numbers, so its key is `device|embeddinggemma-2@<commit>|768`),
  a second choice of Search by meaning beside e5 (`DEVICE_EMBEDDING_MODELS`; e5 stays the default -
  `deviceEmbeddingModelOf`, `settings.deviceEmbeddingModel`). Text only: the worker loads it through
  `AutoModel` with `vision_config` / `audio_config` set to null in its config, so the picture and
  sound encoders are neither downloaded nor loaded. Its card's prefixes (`embeddingInput`: "task:
  search result | query: " / "title: none | text: "), its window `GEMMA_WINDOW` (2,000 characters,
  4,000 estimated tokens). Floor 0.75, MEASURED (its card's example in Node: the answer 0.854,
  related 0.752, unrelated 0.685 / 0.649). Settings → Memory (`semantic-device-model`): off, a choice
  shown (`onModel` saves it); on, another model of the device is a switch asked first
  (`od.semSwitchAsk`: made again, nothing sent, the vectors so far deleted; `od.semSwitch`), confirmed
  only once that model is here. Guards: `tests/device-embeddings.test.ts` (16 mutation checks in the
  PR); e2e `e2e/device-embeddings.spec.ts` (stand-in bytes; `T0_RENDERS=<dir>`).
  OFFLINE: the build names the worker's files (entry, chunks, WebAssembly) in the shell plan's
  `ondevice` (`vite.config.ts`, `ONDEVICE_WORKER_ENTRY`); after a download the page asks the service
  worker to keep them now (`keep-ondevice`; `ondevice-kept` reads it), and every later install keeps
  them with the shell while a model is on the device (`installList`; the worker only LOOKS at the
  models' cache - `DEVICE_MODELS_CACHE`, held equal to `STORAGE.deviceModels`). "It works offline"
  (`od.offline`) is said only once the service worker confirmed it.
  `client` (the page): a model's state from the cache alone (`caches.has` first - reading makes no
  cache; a storage that THROWS leaves it `unknown`, never `missing` - which would turn Search by
  meaning off and delete its vectors); the download (only `DeviceModel.tsx`'s confirm button calls
  it, with the size it showed - pinned across `src/`; after the person's yes,
  `navigator.storage.persist()`; before it the room the browser states, `od.noSpace`); a worker PER
  JOB (download, embeddings, speech to text), stopped after `IDLE_MS` (2 minutes) without a call
  (the download's at once) - its model's memory with it; Stop on a transcription and its bound
  TERMINATE its worker; on an iPhone / 2 GB the two jobs take turns and each turn stops the other's
  worker (`fitTogether`); another tab's change read again on `visibilitychange`. `adapters`: the
  seams - `deviceEmbedder` (an `Embedder` with `local: true`: no per-minute bound, nothing counted
  or charged - `service.ts`; batches of 8; every text in pieces within `E5_WINDOW`, its vector their
  mean; failures `device-missing` / `device-failed`, `ks.semFail.device*` - never a provider's
  sentence), `transcribeOnDeviceWith` (dictation) and `deviceTranscriptionModel` (the core's
  `media.transcriptionModel` for voice messages, watched like a provider's: a failure throws
  `[device too-long|unreadable|missing|timeout|failed]`, which `toUserError` says as `voice.*` /
  `od.err*`): the recording decoded on the page to 16 kHz mono, 20 MB / 5 minutes, then to the
  worker. The recording and the indexed text never leave the device; what the model makes goes on
  like anything typed - the transcript into the message, the passages a search finds to the chat's
  model (`od.consentWhat`, `od.sttNote`, `od.semNote` say so). The choice: `settings.semanticEngine`
  (saved at turn-on like the provider; `resolveDeviceSemantic`: on while the model is here, unknown
  while read or downloading, gone - `semanticOff` `device`, vectors deleted - once it is not; NEVER
  a provider instead; `ks.semOffDevice` names deleted, cleared by the browser or another device - a
  restored backup), `settings.sttEngine` + `deviceSttModel` (`use-voice.ts`: with the device and no
  model, no speech to text at all - `od.sttAbsent` says so). Floor 0.8 (`limits.ts`: one figure
  for e5 with the prefixes and without). Settings: `ui/settings/DeviceModel.tsx` (the React package's `<DeviceModels>` with one row: consent →
  progress / Stop → ready / Delete with its question; `od.*` in every catalog; fr-CA and es-419
  word their own "Settings"). e2e: `e2e/device-models.spec.ts` with TINY models made in the setup
  (`e2e/tiny-models.ts`: ONNX written as protobuf by hand - a BERT whose words are concept vectors,
  a Whisper whose decoder is a bigram table; the tiny HF test models carry no licence, so none is
  committed or downloaded) served under the catalogue's addresses by `context.route`, run by the
  REAL runtime. The FIXTURE SEAM is the test's, not the app's: it rewrites, in the JavaScript the
  test browser is served, each catalogue entry's size and SHA-256 to the tiny file's - the build has
  no switch and no other catalogue. Seen there: nothing fetched before the yes, other bytes refused
  and not kept, the files and the cache, a search found by meaning with nothing sent, dictation,
  no request of the runtime after the download, Stop, delete (asked), "Delete everything", offline
  after a reload with the service worker (a file embedded, a dictation), the wasm from
  `/app/assets/` and no other host - and under `test:e2e:site`, zero CSP violations
  (`ONDEVICE_RENDERS=<dir>` writes the renders, with the real catalogue's sizes). What no test here
  sees: a real model's quality and speed, and iOS.
- **Tools the person can switch off** (`agent/features.ts`, Settings → App and data → Tools,
  `ui/Settings.tsx`' `ToolsSection`): `settings.runJs` / `runSql` / `workspace`, each added
  without a version (absent = ON, only `false` is off; the backup schema carries them). The
  owner's call: OFF MEANS ABSENT - `withFeatures` takes the tools out of what the agent gets
  (`allTools`, the knowledge and voice tools; a helper's `tools` are the same set), the core is
  given no `sandbox` without `run_js` and `excludedTools` (`excludedFor`: `run_js`; the core's own
  `transcribe_audio` with files off), `builtinSkillsFor` drops the feature's built-in skill (the
  chat's skills AND Settings → Skills' list), `agentRules(…, features)` names no rule of a tool
  that is off, and the instruction never names it (`headTemplate(f)` / `compactHeadTemplate(f)`;
  with everything on it is byte for byte the instruction before - `tests/features.test.ts`).
  Files off (`workspace`): the `fs_*` tools and every tool on a workspace file (`WORKSPACE_TOOLS`:
  `sql_load_file`, `pdf_to_markdown`, `vectorize_image`, `search_files`, `transcribe_audio`,
  `make_voice`) gone, no reference pictures (`imageInputs`), the React package's
  `showFilesPanel={false}` (panel and button), the composer's `files: undefined` (an attachment
  goes with the message and is not kept), no long-text excerpt, no write-problem notice, a long
  PDF's excerpt says the rest is not kept (`pdfAttachment`'s `reader: 'none'`; `fs_read` with
  `run_js` off). Generated pictures still go to `/media` (the core's media files) and show.
  TURNING FILES OFF DELETES NOTHING - memory's way ("what is kept stays"), not local search's (its
  index is derived and deleted when off): the files are the person's own, and the switch says so
  (`set.workspaceLead`). `features.ts` imports nothing (Settings reads it); its tool names are held
  to their modules' constants by the test. Guards: `tests/features.test.ts`,
  `e2e/tool-switches.spec.ts` (`TOOLS_RENDERS=<dir>`).
- **What the app is, and its terms.** `ui/Onboarding.tsx`'s `LegalLinks`: one line (`legal.note`:
  free, open source, as is, no warranty) and two links - the site's `/terms/` (`TERMS_URL`) and
  the site's `/support/` (`SUPPORT_URL`: every way to give), each in a tab of its own, 40 px targets - at the
  bottom of the start screen (before any key) and in Settings → App and data. `e2e/legal.spec.ts`
  (`LEGAL_RENDERS=<dir>` writes renders). The terms themselves are the site's
  (`apps/site/src/pages/terms.astro`).
- **Every string through the catalog.** `src/i18n/en.ts` is the source (`MessageKey`); 32 more
  locales are lazily loaded chunks. A new key goes into every catalog in the same change
  (`tests/i18n.test.ts` fails on a missing key, a placeholder mismatch or a missing plural form).
  `reviewed: false` (machine-made, no native review) for `ht`, `qu`, `gn` only.
- **The chat's strings are the package's.** The chat components' labels (`AgentLabels`) come from
  `@dudko.dev/agent-web-ui/locales/<tag>` (the same 33 tags; each a chunk, English in the main
  bundle), loaded with the app's catalog (`loadChatLabels`, `main.tsx` / `I18nProvider`'s `show`,
  one `Promise.all`). `agentLabelsOf(t, chat)` adds only what is the app's own: `emptyState`
  (`chat.emptyTitle`). The catalogs here hold NO `awr.*` key (`tests/i18n.test.ts` fails on one);
  a chat string is changed or added in that package (its `CLAUDE.md`, "The chat in 33
  languages"). Strings of the chat that the app's own screens also show have app keys with the same
  text: `common.close` / `common.delete` / `common.dismiss` / `common.working`, `chat.voiceMessage`,
  `mem.lesson*` (a lesson's card), `mcp.mode.*` (the MCP settings' consent modes).
  `tests/i18n.test.ts` holds the chat's labels, language by language, to the golden record taken
  before the move (`packages/agent-web-ui/tests/golden/<tag>.json`, the samples of its
  `tests/helpers/label-samples.ts`): nothing the person reads changed. Below, a label written
  `awr.x` is the package's `x`.

## Layout

- `src/main.tsx` — boot: settings, locale detection, catalog, `<html lang>`, the root
  `ErrorBoundary` ("Reload" / "Reset this chat": never a blank page), SW registration (production
  only). `src/App.tsx` — screens (start → connect → tiers → chat, settings; a provider's
  `models`), the chat provider (`roles.chat`). `src/nav.ts` — the screens as history entries
  (`Screen`, `entryOf`: a state read back from the browser is checked): `home` is the chat (or the start screen with no provider),
  every screen above it is one entry deeper, so the browser's Back is the Back button; Close and
  Esc go back that many entries at once (`useScreen` in `App.tsx`), asking first when a form
  holds typed text (`hasUnsavedInput`). `src/routes.ts` — the chat's ADDRESS: a saved chat is
  `/app/chat/<id>` (the id is the React package's `newChatId()`: a lower-case UUID; chats saved
  before it keep `chat-<time36>-<random36>`, never migrated, and their addresses stay valid;
  `isChatId` takes exactly those two shapes, `MAX_CHAT_ID`, anything else `unknown`: said in words,
  `chat.notHere`, nothing read); `chatAddress(host.features.paths)` reads / writes it - by path on
  the web, by the history entry's STATE (`chat`) where the host has no paths (the Chrome
  extension: `paths: false`, its address never changes). `ui/ChatRoute.tsx` opens the chat the
  address names at mount (`resumeLatest` only on `/app/`; the transcript "restoring" until it is
  read), follows Back / Forward (`popstate`), and moves the address with the open chat - a new
  entry only for the person's own move (a chat picked, New chat), in place otherwise (a new
  chat's first save, the latest opened, a chat deleted). Each tab follows its OWN address (two
  tabs, two chats). `useScreen` keeps the chat in a screen's entry (`keepChat`): Settings over a
  chat, then Back, is that chat. The site rewrites `/app/chat/:id` to the page and the service
  worker answers a navigation offline with the shell whatever the path. `tests/routes.test.ts`
  (hostile paths, the state-only mode), `e2e/addresses.spec.ts` (by URL, switch, reload, two tabs,
  offline), the extension's "no paths in the panel" e2e. `ui/ScreenHead.tsx` is the sticky header of those screens
  (Back, title, Close - Close only when a provider is connected); `e2e/settings-close.spec.ts`; the chat itself is `ui/ChatRoute.tsx`, a lazy chunk (core, `ai`, zod, the React
  package's chat) loaded after onboarding and precached.
- `src/host/` — the host seam (see Principles): `types.ts` (`AppHost`), `web.ts` (the web app's
  host: every feature, every worker), `merge.ts` (`withHostRules`, `withHostInstruction`,
  `seesToolPictures`).
- `src/storage.ts` — the namespace (see above), incl. the `files` database (the workspace; its
  own, so clearing files never touches keys), the `knowledge` database (the search index of the
  files and chats, opened in its worker only: it can be built again, never in a backup), the `memory` database (the notes), the `lessons` database (the lessons' file system), and
  `DATABASES` ("delete everything"); `SHARED_KEYS` (the localStorage keys another tab's write is
  followed on), `HOST_NOTICES` (the app's own `host` notices: `models`, `memory`, `device`),
  `onOtherTabChange` (what each `SharedScope` hears; the listener is told THAT, nothing else; a
  burst is one call, `SETTLE_MS`) and `tellOtherTabs` (`credentials`, `models`, `memory`, `wiped`,
  `restored`) - see "Several tabs".
- `src/storage/` — the app's stores on the storage ports (`packages/agent-protocol/storage`, the
  browser's backend is `@dudko.dev/agent-store-indexeddb`): counterparts of the stores of the core
  and of the chat history, on the structural `call(op, args)` of `ports.ts`. UNWIRED: nothing
  imports it (the switch is stage 4b). `ports` (the backend type, `keyOf` - the move's id rule -,
  paged listings, the order of a store's calls, the change notices; a value goes into a JSON column
  through the store package's `encodeStored` and comes out through `unplain`, never another way),
  `sessions` (`PortSessionStore`, a
  `ContextStore`), `runs` (`PortRunStore`, a `RunPersistence`; resumable is the store package's
  `canResume`), `chats` (`PortChatHistory`, a `ChatRecordStore`: writes in the order they were
  made, "saved since" is the store's `changeSeq` kept beside the message objects a window was
  handed), `files` (`PortVfsStore`, a `VfsStore` of the core: the workspace's `store`; the same
  namespaces as the move; small files in their entry, large ones in blobs), `notebook`
  (`PortSkillFiles`, `PortLessonFiles`: `VfsStore`s that show the `skills` / `lessons` rows and the
  `lesson-undo` values as the files `SkillsStore` and `LessonsStore` write, so those classes stay
  as they are; a write of one file is a read and a write of the row under a Web Lock), `voices`
  (`portClips`, the three functions of `voice-clone/clips.ts`). Each has unit tests (`tests/storage-*.test.ts`, on the contract's reference
  backend) and a differential test against the class it stands for, in Chromium:
  `packages/agent-store-indexeddb/e2e/adapters-*.spec.ts` (`web/adapters/entry.ts`). A new
  difference from the old class gets a test there.
- `src/files/` — `workspace` (`Workspace`: the core's `VirtualFileSystem` on `STORAGE.files`, plus
  `onWriteFailure` - a write that failed is said in the chat -, `place`: a NEW file of the
  person's never replaces another - a free name beside it, or the very file when the bytes are
  the same -, and `forComposer`: the view the composer writes attachments through. THE APP names
  a message's attachments, not the library: the view's `saveAttachment` (the React package's
  `AttachmentFiles` seam) places each one (`placed`: `created: false` when the very file was
  there) and answers its path, which the composer names to the model and, when a write fails and
  nothing is sent, deletes only if it was created - the library's own `-2` naming
  (`freeAttachmentPath`) is for a workspace without the seam and never runs here, so a file is
  written once, under one name), `moves` (`applyMoves`: the message that goes names where the
  files the APP writes after a send landed - `keepSentAttachments`' PDF and a long document's
  whole text, placed through `placeAttachment`, which notes a move; `tests/collisions.test.ts`), `names`
  (`safeFileName`, `workspacePath`, `outputPath`: a name is one segment, a model's path cannot
  leave the workspace, an output has the extension of what was made; `freeName`: `report-2.pdf`),
  `limits`, `errors` (the size
  cap / the browser's quota as catalog sentences), `attach` (the composer's `convertFile`: a PDF
  becomes Markdown and is HELD IN MEMORY, `HeldAttachments`; `keepSentAttachments` writes the
  original - and a long document's whole text - when the message is SENT: the composer's own
  save of the attachment under `/attachments/` is the signal, through `Workspace.onWritten`. A
  PDF removed from the composer, or left in a draft, leaves nothing on the device; an image or
  file the chat model cannot read is refused in words; a scanned PDF: "Scanned PDFs" below),
  The message box holds `FILE_LIMITS.maxMessageChars` (4,000: the composer's `longText`, set in
  `ui/ChatScreen.tsx` with `excerptChars` 4,000): one character typed into a full box stops; any
  longer text that would go over it - a paste, a drop, a keyboard's chip, an IME commit, a
  dictation - is the whole text as a `pasted-<date-time>.txt` (`dictation-…`) attachment, never
  cut (no `maxLength`), written by the composer under `/attachments/` when the message is SENT -
  named by `forComposer`'s `saveAttachment` (placed, never over another file; indexed as any
  `.txt`) - and the model gets its first 4,000 characters, a note and the path -
  `fs_read` / `search_files` reach the rest. A write that fails (no room, over `maxFileBytes`)
  sends nothing: said in words (`awr.attachmentSaveFailed`), the text and the chips stay. The same
  bound applies to a text or Markdown file attached with "+"; a PDF's Markdown is the converter's
  (`converted`: its own 40,000-character excerpt, `maxInlineChars`; `e2e/long-text.spec.ts` sends
  one of about 6,800). Labels `awr.pastedText` / `awr.dictatedText` / `awr.inputLimit*` /
  `awr.pastedAsFile` / `awr.dictatedAsFile` / `awr.longTextRefused` (plural by `count`),
  `awr.inputCount` and `awr.attachmentSaveFailed`. `e2e/long-text.spec.ts`
  (`LONGTEXT_RENDERS=<dir>` writes renders).
  `scan-reading` (`ScanReadings`: the reading in progress for `ChatScreen`'s line and its Stop), `zip` (a ZIP writer of our own: CRC-32,
  deflate by the browser's `CompressionStream` or stored, UTF-8 names; `zipEntryName` refuses
  `..`, absolute paths, backslashes, a name twice; caps in `ZIP_LIMITS`) and `export`
  (`zipWorkspace`: "Download all (.zip)" - refused before a byte is read when the files are
  over the cap, one file at a time, the page gets a turn between two; names that differ only by
  case are made different in the archive).
- `src/providers/` — one module per provider (`google.ts`, `anthropic.ts`, `openai.ts`,
  `openrouter.ts`, `deepseek.ts`, `qwen.ts`, `kimi.ts`, `local.ts` - "Your servers", below), each a `ProviderDef`
  (`def.ts`: fields, `list`, `chat`, `classify`, `isChat`, `isUnavailable`, `explain`, `image`, `search`, `transcription`, `speech`, `embeddings`; later phases add their factories there); `registry.ts` is a record
  of them - nothing else branches on a provider's name. A region (Qwen, Kimi) is a non-secret
  field of the credential, a `<select>` in the key form (`regionField`), and becomes a host only
  through `regionBaseUrl` - a value that is not one of the provider's is `invalid-credential`,
  where the URL is made. A region whose host refuses a browser's preflight is not offered (Qwen's
  US host, checked 2026-11-28: `qwen.ts`); never a proxy. `explain` is a provider's reading of a
  failed call's status and code word where the status alone does not say it (an empty balance:
  DeepSeek 402, Qwen 400 `Arrearage`, Kimi 429 `exceeded_current_quota_error` → `err.noBalance`,
  and not retried; a content filter → `err.contentFilter`); `tests/cn-providers.test.ts` +
  mutation checks. DeepSeek and Kimi run on their own AI SDK packages (`@ai-sdk/deepseek`,
  `@ai-sdk/moonshotai`: both pass `reasoning_content` back, which the APIs require with tools;
  Kimi's leaves out the sampling parameters K3 fixes), Qwen on `@ai-sdk/openai-compatible`
  (`qwenRequestBody`: Model Studio's JSON mode needs the word "JSON" in the messages). `list/*.ts` — each provider's listing with its zod schema (`list/common.ts`: a model that
  does not fit is dropped, a page that does not fit is `bad-response`), lazy chunks. `http.ts` —
  `providerFetch` (`redirect: 'error'` on every provider call, the SDKs' too) and the listings'
  size cap. `errors.ts`,
  `user-error.ts` (`toUserError`: every error of a key check or a run as a catalog sentence - never
  the provider's text; `providerMarker` is what a run's error may contain; the core's own failures
  read with the core's `runErrorOf` in `run-error.ts` (`toRunError`, the chat's chunk only: the key
  form puts `user-error.ts` in the first script, and the core with zod there is a CSP violation) - too long for the window (`err.runContext`, `err.runOverhead`
  in a chat with no earlier turn), no plan (`err.runNoPlan`), a plan cut off (`err.runCutOff`;
  `err.runCutAssumed` when the window was the app's guess - type it in the server's card), no
  answer (`err.runNoAnswer`) - and a server refusing tools (`err.toolsRefused`), each naming the
  model through `RunErrorContext` (`ChatScreen`'s `runContextOf`: the Smart role's model, its KNOWN
  window, its server); `watchModel` marks a refusal for length (`CONTEXT_REFUSED`, read by the core's
  `contextOverflowOf` on the provider's answer before its text is dropped) and of tools
  (`TOOLS_REFUSED`, only for a call that carried them); `err.run` is what is left -
  `tests/run-errors.test.ts` + mutation checks), `unavailable.ts`
  ("this model is not available to this key"; `tests/unavailable.test.ts` + mutation checks),
  `types.ts` (`PROVIDER_IDS`; `REMOVED_PROVIDERS`: what an install still holds of a provider
  the app no longer offers - its vault entry, model list, roles and model choice - is removed
  when the app opens: `forgetRemovedProviders` in `state/vault.ts`, `migrateSettings`;
  `e2e/removed-provider.spec.ts`).
- `src/device-chat/` — "Chat on this device" (see Principles): `catalogue` + `catalogue-data` and
  `licence-data` (generated), `shortlist` (static: the registry's list before setup, through the
  web host - the one module of it in the first script), `gpu`, `gate` (the worker's guards), `engine` (the worker's one engine), `cache` (the page's
  reading, recording and deleting of the models' caches), `protocol`, `client` (the page's one
  worker, `downloadModel`, `stopWorker`), `model` (the AI SDK proxy), `offline` (its worker kept by the service worker across updates), `device-chat.worker`. UI:
  `ui/OnDeviceSetup.tsx` (lazy; the connect screen of an `onDevice` provider in `App.tsx`, and
  Settings → Providers → its row's "Models on this device"). Both on-device screens (this one and
  `ui/settings/DeviceModel.tsx`) are DRAWN by the React package's `<DeviceModels>` - the look
  Studio shares: the app keeps its probe, catalogue, words (its `device.*` / `od.*` as label
  overrides), downloads and every guard; the component asks in the row before a download (only its
  confirm calls `onDownload`) and before a deletion, and warns past 5 GB (the component's
  `DEVICE_MODELS_WARN_BYTES`, 5 GiB; the chat's screen counts #178's models on the device too,
  `extraBytes`). Every size on that screen and in its consents is in ONE unit, the app's
  (`formatBytes`: a MB of 1,048,576 bytes - the chat rows' download, memory and runtime too; WebLLM's
  `vram_required_MB` read as such MB, as Studio reads it); never thousands beside it. Two features
  still, two caches. The "Models on this device" screen
  is ONE grouped list (`group`: Chat - WebLLM -, Images - Janus-Pro, LCM-Dreamshaper, FLUX.2 klein, SANA-Sprint -, Speech to text - Whisper, Moonshine, Parakeet, Canary, Nemotron, Cohere, Granite, Voxtral, Qwen3-ASR -, Search by meaning -
  e5, EmbeddingGemma 2): #178's rows come from `ui/settings/DeviceModel.tsx`' `useOnDeviceRows` (its download, its
  guards, its words as each row's `consentNote`), so the 5 GB total covers every group. Text to speech: Chatterbox ("Your voice on this device"), Supertonic 3, Kokoro-82M, Kitten TTS 2 Mini, Phonon 31M, Qwen3-TTS 0.6B and VoxCPM2 (above).
- `src/models/search.ts` — web search: `canSearch` (a provider with `ProviderDef.search` and the
  capability), `searchModels` / `pickSearchModel` (pure, from the listing: `ProviderDef.search.
  rank`, the cheapest that searches, the person's `settings.searchModel` on top while that
  provider searches and lists it), `resolveSearchProvider` (off unless `settings.webSearch`; the
  person's `roles.search`, else the chat provider, else the first that can), `searchFailureOf`
  (a failed search call as `SearchFailureKind`). `src/providers/search/` — `types` (`SearchApi`:
  request builder + parser; `SearchFailureKind`), `common` (the fixed instruction, `searchPrompt`,
  `citedSentence`, `Sources`), `anthropic` (the Messages API's `web_search_20250305`),
  `responses` (the Responses API's `web_search`: OpenAI, Kimi, Qwen), `openrouter` (the `web`
  plugin on Exa) - each a lazy chunk, pure, tested on `tests/fixtures/search/*.json` (recorded
  shapes, fields only). `src/agent/search.ts` — `searchConfig` (the core's `search` for the
  choice), `searchEngine` (one request, its own key and host; `usage`, `summary`, `note` back to
  the core; a failure reported and thrown in English for the model, never with the key or the
  provider's text), `searchCredentials` (the read-only store the core's Google provider reads the
  Google key from). The settings: `webSearch` (default false), `searchModel`, `roles.search` -
  added without a version (absent = off). `ui/Settings.tsx`'s `SearchSection`;
  `ui/settings/tabs.ts` (`SETTINGS_TABS`, `visibleTabs`).
- Voice — `src/models/voice.ts` (pure: `canTranscribe` / `canSpeak`, `voiceModels`,
  `pickVoiceModel` from the listing by `ProviderDef.transcription|speech.rank` with the person's
  choice on top, `resolveVoiceProvider`, `providerVoice`), `src/state/use-voice.ts` (`useVoice`:
  the settings → `ChatVoice` for the chat and `VoiceSettings` for the tab), `src/agent/voice.ts`
  (`transcribeWith`, `synthesizeWith`, `voiceErrorText`: `voice.failed` / `voice.readFailed` with
  `toUserError` of the call's marker), `ui/settings/VoiceSection.tsx` (lazy, precached: it reads
  the browser's voices through the React package). The settings: `dictation`, `dictationEngine`
  (`provider` | `browser`), `voiceMessages`, `transcriptionModel`, `readAloud`, `readAloudEngine`
  (`device` | `provider`), `speechModel`, `speechVoice`, `deviceVoice`, `roles.transcription` /
  `roles.speech` - added without a version (absent = the defaults: on, provider, device).
  `ChatScreen` gives the React package `composer.speech` (with the recognizer, or the browser's
  with `browser`, or `false`), `composer.voiceMessage` and `readAloud`; `use-app-agent` the
  transcription model (`media.transcriptionModel`, sharing `MAX_IMAGES_PER_RUN` media calls).
- `src/capabilities/` — the capability registry and its policy (see Principles): `registry.ts`
  (types, `computeRegistry`, `of` / `defaultOf` / `find`, `backendId` / `deviceBackendId`),
  `store.ts`, `use-publish.ts` (App's one publisher; `selectedOf`), `ledger.ts` (what the person
  wrote and really picked in a run), `policy.ts` (`decideUse`, `quoteIsTheirs`, `personPicked`,
  `backendLine`, `SETTINGS_PLACE`), `route.ts` (`routeOf`, `routeChatVoice`, `sttRunOf`,
  `speechRunOf`, `semanticFromRegistry`), `use-route.ts` (`useRoutedVoice`), `now.ts`
  (`voiceAndSearchNow`).
- `src/models/image.ts` — the image role: `pickImageModel` (pure, from the listing:
  `ProviderDef.image.rank`, the person's choice on top), `resolveImageProvider`, `readsImages`.
  A provider makes images only where its AI SDK package has an image model (`ProviderDef.image`:
  Google - the Gemini image models -, OpenAI, OpenRouter, each of the person's servers with a listed image
  model (`onlyListed`); not Anthropic). `watchImageModel` (`models/watch.ts`): a refusal is reported with a marker and
  rethrown - one request, no retry, no other model. Reference pictures (the person's photo with
  `generate_image`'s `images`): `ProviderDef.image.references(model)` - from the providers' docs,
  dated in each module (every Gemini image model; GPT Image, not DALL·E; on OpenRouter what the
  listing says reads images) - and `imagesTakeReferences`; the agent says it to the core
  (`media.imageInputs`: the SDK's own `supportsFileInputs` is "unknown" for a released Gemini id),
  the instruction adds `referenceRule` (pass the attached photo by its path, never describe a
  face; or: this model takes none - say so), Settings → Images says what leaves
  (`img.references` / `img.noReferences`). What a picture costs is said by WHO makes it
  (`models/maker.ts`' `MediaMaker`, `ui/settings/media-wording.ts`): a cloud provider - "paid for with
  your key" (`img.lead`, `img.picturesNote`); one of the person's servers (`local:<id>`) - it runs
  there, no key billed (`img.leadServer`, `img.picturesNoteServer`); this device - free, offline once
  downloaded (`img.leadDevice`, `img.picturesNoteDevice`); off - every way named (`img.leadOff`).
  The same for the assistant (`pictureRule`'s `maker`) and for read aloud by a server's voice
  (`voice.readSendsServer`). Never "your key" for a server or the device: `tests/media-wording.test.ts`,
  `e2e/images-wording.spec.ts` (`IMGW_RENDERS=<dir>`). The photo's path reaches the model because the React
  composer names saved attachments in the goal ("(also saved as /attachments/…)"). Reading the
  photo is part of the `generate_image` call: no card of its own (it goes only to the image
  provider the person chose; the call still only adds a file). `e2e/references.spec.ts`. A
  picture over what the provider takes (a Files-panel photo is kept as the original, often
  8000 px) goes as a smaller copy: `media.fitReference` = `FIT_REFERENCE` (`use-app-agent.ts`:
  the core's `fitReferenceInWorker` on `src/fit-reference.worker.ts`, its `./fit-reference-worker`
  entry - a worker of its own, precached with the shell, ~2.5 KB), so the page never waits on
  the encode; the workspace file stays the original; nothing new asks (still `generate_image`).
  The picture made goes back to the chat model once (the core's `media.viewGenerated`, on by
  default - the app does not set it): Gemini, Claude and OpenAI's Responses API see it in the next
  request, inline in generate_image's result; Qwen / Kimi / OpenRouter (OpenAI-compatible or Chat
  Completions adapters) get the path alone. `e2e/pictures.spec.ts` reads the Gemini request.
  `e2e/fit-reference.spec.ts`: a 6000 x 4000 photo and a 5000 x 3000 screenshot drawn in the
  page, uploaded through the Files panel - the request's pictures within 4096 px / 8 MiB, the
  files unchanged, no long task while the workers ran -, a portrait photo with EXIF orientation,
  and a 30000 x 30000 PNG header refused with no worker started.
- `src/models/rank.ts` — Auto across providers: `RANK_DATA` (dated; a quality class and a cost
  class per family key - every family a provider picks from needs one, `tests/roles.test.ts`;
  `minWindow`; resellers), `rankAcross` (per role: a window that fits, then Smart quality /
  Balanced value / Fast cost, a vendor's own API before a reseller, images, the start screen's
  order), `acrossPicks` (each provider's own pick for a role competes; three distinct models when
  there are three), `RolePicks` (a role's model WITH its provider; `distinct` by provider and id),
  `providerPicks`. `src/models/roles.ts` — `resolveRoles` (Auto - the chat provider's three, or
  across - with the person's `{ provider, id }` per role on top; a choice whose provider is not
  connected or whose model left the listing is a `RoleFallback`: that role runs on Auto and the UI
  says so - Models' card, Settings → Models; the choice is kept), `legacyRoleModels` (before
  settings version 4: ids of the chat provider's `models-db` record), `acrossOn` (default on only
  with more than one provider), `singleRolePicks`, `runFacts` (the run's window = the smallest of
  the three; `inputs.images` = the AND of their vision), `offeredModels` / `providerRoles` (a
  provider's own models screen: its models only; per role the model it gives and what its list
  shows - this provider's chosen model, Automatic, or `elsewhere` when the role runs on another
  provider's). `tests/roles.test.ts` on the fixtures.
- `src/models/` — `families` (the family tables as one dated `FAMILY_DATA`; `tests/families.test.ts`
  fails when one of a fixture's newest models - every one of the newest version - is in no family:
  update the data, or list it under `reviewedOutside`; Google's Gemini 4 code names are
  `FAMILY_DATA.google.named`, by EXACT id - never a pattern - with the tier Google's own pages give
  each (read 2026-11-30, sources in the comment: Carbon Smart, Argon Smart after it, Neon Balanced,
  Hydrogen Fast), version 4; Google's tiers order their families by version, then `priority`
  (`tiers.ts`), so Gemini 4 is before every 3.x of its tier; their prices are `RANK_DATA`'s, at the
  price in force from 2026-12-01 - the classes hold no date; Qwen's listing has ids only, so whether a model calls tools, its window and
  whether it reads images are `qwenFacts`, from the docs; models a vendor is retiring - Kimi K2,
  DeepSeek's legacy names - are `retired`: never offered), `classify` (through the registry), `tiers` (`pickTiers`,
  `runWindow`, staleness: 7 days), `store` (the ONE owner of listings, the pre-v4 per-provider
  choices and refresh; `useListings` for every connected provider at once;
  `useModels` via `useSyncExternalStore` - Settings' re-check is the picks everywhere), `watch`
  (every built model is wrapped: "unavailable" → `ModelUnavailableError`, any other provider error
  → the same `APICallError` with the marker in place of the provider's text, retryability kept).
- `src/models/fitness.ts` — the CHAT lists (the composer's menu, the roles in Settings → Models,
  Auto's pool through `eligibleModels`) offer only models that can run the agent: `unfitReason` -
  `not-chat` (the listing's own flags - image, speech, embedding, `listedNonChat` from a server's
  `type` / output modalities -, the provider's `isChat`, `NON_CHAT_ID`: ids naming a task that never
  chats), `no-tools` (`listedNoTools`: a server's `supported_parameters` without `tools`; a cloud
  listing's own flag), `too-small` (`parameterSizeOf`: a size the id names, under `AGENT_FLOOR_B` =
  3 - the Node agent's live-model test, the measured floor). Nothing is hidden on a guess; "Chat on
  this device" is not filtered. "Show all models" (a row of the menu, a switch on both models
  screens) lists the hidden ones a person may still choose (`choosable`: too small, or no tools by
  the listing) with why (`UNFIT_TEXT`, `models.why*`); a model chosen stays, with its reason
  (`chatList`'s `keep`, `roles.ts`' `find` over `choosableModels`) - never swapped. A provider of
  hidden models only still chats (`pickTiers` falls back to them). Not-chat models stay in their own
  lists. A server lists up to `MAX_LOCAL_MODELS` (5,000: a gateway lists thousands).
  `tests/fitness.test.ts` (a gateway-shaped listing, OpenRouter's fixture; mutation checks),
  `e2e/model-lists.spec.ts` (`MODEL_LISTS_RENDERS=<dir>`).
- `src/models/model-search.ts` + `ui/ModelPicker.tsx` — the model picker, for a catalogue of
  thousands (a gateway's): "Search all models…" opens it from the composer's menu (its first row,
  past `PICKER_FROM` models) and beside each role's select in Settings → Models (both screens). A
  search (`queryWords` / `findIn`: case and separators - space, dash, underscore, dot, colon,
  slash, `@` - ignored; every word in the name, the id or the provider's name; the match marked),
  groups by the vendor the id names (`groupOf`: `anthropic/…`, `workers-ai/…`, else the provider),
  pinned and recent first (`settings.pinnedModels` / `recentModels`, added without a version,
  `PINNED_MAX` / `RECENT_MAX`; `usePickerLists`), the group's heading kept on top
  (`headingAt`), WINDOWED (44 px rows, `PICKER_ROW`, only those on screen and `OVERSCAN` drawn), arrows
  / Page keys / Enter / Escape, a full-height sheet under 600 px, the search focused on a fine
  pointer only. Each row: the name, the provider, a KNOWN window, tools / vision, and under "Show
  all models" why it is hidden. No dependency. `tests/model-search.test.ts` (3,500 models; a
  mutation check on the folding), `e2e/model-picker.spec.ts` (a generated 3,500-model listing:
  search, groups, pin, keyboard, touch, windowing, 320 px; `MODEL_PICKER_RENDERS=<dir>`).
- `ui/CapabilityPicker.tsx` + `models/device-choice.ts` — ONE picker per capability (the owner's
  call of 2026-12-08, after "two controls" in Settings → Images): Images (`image-*`), speech to text
  (`stt-*`), read aloud (`tts-*`), search by meaning (`semantic-*`) - and the Decisions role reuses
  it. The provider field lists off / the connected providers / the person's servers and "On this
  device" AS A PROVIDER; the chosen provider's model field is attached right under it (a cloud
  one's through `providerModel`, the device's drawn by the picker), never a section further down.
  Each device model shows its state (`rowStateOf`: Downloaded, Download · size, Downloading n %,
  Needs download for the CHOSEN one gone, Not available on this device with why - `pick.why.*`,
  from `deviceFit`'s WebGPU / `shader-f16` / memory rules, greyed and `disabled`). The rule
  (`pickAction` / `settlePending`, `tests/device-choice.test.ts` with mutation checks): only a
  downloaded model is selected at once; one that is not opens the EXISTING consent at the picker
  (`DeviceModel` `ask` → the React package's `<DeviceModels consentFor>`; its confirm stays the one
  caller of the download), becomes the selection only when whole, and Cancel / "Keep the current
  choice" keep the selection there was; switching the provider to "On this device" picks a model
  only if one is here. "Manage downloads" (`<cap>-manage`) is the models on the device with sizes,
  the total and Delete - not a second picker. The words under it follow the provider SHOWN
  (`note`). `renderAdvanced` is the per-row "Advanced" slot (the fine settings). Rows are the
  capability registry's device `Backend`s (`of(useCapabilities(), cap)`, `ui/settings/device-source.tsx`)
  with what only the page knows (a state not read yet, a download's progress: `rowStateOf`'s
  `page`); the registry's reasons are said in the UI's words (`unavailableOf`).
  The stored settings are unchanged (engine + device model per capability); `deviceChoiceOf` /
  `deviceChoicePatch` are the one view / writer of them, so a backup, another tab and an older copy
  read them as before. "Chat on this device" in the chat roles is not on it yet (its rows come with
  the registry's device chat backends). `e2e/pickers.spec.ts` (stand-in bytes, each capability:
  the states, the consent at the picker, Cancel, the progress, selected, deleted → Needs download;
  390 / 320 px; `PICKERS_RENDERS=<dir>`).
- `src/models/quick.ts` — the composer's model menu: Auto (the roles), Auto across providers (with
  more than one provider), or ONE model of any provider in all three roles (`effectivePicks`:
  `distinct` 1, so no executor tiers and no escalation; a model that left the listing falls back
  to Auto), `quickModels` (one provider's rows: its models in the roles, then the rest newest
  first - by the listing's `created`, else `byRelease`: the family table's version, a family
  before an alias or variant (`gemini-flash-latest`), a release before a preview, then the tier -
  Gemini's listing has no dates and names its oldest first, which put 2.5 Flash, 2.5 Pro and Flash
  Latest in Google's section; never for the person's own models, whose "version" is a size;
  `QUICK_LIMIT` with one provider, `QUICK_LIMIT_EACH` per provider with several),
  `menuRows` (the order: Auto, across, each provider in its section, "All models…"), `QUICK` /
  `parseQuickId` (`model:<provider>|<id>`). The choice is `settings.chatModel` (`{ provider, id }`
  since version 4) and `settings.autoAcross`, global to chats. The sections and the arrow keys
  are the React package's (`ComposerModelOption.section`); `ui/ChatScreen.tsx` names the roles'
  providers in the Auto rows (`rolesLine`), and gives the chip a `shortLabel` (the model without
  its provider, "Auto", or `chat.autoAcrossShort` - "Auto · all" - for Auto across providers)
  that the React package shows only when the full label would be cut. Under 430 px the chat's header names the app by its first word alone ("Agent",
  not "Agent App") and under 360 px it drops the conversation's total (`app.css`), so the
  app's name stays whole (`e2e/quick-model.spec.ts`, 430 to 320 px). The chat provider (`roles.chat`, what plain Auto picks
  from) is switched in Settings → Providers, no longer in the menu.
- `src/state/` — `vault` (the core's `IndexedDBVault` + `VaultCredentialStore`, from its
  `./secrets` entry: connected providers by their refs, nothing decrypted; a credential is
  decrypted at use and never held in React state - an e2e test walks the fiber tree for the key;
  a key stored or removed posts the core's `credentials` notice, through `VaultCredentialStore`),
  `credentials` (refs `app:<provider>`, fields as JSON), `other-tabs` (another tab's "Delete
  everything" or restore: `freeze` - no write of the app's own, the run stopped - the reason in
  this tab's `sessionStorage`, a reload; `takeReplacedNote` for the new page), `settings`
  (versioned `v`, `migrateSettings` - version 4: `chatModel` `{ provider, id }` (v3's chat
  provider's one id), `roleModels` (absent: the v3 choices, read from the chat provider's
  `models-db` record), `autoAcross`; a backup's settings go through it too; `roles` per capability - `chat`, `image`, `search`,
  `transcription`, `speech`, `embeddings` now, `decision` for a later phase; `updateSettings` - a
  patch over the settings AS STORED -, `followSettings`, `approvalModeToSave`), `models-db`
  (writes resolve when committed and post `models`; `onversionchange` closes and starts the page
  again), `use-connections` (ids + a version per provider; `navigator.storage.persist()` after
  the first key; the listing is stored BEFORE the key, so another tab finds it), `wipe` ("Delete
  everything on this device"; its confirmation is a dialog that offers "Back up first"; frozen
  from its first step, the other tabs told last).
- `src/agent/` — `consent` (the tools that run without a card: see Principles), `instructions` (the system instruction: run-stable, answers in the user's
  language, when to compute with `run_js` / `run_sql`; one fixed sentence about the web -
  `NO_WEB_LINE`, or with search on `WEB_SEARCH_LINE`: when to search, cite results as Markdown
  links, the results are leads; `describeContext` carries the date;
  `systemInstruction(pictures, imageModel)` adds ONE fixed sentence per `settings.pictures` -
  `ask`: ask once per chat with `ask_user` "Generate an image" (the image model named, its quota) /
  "Draw it as SVG", remembered for the chat; `generate` / `draw`: never ask - and none without an
  image model, so the instruction changes only with the setting or the model, never per run),
  `use-app-agent` (the core config: model = medium, planner + synthesizer = smart,
  `executorTiers` light = cheap / strong = smart with escalation, compaction at the smallest
  window, sandbox, SQL tools, skills, memory (notes and `learning`); every role's model of its own provider, built by
  `build.ts` (`buildModels`: each with its provider's credential, decrypted once for the build;
  `buildKey`: keyed on every credential's version, never a secret); `askUser: true` - the core's
  `ask_user`, answered by `useAgent`, the React package's question card in the chat, labels
  `awr.question*`), `helpers` (with more than one provider: `ask_model`, the core's
  `createSubagentTool` with a profile per model - `deep`, `fast`, one per provider by
  `PROVIDER_HANDLE`; `helperConfig`: no tools of its own, no sandbox / media / skills / memory /
  subagents / askUser - its gate is `autopilot` ONLY because every tool it has is the run's, given
  as host tools and asked at the RUN's gate; `HELPER_LIMITS`; `limitPerRun`: at most `perRun`
  delegations per run, by the run's id - a privilege boundary: every guard has a test in
  `tests/helpers.test.ts` and a mutation check; a helper's model shown in its row by
  `ChatScreen`'s `renderSubagent`; DYNAMIC helpers - the core's `subagents.dynamic`,
  `spawn_subagent`, the model starts them in any chat, one provider too: `dynamicSubagents`
  with `DYNAMIC_HELPER_LIMITS` (maxDepth 1, maxChildren 4, maxConcurrent 2, `defaultTools`
  'read-only', the rest the core's defaults), spread into `use-app-agent`'s config only with
  `settings.subagents` (Settings → Models "Helper agents", no version: absent = on) and a window
  above `COMPACT_WINDOW`; never in `helperConfig`; `spawn_subagent` NOT in `CONSENT_RULES` (the
  core routes a helper's calls through the run's gate); `limitPerRun` refuses `ask_model` from
  inside one (`NO_HELPER_IN_HELPER`: its run id would count afresh). Their rows are the React
  package's default (`renderSubagent` falls back: no profile). `tests/dynamic-subagents.test.ts`
  (+ mutation checks), `e2e/dynamic-subagents.spec.ts`), `use-unavailable` (the models a run could not use - not
  available, no balance, the key refused (`models/watch.ts` `onRefused`) - per provider, model and
  role (or helper profile), said in the chat with a button to Models; and the web searches that
  did not run, each provider, model and reason once, with a button to Settings → Web search;
  nothing stored, replaced or retried), `search` (web search: see Principles).
  `settings.pictures` (Settings → Images, "When I ask for a picture": Ask me / Always generate /
  Always draw, shown only with an image model) has no version of its own: a record without it
  reads as `ask`. `e2e/pictures.spec.ts`: the two buttons, Generate → `generate_image`, Draw →
  an SVG in `/media` (through the `fs_write` card), the setting, phones.
- `src/agent/runs.ts` — WHAT BELONGS TO ONE RUN. One agent may run several chats at once, so
  nothing of a run is kept in one place for all runs, and nothing asks "the chat on screen".
  `appRuns` (fed by `useAgent`'s `onRunEvent` / `onRunEnd`) keeps a record per run id: the policy's
  ledger (`ledgerOf`: by the call's run id, a helper's mapped to its run; no run - an empty one),
  the chat (`sessionOf`) and its own failures (`report(failure, runId)`). EVERY report names the
  run of the failed call - never guess it (an error's text, the runs going): a model call's by
  `modelRunContextOf(params)?.rootRunId` (`models/watch.ts`; the image model's from its
  `doGenerate` options, a search's from the engine's options or the Google request's `init` -
  `agent/search.ts`), a tool's by `toolRunContextOf`. A call of no run (a summary the app writes
  outside runs) is nobody's. A wrapper that caches something for every run (`withSuccessor`'s
  lookup) still tells each caller's run (`none`). `end` hands the run's notes to
  `use-unavailable` (written under `<chat>|<run id>`, shown under that run's answer) and names the
  run ids whose SQL databases close (`closeDatabasesOf`); a listener that throws stops neither.
  The hook goes through `ownRuns`: what a controller ran and has not ended is dropped when its
  view goes (a tool that ignores the signal never ends its run, and `idle()` must not wait for it).
  A tool that needs "this chat" reads `toolRunContextOf(options).sessionId`. An MCP server's
  question carries the run's chat (`routedQuestions`, the one handler of every connection).
  Guards: `tests/run-failures.test.ts` (the real core, two interleaved runs; mutation checks in
  the PR); two interleaved runs in `tests/image-tool.test.ts`, `capability-routing`,
  `voice-clone`, `knowledge`, `sql-load`, `unavailable` and `mcp`.
  A BACKGROUND TASK of a conversation by voice is such a run too: `taskRuns` (`use-app-agent`) feeds
  it `observe` / `end` with the chat it was started from and `said`, what the person said for THAT
  task (the library's `VoiceTaskRun.said`). With `said` given the ledger holds those words and
  nothing of the goal or the messages, which quote the other tasks and pages: a security boundary
  (`tests/image-tool.test.ts`, `capability-routing`, "in a background task"). Its run has a session
  of its own, so a tool that needs "this chat" reads `appRuns.chatOf(options)`, never
  `toolRunContextOf(options).sessionId`.
- `src/state/voice-tasks.ts` — the BOARD of those tasks, one per chat controller, above the
  conversation: tasks go on after it, after another chat is opened, and into the next one. At most
  3 at once (1 with a chat model on the device), one token budget (`voiceChatTaskTokens`, set anew
  on the board as it changes: `setVoiceTaskBudget`); made anew only for another kind of model, when
  no task goes. While one goes `voiceTasksGo()` holds a page update (`onRunning`), closing
  asks first, and a store that freezes stops them. They are work of the page (`registerWork` in
  `state/work.ts`): what ends the answers (a key or an MCP server removed, a server switched off, a
  restore, everything deleted) asks first, stops them, saves what became of each, and none starts
  meanwhile. `chrome` has no conversation, so no tasks.
- `src/agent/fit-history.ts` + `use-fit-history.ts` — a chat moved to a model whose window cannot
  hold it (the menu, Settings → Models, Auto): at the switch and, at the latest, before the next
  run (`ChatRoute`'s `run` awaits `prepare`), the conversation is summarised to fit
  (`historyFits`: the core's `thresholdRatio` of the NEW window minus the fixed prompt -
  `overheadTokens`) on a model that can read it (`pickSummariser`: the model the chat ran on, else
  the connected model with the largest window; never one no larger than the target), with the
  core's `compressHistory`, as a VIEW (`FittingStore` around the core's `IndexedDBStore`: `load`
  gives the summary and what came after; `append` goes to the whole transcript, so a larger window
  reads everything again). Only a KNOWN window (`knownWindow`: `windowAssumed` - a server listing
  no window and a form left empty - is never one). The chat says it (`FitLine`: `chat.fitDone` /
  `chat.fitTooLong` / `chat.fitNone`), and the menu marks a model "too small for this chat"
  (`chat.tooSmall`) and one without native tool calls (`chat.noToolCalls`). The view lives as long
  as the page (a reload summarises again before the next run). `tests/run-errors.test.ts` +
  mutation checks; `e2e/run-errors.spec.ts` (`RUN_ERRORS_RENDERS=<dir>` writes the renders).
- `src/agent/tuning.ts` — FINE SETTINGS (advanced; absent = Auto = today's config, `tuneConfig`
  hands back the very object - `tests/tuning.test.ts` pins it): per model `settings.modelTuning`
  (`provider|id` → window, thinking, output cap, tool way; `tuneModel` / `tunedListings` in
  `App.tsx` - a cloud model never above its listed window; `modelOverridesOf` is the pure reader the
  capability registry takes) and for the agent `settings.agentPrefs` (compaction on / off, threshold
  %, summariser - the cores' `compaction.model` -, loop limits, `limits.maxTotalTokens`, helpers per
  answer); both added without a version, bounds in `BOUNDS` (`checkNumber` refuses in words), a cap
  above the run's window or a budget under the cap clamped and said (`TuningNote`). UI:
  `ui/ModelTuneScreen.tsx` (`nav.ts`' `tune` screen, lazy; from the picker's row ⋯, a role's card,
  a run error naming the window / the cap - `ChatScreen`'s `TUNE_FOR`, the field focused) and
  `ui/settings/AgentAdvanced.tsx` (Settings → Models → Advanced, collapsed, lazy). A server's
  "Context window" of its form moved there (`state/vault.ts`' `moveServerWindow`; a backup with it
  still reads - `LOCAL_WINDOW_FIELD`). Under an answer `run-window` says the run's window and
  whether it compacted. `e2e/fine-settings.spec.ts` (`FINE_RENDERS=<dir>`).
- `src/agent/thinking-levels.ts` — THE CHAT'S THINKING LEVEL (the composer's thinking chip, the
  ui package's `ThinkingChoice`), and the ONE rule of which levels are offered, for the chip and the
  fine settings alike: `chatThinkingLevels(picks)` - nothing when no role `canThink` (no chip at
  all); else auto, off, low, medium, high, plus xhigh / max where ANY role's model takes them
  (`modelLevelsAbove` → `ProviderDef.thinkingAbove(modelId)`: Anthropic and OpenAI both, Google
  xhigh only on the ids `GOOGLE_XHIGH` matches - held to the SDK's `googleModelCapabilities` by the
  test -, every other provider and the person's servers none). `chatThinkingOf` falls a stored level
  the run's models do not offer back to 'auto' for the run (`fellBack`: the chip's Default row says
  `chat.thinkingFallback`); the stored value is kept and an unsupported level is never sent. The
  value is GLOBAL, `settings.thinking` (added without a version; absent = 'auto'; `parseChatThinking`
  in `tuning.ts` reads it - not this module, which would pull the provider registry into the first
  script; the backup's `SettingsSchema` takes it). 'auto' is exactly the config before (the same
  object, no reasoning option). Another level goes to `useAgent` as `controllerThinking(level)` (the
  controller's per-run `thinking`, `thinkingLevels: [level]`), and `tuneConfig({ chatThinking:
  true })` sets no `stageThinking`, so it overrides every role; a fine xhigh / max the model does not
  take is sent as high (`levelsAbove`). Guards: `tests/thinking-levels.test.ts` (a real core with a
  mock model reading `options.reasoning`; mutation checks in the PR), `e2e/thinking.spec.ts`
  (Default sends no `thinkingConfig`, High on every call, the fallback), `e2e/quick-model.spec.ts`
  (the chip with a level, 1280 to 320 px). The thinking rows come first in the model menu; specs
  read the chip and the model rows through `chipLabel` / `modelRows` / `THINKING_ROW` (`e2e/providers.ts`).
- `src/tools/sql/` — `run_sql` / `sql_tables`: `guard` (text checks, a first line: ATTACH /
  DETACH, `load_extension`, the size-cap PRAGMAs however quoted, `VACUUM INTO`, length), `engine`
  (the bounds that hold: `max_page_count`, temp storage in memory, `SQLITE_LIMIT_LENGTH`,
  `SQLITE_LIMIT_ATTACHED` = 0, the authorizer - no pragma writes outside `PRAGMAS_WITH_ARGUMENT`,
  no temp objects, no ATTACH, no `load_extension` - and `sqliteModuleOptions`: the WebAssembly
  memory's maximum bounds everything SQLite allocates, as this build has no heap-limit API),
  `cap` (rows bounded as they arrive: cells cut, a byte budget), `limits`, `client`, `sql.worker`,
  `tools`, and `load` (`sql_load_file`: a workspace CSV / TSV / JSON / JSON Lines file as a table -
  the header becomes checked column names, cells are bound parameters, rows / columns / characters
  bounded, all or nothing). Security boundary: every guard has a test in `tests/sql.test.ts` /
  `tests/sql-load.test.ts` and a mutation check.
- `src/skills/` — built-in skills (`run-js/SKILL.md`, `sql/SKILL.md`, `files/SKILL.md`), and the
  person's own: `import` (a `.md`, a `.zip` or Anthropic's `.skill` into drafts: frontmatter by
  the core's parser, then `checkSkill` - name, description, sizes; everything of a skill is TEXT,
  a nested archive or a binary file is left out and counted; two skills of one archive under one
  name are refused), `store` (`SkillsStore`: the core's `VirtualFileSystem` on `STORAGE.skills`,
  `/<name>/SKILL.md` + files; a built-in's name is refused, a taken name needs `replace`; other
  tabs' changes through `onOtherTabChange('skills')`), `activeSkills` (what the agent gets: both
  kinds minus `settings.skillsOff`). NOTHING of a skill is executed by the app: say so wherever
  a skill is shown. Guards: `tests/skills.test.ts`, each with a mutation check. The core's
  `learning` (the assistant's own lessons) is on with memory, in a database of its own - see
  Principles, "Memory".
- `src/files/unzip.ts` — the ZIP reader of our own (central directory +
  `DecompressionStream('deflate-raw')`; `unzipEach` hands the files over one at a time, `readZip`
  collects them). A security boundary: every refusal (names, links,
  encrypted, method, duplicates, caps counted while inflating, the ratio, overlapping entries,
  size / CRC mismatch) has a test in `tests/unzip.test.ts` and a mutation check; nothing in an
  archive is opened as an archive.
- `src/backup/` — backup and restore (Settings → App and data, and the start screen of an empty
  copy: on iOS each Home Screen copy has storage of its own - `bk.ios` says so there and in the
  install hint). A security boundary: the file is somebody else's bytes. `format` (ONE ZIP by
  `files/zip.ts`: `manifest.json` - format, version, created, the build, counts, a random id -,
  `chats/<n>.json` one chat record each, `settings.json` as stored, `models.json` the choices
  only, `skills.json` the person's own, `mcp.json` the records, `memory.json` the notes
  (version 2 on; data, NOT under the passphrase - the chats they came from are in the clear, a
  backup without a passphrase must bring the memory back, and no credential is ever in it;
  `checkFacts`: each through `checkFact` exactly as kept; restored merged - a note there already
  kept, full notes leave the rest out, counted), `lessons.json` the lessons (version 3 on - a new
  entry is a new version; the same reasons; `checkLessons`: each exactly as `checkLesson` keeps
  it, a name once, at most the cap; restored merged - a lesson of a name kept here stays as it is
  here, a full notebook leaves the rest out, counted), `files.json` + `files/<n>`: the
  workspace's files under NUMBERS, never their names; `keys.enc.json` ONLY with a passphrase; the
  zod schemas; `BACKUP_UNZIP_LIMITS`: what the writer can make - `ZIP_LIMITS` - and no more),
  `keys` (PBKDF2-SHA256, 600 000 rounds, 16-byte salt → AES-GCM 256, 12-byte IV, additional data
  bound to the manifest's id; WebCrypto only; a file's rounds are taken only up to
  `maxIterations`; `PASSPHRASE_MIN` 12; `passphraseStrength`), `write` (`makeBackup`: files
  refused before a byte is read when over `ZIP_LIMITS`; `source.keys()` is called only with a
  passphrase; `packFor` STORES an entry that would pack tighter than the reader's ratio guard
  takes), `read` (`openBackup`: the size before reading, the manifest FIRST - a newer version
  refused in words even when it has entries this version does not know -, then every entry a
  backup's, counts that match, then each part checked WHOLE:
  `ChatSchema`, `migrateSettings`, `checkSkill` + the core's parser + no built-in name + paths
  inside the folder, `parseRecords` + `checkServerUrl` + `serverNameOf`, `workspacePath`
  exactly; every file unpacked once and checked; `checkKeys` after decryption), `restore`
  (`restoreBackup` into a `RestoreTarget`: chats merged by id - the later `updatedAt` stays, the
  memory rebuilt from the transcript - its answers without the core's `[done: …]` record of what
  each turn did, so the turns after a restore start from what was said -, files `place`d, skills
  replaced only when asked, a server already listed (its URL) kept, a connected provider's key
  kept; all or nothing per part, a failed write undone), `app-io` (the app's stores as source and target: credentials through
  `saveCredential`, header values to the vault by `mcpHeadersRef` - never Web Storage, React
  state or a log; `last-backup` in `localStorage`, a time only), `flutter` (a backup of the
  FLUTTER app, `agent.dudko.dev/flutter-demo-backup` v1: `openBackup` branches on its manifest's
  format; `checkFlutterManifest` as the Flutter app checks it (exactly its fields, at most one
  model choice) and the counts against the entries both ways; each part MAPPED to this app's shape -
  the reverse of `apps/app-flutter/lib/backup/web.dart`'s mapping, keep the two symmetric - then
  checked by the same `check*` as this app's own (`flutterChat`, `flutterSettings` with the model
  choice - its kinds checked first, "Your server" only at a `checkLocalUrl` address -,
  `flutterModels`, `flutterSkills`, `flutterMcp` - a rule only `<server>__<tool>` of that server);
  its keys open with `decryptKeys(…, FLUTTER_BACKUP_FORMAT)` (the format is in the additional data:
  `keysFormatOf`) and `checkFlutterKeys` holds each key to the address the Flutter app bound it to,
  then `checkKeys`; what does not come back is counted in `OpenedBackup.flutter` and said in the
  preview (`bk.fl.*`). Fixtures: `tests/fixtures/flutter-backup/`, written by the Flutter app's own
  writer (`apps/app-flutter/test/flutter_backup_fixtures_test.dart`, `FLUTTER_BACKUP_FIXTURES=write`;
  it fails while they are stale); guards in `tests/backup-flutter.test.ts`). OAuth sign-ins are NOT backed up
  (a refresh token of a third party in a travelling file; signing in again is one click). UI:
  `ui/settings/BackupSection.tsx` (lazy, precached; the passphrase fields are uncontrolled and
  read at submit; the opened backup is a ref, not state; after a restore the app reloads, and
  the other tabs start again on the `restored` notice) and
  `ui/Dialog.tsx` (`<dialog>`; also "Delete everything", which offers "Back up first"). Guards:
  `tests/backup.test.ts`, `tests/backup-keys.test.ts`, `tests/backup-sources.test.ts` (each with a
  mutation check) and `e2e/backup.spec.ts` (two copies: back up, delete everything, restore; the
  key and the header at rest and in React; a wrong passphrase writes nothing).
- `src/mcp/` — the person's MCP servers. `servers` (pure: `checkServerUrl` - https, or http on
  loopback only; no userinfo -, names that can start a tool name and never hold `__`, header
  names / values, `parseRecords`: the stored list is checked AGAIN when read; `MCP_LIMITS.
  maxToolPermissions` 1,024 a server - also the backup's `McpSchema` refine -, with the stored
  list's measured worst case beside it), `records` (the list in `localStorage`: no secret in it;
  `writeRecords` writes it whole or not at all and answers whether it was stored - false when
  frozen or when `setItem` throws, `QuotaExceededError` included), `oauth-return` (the only MCP code in the first
  script: an OAuth answer is taken out of the address before anything else runs, and only for a
  sign-in the app started minutes ago), `fetch` (`createServerFetch`: every request of a
  connection - to that server's origin, with OAuth also its authorization server over https;
  redirects refused; `connectProblem`: a failure as a catalog sentence, never "Failed to
  fetch"), `manager` (the ONE module that imports the core's `./mcp`: a singleton owning the
  list, one connection per server, header values written to and read from the vault only, OAuth
  through the core's `BrowserOAuthProvider` on `VaultOAuthStorage`; ONE name to a server,
  `servers.ts`' `MCP_CLIENT_NAME` ("Agent (agent.dudko.dev)": `initialize`'s clientInfo, a dynamic
  registration's client_name, `public/oauth/client.json`'s - `tests/mcp.test.ts` holds the three
  equal; the agent config's `clientName` `agent.dudko.dev/app` is an id - its OpenAI-compatible
  provider's name and prompt-cache key - not this); `sync`: the list as stored,
  read again on another tab's change and before every change of this tab's - a server that left
  it is closed here, its secrets left alone; an `oauth` notice connects a server that waits for
  a sign-in; `refresh`: "Refresh tools" on a connected server - the core's `refreshServer` over
  the SAME connection (no handshake, no sign-in, a waiting question stays; a running chat's tools
  keep working), a server that cannot be listed again is connected from scratch (its tools gone
  for a moment - `mcp.refreshHint`, a hint line on the card, says both); "Connect again" is only
  for a server that is not connected), `permissions` (pure: the person's per-tool choices -
  `record.toolPermissions`, by the tool's OWN name, filed under the record's id - turned into the
  agent's rules: `mcpToolRules` gives exact `server__tool` keys of the server's own live listing
  only - never a glob, a key outside its prefix or a reserved name (`CONSENT_RULES`); a key
  several listed tools claim (the core gives each tool a key of its own - an app-only one is
  `…_2` beside a mounted namesake -, so only a list written by hand gets there) takes the
  STRICTEST of their choices (`strictestOf`: deny > ask > "By mode" > allow; allow only when every
  claimant chose it), never none; "Block" (`deny`) leaves a mounted tool out of
  `McpSnapshot.tools` (`withoutBlocked`: the model is not offered it) and `guardAppCalls` takes
  it out of the apps router BY ITS OWN NAME (`blockedForApps`, before any key check: an app
  neither sees nor calls it, whatever agent the chat holds); `outcomes` - what each listed tool
  GETS (the rule its key has, `appBlocked`, `shared`), which the manager hands the row
  (`McpToolView`) - and `toolEffects` turns into what the row says happens now, never from the
  stored choice alone - the core's order, an app's the same (Auto asks nothing, apps included -
  the owner's decision of 2026-11-30, #179; a rule's 'ask' / 'deny' still wins), checked against
  the core's `decideToolPermission` and a REAL agent's `approveAppToolCall`, mode by mode;
  `pruneToolPermissions` - a tool a listing no longer has loses its "Always allow" (a new tool of
  that name never inherits one) and KEEPS its "Always ask" / "Block" (no rule while it is absent;
  they hold when it comes back - a server cannot shed a Block by leaving the tool out once; the
  fail-safe call of 2026-11-30), shown on the card as kept (`McpServerView.unlisted`) with "Forget
  them" (`forgetUnlisted`); `sameConnection` - a change of permissions only, here or in another tab,
  rebuilds the agent (`version`) and never reconnects. "Always ask" asks every time, apps
  included, BY THE CORE: its gate decides a rule ('deny', then 'ask') and 'read-only' before any
  remembered "Always allow" - the model's and an app's page-long one alike - and the request a rule
  asked carries `rule`, on which the React package's card offers no "Always allow" (nothing of the
  app's own: no grant set, no card wrapper). `setToolPermission` refuses, with the reason the row
  shows, a tool the server does not list now and a choice the list could not keep
  (`toolPermissionProblem`: the very checks `parseToolPermissions` applies on every read - the
  name, the cap). A write the browser refuses changes NOTHING: the manager takes a list only once
  it is stored (`commit`), so a tool's, a group's or "Forget them"'s change is refused in words
  (`mcp.err.notSaved`) with the stored list and this tab's as before - never a change that holds in
  this tab until the next `sync` drops it without a word; a new server likewise (`add`: its header
  values taken back out of the vault), a restore's MCP part fails whole (`restore.ts`). The
  switches (on, skills, apps) and Remove keep their old way (the tab's list as changed; the next
  read of the list puts the stored one back). GROUPS on the card (the owner's request of 2026-11-30): `toolGroup` puts each
  listed tool in exactly ONE of `TOOL_GROUPS`, the first that fits, the risk first - `app` (not
  `mounted`: the assistant is never offered it; with a server's apps off the core mounts an
  app-only tool, and it is in the group of what it does), `write` (not read-only, with an
  interface too - never `interactive`: a group's "Always allow" must not cover a write unless the
  person chose the write group), `interactive` (read-only with `app`), `read`; a picker per group
  and one for "All tools", with a tool's choices and "Custom" (`pickerValue`: the tools under it
  differ - a disabled option, shown, never chosen; `choiceCounts` for its line, `effectCounts`
  for what happens now). A picker's choice is ONE write, `setToolPermissions(id, Map)`: every
  tool one the server lists now (`mcp.perm.batchNotListed`), every choice one the list can keep
  and the record within the cap AFTER all of it (`toolPermissionsProblem`: `mcp.perm.batchBadName`,
  `mcp.perm.batchFull` with the count) - else refused WHOLE, nothing written; `sync` first, one
  `writeRecords`, `withToolPermissions` (data keys, "By mode" removes). The card leaves a name that
  cannot keep a choice out of the batch (its row says so; the group then stays "Custom").
  "Always allow" over a set warns first with `allowWarningCount` (the tools that may delete data
  it covers; none when each is "Always allow" already). Nothing of a group is stored, so a tool
  listed later starts "By mode" and its group shows "Custom". On the card (`McpSection.tsx`): a
  group over `OPEN_UP_TO` (15) starts closed - the header with its picker is outside the
  `<details>`, so it works closed -, its rows drawn only while open and `ROWS_AT_ONCE` (16) a frame,
  `ToolRow` memoized; over `FILTER_FROM` (20) tools a name filter narrows the ROWS of each group
  and nothing else (`mcp.filterNote` says the pickers set the whole group or server). Measured
  with 300 tools at 390 px on a CPU slowed 4x: no task over ~60 ms opening a group or setting all
  300, except clearing the filter (~100 ms); no `content-visibility` on the rows (it was slower,
  and its remembered width held the card wide at 320 px). Stored, synced and backed up with the record (`parseToolPermissions` on every
  read, `McpSchema` in a backup: absent = none; a restored server brings its choices, and the
  result says how many "Always allow" came back - `bk.res.mcpAllow`; a server already here keeps
  its own). Every tool of a listing - the app-only ones too - comes from the core's
  `ConnectedMcp.listed` (with `destructive` - never for a read-only tool -, `title`, `app`,
  `appCallable`), never from `catalog`, which holds the mounted ones only. Guards:
  `tests/mcp-permissions.test.ts`, `tests/mcp-manager.test.ts` (the manager over a real server:
  by record id, the prune, the refusals, the app router, a group's batch - one write, refused
  whole, followed in another tab without a reconnect) - each with a mutation check -,
  `e2e/mcp-permissions.spec.ts` (also the groups: membership, a group's and "All tools"' choice,
  "Custom", the warning's count, the agent's rules after them, a tool added later, 300 tools and
  the filter; `MCP_RENDERS=<dir>` writes the renders), `e2e/mcp-apps.spec.ts` (an app's Blocked call never reaches the
  server and "Always ask" asks for a read under Auto, no "Always allow" on the card; an app's
  "Always allow", then "Always ask": asked again)),
  `use-mcp` (loads the manager's chunk only when there is a server - one added in
  another tab counts, `useHasServers` - or the MCP settings are open). Elicitation (a server's
  question to the person during a tool call) is ON for every server, FORMS ONLY
  (`MCP_ELICITATION` in `manager.ts`: no `url`, no `subagents` - the app opens no page a server
  names, a helper cannot ask): the manager owns ONE queue (the React package's
  `createElicitationQueue`, from its `./mcp` entry - aliased in `vite.config.ts`), every
  connection hands the core one handler over it (`routedQuestions`, `agent/runs.ts`: the question
  marked with the asking run's chat), the snapshot carries `elicitations` (the server's
  text only) and `answerElicitation` passes an answer straight to the queue - never kept,
  published, logged or saved; `close` cancels that server's waiting questions. `ChatRoute` →
  `ChatScreen` → `AgentChat` `elicitations` / `onElicitationAnswer` (the package's form). MCP
  skills (experimental) are a per-server switch, `record.skills`, OFF by default (absent or
  anything but `true` = off; a backup without it reads as off, `McpSchema`): on, the server is
  connected with `skills: true` and `protocol: 'auto'` (the extension needs 2026-07-28; off, no
  `protocol` is passed - the wire as before); its skills ride on its tools into the agent, and
  each one's text is asked for on the package's skill card (`toolApproval.onRequest`, the core's
  `'once-per-skill'`). No `mcpSkills` / `consent` / `dynamic` setting may let one in unasked, and
  no consent rule names a skill (`tests/consent.test.ts`). MCP Apps are a per-server switch too,
  `record.apps`, OFF by default (the same reading and backup rules): on, the connection is made
  with `apps: true` (the extension declared, `_meta.ui` read); the snapshot then carries `apps`, ONE
  `mcpAppsRouter` for the page's life that hands a frame the live connection of a server whose
  apps are on and nothing else; `ChatScreen` passes it to `AgentChat` `mcpApps` with `appSandbox` =
  `APP_SANDBOX` (`mcp/app-sandbox.ts`: `https://agent-demo-apps.dudko.workers.dev/sandbox/v1`,
  `apps/app-sandbox` - another SITE, workers.dev; named in that file only). A tool an app asks to
  run goes through the core's `approveAppToolCall` (the agent's mode as it is: Auto asks nothing
  for an app either - the owner's decision, 2026-11-30 -, Ask asks before a write;
  `CONSENT_RULES` never match a server's tool; "Always allow" lives as long as the tab - the React
  package's `useAgent`, not the agent, which the app rebuilds on every change - and a reload
  forgets it; it is that app's on that connection of its server, so a server removed and
  another added under the same name - names come from the host's first label - inherits nothing,
  and Read only still refuses a write it was given; `mcp.appsNote` and `awr.mode.autopilotHint`
  say it); a link or a message it offers waits
  for the person; full screen, downloads and `appSampling` are NOT offered (`tests/mcp.test.ts`).
  If the sandbox page does not answer, the package falls back to its opaque frame, whose `srcdoc`
  inherits this app's `script-src 'self'`: the app does not run, and the frame says why - nothing
  is loosened for it. `e2e/mcp-apps.spec.ts` answers the PRODUCTION address with the Worker's own
  handler (`mcpAppSandboxResponse`, this page's origin allowed): the shipped address, under the
  site's CSP in `test:e2e:site` - and a dark app with a transparent body there sits on the chat's
  surface (read off a screenshot, `e2e/png.ts` - a copy of the React package's), not on an opaque
  canvas. Labels: `awr.elicit*`, `awr.skill*` (URL mode's, the
  `'ask'` note and the dynamic-skill sentences are not mounted: the app sets none of them).
  Guards: `tests/mcp.test.ts` (incl. the source scans: who
  may call `fetch`, who imports the connector, where a header's value goes) + mutation checks;
  `e2e/mcp.spec.ts` runs against real servers on loopback (`@dudko.dev/test-servers`, loaded by
  name in `e2e/servers.ts` so the app's typecheck does not walk into its sources);
  `e2e/mcp-extras.spec.ts` the question (answered in the form, never in what the model was sent,
  the page, React or at rest) and the skills (off, then on: listed not read, the card, allowed
  and denied) - `MCP_RENDERS=<dir>` writes their renders.
- **Every build answers the worker's `which-build`** (`switch/which-build.ts`), with or without
  the storage switch: its version, whether this build has the switch, and whether the window may be
  loaded again (`state/reload-safety.ts`; a new thing a reload would lose goes on that list or takes
  a `holdReload`). Released pages cannot be changed, so fields are only ever added and none changes
  its meaning. Only the app's own `sw.js` is answered. `e2e/which-build.spec.ts`.
- `src/pwa/` — `manifest`, `sw-core` (pure: pages are never stored at run time - an OAuth
  callback's query must not reach Cache Storage - offline they get the shell; `/assets/` kept only
  as script / style / wasm / font / image; answers only from the app's own `agent-app-shell-*`
  caches, matched with `ignoreVary` (a hashed file or the shell is the same bytes whatever the
  request's headers: Vite's preview answers `Vary: Origin`, and with it the install's copies missed
  the page's module requests - offline the app did not start; `e2e/pwa.spec.ts`); an old version's cache kept while other windows are open), `sw` (one classic script; the
  install fails, and leaves no cache, when a shell file is not a 200; it never skips waiting by
  itself), `register` + `use-update` + `update-policy` (a new version takes over at once when idle,
  after "Update ready - Reload" during a run or a draft), `install` + `use-install`.
- `src/i18n/` — `en` (source), `locales/*`, `detect`, `format`, `agent-labels` (the chat's labels:
  `@dudko.dev/agent-web-ui/locales` + `emptyState`). Add a key to every
  catalog with `node scripts/add-i18n-key.mjs <key> <after-key> <texts.json>`.
- `src/ui/` — the screens and their parts (`WorkspacePanel`: the React package's `FilesPanel`
  with the app's upload, "Download all (.zip)" and "Delete all files", and an HTML file drawn by
  `HtmlFilePreview` in place of the package's text preview; `SvgPicture`: an SVG file as an
  `<img>`, never as markup; `HtmlFilePreview`: `HTML_PREVIEW` (`{ scripts: false }`, what
  `ChatScreen` passes as `htmlPreview`) and the panel's frame - see "HTML preview"); `src/app.css`.
  The answers' Markdown is NOT the app's any more: `ChatScreen` draws it with the React package's
  `<Markdown className="md">` (`@dudko.dev/agent-web-react/markdown`, aliased in `vite.config.ts`;
  `isMarkdownPath` for a `.md` file's preview), on the ui package's parser
  (`@dudko.dev/agent-web-ui/markdown`: `packages/agent-web-ui/src/markdown/` - `parse.ts`, a linear
  scanner, elements only, links only http(s) / mailto - or a workspace file (below) -; `stream.ts`,
  the answer WHILE IT IS WRITTEN - see "A streamed answer does not jump"; parses cached by content).
  Its guards and their tests moved with it (that package's `tests/markdown*.test.ts`, the React
  package's `tests/markdown.test.ts`); the app keeps its look (`.app .md` in `app.css`, which wins
  over the package's `:where(.awr-md)` rules) and its e2e (`jitter`, `workspace-links`, …). A change
  to the renderer is a change to those packages, made there.
- `src/ui/appearance.ts` — Settings → App and data → Appearance (`settings.appearance`, added
  without a version: absent or unknown = `standard`): `standard` (nothing changes), `glass`
  (`data-appearance` on `<html>`, `app.css`' "Appearance" section - the FRAME only: the service
  bar's surface (never its box: `e2e/service-bar.spec.ts`), the composer, side panels, the screens'
  header, dialogs, menus, through the ui package's `glass` skin with the app's palette; answers,
  the activity box and cards stay SOLID; a static fixed ambient layer, no motion; solid under
  `@supports not backdrop-filter`, `prefers-reduced-transparency`, `prefers-contrast: more`,
  `forced-colors`), `paper` / `contrast` (the ui package's `CHAT_PRESETS`, never copied: their
  tokens on the chat, the app's `--c-*` derived by `appTokensOf`, one `<style id="app-appearance">`).
  Applied at boot (`main.tsx`) and on every change, another tab's too (`App.tsx`); `useAppearance`
  gives the chat its `theme` / `skin`. Every text of every look at WCAG AA: `tests/appearance.test.ts`
  computes it (Glass: over every part of the field and the surfaces that scroll under a pane; the
  strong pane over white and black too). `e2e/appearance.spec.ts` (`APPEARANCE_RENDERS=<dir>`,
  `APPEARANCE_PERF=1` - frame times of Standard and Glass, CPU 4x, 390 px: no measurable cost at
  18 px blur, measured 2026-12-08). The static shell in `index.html` stays the standard look.
- `src/zod-config.ts` — zod `jitless` (its `new Function` probe is a CSP violation), imported first
  wherever zod comes in.
- `src/knowledge/` — the search over the person's files and chats (see Principles).
- `src/device-models/` — the models on this device (see Principles, "Models on this device").
- `vite.config.ts` — the app shell plan (entry, the chat route, the run_js, run_sql and search index workers'
  files from their own builds), and the worker output nothing loads left out (QuickJS's debug /
  asyncify variants, SQLite's Worker1 and OPFS proxy). The two document workers and the on-device
  models' (`LAZY_WORKER_ENTRY`) are NOT in the shell: megabytes of WebAssembly are fetched at first
  use and kept by the service worker's run-time cache of `/assets/` - the on-device one's files
  are also named in the plan's `ondevice`, kept with the shell while a model is on the device, and
  the chat's (`device-chat.worker`) in the plan's `deviceChat`, kept while a chat model is.
- `tests/` — `node --test` over the pure modules (and real SQLite on Node).
- `e2e/` — Playwright over the BUILT app (`vite preview` under `/app/`): every provider answered
  by `page.route` (`e2e/providers.ts`), never a real API; every spec uses `e2e/test.ts`.
  `playwright.site.config.ts` runs the same suite against the built SITE served with
  `apps/site/public/_headers` (`e2e/serve-site.mjs`): the app under its Content-Security-Policy,
  and a test fails on any violation (page, worker or service worker).

## Commands

```bash
pnpm nx build app        # vite build → dist (sw.js, manifest.webmanifest, hashed assets)
pnpm nx test app         # node --test tests/*.test.ts
pnpm nx test:e2e app     # Playwright over the built app (builds first)
pnpm nx build site && pnpm --filter app run test:e2e:site   # the same, under the site's CSP
pnpm nx typecheck app && pnpm nx format:check app
```

## Conventions

- Prettier as the root (`src/**/*.{ts,tsx,css}`, `tests`, `e2e`, the configs).
- Imports with `.ts` / `.tsx` extensions (Vite and Node's type stripping both read them).
- Settings is tabs (`SETTINGS_TABS`: Providers, the host's tab - only where it has one (the extension's Browser) -, Models, Images, Web search - only when a
  connected provider can search -, Voice, Memory, Skills, MCP servers, App and data); Memory,
  Skills, MCP, Backup and Voice are lazy chunks, precached (the MCP connector is not: ~70 KB gzipped,
  fetched on demand). In Settings every control is at least 40 px tall.
- Prettier is run on `.ts` / `.tsx` / `.css` only (the package's `format` script): `prettier
  --write src` would also rewrite the built-in `SKILL.md` files and the JSON fixtures.
- A new ON-DEVICE provider (no key, models in the browser): `ON_DEVICE_PROVIDERS` too,
  `ProviderDef.onDevice` (its own setup screen instead of the key form) and `forget`, its classes
  in `RANK_DATA.onDevice`, `tools: false` unless its models call tools natively, and the rules of
  "Models of the person's own" above.
- A new provider: `PROVIDER_IDS` (`types.ts`), its module `providers/<id>.ts` (a `ProviderDef`) and
  `list/<id>.ts` (zod schema + listing) with a fixture and tests, an entry in `PROVIDERS`, its family
  data in `FAMILY_DATA`, an `https:` host (the CSP's `connect-src` allows any), its
  catalog strings in every locale, and an e2e route in `e2e/providers.ts`.
- `connect-src` of `/app/*` is `'self' https: http://localhost:* http://127.0.0.1:*` since the
  MCP phase (a person's server is any host; the header is static). Nothing else in the policy
  may widen. What keeps the page from an arbitrary host is the CODE: `fetch` is called in
  `providers/http.ts` and `mcp/fetch.ts` only (`tests/mcp.test.ts` scans for it, and for
  XMLHttpRequest / WebSocket / EventSource / sendBeacon), `web_fetch` stays off, `run_js` has no
  network. A new place that makes a request is a change to that test, with the reason. The
  search over the files and chats makes none at all (`tests/knowledge.test.ts` scans
  `src/knowledge/` for any request or console call). Search by meaning makes no new kind of request either: its
  embedding calls are the AI SDK's `embedMany` with `fetch: providerFetch`, from `agent/embed.ts`
  (outside `src/knowledge/`), to the connected provider's host. Web
  search makes no new one: the core's Google provider gets `providerFetch` as its `fetch`, and an
  engine calls the core's guarded fetch with `fetch: providerFetch`.
- The CSP for `/app/*` is in `apps/site/public/_headers`; a change to it, or anything new the app
  loads, is proved by `test:e2e:site` (zero violations of the APP: `e2e/test.ts` tells them from
  what the sandboxed preview refused a page, by the document - `about:srcdoc` is the preview's).
  The files phase changed nothing in it: the converters are same-origin module workers and
  WebAssembly (`'wasm-unsafe-eval'`), pictures are `data:` / `blob:` images, image generation
  calls the providers' hosts already listed, the archive is a `blob:` download, and the HTML
  preview is `srcdoc` frames (below). The on-device model (`device-chat/`) changed nothing either: its
  worker is same-origin, WebLLM fetches its files over `connect-src https:` and instantiates its
  model library as WebAssembly from bytes (`'wasm-unsafe-eval'`, no script loaded) - proved by
  `e2e/device-chat.spec.ts` under `test:e2e:site` (the real worker chunk, a recorded config and a
  minimal WebAssembly module in place of the library; mutation: without `'wasm-unsafe-eval'` it
  fails). The search index is one more same-origin module worker
  (precached with the shell, like run_sql's): nothing changed in the header.
  The voice phase added ONE source: `media-src blob:` (with `default-src 'none'` an `<audio>` of
  any source was refused). Every sound the app plays is an object URL of bytes it holds - the
  voice message in the chat (read from the workspace by the React package's `useFileUrl`), a
  provider's reading (`createAudioSpeaker`) - so no host and no `data:` is needed; a provider's
  audio is fetched by its SDK through `providerFetch` (`connect-src`), never loaded by URL. Proved
  by `test:e2e:site` (`e2e/voice.spec.ts` plays a provider's reading and a voice message under
  the header: zero violations) and pinned by `tests/mcp.test.ts` / `tests/voice.test.ts` (each with a
  mutation check). Both read the `/app/*` rule INSIDE the test: parsed in a `describe` body, a
  header line added before the CSP threw there, which node:test reports as `not ok` with `# fail 0`
  and exit 0 - the whole-policy pin passed silently with `'unsafe-inline'` added to `script-src`. There is no `Permissions-Policy` for `/app/*` (nor in `index.html`): the
  microphone is the page's own; adding one with `microphone=()` would switch dictation off -
  `tests/voice.test.ts` fails on it. The speech synthesis and recognition of the browser are not
  page requests (no CSP applies).
- **`frame-src` is ONE origin**, `https://agent-demo-apps.dudko.workers.dev` (the MCP Apps phase):
  an app's frame (the React package's `srcdoc` shell) loads the sandbox page from there, and
  nothing else may be framed. `tests/mcp.test.ts` pins it to `APP_SANDBOX_ORIGIN` (and that the
  origin is https, on workers.dev, never under dudko.dev); `tests/html-preview.test.ts` pins it
  and that the preview's shell keeps its own `frame-src 'none'`; `e2e/mcp-apps.spec.ts` under
  `test:e2e:site` proves an app runs there with zero violations of the app (mutation: back to
  `'none'`, the test fails). Never a second source, a wildcard or a scheme.
- **HTML preview.** An `.html` file (under an answer: the package's `FileChips`; in Files:
  `ui/HtmlFilePreview.tsx`) is drawn by the React package's `SandboxedFrame`: two nested
  `srcdoc` frames with `sandbox=""` (an opaque origin: no DOM, storage, IndexedDB or vault of the
  app; no script, popup, form, top navigation), the package's no-network policy as the
  document's first element, and the shell's `frame-src 'none'`. It needed NO change to the
  header: a `srcdoc` frame is not a load `frame-src` refuses, and it INHERITS the app's policy
  - the shell's own `frame-src 'none'` stops a previewed page navigating its frame (the app's
  header alone would let it reach the apps' sandbox page now), and
  `script-src 'self'` would refuse a page's inline script even in a frame with `allow-scripts`.
  Hence the preview is static, always: `scripts` stays `false`, and "scripts on" cannot be
  offered without `'unsafe-inline'` in the app's own `script-src` - never add it, nor
  `'unsafe-eval'`, nor another source to `frame-src`. The guards: `e2e/html-preview.spec.ts` (ported
  from the package's `e2e/files.spec.ts`; run under the real headers by `test:e2e:site`) and
  `tests/html-preview.test.ts` (the header, and that the app has no `scripts: true`, no frame or
  `srcdoc` of its own, no markup from a string). A change to either side needs a mutation check.
  Writing such a guard: probe a frame only once it holds its `srcdoc` document (a new frame is
  `about:blank` first - `framedFrame`), and prove "nothing reached the network" by waiting for
  the browser's answer to each thing tried (`settled`: its refusal, or the sink's hit), not a pause.
- **A streamed answer does not jump.** While an answer is written its text is drawn a few
  characters at a time, and nothing already on the screen may change its kind, lose text, show
  its markers or get shorter - each is a jump of everything under it. The ui package's `src/markdown/stream.ts`
  has the rules (`settled`: the last line waits while it is only marker characters, a closing
  fence in the making (inside a code block a line of blanks too: it may be the fence's indent), or
  a table's header before its rule line; `parseInline`'s `tail`: emphasis
  and code open at the end are drawn as closed, a link as its text; `parseStreaming`: blocks
  before the last blank line are parsed once and kept as the same objects, so a piece costs the
  last block, not the answer). `<Markdown streaming>` is given `m.pending`; the finished answer
  is parsed whole and must be exactly what was on the screen. Table cells are one line (a long
  one wraps in a column of its own width): columns sharing the width re-wrap each other's rows.
  A new construct in `parse.ts` needs its rule there. A fence is read at any indentation
  (`parse.ts` and `stream.ts` share the rule): a model writes a code block under a list item with
  the item's indent (Gemini: 8 spaces), and the scanner has no indented code blocks. Guards: the ui package's `tests/markdown-stream.test.ts`
  (the long answer of `tests/helpers/long-answer.ts` - a copy of this app's, keep the two the same -
  written out in pieces of several sizes)
  and `e2e/jitter.spec.ts` - that answer streamed into the chat on phone screens
  (`e2e/stream.ts`: `paceStreams` hands the SDK the scripted answer in pieces over time,
  `recordFrames` / `jitterOf` look at every animation frame), asserting per frame, never on
  durations: no block flips or shrinks, no markers, no frame away from the end while following,
  nothing on the screen moves down, the header and the composer keep their box, and a reader
  further up is not moved. The scroll position itself is the React package's (`useFollowScroll`).
- **Installed on a phone (and any phone tab): the window.** With the chat on the screen the
  DOCUMENT never scrolls and is exactly as tall as the window; only the transcript
  (`.awr-chat__body`) scrolls. `app.css`: `html` is `var(--app-height, 100dvh)` (under
  `@supports`; `100%` is short by the status bar in an iOS standalone app drawn under it - the
  empty band below the composer), `html:has(.app)` and its `body` are `overflow: hidden;
  overscroll-behavior: none`, every edge has its `env(safe-area-inset-*)` (the chat's top on
  `.app`, the composer's bottom, the sides of header / transcript / composer / side panels /
  pages). `src/pwa/viewport.ts` (`watchViewport`, pure `appHeightOf`) gives the chat the height
  it is really shown in as `--app-height`: (1) while an on-screen keyboard covers the page, the
  visible height (a pinch-zoom is not a keyboard), so the header stays and the composer sits on
  the keyboard; (2) with the page drawn BELOW the status bar (no top inset: a copy added with
  `black`) and `100dvh` taller than the window, the window (`innerHeight`) - the cause we READ
  from the report (an iPhone with a Dynamic Island: the Chats panel's head a little under the
  status bar), not one measured: installed, `100dvh` is the whole screen, the window shorter by
  the bar, so the document hung below the window, the bottom of the composer was cut off and iOS
  panned the page to show it - the header and a side panel's head that much under the bar. Drawn
  UNDER the bar (a top inset: a copy added while the style was `black-translucent`) `100dvh` is
  the screen and right, and is kept, whatever `innerHeight` says. `100dvh` and the top inset are
  read from `.viewport-probe` (app.css), on `visualViewport` and `window` resize / scroll and when
  the chat route appears and goes (`refitViewport` from `ChatRoute`: no resize says so). The
  window put back at 0 whenever it moved while the chat is shown (`windowMovedOf`) is only the
  backstop; the pages (start screen, settings) are left to the browser - no fit, no reset. The
  side panels on a phone are the React package's (a header bar with 44 px targets, sticky while
  the panel scrolls - also over the workspace's own parts: the package's narrow rules make the
  `.awr-filespanel` inside `.workspace` step aside); the app adds only its insets (left / right,
  the bottom on the aside) and 44 px workspace buttons on a narrow chat. Guard:
  `e2e/side-panels.spec.ts` (an iPhone's insets, 320 / 390, 60 chats, 30 files and an HTML
  preview, the focus never back in the message box; the window in both states - inset 59 and
  the document the window, inset 0 and `100dvh` the screen - the footer within the window and
  the header under the inset, fitted as the chat comes back from Settings, the pan put back, the
  pages still scrolling; each with a mutation check). `index.html`:
  `apple-mobile-web-app-status-bar-style` is `black` - the app starts under the status bar, not
  beneath it (iOS reads it when the app is ADDED to the Home Screen: an installed copy keeps the
  old value until it is added again). Never `100vh`. Guards: `tests/viewport.test.ts`,
  `e2e/pwa-layout.spec.ts` (an iPhone's insets through `Emulation.setSafeAreaInsetsOverride`,
  upright and on its side; a keyboard as the visual viewport reports it), and every run of
  `e2e/jitter.spec.ts` (the document did not scroll in any frame and cannot be scrolled). What
  no test here sees: iOS itself (WebKit is not in the sandbox, `display-mode: standalone` cannot
  be emulated) - a change is to be checked on a device (the owner's iPhone): no session here
  can say it was.
- **Several tabs.** What crosses, and what each tab does (`storage.ts`, `SharedScope`):
  - Chats and the agent's memory: the React package (`useChatHistory` on `STORAGE.chats`,
    `useAgent` on the memory's `STORAGE.core`: the core's session lock - a second run of a chat
    waits, `awr.sessionBusy*` - and its relay - a run of another tab followed live, written to
    and stopped from here (`sendRemote` / `stopRemote`, the composer picks them), its consent and
    questions answered ONLY where it runs). `showOtherTabs` stays on; its labels (`awr.remote*`,
    `awr.sessionBusy*`, `awr.queuedForOtherTab` - what this tab wrote to that run, until that tab
    answers: no time limit, a tab iOS froze answers when it wakes -, `awr.fromAnotherTab`) are in
    every language of the package.
  - A key (`credentials`): the connected providers listed again by their refs, nothing
    decrypted; a provider that came or went changes the picks, and the agent is built again
    from them. `state/vault.ts` stores and removes through the core's `VaultCredentialStore`, which
    posts the keyless `credentials` notice itself; both it and `IndexedDBVault` come from the
    core's light `./secrets` entry (the vault without the agent: the module is in the first
    script, and the main entry's `VaultCredentialStore` once put ~700 KB there).
  - The model records (`models`, the app's `host` notice): every record this tab read is read
    again from IndexedDB (`modelsStore.reread`) - never a refresh, a decryption or a provider
    request for a notice. Writes go over the record AS STORED.
  - Settings and the MCP list (`settings`, `mcp`: the browser's `storage` event): read again
    through their checks (`parseSettings` / `parseRecords`), never the event's text; written as
    a patch over what is stored now (`updateSettings`, `McpManager.sync`), so a tab that missed
    an event still writes nothing older; the chat's consent mode is stored only when the AGENT's
    mode changed (`approvalModeToSave`), so another tab's choice is taken, not undone; the
    language is followed by `I18nProvider`'s `followLanguage` without being written again.
  - Files and skills (`files`, `skills`): the React package's panel follows by itself; the app's
    count and HTML preview (`WorkspacePanel`) and `SkillsStore` read again.
  - The search index (`files`, and `chats` - the React package's `chats` notice on
    `STORAGE.chats`): the index's service lists the files / chats again and sends what changed to
    its worker (`knowledge/service.ts`); nothing of the notice is used.
  - The notes (`memory`, the app's `host` notice): `FactsStore` reads again - Settings' list and
    the agent's next build (never mid-run) follow.
  - The lessons (`lessons`: the core's `skills` notice of their `VfsSkillStore` and the `files`
    notice of its file system, on `STORAGE.lessons`): `LessonsStore` reads again - Settings' list
    and the cards follow; the agent follows by itself (the React package's `useAgent` hears the
    `skills` notice of `config.learning.store.dbName` and calls `reloadLearnedSkills`: the core
    keeps lessons live, a lesson is offered from the next step).
  - "Delete everything" / a restore (`wiped` / `restored`, the `device` notice, posted last -
    after the Web Storage was cleared and every deletion asked for, or after the restore's
    writes): the other tabs `startAgain` (`state/other-tabs.ts`): frozen (`writeSettings`,
    `writeRecords`, `putModels` / `deleteModels` refuse; the run stopped), the reason kept,
    reloaded, said on the new page (`tabs.wiped` / `tabs.restored`, `data-testid="replaced-note"`).
    **A deletion** saves no chat and drops what the tab holds (`onDiscard`). **A restore is not a
    deletion**: a tab whose chat screen has read its chat, or that holds one it could not save
    (`keepBeforeRestart`), does not load at once (`isKeeping`): its chat saves stay on, the turn on
    screen and the held chats are merged into the restored data as another tab's would be
    (`saveNow`), and only then it loads (`restartKept`). What cannot be written stays on screen,
    said by the chat as any chat that could not be saved ("Try again", "Copy chat"), and nothing new
    is run there (composer and suggestions off, "Send now" does nothing); on another screen the held
    chats are tried from there, else the chat is opened (`App.tsx`). A deletion wins over that at
    any time. A message that has not begun (`submitted` / `sessionBusy`) is not waited for: it was
    saved as it was sent, and a stop would take it off the chat. The tab that restored waits for
    nobody. A draft written before the restore is replaced only while the stored message at its id
    is still that draft (`draftKey`): a restored chat may hold another turn there.
    A tab that hears no notice learns of a deletion from its own models connection
    (`onversionchange`). The libraries close THEIR connections on `versionchange` (the core's
    stores, the chats), so those deletions go through at once and a later write would make a new
    database: a frozen tab therefore saves no chat either (`useChatHistory({ enabled:
    !isFrozen() || keeping })` in `ui/ChatRoute.tsx`).
  - A notice is somebody else's message (any page of the origin can post one): the listener gets
    no argument and only reads its own store again; nothing of a notice is used (not even a
    provider's name). No key, header value, message or file content crosses: the core's notices
    carry a kind, an op and at most a name, and the app's `host` notices no name at all.
  Guards: `tests/tabs.test.ts` (each with a mutation check) and `e2e/tabs.spec.ts` (two and three
  pages of ONE context: chats, a run followed / written to / stopped / waited for / left, a turn a
  frozen tab saves late after the other tab saved the next one - kept, in its place, whichever it
  handles first on waking (`freezable` holds its run's end past the session too) -, consent,
  keys - B decrypts nothing and asks no provider, the wire read for both keys -, settings - a tab
  that misses the `storage` event -, files, skills, MCP - the header nowhere but the vault -,
  "Delete everything" and a restore that nothing undoes, the notes at 1280 / 390 / 320 px;
  `TABS_RENDERS=<dir>` writes their renders). Not here: a chat RENAME (neither the app nor the
  React package has one - a chat's title is its first message).
- **The files an answer names are files.** `ChatScreen` turns on the React package's
  `showNamedFiles`: a path an answer names in inline code or a Markdown link (an attachment, a
  picture made earlier, what `search_files` found) is a chip under it - only a file of the
  workspace, at most 12, a picture in the viewer, Download -, under `awr.filesNamed`.
  `e2e/named-files.spec.ts` (an attachment and a made picture named, a missing path with no chip,
  the viewer, the download, a deletion afterwards; 320 / 390 / 1280 px without sideways scroll).
  The listening mic's fill is `--awr-danger`, its icon `--awr-danger-fg` (`var(--c-bg)`: 8:1);
  its name `awr.micListening`.
- **A link to a workspace file opens it.** In the answers' Markdown a link whose destination is a
  workspace path is `{ t: 'file' }`, and a code span that is such a path, whole and closed, carries
  `path` (the ui package's `src/markdown/parse.ts`: the destination bare - no space, `(`, `<` or `>` in it - or in `<…>` - spaces
  and parentheses allowed, no `<` -, with an optional `"title"` / `'title'`, one line;
  percent-decoded BEFORE the React package's `workspacePathOf` - `%2e%2e`, `%2F%2Fhost`, `%5C`
  refused; `workspaceLinkPath` reads one destination the same way). The scanner stays LINEAR on
  any text: a destination is read (sliced, decoded, checked) only when it can be one - a bare one
  holds no `(` and a `<…>` one no `<`, so no character is read for more than two links -, at most
  `DEST_MAX` (a 512-character path, each character written as `%E2%80%AE`) and with a title of at
  most `TITLE_MAX`, all found from the lookups, and the `[`s before one `](` share one reading:
  reading from every `[` took 2 s for 100 KB, 7.6 s for 200 KB. A link's words hold no link of
  their own (`parseInline`'s `words`: no bare URL, no path - an address as words was an `<a href>`
  inside the file's control). The React package's `<Markdown>` draws both with its
  `WorkspaceFileLink`: the words, link-styled, as a `<span role="button">` (never a `<button>` -
  one box, a long link jumped to the next line whole - and never an `<a href>`; nothing inside a
  link's words is a link or a control) only when the transcript's ONE listing has the file (no
  listing per message), else the words as plain text - no brackets, no address. A click (Enter,
  Space) opens it in the page: a picture in the viewer, anything else in the chips' preview in a
  dialog - HTML only in the sandboxed frame with `HTML_PREVIEW`, a Markdown file as the answers'
  Markdown (its links open further files, the dialog on top taking the keys), an SVG as the chips
  draw it: `renderFileContent`'s `SvgPicture`, an `<img>` of the SVG, nothing in it runs (its source
  one tab away). The dialog keeps what it opened (a file deleted meanwhile is said there). Named
  `awr.fileLinkOpen` (the words and the file's name; `awr.fileOpen` for a code span). Any other
  destination is what it was (http(s) / mailto a link, the rest the raw text). While streaming a
  link to a file is its words until its `)` - never its `](`, address or title -, while the address
  starts with `/` or `<` (`'open'`). Guards: the ui package's `tests/markdown.test.ts` ("links to workspace files";
  the `time` block's links with a closing `)` - parsed and while written, in a list item - and the
  three tests against the same text with its addresses broken), its `tests/markdown-stream.test.ts`
  (titles, `<…>` with parentheses, an address as words), `e2e/workspace-links.spec.ts` (no `<a>`
  in the answer, the long link's line boxes against its plain words at 320 / 390 / 1280 px, Space
  and Enter, a Markdown file's link opening a second dialog - Tab and Esc are its own) - each with
  a mutation check; `LINKS_RENDERS=<dir>` writes the renders.
- **A picture opens in the app.** The React package's image viewer (`imageViewer`, on by
  default): never a new window - in the installed app that is the browser. Its labels are
  `awr.image*` in every language of the package; `e2e/viewer.spec.ts` (also under the site's CSP).
- **Your servers** (the owner's "several servers", 2026-12-06): the person may connect SEVERAL
  OpenAI-compatible servers (Ollama for chat, ComfyUI / LocalAI for pictures, vLLM-Omni for voice,
  a remote vLLM behind TLS, a gateway). The kind is `local` (`PROVIDER_KINDS`; "Your server
  (OpenAI-compatible)", `prov.localName` - "Local server" only where it means a loopback address);
  each server is the provider `local:<id>` (`ServerProviderId`, `SERVER_ID` `[a-z0-9]{1,24}`,
  `isServerProvider`, `kindOf`). `ProviderId` is the built-in ids plus `local:<id>` - the bare
  `local` is NOT one (`isProviderId('local')` is false): it is the template `ProviderDef`
  (`PROVIDERS.local`, id `local:`), and `PROVIDERS['local:<id>']` is made from it on demand
  (`registry.ts`' Proxy, `local.ts`' `serverDef`: its id, its listing filed under it, its name).
  Tables by kind (`PROVIDER_HANDLE`, `VENDOR`, `RANK_DATA.own.kinds`) are read with `kindOf`; a
  server's helper handle is `local-<id>` (`handleOf`). What is known of each WITHOUT decrypting is
  `settings.servers` (`{ id, name }[]`, `providers/servers.ts`: `parseServers`, `MAX_SERVERS` 12;
  `readSettings` / `updateSettings` call `setServers`, so `label` is the person's name everywhere;
  an unnamed one is "Your server (<id>)"); its address, key, extra headers and the rest of its form
  are its credential, `app:local:<id>` in the vault. Order: `orderProviders` (the servers in the
  place of `local`, in the list's order); `providerRows` adds "Add a server" (`AddServerRow`,
  `newServerProvider`). Settings → Providers: a row per server - Models, **Edit** (its form again:
  `ServerKeyForm` - `serverFormOf` shows no secret; an empty key / header value is the stored one
  ONLY while the checked base URL is the same: `mergeServerEdit`), Check the key, **Delete**
  (asked: `srv.removeConfirm`; `use-connections`' `remove` deletes its own voices on the server
  where its API can with ITS key, the clips, the credential, the model record and its entry and
  voices in the settings). A server may list only image or only speech models (`listLocal`:
  `local-no-models` only when it has nothing to use; `connect` skips `pickTiers` for a server):
  it never answers in the chat (`App.tsx`' `chatting`). Each server is a section of every picker
  by its own label, and a provider of Auto across. "Speech on another server" (`voiceUrl`) is
  GONE: speech on another address is another server, picked in Settings → Voice; "A voice of your
  own" is per server (`OwnVoice.server`, `voicesOn`, `ownVoiceServer`: the server that speaks,
  else the first that can, else the first; `make_voice` gets that server through `server()` -
  `ChatVoice.ownServer`). Names of voices stay unique across servers (the clips are kept by name).
  - THE MOVE of an older install (`state/servers-migrate.ts`, pure; `state/vault.ts`'
    `moveLegacyServer`, run by `connectedProviders` while `app:local` is in the vault - a restored
    backup of then too): `splitLegacyServer` - the one server is `local:main` with every field but
    `voiceUrl` (listing and choices under `local:main`); with a `voiceUrl`, `local:voice` at that
    address - NO key (none was ever sent there), its speech model the named one, its listing the
    speech models - and `adoptLegacyServers` names them by address and moves read aloud's role,
    model and the own voices to it. Settings version 5 (`withServerIds`) points every provider
    named `local` at `local:main`. Order of writes: listing, credentials, settings, then the old
    records deleted (a page closed half-way moves again; fixed ids, so two tabs write the same).
    A backup: `checkKeys` takes a legacy `local` (with `voiceUrl`) and restores it under its old
    ref, moved at the next start; `restoreModels` files a legacy `local` under `local:main`; a
    restore's `servers` keep the ones here and add the backup's.
  - EXTRA HEADERS (`headers`, a JSON object in the credential - the vault only, in a backup only
    under the passphrase; drawn as rows with masked values, `HeadersField`): `localHeadersOf`
    checks every name and value where each request is made - an HTTP token, not a forbidden one
    (`FORBIDDEN_HEADERS`: the browser's forbidden request headers, hop-by-hop, `Host`, `Cookie`,
    `Origin`, plus `Authorization` and `Content-Type`; `Proxy-*`, `Sec-*`), one line (no CR / LF /
    control), at most `HEADER_LIMITS` - else `local-header` (`err.localHeader`, with the name)
    before anything is sent. They are added by `guardedFetch` AFTER its base check (and by the
    listing's `localAuthHeaders` to `{base}/models`), never by an SDK option, and `imageFetch`'s
    GET of a picture URL on the server's origin drops them with the key. `checkKeys` refuses a
    backup whose headers break a rule. A Cloudflare Access endpoint must allow the site's origin
    in its CORS (`key.headersHint`).
  - Guards (`tests/servers.test.ts`, 13 mutation checks in the PR): a key never to another
    server's address (`mergeServerEdit`, `serverFormOf`, two servers' listings side by side, the
    split), each request only under its own checked base (`guardedFetch`), a picture URL only from
    that server's origin (`imageFetch`), the headers' rules, the backup's check, the settings' move,
    the address rules unchanged. `e2e/servers.spec.ts`: two scripted servers on loopback (the chat
    on A, a picture on B, every request of each read for the other's key and header), Edit,
    Delete, the move of a single-server install, 320 px (`SERVERS_RENDERS=<dir>` writes the
    providers, the forms, the roles, Images and the composer's menu, dark, 320 / 390 / 1280).
- **One server's rules** (`providers/local.ts`, `local-url.ts`, `list/local.ts`; the owner's "local

  models, phase A", 2026-11-30): the person's own OpenAI-compatible server (Ollama, LM Studio,
  llama.cpp's `llama-server`, vLLM, any other), called from the page on `@ai-sdk/openai-compatible`
  like every provider - no relay. Its credential is the form's fields, all in the vault:
  `baseUrl`, an optional `apiKey`, `window`, `tools` (`prompted` | `native`), `images` (`no` |
  `yes`: the models READ pictures), `imageModel` (optional), `imageEdits` (`no` | `yes`). On this computer nothing leaves it; at an https address elsewhere that server gets what
  any provider gets - never say "nothing leaves" without "on this computer". The guards, each a
  test in `tests/local.test.ts` (the run's own `toolMode`: `e2e/local-server.spec.ts`) with a
  mutation check:
  - The address (`checkLocalUrl`, applied where every URL is made - `localBaseUrlOf` - not only in
    the form): `http:` / `https:` only; plain http ONLY to `localhost` / `127.0.0.1` - the two
    loopback names `connect-src` lists, never widened (a LAN `http://192.168.…`, `[::1]`,
    `0.0.0.0`, `localhost.evil.example` are refused with the reason: mixed content and the CSP);
    https to any host; no user info, query or fragment; no path → `/v1`; a pasted endpoint is cut
    to its base - the root when it was the whole path, never `/v1` in its place. Each refusal says
    its cause: `javascript:1` (`name:digits`, a known scheme) is another scheme, `https:host` (no
    `//`) a mistyped address.
  - The key only to that base: the chat model's `fetch` is `guardedFetch` (a URL not under the
    base - `isUnderBase`: same origin, the base's path - is refused before it leaves, as
    `local-url-outside`; a `Request` goes on whole, its headers and body kept), on top of
    `providerFetch`; no key = no `Authorization` header. The listing sends it in a header only.
  - Why nothing answered (`unreachableError`): the browser's permission refused (`local-blocked`)
    - asked by the HOST (`addressSpaceOf`: `loopback-network` for this device, `https://localhost`
    included; `local-network` for a private address or `*.local`; nothing for a public host, which
    is never said to be blocked). NEVER query the legacy `local-network-access`: it crashes older
    Chrome's renderer, try / catch cannot stop it (Chrome's LNA guide, read 2026-11-30). Else a
    plain `no-cors` probe (`probeNoCors`: no key - a no-cors request drops `Authorization` -, no
    credentials, no referrer) - answered: CORS refused (`local-cors`, with the server's setting
    guessed by the port, `corsFixFor`); not answered: `local-unreachable` (it also says Safari
    cannot). A browser refuses a `no-cors` request whose redirect mode is not `follow`, so
    `providerFetch` follows redirects for a no-cors request with `credentials: 'omit'` and no
    Authorization - and for nothing else (`tests/mcp.test.ts` pins it).
  - Safe defaults: `tools: false` (no native tool calls) → the run's `toolMode: 'prompted'`
    (`runFacts().prompted`; the core's mode is one per run - a run with one such role is prompted
    throughout; a per-model mode would be a core seam), helpers likewise (`helperConfig`);
    `vision: false`; the window - the person's, else the listing's (vLLM `max_model_len`;
    `context_length` & co.; NOT llama-server's `n_ctx_train`, nothing else of its `meta`), else
    `LOCAL_DEFAULT_WINDOW` (4,096: Ollama's documented default under 24 GiB of VRAM, read
    2026-11-30 - never more than the server may really use; what Ollama does past it is not
    checked).
  - Roles: `localClass` - no family, the version is the size the id names (Smart = the biggest);
    `RANK_DATA.own`: free (cost 0), quality 2. In Auto across providers `cloud` leads Smart's keys
    (Smart is never a local model while a cloud one is connected) and `native` (native tool calls)
    comes next in every tier, before `fits` / `cheap` - and a model without them never takes a
    role from a native one by being unused (`acrossPicks`): a prompted-only model takes an Auto
    role only when nothing native is connected, so connecting one never makes a cloud run
    prompted. With "Auto across providers" off - the person's choice - Auto is the chat
    provider's own three (`autoPicks`), a server of the person's included, Smart too.
  - Its name is the person's (`settings.servers`); the kind's ("Your server (OpenAI-compatible)")
    is a getter set by the i18n provider (`setServerKindName`), so every place that shows a
    provider's name shows it translated. The key form shows its help (`LocalServerHelp`: each server's setting with the
    page's origin; the sentences around the commands are `local.help.*`, the commands and
    LM Studio's own menu words are not translated) and "Test connection" (`ProviderDef.form`:
    lists, stores nothing; says the address as used, how many models and the first few).
  - `e2e/local-server.spec.ts` runs a scripted OpenAI-compatible HTTP server on loopback
    (`e2e/local-llm.ts`, another port than the app: CORS applies): connect, list, a turn in the
    prompted mode (no `tools` in any body; `find_tools` then `fs_list` as text), the key only to
    it, CORS refused / nothing listening / refused addresses in words, the form at 320 / 390 /
    1280 px (`LOCAL_RENDERS=<dir>` writes the form, a test that answered and CORS refused, dark,
    at 320 / 390 / 1280). Under `test:e2e:site`: no CSP violation. It runs on an http loopback page, so the
    real path - an https page calling `http://localhost` (mixed content, Chrome's Local Network
    Access prompt, `targetAddressSpace`, which the app does not set) - is NOT checked here: check
    it once in a real browser.
  - Images it makes (the owner's "local image generation", 2026-12-06): `local.image` with
    `onlyListed` - the server makes images only where its listing has an image model
    (`canMakeImages(id, listings)`, `resolveImageProvider({ listings })`, Settings → Images' list):
    found by its id (`LOCAL_IMAGE_ID`) or named in the form (`imageModel`: that model only, added
    when the listing lacks it); marked `image: true` (never a chat model: `isChat`, and a server of
    image models only is still `local-no-models`), `imageEdits` on the person's word
    (`imageEdits: 'yes'` → `references`, `POST /images/edits`). `@ai-sdk/openai-compatible`'s
    image model, `fetch: imageFetch(base)`: under the base as `guardedFetch` (the key with it); a
    `url` answer read by GET from the base's ORIGIN only, the `Authorization` header dropped; any
    other host / method / a `Request` refused as `local-image-elsewhere`
    (`[provider local elsewhere]` → `err.localImageElsewhere`). `LISTING_SCHEMA` 6. Guards:
    `tests/local.test.ts` ("pictures through the server", 7 mutation checks in the PR),
    `e2e/local-images.spec.ts` (b64_json and url, the chat and the files, errors in words, 320 px;
    `LSIMG_RENDERS=<dir>` writes the form, Settings → Images and the chat, dark, 320 / 390 / 1280).
  - Read aloud and "A voice of your own" (the owner's "voice cloning", 2026-12-06): `local.speech`
    with `onlyListed` (`canSpeak(id, listings)`, `resolveVoiceProvider({ listings })`), its model
    found by id (`LOCAL_SPEECH_ID`) or named (`speechModel`); `@ai-sdk/openai`'s speech model at
    the server's base, its fetch `guardedFetch` of that base, its own key only (none:
    `withoutAuthorization`). Voices: OpenAI's six names plus
    `settings.ownVoices` (`voice-clone/own.ts`, `parseOwnVoices`; `providerVoice(…, own)` takes
    them for the person's servers only). `voice-clone/server.ts`: `createServerVoice` (name / clip checks, then
    vLLM-Omni's `POST /audio/voices` or Chatterbox TTS API's `POST /voices`; `consent` says where it
    was asked) and `deleteServerVoice` (404 = gone; `named` sends nothing). THE CONSENT is the
    person's own action (the owner's call, 2026-12-06: "a recording in the chat plus an explicit
    instruction is enough"): Settings says one plain line, nothing to tick; in the chat
    `make_voice` (`voice-clone/tool.ts`, in `CONSENT_RULES`, mounted only with one of the
    person's servers connected - `ownServer` -, never a helper's) takes ONLY a clip of `PersonClips` (`person-clips.ts`: noted by
    `ChatRoute`'s `run` from the person's own message as it is sent - its chat, path and SHA-256 -
    and checked again at the call: another chat's, a tool's / a page's / an MCP server's file, or
    the person's changed since are refused before anything is read or sent - a security boundary);
    its result carries the record and `ChatScreen` shows it (`voice-made`, `own.madeRecord`).
    `settings.voiceApi` (Settings' "How") is what it uses. `voice-clone/clips.ts`: the clip kept
    only on the person's choice, `STORAGE.voices` (in `DATABASES`, never a backup). UI
    `ui/settings/OwnVoices.tsx`. `withReadFallback` (`agent/voice.ts`): `VoiceServerUnreached`
    (`[provider local:<id> no-answer]`) before anything was heard → the device's voice, said once
    (`voice.readFallback`). Guards: `tests/voice-clone.test.ts` (10 mutation checks in the PR),
    `e2e/voice-clone.spec.ts` (`LSVOICE_RENDERS=<dir>`). `LISTING_SCHEMA` 7.
  How to run each server for the app, what was checked (with the source and date) and what was
  not: the README's "Your server (OpenAI-compatible)".
- A new image provider: `ProviderDef.image` (`is`, `rank`, `references` - from its docs, dated -, `build`) with
  `capabilities: CHAT_AND_IMAGES`, its listing keeping the image models (bump `LISTING_SCHEMA` in
  `models/tiers.ts` when what is kept of a listing changes: stored listings are then read again),
  tests in `tests/image.test.ts`.
- **Web search: which providers, and how** (checked 2026-11-29; the request and answer shapes
  from each provider's current docs, CORS by a preflight with curl from Origin
  https://agent.dudko.dev, `OPTIONS` with the request's headers, no key - and the answer to a
  made-up key where it has CORS headers). Offered:
  - Google: the core's provider (Gemini `generateContent` with `google_search`); the preflight
    allows `content-type, x-goog-api-key`. The default model is the core's measured
    `gemini-2.5-flash-lite` (`GOOGLE_SEARCH_DEFAULT`), then Flash-Lite / Flash / Pro by price:
    with five free-tier keys it grounded on three and answered 404 "no longer available to new
    users" on the two newest; every 3.x model answered 429 with grounding on all five (and 200
    without). The listing names them all on every key: a 404 / 429 is said, the person picks
    another model - never switched.
  - Anthropic: `POST api.anthropic.com/v1/messages` with `web_search_20250305` (`max_uses: 1`,
    called directly - no dynamic filtering); results with `page_age`, snippets are the
    `cited_text` quotes; an error inside a 200 (`web_search_tool_result_error`); 400 when an
    administrator switched web search off (`disabled`). Preflight 200, `*`, the four headers.
    Haiku first. $10 / 1,000 searches.
  - OpenAI: `POST api.openai.com/v1/responses` with `web_search`, `tool_choice: required`,
    `store: false`, `reasoning.effort: low` on a reasoning model; snippets are the sentences the
    `url_citation`s close. Preflight 200, `*`. A mini model first, a reasoning one before one
    without ($10 vs $25 / 1,000).
  - OpenRouter: `POST openrouter.ai/api/v1/chat/completions` with `plugins: [{ id: "web",
    engine: "exa" }]`; snippets are the annotations' `content`. Preflight 204, `*`. The cheapest
    priced model. Exa ~$0.007 a search.
  - Kimi: `POST api.moonshot.{ai,cn}/v1/responses` with `web_search` (K3 models only;
    `reasoning.effort: low`). Preflight 204, the origin, on both hosts; a 401 carries it too.
    Its `/v1/tools/search` (a plain search API) is NOT used: 403 to the preflight, no CORS
    headers, both hosts. $0.005 a search.
  - Qwen: `POST dashscope{-intl,}.aliyuncs.com/compatible-mode/v1/responses` with `web_search`
    (Qwen3.5-3.8 / Qwen4 Max / Plus / Flash). Preflight 200, the origin; a 401 carries it. Not the
    Chat Completions `enable_search`: its docs say the OpenAI-compatible protocol returns no
    sources. $10 / 1,000 (Singapore), ~$0.57 (Beijing).
  Not offered: DeepSeek - no web search in its API. A provider whose search endpoint refuses a
  browser is not offered, never routed around. A new one: `ProviderDef.search` (`is`, `rank`,
  `api`, maybe `failure`), `withSearch(...)` capabilities, its engine in `providers/search/` with
  a recorded-shape fixture and tests, its cost sentence (`search.cost<Id>`) in every catalog.
  What a search costs per call is not a token: Settings says it; the search model's tokens are
  counted (phase `search`).
- **Voice: which providers, and how** (checked 2026-11-29: the APIs from each provider's current
  docs, CORS by a preflight with curl from Origin https://agent.dudko.dev, `OPTIONS` with the
  request's headers, no key). Offered:
  - Google: speech to text `gemini-3.5-transcribe` (`@ai-sdk/google`'s transcription model: `POST
    /v1beta/interactions`, the audio inline; preflight 200, the origin, `content-type,
    x-goog-api-key`; not the `-live` models - a WebSocket); read aloud the Gemini TTS models
    (`generateContent`, audio out as WAV; Flash-Lite first; 30 prebuilt voices, `Kore` by
    default). Live 2026-11-29 on a free-tier key: a WebM / Opus and an MP4 / AAC clip were both
    transcribed (87 audio tokens for 3.6 s), the TTS answered WAV;
    `tests/fixtures/voice/google-*.json` are those answers' shapes.
  - OpenAI: speech to text `*-transcribe` (not `-diarize`) and `whisper-1` (`POST
    /v1/audio/transcriptions`, multipart; a mini first); read aloud `*-tts` and `tts-1` /
    `tts-1-hd` (`POST /v1/audio/speech`, MP3; 9 voices, `alloy` by default). Both preflights 200,
    the origin, `authorization` (+ `content-type`). No key here: the shapes are the docs'
    (`tests/fixtures/voice/openai-transcription.json`).
  - OpenRouter, speech to text only (2026-11-29, from `@openrouter/ai-sdk-provider` 3.1.0's source:
    no `transcription` / `speech` model; its chat model sends an audio file part as `input_audio`,
    formats `wav mp3 aiff aac ogg flac m4a pcm16 pcm24` - NOT WebM, which Chrome records). So
    `providers/openrouter-voice.ts` wraps ONE chat completion (the chat model's own `doGenerate`,
    spec v4 - NOT `generateText`: a run-time `ai` import there moved the package into a chunk the
    page's entry loads eagerly, its zod schemas built before `zod-config.ts`, a CSP violation under
    the site's headers; a test pins it) as an AI SDK transcription model (`chatTranscriptionModel`:
    dictation's `transcribe` and the core's `media.transcriptionModel` take it unchanged): the recording decoded on the device (`OfflineAudioContext`) and sent as 16 kHz
    mono 16-bit WAV; bounds before anything goes - 20 MB read, 5 minutes (`too-long`), undecodable
    (`unreadable`), an abort after decoding sends nothing; a fixed instruction, temperature 0, no
    tools, `maxOutputTokens` by the length, no retry; the answer kept to the text between
    `<transcript>` tags (`transcriptOf`) - no tags, cut off (`length`), or longer than 40 characters a
    second + 200 is `no-transcript`, never pasted or handed to the agent. The refusals are
    `VoiceInputError` (`providers/voice-error.ts`), marked `[provider <id> voice <reason>]` and said
    as `voice.notTranscript` / `voice.unreadable` / `voice.tooLong`. Which models: the listing's
    `architecture.input_modalities` has `audio` and the output has text (`ModelInfo.audio`, kept
    with or without tools - never a tier: `isChat` is `tools`; `LISTING_SCHEMA` 3 (4 with Gemini's embedding models, 5 with OpenRouter's); never a router -
    no fixed price, the listing's `-1`). The default: a model whose listing BILLS audio
    (`pricing.audio` → `ModelInfo.audioPrice`) first - it hears it -, then priced before free, the
    cheapest AUDIO (not the text price), the newest. Checked live 2026-11-29 (one call each, through
    the environment's OpenRouter key; the PR's own `chatTranscriptionModel`, a 5 s Russian clip):
    `google/gemini-3.5-flash-lite` (the default by that rule) and `gemini-2.5-flash-lite` wrote it
    word for word ($0.0001 / $0.00007); `meta/muse-ember` - the cheapest by its TEXT price, no audio
    price listed, the default before this rule - heard nothing (0 audio tokens, an empty answer
    after 1,128 reasoning tokens: `no-transcript`). OpenRouter's `:batch` variants answer 404 on
    `chat/completions` and are not kept at all (the listing had 65, 63 with `tools`); a router
    (`openrouter/auto`) is never the image model either. Cost: that model's audio input at
    OpenRouter's listed prices (`voice.sttCostOpenrouter`). No read aloud: no speech model and no
    audio output in the package - Listen stays on the device's voices. The fixture
    (`voice/openrouter-models-audio.json`) carries the live listing's audio prices of that day. Guards: `tests/openrouter-voice.test.ts`, the OpenRouter block of `e2e/voice.spec.ts`
    (+ mutation checks).
  Not offered: Anthropic, DeepSeek - no speech API; Kimi - its API has no ASR or TTS (its help
  page says so); Qwen - its ASR models (`qwen3-asr-flash`, compatible-mode chat completions) are
  not in `/compatible-mode/v1/models` (the recorded listing has none; the app offers listed models
  only) and its TTS answers with a URL on Alibaba's OSS that the page would have to load (another
  host for `media-src`). A provider that refuses a
  browser is not offered, never routed around. A new one: `ProviderDef.transcription` / `.speech`
  (`is`, `rank`, `build` with `providerFetch`, `cost`; `voices` / `defaultVoice` / `format`),
  `withVoice(...)`, its cost sentence (`voice.sttCost<Id>` / `voice.ttsCost<Id>`) in every catalog,
  a recorded-shape fixture and tests, an e2e route (`e2e/providers.ts`).
  What no test here sees: iOS (Safari's `MediaRecorder` gives `audio/mp4` - `audioTypeOf` names
  it, both providers took such a file -, the permission prompt of an installed copy, the
  speech voices of iOS). A change there is checked on a device.
- **Embeddings: which providers, and how** (checked 2026-11-29: the request shapes from the AI
  SDK packages installed and the providers' docs, CORS by a preflight with curl from Origin
  https://agent.dudko.dev, `OPTIONS` with the request's headers, no key). Offered:
  - Google: `gemini-embedding-001` (the default: released, the cheaper; task types
    `RETRIEVAL_DOCUMENT` / `RETRIEVAL_QUERY`) and `gemini-embedding-2`, `outputDimensionality` 768,
    `batchEmbedContents` (100 a request). The listing keeps them (`embedContent`, `embedding: true`,
    no tools - never a chat model; `LISTING_SCHEMA` 4 - 3 was #159's audio models, so a listing it stored is read again). Preflight 200, the origin, `content-type,
    x-goog-api-key`. $0.15 / $0.20 per million tokens.
  - OpenAI: `text-embedding-3-small` (the default) / `-3-large` (`dimensions` 768) and `ada-002`
    (1,536), `POST /v1/embeddings`. Preflight 200, the origin, `authorization, content-type`.
    $0.02 / $0.13 / $0.10 per million.
  - Qwen: `text-embedding-v4` / `-v3` (`dimensions` 768, 10 a request) at the key's region's
    `compatible-mode/v1/embeddings`. Preflight 200, `*`, on both hosts. ~$0.07 per million.
  - OpenRouter (checked live 2026-11-30 by the owner's session - nothing is sent to openrouter.ai
    from a session here; `tests/fixtures/openrouter-embeddings.json` is that day's answer, fields
    only). Its embedding models: `GET /api/v1/models?output_modalities=embeddings` (200,
    `Access-Control-Allow-Origin: *`; `/api/v1/models`' preflight 204, `authorization` allowed) -
    42 models in the chat listing's own shape (`architecture.output_modalities: ["embeddings"]`,
    `pricing.prompt` per token as a string - `"0"` and `:free` for the free ones -,
    `context_length`, `top_provider.context_length`, `supported_parameters` EMPTY on every one),
    two of them `:batch` (left out: the batch API only). NOT `GET /api/v1/embeddings/models` (the
    same 40 models): a browser cannot read it - no `Access-Control-Allow-Origin` on its GET, 404 to
    the preflight from the origin. `list/openrouter.ts` reads it BESIDE the chat listing (after the
    key check; `EMBEDDINGS_LISTING_TIMEOUT_MS` 10 s, then aborted) and it never fails or holds up
    the listing or a key's connection: any failure - the network, a status, a body that is not a
    listing, a 200 with no model that outputs embeddings (an answer that ignored the query) - is
    `Listing.embeddingsUnread`, and `modelsStore.putListing` then keeps the stored record's
    embedding models (`keepEmbeddings`, `models/embeddings.ts`: same provider, current schema);
    with none to keep (a first connection) it stays unread, which `resolveSemantic` reads as not
    known (nothing sent, nothing cleared - never "the model is gone") and Settings says
    (`ks.semUnread`, with "Refresh the list"). The model's zod schema is read FIELD BY FIELD
    (`lenient`: a field that does not fit is unknown - only the id must hold): a model left out of a
    listing would turn a choice of it off. `embedding: true`, `tools: false` (never a chat model:
    every chat path filters on `isChat` = `tools`), the window the smaller of the two, `price.input`
    per million (an empty or non-numeric price is unknown, never free; `LISTING_SCHEMA` 5).
    `POST /api/v1/embeddings` is OpenAI-compatible (`{ model, input }` → `{ data: [{ embedding }],
    usage: { prompt_tokens, cost } }`); preflight from the origin for `authorization,
    content-type, http-referer, x-title`: 204, `*`. Sent by `@openrouter/ai-sdk-provider` 3.1.0's
    `textEmbeddingModel` with NO `dimensions`: no model declares it (`supported_parameters` empty),
    so every one gives its own size (`|native` in the key; bge-m3 1,024 numbers; a live call of
    `openai/text-embedding-3-small` with `dimensions: 768` did shorten, but nothing says it holds
    for the others or for every provider OpenRouter routes to). 32 a request (no documented bound).
    The DEFAULT (`ProviderDef.embeddings.defaultable` = `openrouterDefaultable`; `pickEmbeddingModel`
    takes it from those only, and with none Settings lists them all under "Choose a model…" and
    says why, `ks.semNoAuto` - the switch waits for the person's choice): a model its maker's docs
    call multilingual (read 2026-11-30: bge-m3, multilingual-e5-large, Qwen3-Embedding, Voyage 4 /
    4-large, Cohere Embed 5, Gemini Embedding 2 - `MULTILINGUAL` in `openrouter.ts`, whole ids, so
    never `gemini-embedding-2-preview`), NOT free (`:free` or priced 0: rate-limited, and served
    under the free providers' own data policies), and a window that takes the longest part
    (`EMBEDDING_LIMITS.chunkTokensWorst` 2,420 - the estimate of 2,000 characters at worst, pinned
    to it by a test; so never multilingual-e5-large's 512). English-only models (sentence-
    transformers, gte, e5-*-v2, bge-*-en), pplx-embed (not stated), Titan Text V2 ("optimized for
    English"), Mistral's, OpenAI's, Nemotron's are not defaults (the person may pick any). Then a
    priced model before one of unknown price, the cheapest, ties by id: on the recorded listing
    `baai/bge-m3` ($0.01 per million, 8,194 tokens; tied with qwen3-embedding-8b). The cheapest
    priced overall (0.004-0.005 per million: pplx-embed-v1-0.6b, gte-base, e5-base-v2, minilm,
    bge-base-en) are never it. Similarity floors by the model behind it (`SEMANTIC_FLOORS`:
    `openrouter|openai/text-embedding-3-…` 0.35, ada-002 0.8, Gemini 0.65, bge-m3 0.55, e5 0.8,
    Qwen3-Embedding 0.5, any other the default 0.65 - each justified in `limits.ts`). Cost: the
    listing's `pricing.prompt` (`ProviderDef.embeddings.price(id, model)`). Guards: the OpenRouter
    blocks of `tests/semantic.test.ts`, `tests/listing.test.ts`, `tests/tabs.test.ts` (the store
    keeps them), `e2e/openrouter-embeddings.spec.ts` (+ mutation checks).
  A vector that cannot be kept stops the work (`EmbedFailureKind` `unusable`, `ks.semFail.unusable`,
  until Try again): the embedder refuses an answer whose vectors are not of the size the key asks
  for (`|768`), the worker counts a vector it cannot keep - not numbers, too long, another length
  than those kept or the batch's first (`engine.storeVectors`: `unusable`, apart from `stale` - a
  chunk that changed or went) -, and `embedLoop` stops on one, or on a batch of which nothing was
  kept while no part changed: its chunks would stay pending and be sent, and paid for, again and
  again.
  A connected provider that cannot embed in THIS build is `unknown`, not `gone` (`resolveSemantic`):
  only a tab of another version reads a choice that way, and gone it would turn the choice off for
  every tab and delete the vectors. A KNOWN WINDOW, for one deploy: the build before OpenRouter
  embedded does exactly that - a tab of it left open turns an OpenRouter choice off (`ks.semOffProvider`)
  until the person turns it on again; nothing can change that build.
  Not offered: Anthropic, DeepSeek, Kimi - no embedding API (DeepSeek's package throws for one);
  Cloudflare Workers AI is a removed provider. A new one: `ProviderDef.embeddings` (`is`, `rank`,
  `defaultable`, `maxPerCall`, `dimensions`, `options`, `price` - dated -, `build` with
  `providerFetch`), `withEmbeddings(...)`, a test in `tests/semantic.test.ts`, its models' floor
  in `SEMANTIC_FLOORS`, and every endpoint the browser calls - its listing too - checked for CORS
  from the origin.
- **Scanned PDFs: their pages as pictures** (there is no OCR). `tools/docs/scan.ts` (pure:
  `SCAN_LIMITS` - 20 pages a PDF, the composer's own `maxImages`, ~30k input tokens; a page at
  1568 px / 1.15 MP, the composer's picture bounds, so it sends the page as made; a page's pictures
  decoded only up to 40 MP in all, their lossless filters at most 8 bytes a pixel of it; 512 draws
  a page; 800 KB a page, one retry at a lower quality; 30 s a page (the worker terminated: what a
  decoder held goes with it) -, `scanPlan`
  (a scan: every page; a text PDF that is not `TextBased`: the parser's `pagesNeedingOcr`; the
  first 20, the rest `unsent`), `fitSize`, `pagePicture` (the LARGEST picture the page draws - a
  scanner writes one a page; no vectors), `scanNote` / `scanNoImagesNote` (the model's note:
  which pages are which pictures, which did not go and why, and to tell the person),
  `readScanPages` (the worker job: page by page, `onPage`, a signal and a per-page timeout that
  keep the pages done, every answer checked against the pages asked, the worker terminated in
  every case)), `scan.page.ts` (`scanPage`: one page - its pictures MEASURED, then as stored,
  THE DECODERS' BOUND, the layout, each picture decoded ONCE, then an encoder; the converter
  already in the app, licensed and bundled as before; no new dependency: pdf.js would be ~1 MB more
  for a renderer a scan does not need, since a scan's page IS its pictures). The rule of every
  bound: refused from numbers read BEFORE any allocation or decode, counting what the decoder will
  allocate, never what the dictionary claims alone. `scan.check.ts` (`checkPageStreams`: the
  converter's `extractImages` undoes FlateDecode / LZW / RunLength with NO ceiling of its own - a
  1 MB stream inflating to 1 GB took it 4 s and 4.3 GB -, so BEFORE it is handed the file the
  page's content is walked - forms, Type 3 glyphs, tiling patterns, soft-mask groups, annotation
  appearances, `CHECK_LIMITS.maxDepth` 16 deep - and every image XObject drawn (EVERY definition
  of its object number: the converter's xref may pick another than this reader), its `/SMask` /
  `/Mask`, its `/JBIG2Globals` and every inline image is inflated here with a CEILING from its own
  dictionary - rows x (columns x components x bits) / 8, a PNG predictor's byte a row, 4 KB + a
  64th of slack; before a codec twice the raw samples + 64 KB; a picture whose `/Width` x
  `/Height` (CCITT: `/Columns` x `/Rows`) is past `maxSourcePixels` is not inflated at all -,
  counted and dropped as it comes, and the page in all at most `maxSourcePixels` x 8 bytes; over
  any → `too-large`. What cannot be measured is not decoded: an encrypted file - a password or an
  owner's restrictions; no stream of it is read - is `protected` (the model's note says why and
  that a copy saved without protection, printed to PDF say, can be read; a scan of nothing else is
  refused in `pdf.scanProtected`'s words, a text PDF's chip says it the same way); a content
  stream with a filter or predictor this does not undo, a budget spent, forms past the depth are
  `failed`. `scan.filters.ts`: the five lossless filters with a ceiling -
  Flate by `DecompressionStream` (a broken zlib header tried as raw deflate, as readers do), LZW,
  RunLength, ASCIIHex, ASCII85 - each stage held under it, the last only counted). Left for the
  converter (it alone can close it): a file whose objects THIS reader and the converter's xref
  resolve differently in a way not covered by "every definition" (an object header hidden inside
  another stream's data). `scan.decode.ts` (the converter's raw `extractImages` - its exported
  `./wasm/pdf_to_md.js`: lossless filters undone (measured first, above), CCITT / JBIG2 / JPEG /
  JPEG 2000 still encoded -; `decodedPixels`: what each picture of the page would decode to,
  masks included, from the streams' own numbers - CCITT's `/Columns` x `/Rows`, which its decoder
  fills whatever `/Width` / `/Height` say; JBIG2's SEGMENT HEADERS (`jbig2Pixels`, the image's
  stream and its globals: its decoder fills the page its stream describes - a 64 x 64 picture
  whose page said 46000 x 46000 took it 37 s -, so the page information, every region, a halftone
  grid and a pattern dictionary must fit `/Width` x `/Height` (an unknown height or length is
  larger than anything), the regions together at most `JBIG2_LIMITS.regionsPerPage` 16 times it,
  symbols 65,536 a dictionary, instances 2^20 a text region, segments 65,536 - else Infinity; a
  symbol's own size is coded inside the arithmetic data, not a header: past the counts it is not
  known before decoding, left for the converter); a JPEG's SOF (a height of 0 - given later by DNL
  - is unreadable: Infinity); a JPEG 2000's BOXES (a bare codestream: SOC + SIZ at its start; a
  JP2: ONE `jp2c` box starting with SOC + SIZ, and `jp2h`'s `ihdr` saying the same size and
  components - a SIZ found anywhere else, inside an XML box say, is not the decoder's: a 3 KB file
  with a fake 10 x 10 SIZ before a 12000 x 12000 codestream cost +2.6 GB); colour counted in
  PIXELS, one per four components (`perPixel`: a 600 dpi A4 colour scan, 35 MP, reads, as before;
  the converter's JPEG 2000 decoder took ~1 GB of WebAssembly for one - its business); the larger
  of header and dictionary; an unreadable header is Infinity), summed over the page and refused
  past `maxSourcePixels` BEFORE any decoder runs; `readsHere`: black and white or gray with no
  mask of its own - CCITT (`/K`, `/BlackIs1`, `/EncodedByteAlign` as the filter takes them), JBIG2
  (the converter's codecs module, `initCodecs`), raw 1/2/4/8/16-bit gray, a stencil mask (painting
  where 0, or 1 with `/Decode [1 0]`) - read here and scaled down by AREA AVERAGING straight from
  the packed samples (`downscaleGray`: never the full page in RGBA; looks the same as the browser's
  high-quality downscale, measured: ~65 KB a text page at 0.85); anything else (colour, a picture
  with a mask, JPEG 2000, CMYK) is the converter's PNG / JPEG, decoded by the browser), `scan.pdf.ts`
  (the BOUNDED reader of somebody else's PDF the next two share: objects found by scanning (no
  xref trusted) - an `obj` keyword and the two numbers looked back for, never a regular
  expression that backtracks over a run of digits -, read once per file (a `WeakMap` on the
  bytes: the worker reads its pages one by one), object streams undone, the page tree walked;
  `LAYOUT_LIMITS`: object reads ATTEMPTED (one that fails counts), bytes LEXED (the file: 16 MB +
  2 x its size; a page: 64 MB - a form drawn again is lexed and paid again), bytes inflated,
  operators, nesting, tree depth, a node seen twice, forms; one look for "endstream" past the
  last one), `scan.layout.ts` (`readPageLayout`: the page's `/Rotate` and crop box read FIRST,
  then its content played back for `q` / `Q` / `cm` / `Do` and the fill colour (`g` / `rg` / `k`
  / `cs` / `sc` / `scn`: what a stencil paints), forms followed `maxFormDepth` deep; content it
  cannot follow - a filter or predictor it does not undo (it undoes the five), an encrypted file,
  a budget spent, an inline image, an XObject it cannot read, forms too deep - is `incomplete`,
  WITH the page's `/Rotate` and box; no page found → undefined), `scan.place.ts` (`placePage`:
  the page as one picture, upright - each picture by its CTM and the page's `/Rotate`, the union
  of what they cover, at the densest picture's resolution, then `fitSize`; quarter turns and
  flips only; else the LARGEST picture filling the page, turned by `/Rotate`; past
  `SCAN_LIMITS.maxDraws` (512) draws, or drawn sizes and the page together past
  `maxSourcePixels`, the same fallback with `largestOnly` - the note says so (`ScanOutcome.partial`):
  a page drawing one picture 1,200 times held 1.4 GB before), `scan.worker.ts` (same-origin
  module worker: a white `OffscreenCanvas`, each picture drawn by its matrix - gray pixels as
  `ImageData`, a file by `createImageBitmap`, at the size the PDF gives it; a source drawn
  several times is ONE bitmap (per fill colour, for a mask), closed after its last draw; a stencil
  mask in its fill colour with alpha - opaque where it paints, transparent where it does not, so a
  background picture or another ink's mask shows through - → JPEG; the parser's and the codecs'
  WebAssembly files are the PDF worker's; lazy like it,
  `LAZY_WORKER_ENTRY`). `files/attach.ts` decides: the
  GATE `readsImages` (`ChatScreen`: `runFacts(picks).images !== false`, read at each file - unknown
  tries, as the composer does for a picture) - false: no worker, the note to the model
  (`name.scan.md`) and `pdf.scanNoImages` on the chip; true: the pages as `ConvertedFile.images`
  (the React package attaches them as pictures of "+": its bounds, downscale, `/attachments/` on
  send) with the note and `pdf.scanSeen` ("Scan · pages the assistant sees: 3 of 20"). Stop
  (`ScanReadingLine`, `pdf.scanReading` / `pdf.scanStop`): the pages read so far go; none -
  `pdf.scanStopped`. A text PDF with scanned pages: its text with the note in front, those pages
  as pictures (`pdf.mixedSeen` / `pdf.mixedNoImages`; a listed page that draws no picture is not
  counted - the parser lists thin text pages too). No page readable: `pdf.scanUnreadable`. The
  index leaves `name.scan.md` out beside `name.pdf` (`knowledge/sources.ts`); `ks.scans` and
  `search_files`' description say a scan is not searched. The chip's note wraps (`app.css`).
  Guards: `tests/scan.test.ts`, `tests/scan-codecs.test.ts` (each guard with a mutation check -
  the list is in the pull request that made them, #175: the fixtures of `tests/fixtures/scans/` -
  CCITT G4 (and `/BlackIs1 true`), JBIG2, 1-bit Flate `/Decode [1 0]`, a stencil mask, a stencil
  over a picture, two full-page stencils of two inks, a restricted (RC4-encrypted) scan, 8-bit gray, JPEG 2000, `/Rotate` inherited
  and own in object streams, a page in four strips, and hostile ones; `make-scans.py` makes them,
  its README says how - each read upright at its size by `renderEncoder`, which draws the
  worker's draw list on Node, masks with alpha; and built in the tests: JBIG2 pages and regions
  past the picture, a JPEG 2000 with a fake SIZ, a page drawing its picture 1,200 times, Flate /
  LZW / RunLength bombs in pictures, masks, inline images, forms, glyphs, patterns, groups and
  annotations, inputs that were quadratic for the reader - each refused or read in well under a
  second, the peak memory asserted where it was the harm), `e2e/scan.spec.ts` (a page of text
  drawn on a canvas made into a PDF; the fixtures attached - every page in the request upright,
  read in the browser, the photo under the stencil and the second ink's block there too; the
  request's pictures and their size, the 20-page cap, a DeepSeek model that reads none - no scan
  worker, the note; `SCAN_RENDERS=<dir>` writes renders and the pages as the model gets them; run
  under the site's headers by `test:e2e:site`).
- A new tool that takes a path from the model: `workspacePath` (and `outputPath` for what it
  writes) from `src/files/names.ts`, never the string as given.
- While a new version goes live the page can name a script that is not there: `public/recover.js`
  (a classic script with a fixed name, `<script async>` in `index.html`, part of the offline shell)
  then tries again up to three times (3, 10, 30 s; every `/assets/` file of the page fetched past
  the browser's cache, then a reload) and says "The app did not load. Reload the page to try
  again." - English, as the page it is on. It acts only where the entry never set
  `data-app-started` (`src/main.tsx`, its first statement): a chunk that fails in a running app is
  `src/stale-chunks.ts`'s. Offline, or where `sessionStorage` cannot count, it makes no try. A
  host's build has neither (`hostPage`). The entry must have run by the time the page's `load`
  fires (no top-level `await` in what it imports): `e2e/recover.spec.ts` holds it.
- The site serves `/app/assets/*` revalidated, never `immutable` (the rule also covers the 404 of a
  file a deploy has not brought yet: kept for a year, it is a blank page), and `/app/sw.js` + the
  manifest `no-cache`
  (`apps/site/public/_headers`); `assemble.mjs` checks that `dist/` has the page, the worker and
  a manifest whose `id`, `scope` and `start_url` are `/app/`.
