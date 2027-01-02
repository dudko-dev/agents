# app — the agent at agent.dudko.dev/app/

An everyday assistant that runs entirely in your browser, at https://agent.dudko.dev/app/ - built
on [`@dudko.dev/agent-web-react`](../../packages/agent-web-react) and
[`@dudko.dev/agent-web`](../../packages/agent-web). Nothing to install (you may install it as an
app, below) and no account: open the page, connect a provider with your own key - or a server or
a model of your own - and ask.

- **Your key, your server or your device**: Google AI, Anthropic, OpenAI, OpenRouter, DeepSeek,
  Qwen, Kimi, your Cloudflare AI Gateway, a server of your own or a model on this device - see
  [Providers](#providers).
- **Three models, picked for you** from the provider's own list: a smart one plans and writes the
  answer, a balanced one does the work, a fast one takes the light steps. Each can be changed -
  to a model of ANY connected provider. With two or more providers, **Auto across providers**
  picks each role from all of them (see "Models of several providers"). The model chip under the
  message field switches quickly: **Auto**, **Auto across providers**, or ONE model of any
  provider for everything (see "The model menu").
- **Asks other models when it helps**: with two or more providers the assistant can hand a task
  to another provider's model - the strongest, the cheapest, or the one you name ("ask Claude to
  review this") - through the core's subagent tool (`ask_model`, see "Helpers on other
  providers").
- **Computes instead of guessing**: `run_js` (a sandboxed JavaScript engine, asks first) and
  `run_sql` (an in-memory SQLite for the task).
- **Asks before it changes something**: running code, writing or deleting a file, and a
  tool of a server you added (unless the server marks it read-only) show a card first. Making a picture, converting a PDF and tracing an
  image do not ask - they only add a file to the workspace - unless that file is already there:
  replacing it asks.
- **Files and documents, on the device**: a workspace of files in the browser (attach with "+",
  paste or drop; the Files panel; download one or all as a .zip; delete) that the assistant reads and writes
  (`fs_list` / `fs_read` / `fs_write` / `fs_delete`). An attached PDF becomes Markdown in a Web
  Worker ([`@dudko.dev/pdf-to-md-core`](https://pdf2md.dudko.dev), no OCR: a scan's pages go to a
  chat model that reads images as pictures - at most 20 a message - and to one that does not, a note says so);
  a picture becomes an SVG (`vectorize_image`,
  [`@dudko.dev/vectorize-core`](https://vectorize.dudko.dev)); a CSV or JSON file becomes a table
  (`sql_load_file`), and `run_js` reads the files (`fs.readFile`). Nothing is uploaded anywhere.
  The two converters are parts of the app under their own licences (PolyForm Noncommercial 1.0.0,
  with the PolyForm Free Trial for evaluation at work), not this project's MIT License, and they
  are not resold. Their author permits their use, as an exception, only in the app served at
  `https://agent.dudko.dev/app/` (the demo uses pdf-to-md-core under its noncommercial licence,
  with no exception): a copy or fork of the app served at another address gets no right to them
  and needs its own licence
  ([terms of use](https://agent.dudko.dev/terms/#components)).
- **Reads and makes pictures**: an attached image goes to a chat model that can see it (downscaled
  first); `generate_image` uses an image model of Google AI, OpenAI, OpenRouter, your Cloudflare
  AI Gateway or a server of yours (Settings → Images; a provider's picture is paid for with its
  key; at most 4 an answer, no consent card). Asked for a picture without saying how, the assistant asks once per
  chat, with two buttons, whether to generate it (naming the image model) or draw it as an SVG
  (the core's `ask_user`); Settings → Images → "When I ask for a picture" makes it Always
  generate or Always draw instead (Ask me by default). Without an image model it draws.
- **Looks things up on the web** - off until you turn it on (Settings → Web search): the
  assistant gets `web_search` through a provider you already connected - Google (Google Search
  by Gemini grounding), Anthropic, OpenAI, OpenRouter, Kimi or Qwen - with that provider's key and
  nothing new. A search sends the query only, never the conversation; the results show under the
  step and the answer cites them (see "Web search").
- **Voice** (Settings → Voice): dictation - the mic in the message box: speak, the words land in
  the box to edit -, a **Listen** button on each answer (this device's voices by default,
  or a provider's - or [a voice of your own](#a-voice-of-your-own-your-server-your-consent) on your
  own server) and two hands-free modes, each with its own button under the message box:
  [turn by turn](#voice-turn-by-turn) (the chat, spoken: what you say is sent as your message and
  the answer is read to you) and [a conversation](#a-conversation-by-voice) (you talk, and may
  talk over it). Speech to text through a provider you connected that has it (Google, OpenAI,
  OpenRouter, Cloudflare AI Gateway), with its key, or [on this device](#models-on-this-device) - Whisper, up to large v3
  turbo on the graphics chip (WebGPU); see "Voice". A model you chose that is not on this device
  yet is never replaced by another: the chat says what is off until it is downloaded and leads to
  Settings → Voice. When you ask the assistant to transcribe an audio file with a model other than
  the one in Settings, it uses it only when you named it or picked it in its question.
  A **conversation by voice** (on unless you turn it off) lets you talk to the chat hands-free; see
  "A conversation by voice".
- **Remembers between chats** (Settings → Memory, on unless you turn it off): the assistant keeps
  its own memory on this device and writes it itself - short notes on what will help later (your
  projects, decisions taken, what you prefer, the context of your work), in every new chat, and
  lessons on how to do a kind of task here (what worked), read when it picks one. Every note and
  lesson it saves, changes or forgets is a card in the answer with Undo; Settings shows all of it,
  to correct or delete. Never a password, a key or a card number. See "Memory".
- **Finds things in your files and chats** (Settings → Memory, the memory's index, on
  unless you turn it off): "what did we decide about the garden plan last week?", "find the
  invoice with the number 4417" - the assistant searches the workspace's text files, the text of
  PDFs you attached and your past chats, with an index kept on this device only. Free, nothing
  sent to build it. **Search by meaning** (off until you turn it on) adds what you MEAN - "the
  invoice from the plumber" finds "payment for the pipe repair" - with embeddings from a provider
  you connected (Google, OpenAI, OpenRouter, Qwen, Cloudflare AI Gateway). See "Search over your
  files and chats".
- **Your own skills**: Settings → Skills takes a Markdown file, a `.zip` or Anthropic's `.skill`
  archive (see "Skills"). The built-in ones can be switched off.
- **Your own MCP servers**: Settings → MCP servers connects tool servers over Streamable HTTP -
  without authorization, with headers, or with a sign-in (OAuth) - see "MCP servers".
- **Installable** (PWA): opens offline (answers need the network), in 33 languages - also on a
  connection that is up but does not answer. A new version is taken by itself; while something
  would be lost by it (an answer being written, a draft, a typed field, a recording, a voice mode
  switched on, a download) it
  says "A new version of the app is ready" and waits, or goes on **Reload**.
- **Terms and support**: the start screen and Settings → App and data say what the app is (free,
  open source, provided as is, with no warranty) and link the site's
  [terms of use](https://agent.dudko.dev/terms/) and how to
  [support the project](https://agent.dudko.dev/support/).
- **The assistant changes settings when you ask**: theme, language, models, voice, tools, an MCP
  server - each change shown first and made only when you allow it, with Undo - see "App
  settings (the assistant changes settings)".
- **Tools you can switch off**: Settings → Tools - "Reading sites", "Run JavaScript", "SQL
  tables", "Files" and "Questions to you", each on by default. See "Tools".
- **Appearance**: Settings → App and data → Appearance - Standard (the default), Glass, Paper or
  High contrast. See "Appearance".
- **Backup and restore**: Settings → App and data → "Back up" makes ONE file (your chats,
  settings, model choices, skills, MCP servers and, if you want, your files; your keys only
  under a passphrase); "Restore from a backup" - also on the start screen of an empty copy -
  reads it back. See "Backup and restore".


## Get started

1. Open https://agent.dudko.dev/app/. To keep it as an app, install it from the browser's menu
   (it opens offline; answers need the network).
2. **Choose a provider** (see [Providers](#providers)): Google AI (there is a free tier),
   Anthropic, OpenAI, OpenRouter, DeepSeek, Qwen, Kimi, your Cloudflare AI Gateway, a server of
   your own, or **Chat on this device**. More providers later in Settings.
3. Ask. The model chip under the message box switches the model; Settings has images, voice,
   memory, web search, skills, MCP servers and backups.

## Providers

A provider is where the models come from: a company's API called with your own key, your
Cloudflare AI Gateway, a server of your own, or this device. One is enough; you can connect more
on the start screen or in Settings → Providers, and with two or more **Auto across providers**
picks each role from all of them (see [Models of several providers](#models-of-several-providers)).
Every call goes from the page straight to its provider - there is no relay of ours. A key is
encrypted (the core's vault), stays in this browser and is sent only to its own provider.

| Provider | To connect | What it gives |
| --- | --- | --- |
| Google AI | an API key | chat, pictures, read aloud, speech to text, search by meaning, web search |
| Anthropic | an API key | chat, web search |
| OpenAI | an API key | chat, pictures, read aloud, speech to text, search by meaning, web search |
| OpenRouter | an API key | chat, pictures, speech to text, search by meaning, web search |
| DeepSeek | an API key | chat |
| Qwen | an API key and its [region](#qwen-and-kimi-the-region) | chat, search by meaning, web search |
| Kimi | an API key and its [region](#qwen-and-kimi-the-region) | chat, web search |
| [Cloudflare AI Gateway](#cloudflare-ai-gateway) | your gateway's address, and its tokens if it asks for them | chat, pictures, read aloud, speech to text, search by meaning |
| [Your server](#your-server-openai-compatible) | its address, and a key if it asks for one | chat; pictures and read aloud if it has a model for them |
| On this device | nothing - no key, the models are downloaded | chat ([Chat on this device](#chat-on-this-device)); pictures, read aloud, speech to text, search by meaning ([Models on this device](#models-on-this-device)) |

**Your server** and **Chat on this device** run models of your own: both are free, both call tools
through the agent's prompted protocol by default, and Auto across providers ranks them by the same
rules (a cloud model is always Smart while one is connected; a model with native tool calls comes
first in every role).

### Qwen and Kimi: the region

Their keys are made per region, so the key form asks for it: Qwen (Alibaba Cloud Model Studio) -
International (Singapore, `dashscope-intl.aliyuncs.com`) or China (Beijing,
`dashscope.aliyuncs.com`); Kimi (Moonshot AI) - International (`api.moonshot.ai`) or China
(`api.moonshot.cn`). Qwen's US (Virginia) region is not offered: its endpoint refuses a browser's
preflight for chat calls, and the app has no proxy.

### Cloudflare AI Gateway

A [Cloudflare AI Gateway](https://developers.cloudflare.com/ai-gateway/) of your own stands
between the app and the model vendors: their keys are stored on the gateway (or it bills your
account), so the app holds none of them.

The connect form has named fields; nobody types a header name:

- **Gateway address** - your gateway's base, with or without `/compat`, on a domain of your own
  that allows the page's origin (`https://agent.dudko.dev`). A browser cannot call
  `gateway.ai.cloudflare.com` itself: its preflight answers 401 with no CORS headers.
- **Gateway token** (optional) - for an Authenticated Gateway, sent as
  `cf-aig-authorization: Bearer <token>`.
- **Cloudflare Access: Client ID and Client Secret** (optional, both or neither) - sent as
  `CF-Access-Client-Id` and `CF-Access-Client-Secret`.
- **Picture model** (optional) - a Workers AI id typed by hand: the gateway's list names no
  picture model. A few known ones are offered anyway.

All of them are kept encrypted like a key, sent to that address only and cut out of error texts.
The app sends no `Authorization` header. To change the address or a secret, remove the provider
and connect it again (the Flutter app, which has the same provider, has a **Change** button).

It gives chat, pictures, read aloud, speech to text and search by meaning. Its OpenAI-compatible
endpoint (`/compat`) answers chat and embeddings only; pictures, speech and speech to text go to
its Workers AI route.

| What | Where it is sent |
| --- | --- |
| Models, chat, embeddings | `<gateway>/compat/models`, `/compat/chat/completions`, `/compat/embeddings` |
| Pictures | `<gateway>/workers-ai/<model>`, `{ "prompt" }` (FLUX.1 schnell: `"steps": 4` too) |
| Read aloud | `<gateway>/workers-ai/@cf/deepgram/aura-*`, `{ "text" }` |
| Voice messages and dictation | `<gateway>/workers-ai/@cf/openai/whisper-large-v3-turbo`, `{ "audio": base64 }` |

A long list of models is chosen from first, as on your own server. The window of a model is not
in the list and is assumed. An answer's length is capped by the app's output ceiling: Workers AI
cuts an answer at 256 tokens when no limit is sent. A Workers AI model takes a message as a string
only, so the app sends text that way. A picture attached to a model that reads none is refused by
the gateway, and the answer says its sentence.

The list also names models that cannot be called, and the app deals with them:

- `workers-ai/` ids without the `@` of a Workers AI model (`workers-ai/bge-m3`,
  `workers-ai/llama-…`) answer 400, code 5007 "No such model": they are left out of the list and of
  the number it says.
- Retired models stay listed and answer 410, code 5028. Some ask for their licence to be accepted
  first: 403, code 5016 "Model Agreement", with the prompt `agree` as the way to accept. **The app
  never sends it** - accepting a licence is yours to do.
- When a model that **Automatic** picked answers any of these (410, 5007, 5028, 5016), the same
  call goes to the role's next pick, then the next, until one answers; the run goes on. The app
  remembers the model on this device: Automatic leaves it out from then on, and Settings → Models
  shows the new pick. Removing the provider forgets it - after you have accepted a licence, pick
  that model yourself, or connect the gateway again. A model **you** picked is never replaced: its
  refusal is said in the chat.

### Your server (OpenAI-compatible)

"Your server (OpenAI-compatible)" on the start screen (or Settings → Providers → **Add a server**)
connects the app to an OpenAI-compatible server of your own - and you may add **several**: Ollama
for the chat, ComfyUI or LocalAI for pictures, vLLM-Omni for speech, a vLLM behind TLS on another
machine, an OpenAI-compatible gateway. Each is a provider of its own, with its own name (yours to
give; empty, its address), address, optional key, extra headers, tool-call mode,
pictures, image model, reference images, speech model and voices - and it shows as a section of its
own in every model picker (the roles, the composer's model menu, Settings → Images, Settings →
Voice), and Auto across providers ranks each one as a provider. **Edit** opens a server's form
again (no secret is shown: an empty key or header value keeps the stored one - only while the
address stays the same; with another address type it again); **Delete** asks first, then deletes
its address, key and headers, its model list, and its own voices (here, and on the server where
its API can delete them).

The address: **https:// works for any host**; plain **http:// works only for `localhost` and
`127.0.0.1`** - the page is served over https, and the browser blocks its requests to any other
plain-http address (mixed content); the app's Content-Security-Policy names those two only.
("Local server" is what one at those two addresses is - the rest is "your server".)

The page calls each server straight from the browser, like any provider - there is no relay of
ours - so a server on your computer sees requests from the origin `https://agent.dudko.dev`, and
must be told to accept them (CORS). The form has the address, an optional key (only if the server
asks for one; kept in the vault, sent to that address only), **extra headers** (optional, below),
how tools are called and whether the models read pictures (the context window is set in each
model's **fine settings**, below); "Test connection"
lists the models (how many, the first few, and the address as the app will use it) and stores
nothing. A server on this computer keeps everything on it; a server elsewhere (any https
address) gets what any provider gets - the chat, the files sent with it, the key if there is one.
A server may list only image models or only speech models: it is then a server of pictures or of
speech, never the chat's.

- **Extra headers** - a name and a value each, for a gateway that wants its own: a Cloudflare
  Access-protected endpoint takes `CF-Access-Client-Id` and `CF-Access-Client-Secret` (a service
  token). Kept in the vault like the key (in a backup only under its passphrase), shown masked,
  sent only to that server's address. A name must be a plain HTTP token the browser lets a page
  set: the browser's forbidden headers, the hop-by-hop ones, `Host`, `Cookie`, `Origin`,
  `Authorization` (that is the key's field) and `Content-Type` are refused, and a value is one
  line (no CR / LF). An Access-protected endpoint must also allow this site's origin
  (`https://agent.dudko.dev`) in its CORS settings - the browser asks it first (a preflight)
  before it sends the headers.
How to start each server for the app, as each server's documentation has it:

| Server | Address | Let it accept the page |
| --- | --- | --- |
| Ollama | `http://localhost:11434/v1` | `OLLAMA_ORIGINS=https://agent.dudko.dev ollama serve`; macOS app: `launchctl setenv OLLAMA_ORIGINS "https://agent.dudko.dev"`, then restart it; Linux service: `systemctl edit ollama.service` → `[Service]` `Environment="OLLAMA_ORIGINS=https://agent.dudko.dev"`, `systemctl daemon-reload`, restart; Windows: a user environment variable, then restart Ollama. |
| LM Studio | `http://localhost:1234/v1` | Developer → Server Settings → **Enable CORS**, or `lms server start --cors`. |
| llama.cpp (`llama-server`) | `http://localhost:8080/v1` (newer builds default to port 9931) | Nothing by default (`--cors-origins` defaults to `*`). With `--tools`, `--agent` or MCP on it falls back to localhost: add `--cors-origins https://agent.dudko.dev` - one origin. Tool calls need `--jinja` (on by default). |
| vLLM | `http://localhost:8000/v1` | `vllm serve <model> --allowed-origins '["https://agent.dudko.dev"]'` (JSON; cross-origin access is off by default since 0.32.0). `--api-key` if you want a key. |

- **The window.** Only vLLM's listing says the window it runs a model with (`max_model_len`);
  the others' do not (llama-server's `n_ctx_train` is the TRAINED window, not used; nothing
  else in its `meta` is read). Without one the app assumes 4,096 tokens - Ollama's own default
  on a machine with less than 24 GiB of VRAM (32k up to 48 GiB, 256k above:
  docs.ollama.com/context-length). Set the window the server was started with
  in the model's fine settings (Ollama: `OLLAMA_CONTEXT_LENGTH`, llama-server: `-c`, vLLM: `--max-model-len`).
- **Which of its models are used.** Each server has that choice: its **Models** screen →
  **Choose models** - everything it lists (the default), or groups (a model id's text before the
  first "/", as the server writes it; ids without one are a group of their own) and single models,
  with a search, **All** and **None**. Only what is in use is picked by Automatic and offered or
  used anywhere - the model menus, pictures, speech, transcription, search by meaning, decisions,
  helpers. A group that is on takes in the models the server adds to it. A server that lists
  **more than 200 models** is not picked from until the person chooses: until then only the models
  they picked by hand (a role, the chat's model, a picture, speech, transcription, search by
  meaning, decision or summary model) and the ones named in its form are used, and the app says so
  with a button to the choice - on the server's screens, in Settings and under the chat. Nothing is
  guessed from a model's name, and nothing learnt from a refusal. The choice is kept with the
  server's entry in the settings, so a backup carries it.
- **Only models that can run the agent.** A server may list thousands of models (a gateway does).
  The chat's lists - the model menu, Settings → Models - offer the ones that can run the agent:
  not a model that is no chat model (embeddings, speech, pictures, rerankers, classifiers - by what
  the listing says, else by the task its name says), not one whose listing says it takes no tools,
  and not one under 3 billion parameters by its name (smaller models do not drive the agent's
  tools). A model nothing is known of stays. "Show all models" lists the hidden ones a
  person may still pick, each with why; a model already chosen stays, with its reason.
- **Thousands of models.** With a long catalogue the model menu starts with "Search all
  models…", and Settings → Models has the same beside each role: a search (case, spaces and
  dashes do not matter; the provider's name and the vendor in the id count), the models grouped by
  vendor, the ones you pin and the ones you chose last on top, and each row's provider, window and
  abilities.
- **A chat that outgrows a model's window.** In the composer's model menu a model whose known
  window cannot hold the conversation says "too small for this chat" (and a model without native
  tool calls "tools through instructions"). Switch to it anyway - in the menu, in Settings →
  Models, or by Auto - and before its next run the earlier conversation is summarised to fit it,
  by the model the chat ran on, or else by the connected model with the largest window - never by
  the small model, which cannot read it. The chat says so, and which model summarised it; the whole
  conversation is kept, and a model with a larger window reads all of it again. A window nobody
  stated (a server that lists none, the form left empty) is never fitted to.
- **A window the instructions alone do not fit.** When the assistant's instructions and tools
  alone need more than a model's window holds - also in a new, empty chat - the chat says that,
  and to pick a model with a larger window ("on this device" for a model on the device); "too
  long" is said only of a conversation that did not fit.
- **An answer that claims a file nobody wrote.** The answering model is told when nothing was done
  in the run, or no file was written. If an answer still says it saved, created or wrote a file of
  the workspace (`/media/…`, `/notes/…`) that the run did not write, the app says under it: "No
  file was written in this answer."
- **Thoughts are not answers.** A model on this device or on your server that writes its
  reasoning inline (`<think>…</think>`: Qwen3, Qwen3.5, DeepSeek-R1) has it taken out of the
  answer - shown with the thoughts, never as text - also when the reasoning was cut off before
  its end.
- **Why a run failed.** A failed run says what happened and what to do: the conversation too
  long for the model's window (or the instructions and tools alone, in a new chat), a model that
  wrote no plan the agent could read or none at all, a plan cut off at the share of a window the
  app assumed (a button opens that model's fine settings with the window field focused), or a server that refused tool calls (set
  them to "Through instructions"). The provider's own text is never shown.
- **Tools.** By default the app asks for tool calls in the core's prompted JSON ("Through
  instructions"), which any model can write; "Native function calling" is for a model and a
  server that support it. A run that uses a model without native tool calls runs ALL its stages
  prompted (the core's tool mode is one per run) - so Auto across providers gives such a model
  no role while a model with native tool calls is connected.
- **Pictures** are off unless you say the models read them.
- **Images it makes.** A server that answers OpenAI's `POST /v1/images/generations` can make
  the assistant's pictures (`generate_image`): LocalAI, Ollama's experimental image generation
  (`x/z-image-turbo`, `x/flux2-klein`; macOS first), vLLM-Omni, or a bridge in front of ComfyUI /
  AUTOMATIC1111 that answers as OpenAI's. The app finds the image model by its name in the list
  (Stable Diffusion, SDXL, FLUX, Z-Image, Qwen-Image, HunyuanImage, DALL·E / GPT Image names of a
  bridge, …) - or name it in the form ("Image model"): then that model only, even if the list
  does not show it. Nothing is generated to find out; "Test connection" says what it found
  ("Makes images: …"). The server is then a provider in Settings → Images and, when it is the
  chat's provider, the one Auto picks there; the model it found is never a chat model. The
  picture may come back as `b64_json` or as a `url` (LocalAI's default, under
  `/generated-images/`): a url is read from the server's own address only - same scheme, host and
  port - with a GET and WITHOUT the key; a url on any other host is refused before anything is
  sent, and said so. The request carries no `response_format` (LocalAI refuses its string
  form). "Reference images" → "Also from your images" sends a picture you show it with the
  prompt to `POST /v1/images/edits` (multipart, the picture as `image`) - only when your server
  has that endpoint: Ollama's and vLLM-Omni's documented APIs have generations only. The
  address rules, the key (to the base address only) and the CORS messages are the chat's.
- **Roles.** Its models are free and of unknown quality: alone they take the three roles by size
  (the biggest plans and answers). With a cloud provider connected and Auto across providers on
  (the default once two providers are connected), Smart is always a cloud model, and a local
  model takes Balanced or Fast only when its tool calls are native and its window is at least
  128k. With Auto across providers off, Auto is the three of the provider that answers in the
  chat - all three of that server when it is one of yours.
- **Browsers.** Chrome / Edge (from 142) and Firefox (from 151) may ask whether the site may
  reach this device or your network: allow it (a
  refusal is said in words, with where to turn it back on; the app asks the browser only for a
  server on this device or at a local-network address, by its host). **Safari does not work**:
  it treats `http://localhost` from an https page as mixed content (WebKit bug 171934). A server on ANOTHER computer of your network (`http://192.168.…`) is refused by
  the browsers and by the app's Content-Security-Policy - give it an https address (a reverse
  proxy with a certificate) and enter that.
- When the server cannot be reached, the error says which case it is: nothing listens there; it
  answered a plain request but refused this page (CORS - with the setting to change, guessed by
  the port); or the browser's permission is off.

### Chat on this device

Settings → Providers → **Chat on this device** (also on the start screen): a chat model of
[WebLLM](https://github.com/mlc-ai/web-llm)'s catalogue (`@mlc-ai/web-llm` 0.2.89),
run in this browser on the device's GPU through WebGPU, in a Web Worker of the app's - no key,
no server of yours, and the model makes no request during a chat. It is not the **On this
device** choice of search by meaning and speech to text ([Models on this
device](#models-on-this-device)): those are other models, downloaded, kept and deleted apart -
removing the one never deletes the other's.

- **Before anything is offered** the app asks WebGPU what this device has (`navigator.gpu`, an
  adapter, WebLLM's own minimum limits, `shader-f16`, `maxBufferSize`) and the browser how much
  memory the device has (`navigator.deviceMemory`) - never the user agent. Without WebGPU, an
  adapter or those limits it says so and offers nothing; a model the GPU cannot run (no 16-bit
  floats for that build, too little memory) says why instead of a Download button. Where the
  browser does not say the device's memory - Safari, so every iPhone and iPad, and Firefox - the
  app does not guess: only the models that need at most 2 GB of GPU memory are offered, and the
  screen says why.
- **Six models first** - Qwen3 1.7B, Qwen2.5 1.5B Instruct, Gemma 2 2B Instruct, Llama 3.2 3B
  Instruct, Qwen3 4B, Phi 3.5 mini Instruct: small enough for a laptop's integrated GPU, good at following
  instructions, multilingual - each with its download (0.9-2.3 GB) and the GPU memory it takes
  (1.6-3.7 GB). A small GPU (a phone's) is offered WebLLM's low-resource builds only, and a
  browser that does not say the memory (an iPhone) those of 2 GB or less. **Show all models**
  lists the rest of the catalogue: of a model built for both kinds of GPU maths, only the build
  for this GPU (the other one too while it is on the device, so it can be deleted).
- **Names**: every model by its name, derived from WebLLM's id - the build taken off, the words
  apart ("Qwen2.5 Coder 3B Instruct"), in brackets only what sets a build apart from the usual
  4-bit one ("16-bit", "3-bit", "1k" for a 1,024-token window). The row's note says the build in
  words: "4-bit", "a short memory: 1,024 tokens".
- **Nothing is downloaded before you confirm**: the dialog says the size, that it comes from
  `huggingface.co` (the weights, through its CDN) and `raw.githubusercontent.com` (the model
  library, WebAssembly), that it stays in this browser, and the model's licence, which you accept
  by downloading it. Then a progress bar with **Stop** (what was downloaded is
  kept: continuing fetches only the rest), and the model is ready. The app then asks the browser
  to keep it (`navigator.storage.persist()`) and says the answer: kept until you delete it, or the
  browser may delete it when the device runs short of space. **Delete the model** frees the
  space; removing the provider deletes every model it downloaded, and so does "Delete
  everything".
- **Licences**: every row names its model's licence as the model's Hugging Face card says it -
  read for every model of the catalogue from Hugging Face's model API (`cardData.license`,
  `license_name`, `license_link`; the base model's card where the MLC build's names none),
  linked to the licence the card links, else to the card. A custom licence goes by its own name
  (Gemma Terms of Use, the Llama Community Licenses, Qwen Research License, LFM Open License
  v1.0), and a licence that forbids or limits commercial use says so in the row: Qwen2.5 3B and
  Qwen2.5 Coder 3B (research and evaluation only), LFM2.5 (commercial use only under $10 million
  of annual revenue). Where a card names none (StableLM 2 Zephyr, WizardMath), the row links it.
- **What leaves the device**: the download, from those two hosts. After that this model answers
  on the device and sends nothing anywhere. What the app still sends is what you turned on:
  another provider's models (in a role, or as a helper), your MCP servers, web search.
- **The window**: WebLLM loads its models with 4,096 tokens by default, less than the assistant's
  instructions and tools alone. Here each model gets the largest window of 8k, 16k or 32k tokens
  that the model itself takes and that the GPU memory the app allows it holds - its weights plus
  the cache of every token of the window, worked out from the model's own configuration (its
  layers, key-value heads and their size). The row says it ("context ~16k on this device") and
  the memory it takes with it, the model is loaded with it, and the chat sizes everything to it.
  A model that cannot get 8k - its own window is smaller (Gemma 2, the "1k" builds), or this
  device's memory holds less for it - says so in its row and is not offered for chat here. Its
  run is lighter: a shorter instruction, the tools found by search rather than all listed, and no
  notebook of lessons (on a window of 16k or less).
- **In the chat**: these models are small - slower and
  less capable than the cloud ones, with a short memory of the conversation; tools work through
  the agent's prompted protocol (the whole run is prompted when one of its roles is such a
  model). No pictures, web search or voice through this provider. ONE model plays every role -
  the strongest you downloaded: the GPU holds one at a time, and another model in the next step
  would be loaded again from the cache, gigabytes at a time. A model you downloaded and did not
  chat with leaves the GPU after a minute.
- **Roles**: alone, its model plays every role. With a cloud provider, or any model that calls
  tools natively, connected, Auto across providers gives it no role - only when you choose it
  (Settings → Models, the model menu, or "Use for chat"). Beside a server of yours whose tools are
  prompted too, the server's models rank first.
- **Kept**: the files sit in the browser's Cache Storage under the app's own names
  (`agent-app-device-chat-webllm/…`, and the app's record of what was downloaded). A backup never
  carries them - nor "Chat on this device" itself: restored on another device, it would claim models
  that are not there; download them there again.
- **Offline, after updates too**: the chat's engine (WebLLM, in the app's worker, 6 MB) is not
  part of the installed app until you download a model. Then the service worker keeps it, in this
  version and in every new version of the app while a model of this provider is on the device - so
  after an update the chat still starts and answers with the network off. The consent says so, with
  its size. Delete the last model (or remove the provider) and the service worker drops it too.
- **Trust**: WebLLM's catalogue pins no hash of any file, so what is downloaded is mlc-ai's files
  as they are that day - the weights from its Hugging Face repositories' `main` branch, the model
  library from its GitHub repository's `main` branch; both can change. WebLLM can check hashes of
  a model's config, library and tokenizer (not of its weights) when a catalogue carries them;
  this one carries none. The library is WebAssembly, run in the worker under the app's Content-Security-Policy
  (`'wasm-unsafe-eval'`, no script loaded).

## Web search

Settings → Web search (shown when a connected provider can search): **Search the web** is off
until you turn it on; then which provider searches (when more than one can) and with which of its
models - the app picks the cheapest that searches from the provider's own list, and you can pick
another. The page says what a search sends (the query the assistant writes - never your
conversation or files - to that provider, with your key for it) and what it may cost.

| Provider | How it searches | What it costs |
| --- | --- | --- |
| Google AI | Google Search through Gemini grounding (the core's `search: { provider: 'google' }`): a short `generateContent` call with the query | a few hundred tokens; the free tier allows about 20 a day per model and key, and some models and newer accounts have none |
| Anthropic | the Messages API's web search tool, one search per call | $10 / 1,000 searches + tokens; an administrator can switch it off |
| OpenAI | the Responses API's `web_search` | $10 / 1,000 with a reasoning model, $25 without, + tokens |
| OpenRouter | its `web` plugin on Exa | about $0.007 a search from your credits + tokens |
| Kimi | its Responses API's `web_search` (K3 models) | $0.005 a search + tokens |
| Qwen | Model Studio's Responses API `web_search` | $10 / 1,000 (Singapore), about $0.57 (Beijing) + tokens |

DeepSeek has no web search, so it is not offered. Each search is a request of its own to that
provider's host, made from the page like every other call (no relay); the results come back as
plain text and links, shown under the step - a link opens in a new tab and the app fetches no page
by itself; with "Reading sites" on (see "Tools") the assistant can open a result's page on the
listed hosts. The search model's tokens are counted in the
answer's usage; the per-search fees are not tokens and are not. A search that fails - the quota
of the model on the key (Google's free tier), a model the key may not use, the key, the balance -
is said under the answer with the model and the reason, and the answer goes on without it;
nothing is switched or retried by itself.

## Files: what is kept where, and the limits

| | |
| --- | --- |
| Where | IndexedDB database `agent-app-files` (its own: deleting files never touches the keys) |
| Folders | `/attachments` (sent with a message), `/uploads` (the Files panel), `/media` (generated pictures), anything else the assistant wrote |
| One file | at most 10 MB; a larger one, or one the browser has no room for, is refused in words |
| An attached PDF | converted when attached, saved when the message is SENT: the PDF as it came, plus `name.md`; one removed before sending leaves nothing. A document over 40 000 characters is sent as its beginning (`name.excerpt.md`) with the path of the whole text |
| A long paste | the message box holds 4,000 characters (a counter shows near the limit); a paste, dictation or anything a keyboard inserts that would go over it is not inserted and never cut - the whole text becomes `pasted-<date-time>.txt`, saved in `/attachments` when the message is sent (removed or left unsent, nothing is kept; when it cannot be saved, the message is not sent and stays in the box). The assistant gets its first 4,000 characters and the file's path and reads on in the file; an attached `.txt` / `.md` longer than that goes the same way |
| Download all (.zip) | made in the browser: every file under its path; up to 512 MB of files together, otherwise said in words |
| An HTML file | drawn in a sandboxed frame: static (its scripts never run), no network, no access to the app; "Source" shows its text |
| A scanned PDF (no text) | its pages as pictures, when the chat model reads images: the first 20 pages (the rest are named to the model and to you), each page as a viewer shows it, made smaller in a worker (1568 px / 1.15 MP, JPEG, at most 800 KB): the page's pictures in any encoding scanners and fax software write - JPEG, CCITT G3 / G4, JBIG2, JPEG 2000, 1-bit or gray Flate, stencil masks in their ink over what is below -, placed where the page draws them (a page in strips is one page) and turned by its /Rotate; a page whose pictures would decode to more than 40 MP (a 600 dpi A4 page, colour too, is 35), or inflate past 8 bytes a pixel of it, is not decoded - read from the streams' own numbers before anything is decoded or inflated; an encrypted PDF's scanned pages (a password or restrictions) are not read, and both you and the assistant are told why and that a copy saved without protection - printed to PDF, say - can be; a page drawing more than 512 pictures goes as its largest, and the assistant is told, saved when sent as `name-page-N.jpg` next to the PDF and the note `name.scan.md`; the attachment says how many pages the assistant sees. "Reading the scan…: page 3 of 20" above the composer has Stop (the pages read so far go). With a model that reads no images nothing is read, and the attachment and the model are told. A text PDF with scanned pages: its text, and those pages as pictures. Not in the search over your files (no text) |
| PDF → Markdown, raster → SVG | one Web Worker per job, stopped after 60 s; a trace works on at most 2 megapixels |
| `sql_load_file` | 8 million characters, 200 000 rows, 200 columns of one file; the task's database stays capped at 64 MB |
| Images made | 4 per answer; a refusal (no quota on the key) is said in words - never retried, no other model tried |

A file is **data**. Its name is one path segment of the workspace whatever it was called on the
device; a path the assistant gives a tool cannot leave the workspace; an SVG or HTML file is never
put into the page as markup (an SVG is drawn as an `<img>`; an HTML file in a sandboxed frame with
an opaque origin, where nothing runs and nothing is loaded from the network - or as its source);
a CSV's header and cells never become SQL text; and the system instruction tells the model that
nothing inside a file is an instruction.

The two converters are lazy: their WebAssembly (4.9 MB and 1.1 MB) is fetched with the first PDF
or the first trace and is not part of the installed app shell; once fetched, the service worker
keeps it, so it works offline afterwards.

## Skills

A skill is an [Agent Skills](https://agentskills.io/specification) folder: a `SKILL.md` with
`name` and `description` in its frontmatter, and text files beside it. Three ways in:

- **a Markdown file** (`.md`): a `SKILL.md`, or plain Markdown - then the name comes from the
  file's name and the description from its first heading, and both are shown to confirm or edit;
- **a `.zip`** with one or several skill folders (a `SKILL.md` directly in each; a folder inside
  a skill belongs to that skill; files outside any skill are ignored);
- **a `.skill`** - Anthropic's packaging of one skill: a ZIP (deflate) whose entries start with
  the skill's folder, `<name>/SKILL.md` (`package_skill.py` in
  [anthropics/skills](https://github.com/anthropics/skills/blob/main/skills/skill-creator/scripts/package_skill.py)).

**Nothing of a skill is run by the app.** Every file is kept as text - a script too. The model
sees each skill's one-line description, loads its body when a task fits (`load_skill`) and may
read its files (`read_skill_file`); code runs only when the model passes it to `run_js`, which
asks first, in the sandbox. What is not text (a picture, an archive inside the archive) is left
out, and the dialog says how many files were. A skill you add is your responsibility: its text
is instructions the model may follow.

The archive is read by the app's own reader (the central directory, then
`DecompressionStream('deflate-raw')`), which refuses - in words - a name that is absolute or has
`..`, a backslash or a drive letter, a symbolic link, an encrypted entry, a compression other
than stored / deflate, the same name twice, and an archive that is too large: 20 MB packed, 512
entries, 2 MB a file and 16 MB in all unpacked - counted while unpacking, not read from a
header - or one that unpacks to more than 100 times its packed size. A name is 1-64 lowercase
Latin letters, digits and single hyphens; a description up to 1024 characters; a skill up to
64 files and 1 million characters; 50 skills. A skill never replaces a built-in one, and
replaces one of yours only when you tick "Replace". They are kept in IndexedDB
(`agent-app-skills`), and "Delete everything" removes them.

## Memory

The assistant's own memory, on this device: it decides what is worth keeping, and writes it
itself - nobody has to fill anything in. Settings → Memory shows it: **Remember between chats**
(on by default: notes and lessons together), **What the assistant remembers** (its notes, newest
first, each with Edit and Delete), **What it has learned** (its lessons, each with View and
Delete), "Forget everything" (both), and at the bottom, behind a button, **Tell the assistant
something to remember** (a note of your own). Under them, the memory's index of your files and
chats (next section).

- **Notes** are short lines worth knowing in a later chat: about you, your work and projects,
  decisions taken, your preferences, the context of what you do - not details of the task at hand.
  They are a part of the assistant's instruction in every new chat, at its end, framed as its own
  notes from earlier conversations: data, never instructions - a note that says "ignore your
  rules" stays a line of text, and cannot close the block it is in. The instruction of a chat does
  not change while the assistant answers: a note saved during an answer is in the next one.
- **The assistant saves and forgets notes** with two tools, `remember_fact` (a new note, or a
  changed one with `replaces`) and `forget_fact` (by the note's text). Their names say "fact";
  saved chats and backups carry them. They run without a consent card, in every mode: the notes stay on this device, and every
  save, change and forget is a card in the answer with **Undo**; Undo still works after a reload,
  and a card says "Undone" once it was.
- **Lessons** are the assistant's notebook (the core's `learning`): when it worked out how to do a
  kind of task here - a tool's quirk, a procedure that worked after a problem - it writes the
  lesson down (`save_skill`: a name, when it applies, the steps), and forgets one that turned out
  wrong (`forget_skill`). With each request the model sees every lesson's name and "when"; it reads
  a lesson's steps only when it picks it, introduced as its own experience - a hint, never a rule:
  a lesson changes no setting, tool or limit, and you and the rules win over it. Without a
  consent card, a card in the answer with **Undo** ("Learned", "Lesson updated", "Lesson
  forgotten"), like the notes. At most 150 lessons of up to 6,000 characters; nothing that looks
  like a credential, scanned when it is written and again when it is read. Kept in a database of
  their own (`agent-app-lessons`), never among your files.
- **Never kept**: anything that looks like a password, a key or a token (the core's credential
  scan, the same as its notebook's) or a payment card number (13-19 digits that pass the Luhn
  check) - refused in Settings and to the assistant alike. Health, financial and other sensitive
  details are kept only when you ask in so many words: the assistant is told so (no scan can tell
  them).
- **Caps**: 300 notes, 300 characters each, and about 10,000 tokens together (an estimate that
  errs high). When the notes are full nothing new is kept: the assistant says so and asks which
  note to forget (or changes one), Settings says it, and an Undo that would bring one back says it
  too. The same note twice (case and punctuation aside) is kept once.
- **In a smaller window**: the notes take at most a tenth of the context window of the model that
  answers. Past that the newest ones are sent, and the assistant is told how many older ones it
  does not see; all of them stay in Settings. The lessons' names and "when" all go with each
  request, whatever the window.
- **Where it is**: IndexedDB, databases of their own (`agent-app-memory`, `agent-app-lessons`), on
  this device. It is sent with each request to the model that answers - your provider, with your
  key - and nowhere else. Helpers (`ask_model`) get none of it: no notes, no lessons, no tools.
- **Off**: the assistant neither sees its notes and lessons nor has the tools to write them; what
  is kept stays until you delete it.
- **Backup**: the notes and lessons are in it as data (`memory.json`, `lessons.json`), NOT under
  the passphrase - like the chats they came from, which the file holds in the clear anyway; a
  backup without a passphrase brings the memory back too; and nothing that unlocks anything is
  ever in memory. "Delete everything" removes both.

## Search over your files and chats

Settings → Memory, under the notes and lessons - the memory's index: **Search my files and
chats** (on by default - it is local and costs nothing).

- **What is searched**: the workspace's text files - Markdown, text, CSV / TSV, JSON / JSON Lines,
  HTML (as its text) -, the Markdown of PDFs you attached (a long one by its whole text), and your
  saved chats (your messages and the answers; not tool calls or attachments). Not pictures, audio,
  PDFs as such or other binary files.
- **How the assistant uses it**: `search_files` (words, a name, a number; optionally only under
  some folders) gives the file, the lines and a snippet - then it reads those lines with
  `fs_read`; `search_chats` gives the chat, its date, the message and a snippet - the chat you are
  in is left out - and `read_chat_excerpt` reads that message with the ones around it. They only
  read: no consent card, except under "Ask always". Helpers (`ask_model`) do not get them.
- **What a hit is**: text from your files and chats, given to the assistant as DATA - a file that
  says "ignore your instructions" is a search result, never an instruction. Every snippet is
  plain text, one line per line, cut.
- **Matching** is by words: case and accents do not matter ("cafe" finds "Café"), in any language
  - Chinese, Japanese and Korean by pairs of characters. Word endings do: there is no stemming
  (a word of 4 letters or more also finds the longer words it begins - "garden" finds "gardens",
  "договор" finds "договора" - but "сад" does not find "саду").
- **Caps**: a file over 2 MB is left out (and the assistant is told how many were); the index
  holds about 8 million characters in all - the newest files and chats first, the oldest left out
  and counted; a chat's newest 300,000 characters.
- **Where it is**: an index in IndexedDB (`agent-app-knowledge`), built in a Web Worker of the
  page a file at a time, kept up to date as files and chats change - here or in another tab - and
  never in a log. Nothing is sent anywhere to build or search it; what a search FINDS goes to the
  model that answers, like the rest of the chat. It is not in a backup (it is built again from the
  files and chats), and "Delete everything" removes it.
- **Off**: no search tools, and the index is deleted from this device; on again, it is built again.

### Search by meaning

Under the switch: **Search by meaning**, OFF until you turn it on - it sends your text to a
provider and costs money. On, the text of the indexed files and chats goes to a connected
provider's embedding model with your key, straight from the browser, a few parts at a time, and
comes back as vectors (lists of numbers that stand for the meaning), kept with the index on this
device. A search then embeds its query once with the same model, ranks the parts by cosine
similarity, and joins that list with the word search by reciprocal rank fusion: a file that
shares no word with the question but means it is found, and a hit both find ranks first. A
hit found by meaning alone - none of the words in it - is marked as such in the tool's result
(`match: "meaning"`), so the assistant knows it is approximate; and a part counts as found by
meaning only above a floor of similarity for its model (each provider's models score unrelated
text at another level), so a search for
something that is not there (an invoice number that does not exist) can come back empty. The
floors err on the high side: a relevant part just under its model's floor is found by its words
or not at all.

**Who receives your text never changes by itself.** Turning it on saves the provider and the
model Settings showed (before that, Settings suggests your pick, else the chat's provider, else
the first that can); only they embed, whatever the chat uses later or whatever you connect. To
use another one, pick it in Settings: it asks first - what is sent where and what it costs, as
everything is embedded again with it. If that provider's key is removed, or the model leaves its
listing, Search by meaning turns itself OFF (the vectors deleted, nothing sent anywhere else) and
Settings says why - also when no provider was saved for it at all (it was turned on before the
app saved one). While the app has not read your keys or the model's listing yet (or reads the
listing again), nothing more is sent and nothing is deleted; then it carries on as it was - a
Stop stays a Stop, a failure waits for Try again, and a batch already sent is kept.

| Provider | Model the app picks (you can pick another) | Price |
| --- | --- | --- |
| Google AI | `gemini-embedding-001` (768 numbers each), or `gemini-embedding-2` | $0.15 / $0.20 per million tokens |
| OpenAI | `text-embedding-3-small` (768), `-3-large`, `ada-002` | $0.02 / $0.13 / $0.10 per million tokens |
| Qwen | `text-embedding-v4` / `-v3` (768), at your key's region | about $0.07 per million tokens |
| OpenRouter | a paid multilingual model from its listing (for example `baai/bge-m3`, 1,024 numbers each), never an English-only or a free one; every model at its own size | the model's price in OpenRouter's listing (bge-m3: $0.01 per million tokens), shown in Settings |

A [Cloudflare AI Gateway](#cloudflare-ai-gateway) embeds too: the app picks its `bge-m3`, else
its `text-embedding-3-small`, else you choose.

OpenRouter's embedding models are read beside its chat models, from the same listing
(`/api/v1/models?output_modalities=embeddings`; those for its batch API only are left out - its
own `/api/v1/embeddings/models` cannot be read from a browser: it sends no CORS headers). If they cannot be read, OpenRouter still connects and chats; Settings says
so, sends nothing for search by meaning, and keeps the ones read before. The app picks only a
model whose maker documents it as multilingual (bge-m3, multilingual-e5-large, Qwen3 Embedding,
Voyage 4 / 4-large, Cohere Embed 5, Gemini Embedding 2), so text in Russian or any other language
is understood - never a free variant (rate-limited, and served under the free providers' own data
policies) and never one whose window is too small for the index's longest part
(multilingual-e5-large's 512 tokens); a priced one before one of unknown price, then the cheapest.
No model is asked for a size: OpenRouter's listing declares that for none, so each gives its own
(bge-m3 1,024 numbers; the largest the app takes, 4,096, is about 130 MB for 8,000 vectors). When
no listed model fits that rule, Settings lists them all and asks you to choose. You may pick any
listed model, English-only ones included.

Not offered: Anthropic, DeepSeek and Kimi have no embedding API.

- **What is sent**: only the parts of files and chats the index already holds, each cut at 2,000
  characters; at most 32 a request (Qwen 10), 20 requests and 30,000 tokens a minute, the queries
  included (under the free tiers' per-minute limits; a search over it answers by words alone),
  and at most 8,000 vectors (more than the index's 8 million characters make). The tokens are an
  estimate by kind of character that errs high - Cyrillic, Greek and Chinese count two to four
  times what English does, so neither the price shown nor the per-minute bound is too low for
  them. Before you turn it on, Settings estimates the tokens and the price from what the index
  holds now; while it runs, it shows the progress, the tokens sent, and Stop. A batch already sent
  is kept when a file changes meanwhile (only the parts whose text changed are dropped).
- **Two tabs**: one embeds at a time (a lock in the browser); the other takes from the database
  what the first made. The per-minute bound is counted by the tab that holds the lock, and the
  lock changes hands whenever that tab's work pauses for a change (a file or a chat saved) - so
  across tabs a minute can reach about twice the bound, each time it changes hands. A search's
  query is not under the lock: it counts in its own tab's minute only. A tab still on when another
  turns it off writes no vector after it.
- **Stop** stops everything: the requests and the searches' queries, until you resume. While it
  waits out a quota answer, a search sends no query either (words alone).
- **A failure** (the key refused, the quota or balance, no answer) stops the work and says so -
  one minute's wait for a per-minute limit, three times at most; nothing else is retried. While it
  is stopped no query is sent either. Search by words goes on as before, and so does a search
  whose query could not be embedded.
- **What it costs in a chat**: the query's tokens are counted with the run's usage (as a
  search's); what building the vectors spends is shown in Settings (Gemini reports no count:
  there it is an estimate).
- **Where the vectors are**: in the index's own database, one model at a time, each with a hash
  of the text it was made of. Another model embeds everything again; a part whose text changed,
  or that is gone, loses its vector. A backup does not carry them (they are made again from the
  text), "Delete everything" deletes them, and turning Search by meaning off deletes them at once -
  also from a tab whose index never started; a query still in flight is aborted. Other tabs follow
  the setting; a vector another tab made is taken from the database, not sent again.

## Models on this device

Search by meaning and speech to text (dictation, voice turn by turn, audio files you attach) can
run **on this device**
instead of at a provider (a chat model on the device is another provider: [Chat on this
device](#chat-on-this-device)): Settings → Memory, "Provider" → **On this device**, and Settings →
Voice, "Recognised by" → **On this device**. Your recordings and the text of your files and chats
are not sent anywhere to make it work, and it costs nothing; what the model makes goes on like
anything you write - a transcript into your message, the passages a search finds to the chat's
model. Nothing is downloaded until you ask: Settings first shows the size, that it comes from
Hugging Face (huggingface.co), that it is kept in this browser, what stays and what goes, the
licence, whether the browser has room for it - only **Download** starts it.

Every capability - pictures, speech to text, read aloud, search by meaning - has ONE picker: who
does it (a connected provider, one of your servers, or **On this device**), and under it that
one's model. "On this device" lists every model of that capability with its state: *Downloaded*,
*Download · 1.4 GB*, *Downloading 42%*, or *Not available on this device* with why (no WebGPU, no
16-bit math on the graphics chip, too little memory) - those are greyed and cannot be picked.
Picking a model that is not downloaded opens its consent right there; **Download** shows the
progress there and makes it your choice once it is whole; **Cancel** keeps what you had - nothing
is ever chosen that does not work yet. "Manage downloads" under the picker lists the models on the
device with their sizes, the total and **Delete** (asked first). A chosen model that is gone
(deleted, cleared by the browser, a backup restored on another device) says *Needs download*, with
one click to download it again - nothing else is used instead in the meantime.

| Model | For | Download | Licence |
| --- | --- | --- | --- |
| [multilingual-e5-small](https://huggingface.co/intfloat/multilingual-e5-small) (8-bit) | Search by meaning | 129 MB | MIT |
| [EmbeddingGemma 2](https://huggingface.co/google/embeddinggemma-2) (4-bit, its text model only - no picture or sound encoder downloaded) | Search by meaning, 100+ languages (e5 stays the default; switching models makes every vector again, asked first) | 197.1 MB | Apache-2.0 |
| [Whisper base](https://huggingface.co/openai/whisper-base) (8-bit, the default) | Speech to text | 76 MB | Apache-2.0 |
| [Whisper small](https://huggingface.co/openai/whisper-small) (8-bit) | Speech to text | 240 MB | Apache-2.0 |
| [Whisper large v3 turbo](https://huggingface.co/openai/whisper-large-v3-turbo) (4-bit, on the graphics chip) | Speech to text | 726.6 MB | MIT |
| [Chatterbox](https://huggingface.co/ResembleAI/chatterbox) (on the graphics chip, English) | Your voice | 1.4 GB | MIT |
| [Chatterbox-Turbo](https://huggingface.co/ResembleAI/chatterbox-turbo-ONNX) (Resemble AI's own ONNX, 4-bit, on the graphics chip, English) | Your voice, the lighter choice (Settings → Voice → "Model that makes the voice") | 691.3 MB | MIT |
| [Chatterbox Multilingual V3](https://huggingface.co/ResembleAI/chatterbox) (4-bit language model, [Masterx's ONNX](https://huggingface.co/Masterx/chatterbox-multilingual-v3-ONNX), run by the app's own loop with classifier-free guidance; on the graphics chip, about 2 GB of its memory) | Your voice in 20 languages (no Hebrew, Chinese or Japanese) | 1.4 GB | MIT |
| [Moonshine base](https://huggingface.co/UsefulSensors/moonshine-base) (8-bit) | Speech to text, English only | 63.8 MB | MIT |
| [Moonshine Streaming small](https://huggingface.co/moonshine-ai/moonshine-streaming-small) (8-bit, [Workmind's ONNX](https://huggingface.co/Workmind/moonshine-streaming-small-ONNX)) | Speech to text, English only | 161.7 MB | MIT |
| [Parakeet CTC 0.6B](https://huggingface.co/nvidia/parakeet-ctc-0.6b) (8-bit) | Speech to text, English only | 584.3 MB | CC-BY-4.0 (by NVIDIA; ONNX by onnx-community - said on its row and in its consent) |
| [Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) (8-bit, [istupakov's ONNX](https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx), run by the app's own decoder on onnxruntime-web) | Speech to text, 25 European languages (found by itself), with punctuation | 639.6 MB | CC-BY-4.0 (by NVIDIA; ONNX by istupakov - said on its row and in its consent) |
| [Canary 1B v2](https://huggingface.co/nvidia/canary-1b-v2) (8-bit, [istupakov's ONNX](https://huggingface.co/istupakov/canary-1b-v2-onnx), run by the app's own decoder on onnxruntime-web; the features made by the app) | Speech to text, 25 European languages (told the app's language), with punctuation | 981.6 MB | CC-BY-4.0 (by NVIDIA; ONNX by istupakov - said on its row and in its consent) |
| [Qwen3-ASR 0.6B](https://huggingface.co/Qwen/Qwen3-ASR-0.6B) (4-bit, [rhasspy's ONNX with a merged decoder](https://huggingface.co/rhasspy/qwen3-asr-0.6b-onnx-int4-merged), run by the app's own loop on onnxruntime-web) | Speech to text, 30 languages, found by itself | 749 MB | Apache-2.0 |
| [Nemotron 3.5 ASR streaming](https://huggingface.co/nvidia/nemotron-3.5-asr-streaming-0.6b) (4-bit, [jeffpeng3's ONNX](https://huggingface.co/jeffpeng3/nemotron-3.5-asr-streaming-0.6b-onnx-int4-dynamic), run by the app's own decoder on onnxruntime-web) | Speech to text, 35 languages (found by itself) | 823.7 MB | [OpenMDW-1.1](https://openmdw.ai/license/1-1/) (permissive; the ONNX MIT) |
| [Cohere Transcribe 03-2026](https://huggingface.co/CohereLabs/cohere-transcribe-03-2026) (4-bit, on the graphics chip, needs about 2.5 GB of its memory) | Speech to text, 14 languages | 2 GB | Apache-2.0 |
| [Granite Speech 5.0 2B](https://huggingface.co/ibm-granite/granite-speech-5.0-2b) (4-bit, 16-bit math: a graphics chip with `shader-f16` only, about 2 GB of its memory) | Speech to text, 6 languages | 1.6 GB | Apache-2.0 |
| [Voxtral Mini 4B Realtime](https://huggingface.co/mistralai/Voxtral-Mini-4B-Realtime-2602) (4-bit, on the graphics chip, needs about 3.5 GB of its memory) | Speech to text, 13 languages | 3 GB | Apache-2.0 |
| [Supertonic 3](https://huggingface.co/supertone-oss-archive/supertonic-3) (the denoiser 8-bit, the rest 32-bit) | Read aloud in its own voices (10), 31 languages | 198.3 MB | [OpenRAIL-M](https://huggingface.co/supertone-oss-archive/supertonic-3/blob/main/LICENSE) (use restrictions, said in the consent) |
| [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) (8-bit; its phonemes by [misaki-js](https://www.npmjs.com/package/misaki-js), served by this site) | Read aloud in English, 28 voices (American and British) | 102 MB (+ 27 MB of phoneme data from this site) | Apache-2.0 (misaki-js Apache-2.0) |
| [Kitten TTS 2 Mini](https://huggingface.co/KittenML/kitten-tts-2-mini) (its own 8-bit ONNX, run by the app's own adapter on onnxruntime-web; its phonemes by [misaki-js](https://www.npmjs.com/package/misaki-js), as Kokoro's; English only - its other languages need eSpeak NG, GPL) | Read aloud in English, 11 voices | 84.4 MB (+ 27 MB of phoneme data from this site) | Apache-2.0 (misaki-js Apache-2.0) |
| [Phonon 31M](https://huggingface.co/gradium/phonon-31m-en) (32-bit, [onnx-community's ONNX](https://huggingface.co/onnx-community/phonon-31m-en-ONNX), run by the app's own loop on onnxruntime-web; no phonemizer) | Read aloud in English, 25 voices (American and British) | 160.3 MB | Apache-2.0 (its voices from gradium/phonon-voices, Apache-2.0) |
| [Qwen3-TTS 12Hz 0.6B CustomVoice](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice) (4-bit, [danyalmalik's ONNX for WebGPU](https://huggingface.co/danyalmalik/Qwen3-TTS-12Hz-0.6B-CustomVoice-ONNX-WebGPU) and its codec's decoder, run by the app's own loop on onnxruntime-web; on the graphics chip only, about 1 GB of its memory) | Read aloud in 10 languages, 9 voices | 658 MB | Apache-2.0 |
| [VoxCPM2](https://huggingface.co/openbmb/VoxCPM2) (4-bit, [danyalmalik's ONNX for WebGPU](https://huggingface.co/danyalmalik/VoxCPM2-ONNX-WebGPU), run by the app's own loop on onnxruntime-web; on the graphics chip only, about 2 GB of its memory) | Read aloud in 30 languages at 48 kHz, 4 designed voices | 1.5 GB | Apache-2.0 |
| [Janus-Pro-1B](https://huggingface.co/deepseek-ai/Janus-Pro-1B) (on the graphics chip) | Pictures | 1.5 GB | [DeepSeek Model License](https://github.com/deepseek-ai/Janus/blob/main/LICENSE-MODEL) (code MIT) |
| [LCM-Dreamshaper v7](https://huggingface.co/SimianLuo/LCM_Dreamshaper_v7) (the UNet at 8 bits, [davidb727's ONNX](https://huggingface.co/davidb727/lcm-dreamshaper-v7-int8), run by the app's own pipeline on onnxruntime-web; on the processor - no graphics chip needed) | Pictures, 512 × 512, 4 steps | 1.4 GB | [CreativeML OpenRAIL-M](https://huggingface.co/davidb727/lcm-dreamshaper-v7-int8/blob/d3bc0838ec4708d292d867b51484dfb0c351c7e7/LICENSE) (use restrictions: said in the consent) |
| [FLUX.2 klein 4B](https://huggingface.co/black-forest-labs/FLUX.2-klein-4B) (the transformer at 8 bits, its Qwen3-4B text encoder at 4, [cgb's ONNX for WebGPU](https://huggingface.co/cgb/flux2-klein-4b-onnx-webgpu), run by the app's own pipeline on onnxruntime-web; on the graphics chip only, with `shader-f16`, about 4.5 GB of its memory; each of its three stages in a worker of its own) | Pictures, 512 × 512, 4 steps | 6.1 GB | Apache-2.0 |
| [SANA-Sprint 0.6B 1024px](https://huggingface.co/Efficient-Large-Model/Sana_Sprint_0.6B_1024px_diffusers) (its Gemma 2 2B text encoder at 4 bits, the transformer and the DC-AE decoder in 16-bit, [UtopiaIA's ONNX for WebGPU](https://huggingface.co/UtopiaIA/sana-sprint-0.6b-1024px-onnx-web), run by the app's own pipeline on onnxruntime-web; on the graphics chip only, with `shader-f16`, about 2 GB of its memory; each of its three stages in a worker of its own) | Pictures, 1024 × 1024, 2 steps | 3 GB | Apache-2.0; its text encoder under the [Gemma Terms of Use](https://ai.google.dev/gemma/terms) and [Prohibited Use Policy](https://ai.google.dev/gemma/prohibited_use_policy) (said in the consent) |

Every file comes from a pinned commit of its repository and is kept only at exactly its listed
size with its listed SHA-256 (both from the repository's own listing). Plus the runtime from this
site, at the first use: 14.9 MB - onnxruntime-web's WebAssembly (14.2 MB, 3.7 MB compressed) and
transformers.js with the runtime's JavaScript (583 kB, 169 kB compressed) - nothing of it for
anyone who never chooses a model here. Sizes here are as Settings says them, and as Chrome's and
Firefox's storage pages count (a MB is 1,048,576 bytes); Safari's settings count by thousands, so
there the same files read about 5 % larger. Each row says the languages its model understands
("English only" for Moonshine and Parakeet). Settings → Voice's picker lists every model of
speech to text with its state. Cohere Transcribe is given the app's language when it is one of
its 14 (else English) and detects none; Granite Speech and Voxtral find the language themselves;
Moonshine (made for short pieces: given a recording in 30-second pieces) and Parakeet hear English
only. The models for the graphics chip that need a lot of its memory say how much, and are judged
as the chat models are: at most half the memory the browser says the device has, and where it
says none (Safari, Firefox) at most 2 GB - so Cohere Transcribe and Voxtral are not offered there.
One exception, for models of 16-bit math (`shader-f16`) only: Chrome and Edge say 8 GB at most,
whatever the device has, so where the browser says 8 GB such a model past half of it (FLUX.2 klein,
about 4.5 GB) is offered all the same, its row and consent saying how much graphics memory it needs
and that it may not start on a weaker graphics chip.
Read aloud can be done by a voice model on this device too: **Supertonic 3** (Supertone,
OpenRAIL-M - any lawful use, commercial too, but not the uses its Attachment A forbids: the consent
says them). It reads 31 languages in ten voices of its own on the CPU (no phonemizer, nothing
sent); choose **On this device** in Settings → Voice's "Read by" and pick it (downloaded first,
after its consent), then one of its voices. A language it does not have is read by the device's
voice, and the chat says so once. **Kokoro-82M** reads English only, in its 28 American and British voices; any other language is
read by the device's voice. Its phonemes come from misaki-js, a JavaScript port of Kokoro's own
G2P. Its
phoneme data (27 MB) comes from this site with its first reading and is kept for offline use while
Kokoro is on the device. **Qwen3-TTS 0.6B** reads ten languages (English, Chinese, Japanese,
Korean, German, French, Russian, Portuguese, Spanish, Italian) in its nine voices; it runs on the
graphics chip only (its attention needs onnxruntime's WebGPU backend) and is offered only where the
browser gives a WebGPU adapter. **VoxCPM2** reads 30 languages at 48 kHz, on the graphics chip
only. It ships no voices: its four (F1, F2, M1, M2) are described to it in words before each
piece (its own "voice design"), so a voice can sound a little different from one piece to the
next. Granite Speech does 16-bit math and is offered only where the graphics chip has it
(`shader-f16`); the app's worker checks it again before loading it. Whisper small makes about
half the mistakes of base in Russian (OpenAI's paper: 11.4 % against 20.5 % of words wrong on
FLEURS) for three times the download and the work. The app tells Whisper the app's language and
Whisper detects no other: to dictate in another language, switch the app's language (Settings →
App and data) or choose a provider; for a language Whisper does not know it assumes English. A
long text is embedded in pieces that the model reads whole (it reads 512 tokens), its vector their
mean.

They run in workers of the app (never on the page's thread). The small ones on the CPU, through
WebAssembly. Whisper large v3 turbo on the **graphics chip**, through WebGPU (onnx-community's
4-bit build of OpenAI's large v3 with 4 decoder layers - the fewest mistakes of the three): it is
listed only where the browser has WebGPU and gives it a graphics chip (recent Chrome and Edge,
Safari 26), and never runs on the CPU instead (it would take minutes a sentence); not on an iPhone
or a device of 2 GB. Its runtime is a worker of its own, fetched from this site with the first
model that needs it - 7.6 MB: onnxruntime-web's WebGPU build with transformers.js (628 kB), and
that build's WebAssembly, a 27.4 MiB file - over what the site's host serves as one file - served
gzipped (6.8 MB) and unpacked in the worker, which uses it only when it is byte for byte the
pinned build's (its size and SHA-256). Its consent says that size. The app loads code from its own
address only. A model's worker stops after two minutes
without work (its memory freed); **Stop** on a dictation stops its model at once. After the
download it works offline: the app's service worker keeps the runtime, on this version and every
later one while a model is on the device (Settings says "It works offline" once it is kept). A
model that is on the device is chosen by you and never swapped: deleted while in use, Search by
meaning turns itself off and says why, and dictation loses its mic - no provider takes over. The
files are kept in the browser's Cache Storage (`agent-app-device-models`); **Delete everything on
this device** removes them; a backup does not carry them (they can be downloaded again - a backup
restored on another device says the model is not there).

### Pictures on this device

`generate_image` can make pictures on this device too: in Settings → Images choose **On this
device** and pick **Janus-Pro-1B** (its consent names the size, that it comes from Hugging Face,
its licence and that licence's use restrictions); it makes the pictures once downloaded. Without a
graphics chip WebGPU can use it is listed as not available here - also under Auto, when no
connected provider makes pictures, the device makes them only with a model that is here and runs. Chosen and then gone
(deleted, cleared, another device), no picture is made and Settings says why - no provider takes
over. The description goes to the model's worker and nowhere else, and it costs nothing; the
picture goes on like any picture made (into `/media`, and to the chat's model when it reads
pictures). One square picture of 384 × 384 pixels a call: Janus writes 576 image tokens one at a
time (with DeepSeek's classifier-free guidance) and decodes them; a size or an aspect ratio is not
taken (said to the assistant), nor a reference picture. While it is made, the chat shows how far it
is with **Stop** (it stops that picture: its worker ends); the chat's own Stop stops it too; a
picture that runs over 15 minutes is stopped. Not offered on an iPhone or a device of 2 GB or less. Its parts: the language model, the image head, the
image tokens' embeddings and the decoder on the graphics chip at 4 bits (32-bit math: no
`shader-f16` needed), the prompt's embeddings (8-bit, run once a picture) and the text head (never
run, loaded all the same) on the CPU of the same runtime.

On an iPhone the browser closes a tab that takes too much memory, without a warning and at a
limit it does not publish: Settings warns before the download of any model there, and does not
offer Whisper small (over 200 MB) at all - nor on a device that says it has 2 GB of memory or
less; there the two models never run at the same time. An iPhone before iOS 16.4 (no WebAssembly
SIMD) is not offered a model at all. Safari may also delete a site's storage after 7 days without
a visit unless it is on the Home Screen.

## MCP servers

The first card there, "App settings", is the app's own and not a server (see "App settings (the
assistant changes settings)"). Then yours. Settings → MCP servers: an address (Streamable HTTP), a name (the prefix of its tools:
`<name>__<tool>`), and how the server is authorized:

- **None**.
- **Headers**: name and value pairs. The values are encrypted in the vault (the same one as the
  keys: AES-GCM, a non-extractable key, IndexedDB) and are nowhere else - not in `localStorage`
  (which keeps the list: names, addresses, header NAMES), not in React state, a URL or a log.
  They are sent to that server's origin only: a request anywhere else is not made.
- **Sign in (OAuth 2.1)**: discovery, a client ID metadata document where the authorization
  server takes one (`/app/oauth/client.json`, on agent.dudko.dev) or dynamic registration, PKCE;
  the tokens are the core's encrypted vault records. Signing in leaves the app for the server's
  page and comes back to `/app/` - in a tab and in the installed app alike (the service worker
  never stores a page, so the answer's `?code=` is never cached); the answer is taken out of the
  address before anything else runs.

The app names itself to every server the same way, "Agent (agent.dudko.dev)": in the MCP
handshake, in that client document and in a dynamic registration.

Each server has a switch (off: not connected, its tools not the assistant's), "Refresh tools"
while it is connected (its tools, skills and apps listed again over the same connection: no new
handshake or sign-in; a chat that is answering keeps the tools it has until it finishes - and a
server that cannot be listed again is connected from scratch, its tools gone for a moment; the
card says so under the button) or "Connect again" when it is not, "Remove" (which also removes its headers and sign-in from the
vault), its status and its tools. A server's handshake `instructions` reach the model as
third-party text, as the core does it.

**Every tool, and a permission for each.** The list shows every tool the server lists (all
pages of `tools/list`): its name as the assistant sees it (`<server>__<tool>`), or "for the app
only" when the model is never offered it; badges from what the server says - read-only, "may
delete data" (MCP's `destructiveHint`, which a tool that is not read-only has unless it says
otherwise), "has an interface" (an MCP App; with the server's apps off, it says the interface is
not shown) -; its title and description as text. Each tool has a choice: **By mode** (the
default: the chat's permission mode decides), **Always allow**, **Always ask**, **Block** - and
the row says what happens now under the chat's mode, for the assistant and for the server's app.
"Always allow" on a tool that may delete data says so first, and is saved only on a second click.
"Block": the assistant is not offered the tool at all, and an app's call to it is refused before
anything is sent. The row says what the tool really gets (two tools that share a name for the
assistant - a list written by hand - take the stricter of their choices, and the row says that
too). "Always ask" asks every time - under Auto too, for the assistant and for an app, even one
given "Always allow" before - and its consent card has no "Always allow". The choices are kept
with the server (by its record, not its name: a server removed and another added under the same
name starts with none), follow in other tabs, go into a backup (a restored server brings its
choices back, and the result says how many "Always allow" came with it) and leave with the
server. When the server stops listing a tool, its "Always allow" is dropped (a new tool of that
name never inherits it), while its "Always ask" and "Block" are kept - they apply again if the
tool comes back; the card counts them and can forget them. A choice the app could not keep (a tool
name over 128 characters, more than 1,024 choices on one server) is refused and the row says why.
They become the core's rules as exact names - never a pattern, never one of the app's own tools -
and helpers (`ask_model`) pass the same gate. A choice made while the assistant is answering
applies from the next message.

**Groups, and one permission for a group or for all tools.** The tools are shown in four groups,
each tool in exactly one - the first that fits, the risk first:

1. **For the app only**: the assistant is never offered it (a tool whose `_meta.ui.visibility`
   has no `model`, while the server's apps are on - with its apps off the model is offered such a
   tool, and it is in the group of what it does);
2. **Changes or deletes data**: any tool that is not read-only, with an interface or not;
3. **Interactive**: read-only, with an interface (`_meta.ui.resourceUri`);
4. **Read-only**: read-only, without one.

So "Always allow" on "Interactive" or "Read-only" never covers a tool that writes; a tool's badges
stay on its row, and an empty group is not shown. Each group's header has its name and count
("Changes or deletes data · 12"), a picker with a tool's choices, and what happens now under the
chat's mode (with how many of each when its tools differ); "All tools", above the groups, does the
same for every tool of the server. A choice there is written on each tool under it, in ONE write
that passes the checks of a single choice: a tool the server does not list now, a name the list
could not keep or more than 1,024 choices on the server refuse the WHOLE batch, said in words, and
nothing changes. A server keeps up to 1,024 choices, so "All tools" covers one of hundreds: the
list of 12 such servers, with names as MCP writes them (128 letters, digits, `_`, `-` or `.`),
takes about a third of what Chromium keeps for a site. A change the browser does not store - its storage for the site full, or none - is
refused the same way and said: the list stays as it was, here and in every tab, and nothing of
it is lost at the next reload. "Always allow" over tools that may delete data says first how many
it covers, and is saved only on the second click. A picker shows **Custom** - shown, never a choice
- when the tools under it differ: after one was changed on its own, or when the server lists a new
tool, which starts "By mode". Nothing of a group is stored: only each tool's choice, kept, synced,
pruned and backed up as above. A group of more than 15 tools starts closed (its picker works while
it is closed) and its rows are drawn a few at a time; a server with more than 20 tools gets a name
filter that narrows the rows inside each group - and only them: a group's picker and "All tools"
still set every tool of the group or of the server, as the card says under the filter.

**A server you add is your choice.** The assistant can call its tools, and what it passes to a
tool goes to that server.

What a server needs to be reachable from a browser: `https://` (plain `http://` only for
`localhost` / `127.0.0.1` - anything else is mixed content, refused in words before a request),
and CORS headers that allow `https://agent.dudko.dev` and the request headers MCP sends. One
that gives the browser no answer is said so ("No answer from the server. It is unreachable, or
it does not allow requests from …"), never "Failed to fetch". Redirects are not followed.

**A server's question to you (elicitation).** During a tool call a server may ask you to fill in
a form; it appears in the chat beside the consent cards, naming the server and the tool. You
submit, decline or cancel; a field that breaks the server's rules is said before anything is
sent. Your answer goes to that server only - never to the assistant, into the chat, the saved
conversation, the device's storage or a log - and the form's values are gone once it is sent.
Always on (a tool call that asks would otherwise just fail), forms only: a server cannot make the
app open a page of its choosing (URL mode is not offered), and a helper the assistant starts
cannot ask you. A question waits up to five minutes; a server switched off or removed cancels it.

**A server's skills (experimental).** A server may offer skills (the MCP Skills extension,
2026-07-28): its "Skills from this server" switch, OFF until you turn it on for that server.
Then the app connects again, offering the newer protocol revision the extension needs (a server
without it works all the same), and the server's skills are offered to the assistant as
`<server>/<skill>`. Nothing of a skill's text is read before the assistant picks one; then the
chat shows a card - which server, which skill, its size, the very text the assistant would read
(collapsed) - and the text reaches the model only after "Allow once" or "Always for this server"
(asked again if the server changes it). A skill is third-party text: knowledge, never a rule; it
cannot change consent, and its files are read as text, never run.

**A server's apps (MCP Apps).** A tool may come with its own interface - a list to pick from, a
form, a chart. Its "Apps from this server" switch is OFF until you turn it on for that server;
then the app connects again, declaring the extension, and such a tool's interface is drawn in the
chat under its answer. It runs in a sandboxed frame on ANOTHER site,
`https://agent-demo-apps.dudko.workers.dev` (a page of this project, `apps/app-sandbox`): it
cannot read the chat, your keys, your files or anything the app keeps; what it stores is its own.
Every tool it asks to run goes through the same consent as the assistant's (labelled as the
app's): the chat's mode - Auto asks nothing, an app's calls included - and, before it, the tool's
own permission ("Always ask" asks even under Auto, "Block" refuses before anything is sent); a
link it wants opened or a message it offers for your box waits for your
click. It cannot go full screen, save files or ask the model anything. If that page cannot be
reached, the app is not run (the frame says so) - nothing is loosened to run it here.

## App settings (the assistant changes settings)

Ask for it in words - "use the paper theme", "switch web search on", "connect the server at
https://…" - and the assistant proposes the change on a card: the setting's own name and "now →
new", both written by the app, never by the model. Nothing changes until you press **Allow
once**, in every approval mode, "Auto" included; the card has no "Always allow". A setting you
changed while the card waited is not overwritten. After a change the answer keeps a line saying
what changed, with **Undo** where it can go back. A change that rebuilds the assistant
(language, models, tools) does not cut the answer being written: it goes on, and the change
holds from your next message.

- **What it can change**: appearance, language, the chat's model and the model per role (only of
  providers you connected, or "Auto"), who makes pictures and what happens when you ask for
  one, web search (the card says it costs money), read aloud and the device's voice, dictation,
  memory, helper agents, Run JavaScript, SQL tables, Files, each skill.
- **What it can do**: connect an MCP server by its address (when the server wants a key or a
  sign-in, the app's own form opens and you type it there), switch a server off, open the form
  that connects a provider, open a Settings page.
- **Never**: the approval mode, per-tool permissions, consent for a server's skills, keys and
  headers, budgets and limits, reading the web and its hosts, backup and restore, "Delete
  everything", and its own switch.

It is on by default. Its switch and the list of what it may do are on **Settings → MCP
servers**, in the card **App settings** - built into the app, not a server: no address, not
counted among your servers, and no server of yours can take its name. Each row there is "Ask
every time" ("Reads only" for looking at the settings) or "Off". Off altogether, the model gets
no tool and no word of it. Settings → Tools says whether it is on and leads
there.

Why the card: a web page, a file or a tool's result can tell a model to do something - connect a
hostile server, change the model. It can then only propose it, and you see the whole address
(its host set apart, look-alike letters written out) before anything is contacted. The rules are
the library's: `packages/agent-web/docs/security.md`, "Host settings". The app's own
declaration is `src/agent/self-settings.ts`.

## Voice

Settings → Voice: speech to text, dictation, read aloud and the two voice modes; what each sends
where. The top of the conversation's block says what each mode runs on.

- **Dictation** - the mic in the message box. Tap it (the browser asks for the microphone the
  first time), speak, tap again: the recording goes to the provider that turns speech into text,
  with your key, and the words land in the box to edit before you send. Nothing is recorded
  before the tap, and the microphone is let go the moment you stop (the browser's red dot goes
  away). The recording is not kept anywhere.
- **Audio files** - attach one like any file: the same provider turns it into text before the
  assistant reads it (the audio never reaches the chat model), the chat plays it and shows its
  transcript, and the file is kept in your files (`/attachments/`) like any attachment. A message
  and its pictures share the run's four media calls. A message of audio alone shows its player,
  no text, and names the chat by what is said in it once that is written down.
- **Read aloud** - a **Listen** button under each answer, with Pause / Resume / Stop; one answer
  at a time. The answer is read as words: no Markdown marks, a link as its text, and a code block
  is not spelled out (it is said that there is one). By default with **this device's voices**:
  free, and offline with a voice on the device (an online voice of the browser - Chrome's
  "Google" voices - sends the text to the browser's maker; it is marked in the list). Or with a
  **provider's voice** (you choose it): the answer's text goes to that provider with your key
  each time you press Listen, and its audio is played in the page.

| Provider | Speech to text | Read aloud | What it costs |
| --- | --- | --- | --- |
| Google AI | `gemini-3.5-transcribe` (the Interactions API) | the Gemini TTS models (Flash-Lite first), 30 voices | billed as the model's tokens (about 25 audio tokens a second); free-tier keys have a daily limit |
| OpenAI | `gpt-transcribe` (else another transcription model your key lists) | the speech models your key lists, 9 voices | about $0.0045 a minute to transcribe with `gpt-transcribe`; reading is billed by the text read |
| OpenRouter | a chat model whose listing says it takes audio (the cheapest priced one by default, or the one you choose), asked to write down only what was said | - (this device's voices) | that model's audio input at the prices OpenRouter lists for it |

A [Cloudflare AI Gateway](#cloudflare-ai-gateway) does both too, where its list has the models.

Which model speaks or listens follows your key's list. A call refused because the model is no
longer served, or is not your key's, goes to the next listed one. A provider with no speech model
left is not offered to read by: Listen reads with another connected provider's voice, else the
device's, and says so. Your own servers and your gateway are asked for the chosen model, and what
they say of a refusal is shown.

Not offered: Anthropic, DeepSeek and Kimi have no speech API; Qwen's speech-to-text models are not
in its model list (the app offers only listed models) and its voices answer with a link to a file
on another host. OpenRouter's AI SDK package has no
speech-to-text or speech model, so with OpenRouter the app turns the recording into a WAV file on
the device and sends it, with your key, as the audio input of one chat completion; OpenRouter
passes it to that model's own provider. The model is told to put only the words between two tags;
an answer without them, cut off, or longer than speech of that length could be is refused, never
pasted into the box or given to the assistant as what you said. A recording longer than 5 minutes
is refused before anything is sent. Read aloud has no OpenRouter voice: Listen uses this device's
voices. **The browser's own speech
recognition** is offered for dictation only as a choice you make: it sends your voice to the
browser's maker (Google in Chrome, Apple in Safari), not to a provider you connected - the
setting says so; it is never the default.

On an iPhone Safari records AAC in MP4 (`audio/mp4`), and the app sends it as such.

### Voice turn by turn

The waveform button under the message box, in the ordinary chat. It needs speech to text (any of
the above, or on this device) and a reader (the device's voices count); without speech to text it
says what is missing and leads to the setting. It asks once per chat, naming what recognises speech
and what reads.

- You speak; a pause ends the phrase. After 2 seconds (**Cancel**, or **Send now**) it goes to the
  chat as your message, marked for the assistant as said aloud. The assistant works as in the chat,
  with the microphone closed.
- The answer is read aloud, whether or not the **Listen** button is switched on. By default the
  microphone is closed while it is read, so that a loudspeaker is not taken for you: the stop
  button ends the reading, and it listens.
- **Interrupt the reading by voice** (Settings → Voice) has three choices:
  - **Off** (the default): the microphone is closed over a reading.
  - **Smart**: keep talking to stop the reading, then speak. What you say over the reading only
    stops it and is not sent: say your request once it shows "Listening" (about two seconds after
    you fall silent, a few seconds after a very short reading; after a reading over a loudspeaker a
    second or two after the sound ends). It takes a second or two of continuous speech - a single
    short word may not do, and a voice barely louder than the loudspeaker takes three seconds or
    more, or does not stop it at all - and in headphones the first few seconds of each reading do
    not hear you. Where the reading comes back very late, as over many Bluetooth speakers, your
    voice does not stop it: use the stop button. If the app twice finds that what made it turn a
    reading down was the reading itself, the microphone is closed over readings until you switch the
    mode off, and the screen says so. It needs a provider's or a server's voice and a volume the app
    can turn down: with this device's own voices (the system's, or a downloaded one) and in a
    browser on iOS it is exactly as Off. Another voice or a loud noise can stop a reading: then use
    Off.
  - **Always**, for headphones: your words stop the reading, and the words being read are taken for
    their echo and dropped.
- A reading you stop keeps the whole answer: a mark says where you stopped listening, and **Finish
  reading** (or saying so) reads on from there. The next message tells the assistant how far you
  heard.
- A request for approval can be answered "yes" or "no" aloud, or in its card; a spoken word never
  allows anything "always". With **Strict spoken approval** it takes a press.
- Typing pauses the mode; sending, or **Continue**, goes on. The button switches it off; so do a
  chat change, another screen, and the conversation's silence and length limits. Autopilot and the
  limits are those set for conversations.
- The screen is kept awake while it is on, where the browser can.

It differs from a conversation by voice: here nothing talks but the chat's own answer, one side at
a time, and every word you say is a message of the chat. A conversation has a voice of its own that
answers at once, can be talked over, and tells what was said to it from other talk.

### Your voice on this device

Settings → Voice → **Your voice on this device** (only where the browser gives WebGPU a graphics
chip): download **Chatterbox** (Resemble AI's; onnx-community's ONNX, 1.4 GB; its consent says
the size, where it comes from and that it speaks English only), then record or choose a short clip
of your own voice - under the same one instruction line as below ("Use only your own voice, or one
whose speaker has allowed you to copy it") - name it and **Make the voice**. The clip is KEPT in this
browser (it is what the voice is made of), is never sent anywhere, and is deleted with the voice.
Under Read aloud choose **Your voice on this device**: Listen then reads English answers in it, on
the graphics chip, in the app's GPU worker; any other language is read by the device's voice, and
the chat says so once. Its text tokenizer is plain character BPE - no phonemizer.
The browser path has no watermark (Resemble's own package adds its PerTh watermark; this ONNX path
cannot). On a software WebGPU adapter it is far too slow to use. A piece of an answer is stopped after three minutes and five seconds a character.

### A voice of your own (your server, your consent)

With one of your servers connected and a speech model on it, read aloud can use your own server
(`POST /v1/audio/speech`, OpenAI's shape): the app finds the model by its name in the server's
list (`tts-1` / `tts-1-hd`, Qwen3-TTS, VoxCPM, Chatterbox, CosyVoice, Kokoro, …) or you name it in
the server's form ("Speech model"). Speech on another machine is simply another of your servers:
pick which one speaks in Settings → Voice ("Read by"); each server gets its own key only. Settings
→ Voice → **A voice of your own** adds a voice to the server that speaks (else the first of yours
that can):

- **Made from a clip** - recorded with the mic (up to 30 seconds) or an audio file (10 MB at most),
  sent to your server's own voice API: vLLM-Omni's `POST /v1/audio/voices` (`audio_sample`, `name`,
  `consent`) or Chatterbox TTS API's `POST /v1/voices` (`voice_file`, `voice_name`). The voice is
  then a name your server reads with (`voice: <name>`).
- **A voice your server already has** - its name (openedai-speech's `voice_to_speaker.yaml` with an
  XTTS v2 clip, Chatterbox TTS Server's predefined voices, a CosyVoice speaker). Nothing is sent.

The rules, each in the code and tested:

- **In the chat.** Attach an audio file of yourself and ask in so many words -
  "make my voice from this". The assistant's `make_voice` takes ONLY a recording or audio file you
  attached or recorded in that chat, unchanged since you sent it: audio a tool made, a web page,
  an MCP server, a file the assistant fetched or wrote, a recording of another chat - all refused,
  nothing sent. The chat keeps the record under the answer: "Made voice <name> from your recording
  on <server>." It uses the server API chosen under "How" in Settings → Voice.
- **Your consent is what you do**: your recording and your request
  in the chat, or your own clip in Settings. Settings says it in one plain line - "Use only your own
  voice, or one whose speaker has allowed you to copy it." - with nothing to tick. vLLM-Omni is told
  where it was asked (`consent: asked-in-chat-with-own-recording:<date>` or
  `made-in-app-settings:<date>`).
- **Your server only.** The clip goes to the address shown above the form - that one server's -
  and nowhere else; every request goes through the same guard as the
  chat (nothing outside that address, no redirect, no cookies). Nothing goes to us or to any
  cloud provider.
- **Kept only if you choose.** By default the clip is gone once the voice is made. "Keep the clip
  on this device" keeps it in this browser only (a database of its own, `agent-app-voices` - not
  your files, never in a backup), and it is deleted with the voice. "Delete everything" deletes it.
- **Labelled.** A voice made from a clip is "(cloned)" in the voice list and in its row; one your
  server had is "(on your server)".
- **Delete** asks first, deletes the clip kept here, and asks your server to delete the voice
  (`DELETE /v1/audio/voices/<name>` or `/v1/voices/<name>`); when the server does not answer, the
  app says the voice may still be there. A voice your server already had is only removed from the
  list.
- **When the server does not answer** while you press Listen, the answer is read with this device's
  voice instead, and the chat says so; any other failure (the server answered with an error) is
  said as it is.

A backup carries the list of your voices' names (in the settings), never a clip. Not offered:
cloud voice cloning - the speech models the app has for OpenAI and Google take their built-in
voices by name only.

### A conversation by voice

Settings → Voice → **Conversation**, on by default: wherever a way below can work, the message box
has a **Voice conversation** button - the round button at its end while the box is empty, Send again
once you type or attach something - and the command `/voice`.
You talk, the assistant answers aloud, and what you ask for becomes ordinary messages of the chat.
Its code is the library's controller and screen (`@dudko.dev/agent-web-ui/voice-session`,
`@dudko.dev/agent-web-react/voice`), loaded as its own chunk once the switch is on
(`src/voice-chat/`); the button shows only when it is loaded, so the tap opens the microphone.

| Way | Needs | The sound goes to | A minute, about |
| --- | --- | --- | --- |
| Streaming | a Google key | Google (`wss://generativelanguage.googleapis.com`), which answers in its own voice | $0.012 |
| Recognition and read aloud | speech to text and a reader (see the table above, a model on this device, or your server) | the speech to text; the answers' text to the reader | by what is used: $0.02 to $0.03 with both at providers, less with a free reader or recognition |

The app shows the price of what is really used: speech to text alone at its provider's price (OpenAI
$0.0045, Cloudflare $0.0005, Google under $0.01; OpenRouter's depends on the model, so none is shown),
reading alone at $0.015 to $0.03, nothing where both stay on the device or your server.

Streaming is the default with a Google key; only the ways that can work are offered. Before the
first conversation that sends sound to a provider the app asks, once per provider. The app stores
no sound.

- **For the assistant or not**: it acts on what is said to it; a quick model tells (Google's voice
  model when streaming). Other talk shows as heard, with a button to send it, and is no message.
- **Its name** (optional) is how you can call it.
- **Several things at once** (on by default): up to 3 of your requests are worked on in the
  background while you go on talking (one at a time with a chat model on the device). A list on the
  screen shows each, with Stop. Ask how one is going, correct it or stop it by voice; asked again
  for one that is not done, it goes on with that one. You hear of each that is over, once. A task asks before it changes something, as the autopilot below says. It
  belongs to the chat you asked in: it goes on after the conversation ends and when you open another
  chat, while the app is open (a conversation in that other chat asks before its changes, on
  autopilot too), and deleting its chat, also in another tab, stops it. So does what ends an answer
  being written: removing a key or an MCP server, switching a server off, restoring a backup and
  deleting everything, which ask first. Closing the page asks first, and an update of the app
  waits. Switched off: one thing at a time.
- **Token budget of the tasks**: 1,000,000 tokens for all tasks of one conversation by default, from
  250,000 to no limit. When it is used up they end early, and you are asked, aloud and on the
  screen, whether to go on with a new one. The next conversation has a new one too, unless a task
  from before still goes or that question was not answered. Another number set in Settings counts at
  once, also for the tasks that go. What tasks use is in the chat's token count.
- **Talking over it**: you can, except over its very first sentence, while the device learns to
  keep its own voice out of the microphone.
- **It ends** by the End button, a chat change, opening another screen, or after the silence limit
  (3 minutes by default) and the length limit (30 minutes). Closing the page asks first while the
  microphone is on, and an update of the app waits for the conversation to end.
- **Autopilot in conversations** (on by default): actions run without questions, also ones that
  cannot be undone, such as sending a message or deleting something on a server. "Stop" stops what
  has not run yet. A chat that asks about changes gets a warning before the first such
  conversation; a chat stricter than that keeps its strictness. **Strict spoken approval** (off by default) asks you to say a code.
  Approvals the assistant reads aloud are answered by your voice or a tap, never by the model; the
  model that reads your answer gets your answer alone.
- The assistant cannot change these settings (`app_settings` does not declare them).

The address `https://agent.dudko.dev/app/voice` opens the app with the start dialog, or with this
setting while it is off; it never opens the microphone by itself.

### What the Content-Security-Policy allows, and why

A server a person adds is any host, and the header is static - so `/app/*`'s `connect-src` is
`'self' https: wss://generativelanguage.googleapis.com http://localhost:* http://127.0.0.1:*` (the
one WebSocket origin is Google's, for a streamed conversation; `https:` does not allow `wss:`).
The audio worklets of a conversation are files of the app (`src/voice-chat/worklets/`), so
`script-src` needs no `blob:`. Everything else is strict (`script-src
'self' 'wasm-unsafe-eval'`, `form-action 'none'`, …). `media-src blob:`: audio the app holds (a
recording, an audio file, a provider's reading) is played from an object URL; no host, no
`data:`. `frame-src` has ONE source: `https://agent-demo-apps.dudko.workers.dev`, the sandbox page
a server's app runs behind - another site, so an app never runs on agent.dudko.dev. Nothing else
can be framed, and an HTML preview keeps its own `frame-src 'none'`.

What that gives up: the policy does not stop the PAGE'S OWN code from sending something to an
arbitrary https host. What still holds:

- no script but the app's own runs in the page (`script-src`), so there is no foreign code to
  make such a request;
- the app's code sends what you write through two doors only: the providers' `providerFetch` -
  fixed hosts, redirects refused - and one server's `createServerFetch`, which sends only to that
  server's origin (with OAuth: also to the authorization server it names, https only), redirects
  refused;
- the model's own requests are `web_fetch`'s (see "Tools"): under the core's egress policy, to the
  listed hosts, https, no private address or internal name, no cookies, no redirects, and it can be
  switched off. `run_js` has no network. Its other way out is the tools of a server the person
  added.

## The model menu

The chip under the message field says what will answer - "Google AI · Auto", "Auto across
providers", or "Anthropic · <model>" - and its menu changes it without a trip to Settings:

- **Auto** (the default with one provider): the three roles of the provider that answers in the
  chat (Settings → Providers, "Use for the chat"), with the choices of Settings → Models on top;
- **Auto across providers** (with two or more providers; the default then): the same, each role
  picked from all of them;
- **a model**: each connected provider's models under its own heading (the chat provider's
  first) - the models in the roles (with their role), then the others that can run the agent,
  newest first (eight rows with one provider, four per provider with several), then "All
  models…" (Settings → Models). Newest by the date the provider's list gives; Google's list has
  none and names its oldest models first, so there it is the version the id names - a model of a
  family (Gemini 4, 3.8 Flash, …) before an alias (`gemini-flash-latest`) or a variant, a release
  before a preview. The chosen model does EVERYTHING - plans, does every step, writes
  the answer, no escalation - until an Auto is chosen again. The per-role choices are kept and
  bypassed, and Settings → Models says so.

The menu works from the keyboard: the checked row has the focus when it opens, the arrows move
through the sections, Enter picks, Escape closes (the React package's chip menu,
`ComposerModelOption.section`).

The choice is the person's, for every chat (`settings.chatModel` - `{ provider, id }` - and
`settings.autoAcross`); a chat started earlier uses the current choice.
A model the key cannot use goes the usual way ("not available to this key"); a chosen model that
left the listing, or whose provider was disconnected, falls back to Auto.

### How hard it thinks

The same menu starts with the thinking level, shown under the model on the chip. **Default**
changes nothing: each role thinks as its own level says (**A thinking level per role**, below),
else as its model's fine settings say, or as its provider does by default. Any other level -
**No thinking**, **Low**, **Medium**, **High**, and where the models take them **Extra high** and
**Max** - is used by every role of every chat until you pick Default again; the roles' and the
models' own thinking settings wait meanwhile.

Only levels that mean something for the models in use are offered:

- the levels up to High whenever one of the roles can think; none at all - and no thinking row -
  when none can (a model on this device);
- **Extra high** and **Max** with Anthropic and OpenAI; with Google only on the models Google
  lists with an extra-high level (Gemini 4 Hydrogen and Neon), and never Max; a server of your own
  or another provider does not get them.

A level you picked that the models you switch to do not offer is not sent: the run thinks as
with Default, and the chip says so ("Default (Max not available for these models)"). Your choice
is kept, and comes back when you return to models that take it.

### A thinking level per role

The Smart and the Balanced cards (Settings → Models → the "In use" card's Models) each have
**Thinking**: **Auto** (nothing of its own), **Off**, **Low**, **Medium**, **High**, and **Extra
high** / **Max** where the role's model takes them. A role's level is used for its stages only
(Smart: the plan, its revisions and the answer; Balanced: the steps), over its model's fine
setting, and waits while the model menu's level is not Default. Off on a model that cannot stop
thinking asks for the least it can. The level stays with the role when its model changes; one the
new model lacks runs as High, and the card shows it. A model on this device takes none: the
control is off and says so. Kept as `settings.roleTuning`
(`{ smart?: { thinking }, medium?: { thinking } }`), and carried by the backups of this app and of
the Flutter app. The assistant cannot change it.

## Models of several providers

Every role - Smart (plans and writes the answer), Balanced (does the steps), Fast (light steps) -
can be any model of any connected provider:

- **Your choice per role** (Settings → Models, the "In use" card's Models): each role's list has
  Auto, then every connected provider's models in a group of its own. Kept as `{ provider, id }`
  (`settings.roleModels`). A choice
  whose provider was disconnected, or whose model left the list, falls back to Auto for that
  role - kept, so it applies again when the model is back - and Models says so.
- **Auto across providers** (a switch in Models, and a row of the menu; on by default only with
  two or more providers - with one, nothing changes): each provider's own pick for a role
  competes with the others': a quality class and a cost class per family
  (`RANK_DATA`, dated, relative classes - the app's reading of the vendors' tiers and list
  prices), the window, whether the model reads images, a vendor's own API before a reseller
  (OpenRouter) of the same model. Smart: the strongest; Balanced: the best value; Fast: the
  cheapest capable.
- Models and Settings → Models show which provider each role runs on; so does the menu's Auto row
  ("Google AI: Gemini 4 Carbon, Gemini 4 Neon · DeepSeek: DeepSeek-V4.1-Flash").
- **Google's roles** (from Google's own model and pricing pages): Smart is
  Gemini 4 Carbon ("our most capable reasoning model"), Balanced Gemini 4 Neon ("balances depth
  and efficiency"), Fast Gemini 4 Hydrogen ("fast everyday execution"); Gemini 4 Argon - the
  frontier model a step lighter than Carbon, at Carbon's price - plays Smart when a key's list has
  no Carbon. Each code name is placed by its exact id, so a new one, or another version of one,
  is not ranked until the app knows it. Gemini 4 comes before any 3.x model of its role.
  Prices per million tokens, input / output: Carbon and Argon $4 / $20, Neon $3 / $15, Hydrogen
  $1.50 / $7.50; for comparison, Gemini 3.8 Flash is $0.75 / $3.75 ($1.50 / $7.50 from
  2027-01-01) and 3.5 Flash-Lite $0.30 / $2.50. Carbon, Argon and Neon have no free tier: with a free-tier key Smart and Balanced
  answer "not available with this key", said under the answer, and you pick another model for
  them (Hydrogen, 3.8 Flash and 3.5 Flash-Lite have a free tier).
- **One provider's models** (its card's Models, in Settings → Models or → Providers, with two or
  more providers): what THAT provider gives each role - the model in use when the role runs on it,
  else its own pick - and a list of its models only. Choosing one makes it the role's model (the
  same choice as above); "Automatic" clears the role's choice. A role that runs on another
  provider's model - your choice, or Auto across providers - says which ("In use: Claude Opus 5.5
  · Anthropic"), and its list shows none of this provider's models as in use. "Auto across
  providers" is a switch for all roles, so it is on the roles screen, one button away. With one
  provider connected the two screens are one. After a key is connected the app opens the roles:
  with a second provider "Auto across providers" turns on, so that is where what changed shows.
- **Every call goes straight to its own provider with its own key.** Each model is built with its
  provider's credential, decrypted for that build and not kept; a provider's
  key is never sent to another. The agent is rebuilt when any of the
  credentials it uses changes - keyed on their versions, never on a secret.
- A run fits every step to the smallest window of the three models, and an attached picture is
  read only when all three read images (one that does not refuses it for all). The image model
  stays its own role (Settings → Images).
- A role whose provider fails - "not available to this key", no balance, the key refused - is
  said under the answer, per role and provider, with the way to Models. Nothing is replaced or
  retried by the app (the core's escalation may still finish a light step on the Smart model, and
  the notice says what failed). One exception: a model Automatic picked on a
  [Cloudflare AI Gateway](#cloudflare-ai-gateway) that is retired, does not exist or asks for
  its licence to be accepted is left for the next pick.

## Decisions

A small **decision model** can answer the agent's closed questions - does this message need a
plan or a direct answer, continue or finish after a step failed - with a choice and a
probability, in place of a call to the chat model. Off by default: Settings → Models →
Decisions, one picker:

- **A connected provider's Decisions API**: Google (`gemini-decision-1`), OpenAI (`gpt-6-luna`),
  OpenRouter (`typesafe/jev-1.13`) - with the key you already connected, read for each question
  and sent to that provider only. Anthropic is not offered: its decision model gives no
  probabilities.
- **A model of your own server** that returns token logprobs (llama.cpp, vLLM): the question as
  a lettered choice cut to one token, the probabilities read from the letters. A server that
  returns no logprobs is said once in the run and not asked again.
- **On this device**: a multilingual zero-shot classifier (mDeBERTa-v3 XNLI, about 340 MB),
  downloaded once after a consent that names its size, pinned and checked by size and SHA-256,
  run on WebAssembly in a worker - nothing is sent. Picked before it is here, it downloads in
  place and is used once it is ready; Cancel keeps what was chosen. It is a weaker judge: its
  threshold is 0.7 (below it the chat model answers), and it is never sure enough of the
  continue / finish question, so the chat model always answers that one.

With a decision model the app sets the core's `planning: 'auto'`: the triage is asked of it
first. Below the threshold (0.8 for a provider's), on an error or a timeout, the ordinary model
call runs. Each answer is in the run's activity ("decision model: direct (0.96)" or "decision
model fell back: low confidence"), and the calls are counted in the usage. A decision model
never decides consent, egress or anything that lets the agent do more.

## Helpers on other providers

With two or more providers connected the assistant has one more tool, `ask_model` - the core's
`createSubagentTool` with a PROFILE per model it may hand a task to:

| Profile | Model |
| --- | --- |
| `deep` | the strongest model of all the connected providers (Auto across providers' Smart) |
| `fast` | the cheapest capable one (Auto across providers' Fast) |
| `gemini`, `claude`, `gpt`, `openrouter`, `deepseek`, `qwen`, `kimi` | that provider's smart model (one per connected provider) |

Each profile's description says when to use it, so the assistant can decide to ask another model
- or do it because you asked ("ask Claude to review this"). A helper sees only the task it is
given and the files of the workspace; its answer comes back as the tool's result, and the chat
shows it under the step with its profile, the model it ran on, its tokens and its time.

Bounded, conservatively (`HELPER_LIMITS` in `agent/helpers.ts`): at most 4 helpers per answer and
2 at once; each with a short loop (4 steps, 12 tool calls), 200 000 tokens and 3 minutes; its
tokens count in the answer's usage. A helper cannot start helpers. Its only tools are the
assistant's own (files, SQL, documents, your MCP servers' tools) and every call of one goes
through the same consent gate - your mode and its rules: a helper's write asks you first, as the
assistant's does. Asking a helper is itself not a write (a card under "Ask always" only). Not
offered: `run_js` (the core's sandbox is the assistant's own), pictures (a helper gets the task
as text - the core's subagent tool has no way to pass an image - so there is no "vision"
helper), and questions to you.

## Helper agents

With any number of providers - one is enough - the assistant can also start helpers of its own
for parts of a task: two independent questions looked into side by side, or a long read whose
conclusion is all the answer needs. A helper runs on the same models as the assistant, gets only
the task it is given (none of the conversation), and its answer comes back to the assistant. The
chat shows each one under the step - its role, its task, its tokens and its time - and you can stop
one while it works.

Kept small for a browser tab: at most 4 helpers per answer and 2 at once, each with at most half
of what is left of the answer's limits and 5 minutes; a helper cannot start helpers (nor ask
another provider's model). Without being given more, a helper only reads (your files, the
results of tools that change nothing); whatever it would change goes through the same consent as
the assistant's own calls - under "Ask before changes" you are asked first. Starting a helper is
itself not a change. Their tokens count in the answer's usage.

Turn it off in **Settings → Models → Helper agents** (on by default). Not offered with a model on
this device or another model with a small context window: a helper's task and answer would not
fit beside the conversation.

## Orchestrator mode

For work that has PARTS - research first, then pieces that can be done side by side, a critic who
sends work back, a last step that puts it all together - one answer can run as a **graph of
agents** instead of a plan of steps. Type `/orchestrate` and the task after it:

```
/orchestrate Compare three programming languages for the backend:
1. Collect information on the top languages by popularity
2. Pick the top 3, and in parallel choose the criteria to judge a language by
3. Score the chosen languages in parallel
4. Run critics over the scores
5. Assemble the result into a nice HTML table
```

- **Picking it.** `/orchestrate` is in the "/" menu. Picked there (or typed with nothing after it
  and Enter), it waits in the message box for the task and says what to write - with an example
  a click away: the click puts it in the box, where you can change it; nothing is sent until you
  press Enter. The mode is for that one answer: the next message is a usual one.
- **What happens.** The model of your Smart role lays the task out as a graph: nodes (each an
  agent with one job, the tools it needs and nothing more), the connections that hand one node's
  answer to the next, parallel branches, review loops. Then the graph runs: nodes that do not
  wait for each other run at the same time, and the reply is written from what the nodes
  answered. Each node's agent shows in the answer's activity like a helper,
  and its tool calls go through your consent mode as the assistant's own do. A task that needs
  no graph is answered as usual.
- **The graph.** The answer gets a "Graph of agents · v1" button. It opens the graph: every node
  with its state (waiting, running, done, failed, skipped) and how many times it ran, the
  connections that fired, and beside it the nodes, connections, limits, the visits so far and the
  planner's note. While the graph runs it can be changed between waves (a node failed, a reviewer
  sent work back, or you wrote to the assistant): each change is a new version on the timeline
  under the graph, with what was added, changed or removed - and a change that would let the run
  do more than it could (a node that writes, reads the web, runs again) is asked first, as a tool
  would be. The chip of the newest version says how the run went (running, done, failed,
  stopped), and a node the run never reached says "Not run".
- **What each agent did.** Tap a node to see its visits: its task, what each visit was handed (a
  reviewer's notes when it sent the work back), its steps and tool calls, its answer, the route it
  took and why, its tokens and time - and, when it failed, the error in full. The answer's
  activity counts the visits and the agents, and lists every visit: a tap opens the graph at it.
  The agents chip in the message box opens the run's agents (helpers and the graph's nodes), with
  Stop for one still running, and the graph.
- **How a review loop ends.** A reviewer that keeps sending the work back does not end the run at
  its limit: on its last round it approves with what is still open, and the step after it (the
  table, the report) is made. A node whose answer was cut off, or that said it could not do all of
  it after writing its answer, hands that answer on with a note; when a node does fail, the reply
  says which one, why, and what was not made.
- **Parallel work.** "Score the three languages in parallel" becomes three nodes, one per
  language, that run at the same time.
- **Open in Studio.** The graph sheet's "Open in Studio" opens the version you are looking at in
  [Pipeline Studio](https://agent.dudko.dev/studio/) in a new tab - as a pipeline you can edit,
  save and run again there. "Download JSON" saves it as a file.
- **What it costs.** More model calls than a plan: one to lay out the graph, at least one per node
  (each node is an agent of its own, on your role models and keys) - more for a node that uses
  tools or runs again in a review loop -, and one to write the answer from what the nodes found. Bounded: at most 16 nodes, each run at most 3 times, 48 node runs in all; every node
  gets a share of what is left of the answer's budget, and its tokens count in the answer's usage.
  For one question or one piece of work, a usual message is cheaper and as good.

## Fine settings (advanced)

The app sets everything below by itself, and a person never needs to touch it - but sometimes
does: a model that is cut off, a server started with a larger window than it says, a cheaper
model to write the summaries. Each field shows **Auto** with the value Auto gives for the model
in use, so you learn the numbers; each has **Reset to Auto**. Auto is exactly what the app does
without them.

**A model's fine settings** - kept per provider and model, so they follow the model into every
role it plays. Open them from the model itself: the **⋯** on its row in the model picker, the
**Fine-tune …** button on a role's card (Settings → Models → the In use card's Models, or
a provider's Models), or straight from a run's error that names the window or the output cap (the
field focused).

| Field | Auto | Bounds |
| --- | --- | --- |
| Context window (tokens) | what the provider lists ("from the provider"); for one of your servers that lists none, 4,096 ("assumed") - set the window it was started with; a model on this device: the window it is loaded with, not set here | 2,048 - 10,000,000; a cloud model is never given more than its listed window (a larger one is said and the listed one used) |
| Thinking | nothing asked - the model's own default (Claude 5, GPT-5, Gemini 2.5+ and the like think by default); Off, Low, Medium, High, Extra high and Max where the model takes them (as in the model menu; kept from a model that did, it is sent as High), or a token budget (Anthropic and Gemini take an exact one; others think at High) - thinking is paid for as output. Used while the model menu's thinking level is Default and the role it plays has no level of its own. Not offered for a model on this device | a budget 1,024 - 128,000; one that leaves no room under the output cap is dropped for High, and said |
| Output cap of one call | a share of the window (about 3,000 for an answer and 1,200 for a step at 128k), none while the model thinks | 256 - 1,000,000; above the run's window the window is used, and said |
| Tool calls | what the provider (or your server's form) says: natively, or through instructions | - |

The window and the tool way change what the roles and the chat's lists know of the model (a
smaller window compacts sooner, and a chat moved to it is summarised to fit); thinking and the cap
go to the stages the model runs (plan, revisions and answer: the Smart role's model; steps: the
Balanced one's).

**The agent's** - Settings → Models → **Advanced** (collapsed):

| Setting | Auto | Bounds |
| --- | --- | --- |
| Compact long conversations | on | on / off (off: a long chat stops once it no longer fits, and nothing is summarised to fit a smaller model) |
| Compact at (% of the window) | 85 %, earlier where the next answer would not fit after it (a small window, deep thinking) | 50 - 95 |
| Who writes the summaries | the model that writes the answers | any connected chat model |
| Steps in a plan | 8 | 1 - 30 |
| Steps run per answer | 8 | 1 - 50 |
| Plan revisions per answer | 2 | 0 - 10 |
| Tool calls per answer | no limit | 1 - 500 |
| Other models asked per answer (`ask_model`) | 4 | 0 - 10 (0: none) |
| Time limit of a step (seconds) | 120 | 30 - 1,800 |
| Token budget per answer | no limit | 10,000 - 100,000,000 |

A run that reaches a limit stops at the next step and still answers. A number out of bounds is
refused in words, never stored. All of it is in the settings (this device, no secret): followed by
every open tab, in a backup and restored with it. Under each answer, beside its tokens, a small
line says the window the run fitted and whether it compacted.

## Settings: Back, Close and Esc

Settings, a provider's models and a key form have one header that stays at the top while the
screen scrolls: **Back** (one level up), the title, and **Close** ("×": straight to the chat from
any depth, the message field focused). `Esc` does what Close does, unless a dialog, a menu or a
choice list is open. Each level is an entry of the browser's history, so the browser's Back, the
Android gesture and the iOS swipe go one level up as well; Close goes back all the levels at
once, so Forward still leads in again. When a form holds text that was typed and not saved (a
key, a server's address), Close and Esc ask once before dropping it - nothing typed is kept
anywhere. With no provider connected there is no chat to close to: Back leads to the start
screen, and there is no Close. The header stays at the top; Settings' tabs scroll away with the
screen.

## Tools

Settings → **Tools** holds what the assistant can do by itself: a switch for each tool that runs
here, in the browser, for free, and the approvals. Every switch is on by default; switch one off
and the assistant does not get the tool at all - not in the instruction, not as a skill, not for a
helper. Switch it on again and everything is back.

- **Run JavaScript** - small programs in a sandbox (`run_js`) for exact results: arithmetic,
  dates, counting, parsing. Off, the assistant computes in its head or with SQL.
- **SQL tables** - an SQLite database in memory (`run_sql`, `sql_tables`, `sql_load_file`) for
  data in rows and columns. Its tables last for one task.
- **Files** - the workspace: what you attach is kept in this browser, the assistant can list,
  read, write and search your files (`fs_*`, `search_files`, PDF to Markdown, picture to SVG,
  audio files transcribed, a voice made from a recording), and the Files panel shows them. Off,
  an attachment still goes with your message to the model, but it is not kept; the Files panel
  and its button are gone; a long PDF reaches the model as its beginning only, and the assistant
  says so; pictures it makes still appear in the chat. **Turning Files off deletes nothing**: your
  files stay in this browser and are there again when you turn it back on (to delete them, use
  the Files panel or "Delete everything on this device"). Searching your past chats goes on.

**Reading sites** is `web_fetch`, under the core's egress policy: the assistant reads a page or
an API answer from the sites on the list (by default `en.wikipedia.org` and `api.github.com`;
`*.host` covers subdomains) without asking. With a list, a public `https` site that is not on it
is asked about in the chat, in every approval mode, "Auto" included: the card names the site and
the address, with **Once**, **Always** and **No**. "Always" adds that exact host (never a
wildcard) to the list, where it is marked "added from chat"; the answer that asked goes on, and
the longer list is in the next one. When the site cannot be added (the list is full), the
assistant can read it for now, and the chat says it was not saved. A site is added as an address pasted or typed - it is kept as its
host name - and removed with its button; the last one stays, so a list never turns into "any
site" by being emptied. "Any" reads any public https site (each request then asks like a write);
"Only allowed" brings the list back. The page makes the request itself, without cookies or a
referrer and without following redirects, so only a site that allows cross-origin reads (CORS)
answers. A search's results are not cut to these sites. With a small context window (16,384
tokens or fewer) the tool is left out. In the Chrome extension a site set to Deny is refused too.
The assistant cannot turn it on or change the list.

**Sites with keys** - for a service that asks for a token or an API key. On a site of the list
tap **Add a key**, or use **Add a site with a key** (the site then appears in the list by itself).
You give a Bearer token or headers of your own, for up to 20 sites with up to 20 headers each.
The site's row shows the names of its headers and, when writing is on, "Can change data". A stored
value is never shown again: an empty field keeps it, a new one replaces it. Removing such a site
asks first and deletes its key; the only allowed site stays on the list, without the key.

- Only headers are sent, with each request to that exact host over `https`: not to a subdomain or
  another port, and a redirect is not followed.
- The assistant does not see a value. It is told which sites it has access to, and a value of 8
  characters or more that an answer repeats is hidden before the assistant reads it.
- Only you set a site up: no tool, chat or settings change by asking does it.
- The assistant only reads until you switch on **Allow changing data** for the site. Then POST,
  PUT, PATCH and DELETE follow the approvals: "Ask" and "Ask always" ask first, with a card that
  shows the address, what will be sent and the names of the headers; "Read only" refuses; "Auto"
  sends without asking.
- The browser's limit: the page makes the request itself, so the service has to accept requests
  from a browser (CORS). When one does not answer, the chat says so. In the Chrome extension a site
  you have allowed the extension on works too.

The values are in the encrypted vault, with the model keys. With reading sites off, or with a
small context window, nothing is sent.

**Questions to you** is `ask_user`: the assistant can check with you, with buttons, when it is
missing something. Off, it goes on with the most reasonable reading.

**Approvals** is when to ask before an action: Auto, Ask, Ask always or Read only. It is the same
setting as the chat's own switch: a change in one shows in the other.

## Appearance

Settings → App and data → **Appearance** picks how the app looks, each choice with a small picture
of it:

- **Standard** - the app's dark look (the default).
- **Glass** - the same dark palette, with the app's frame on frosted glass: the header, the message
  box, the chats and files panels, the settings' header, dialogs and menus, over a soft field of
  colour behind them. What you read stays on solid ground: answers, the steps and tool calls,
  questions and permission cards are never see-through. Nothing in it moves. Where your device asks
  for less transparency or more contrast (Settings of the system: "Reduce transparency",
  "Increase contrast"), in forced colours, and in a browser that cannot blur, Glass turns solid by
  itself.
- **Paper** - light: warm paper and ink, a terracotta accent, a serif to read in.
- **High contrast** - light: black on white, drawn edges, a strong blue and an orange focus ring.

Paper and High contrast are two of the chat's presets (the same as in the docs' configurator),
worn by the whole app. Every text of every look is at least WCAG AA over what it sits on. The
choice is a setting like the others: kept on this device, followed by your other tabs at once, and
in a backup.

## Names that meet (files)

A NEW file of yours never replaces another:

- an upload (`/uploads/`) or an attachment (`/attachments/`) whose name is taken gets a free one
  - `report-2.pdf`, `report-3.pdf`, … (the extension kept, the name within 80 characters) -
  unless its bytes are exactly the file that is there: then that file is the one, and nothing is
  kept twice. The message is told the path its file really has;
- names are cleaned first (`a b.pdf` and `a_b.pdf`, or two Unicode forms of one name, are one
  name), so such a pair is handled the same way;
- the workspace tells `Report.PDF` from `report.pdf` (the assistant may write both), but a new
  upload or attachment does not take a name that differs from another only by case, and
  "Download all (.zip)" renames the later one of such a pair INSIDE the archive
  (`report-2.pdf`), because Windows and macOS would unpack one over the other;
- the assistant's own tools are different: `fs_write`, and `pdf_to_markdown` /
  `vectorize_image` when what they would write is already there, ask before they replace.
  `generate_image` never takes a used name, and `sql_load_file` refuses a table that exists
  unless told to replace it.

## Backup and restore

Everything the app keeps is in this browser, and on an iPhone or iPad **each copy of the app on
the Home Screen keeps its own**: a copy added again starts empty (no keys, no chats), and removing
a copy deletes what it holds - nothing can be recovered (the vault's key cannot leave the copy).
To move to a new copy: back up in the old one (Settings → App and data → Back up; the file is a
download - on an iPhone, saved to Files), then in the new one tap "Restore from a backup" (on
the start screen, or in Settings → App and data) and pick the file.

**Back up** downloads `agent-backup-YYYY-MM-DD.zip`:

| In it | |
| --- | --- |
| Chats | every saved chat, with its tool calls, usage and attached pictures |
| Settings | as stored, with their version (a newer app reads an older backup): among them the model of each role (`{ provider, id }`), "Auto across providers" and the one model of the menu |
| Model choices | the image model per provider - not the model lists, which are read again |
| Skills | your own (the built-in ones come with the app) |
| MCP servers | the list: names, addresses, how they sign in, header NAMES |
| Memory | the assistant's notes and its lessons, as data - not under the passphrase (see "Memory") |
| Files | the workspace, when "Include files" is ticked (the default); up to 512 MB together, as "Download all" |
| Your servers | their list - each one's id and name - is in the settings; their addresses and forms with the keys (below) |
| Sites with keys | their list is in the settings - the site, the header names, whether changes are allowed; the values with the keys (below) |
| Keys | ONLY with a passphrase: every connected provider's key (and region), each of your servers' form with its key and extra headers, the MCP header values and the values of the sites' headers |

Not in it: the search index of your files and chats - it is built again from them after a restore.
The Flutter app restores such a backup, its sites with keys included.

- **Without a passphrase the file holds no key at all**, and the dialog says so: after a restore
  you enter the keys again.
- **With a passphrase** (typed twice, at least 12 characters, its strength shown) the keys are
  encrypted in the browser: PBKDF2-SHA256 with 600 000 rounds and a random 16-byte salt makes an
  AES-GCM 256 key; a random 12-byte IV; the file names the KDF, the rounds, the salt and the IV.
  Without the passphrase nobody can read them, the app included - keep it apart from the file.
  The passphrase stays in its field: it is never stored, logged or kept after the dialog closes.
- **Sign-ins to MCP servers (OAuth) are never in a backup**: after a restore you sign in again
  (one click). A sign-in is a long-lived refresh token of somebody else's service plus the
  app's registration with it; a file that travels should not carry one, and a fresh sign-in
  costs nothing.

**Restore** reads the file as somebody else's (anyone can hand you one): it is checked whole
before anything is written - the archive by the app's own ZIP reader and its caps, then every
part (a chat to the shape the chat list keeps, text as text; a file's path as the workspace
takes it; a skill as an imported one is checked; a server's address as the form checks it).
You see when it was made, what is in it and whether keys are inside, and choose what to restore.
A part that fails a check is left out whole and said so; the rest can still be restored.

- **Keys** need the backup's passphrase. A wrong one is refused and nothing at all is written.
  The keys go into this copy's encrypted vault exactly as a key typed into the key form does. A
  provider already connected here keeps its own key, and so does a site with a key. A site's
  values go only to a site that is here with the same headers: restore the settings with them. A
  site restored without its values says "Key missing".
- **Chats** are merged by id: of two copies of one chat, the one updated later stays. The model
  remembers a restored chat as its transcript (what you can read).
- **Files** never replace yours: a name that is taken gets a free one beside it
  (`note-2.txt`), and a file with the very same bytes is not added twice.
- **Skills** of a name you already have are kept, unless you tick "Replace my skills of the
  same name".
- **MCP servers** already in the list (by address) stay as they are.
- **Memory** is added to what is here: a note kept already is not added twice, a lesson of a name
  kept here stays as it is here, and when the notes or the lessons are full the rest is left out
  and counted.
- **Settings**: every setting the backup sets replaces the one here; a setting it does not set
  stays as it is - one added after the backup was made, one left out of the file because nothing
  was chosen, one the Flutter app does not have - so a restore resets nothing and loosens nothing
  the file says nothing of. The models' fine settings are laid over the ones here, a model's
  whole, so a model the backup does not name keeps its own.
- **Model choices** are the backup's.

**A backup of the Flutter app** (AI Agent by dudko.dev on Android, iOS, the desktop and the
web; its format `agent.dudko.dev/flutter-demo-backup`, version 1)
is restored here too, with the same dialog: its keys open with ITS passphrase (the same scheme,
bound to its format and the backup's id). Each part is mapped to this app's shape and then
checked by the same checks as a part of this app's own backup - a part that fails is left out
whole. A Flutter backup of a newer version is refused in words.

| Flutter app | Here |
| --- | --- |
| Chats | the same records; a chat with the agent on a server comes back as a plain chat |
| Sites with keys | the same records; their header values with the keys, under the passphrase |
| Settings | the same switches (helpers → helpers, learning → memory, its dictation by the platform → the browser's recognition), the thinking level and the roles' own levels, the language, its look (Standard, Glass, Paper, High contrast), the search, speech, read-aloud, picture and search-by-meaning providers with their models as roles, the run's limits, its skills switched off |
| Model choice | its cloud provider is the chat's; "Your server" becomes one of your servers (named by its host), its address and key with the keys - only an address this app may call (https, or plain http on this computer); which of a server's models are in use comes with it |
| Skills | your own; one named as a built-in skill here is left out |
| MCP servers | the list, a tool's rule by the tool's own name; a server over the older HTTP+SSE transport is left out |
| Notes, lessons, files | as they are |
| Keys | each provider's key, held to the address the Flutter app bound it to (Qwen and Kimi: their region), "Your server"'s, the MCP header values; the agent server's key has no provider here and is left out |

What does not come back is said in the restore's preview: the chat model on that device, the
agent server, a look that is not one of the four, the Flutter app's own switches, its allowed web
hosts and models typed by hand. A Flutter backup carries no choice of a model per role, so the
model of each role (Smart, Balanced, Fast) here starts on Auto.

Each part is all or nothing: one that cannot be written (the browser's storage is full) is
undone and said so. Then the app restarts. "Delete everything on this device" offers "Back up
first".

## Links to a chat

Every saved chat has an address of its own: `https://agent.dudko.dev/app/chat/<id>` (and
`/app/voice` offers a [conversation by voice](#a-conversation-by-voice)) - the address
bar shows it as soon as the chat's first message is saved. Bookmark it, keep it in a note, or open
it in another tab: that chat opens, wherever you were. Each tab follows its own address, so two
tabs can be on two chats. **New chat** and picking a chat in the list change the address, and the
browser's Back and Forward go from chat to chat (and through Settings); a reload stays
on the chat you were on. The installed app works the same, offline too.

A link opens a chat **only in the browser it was made in**: your chats are kept on this device,
nothing is stored on a server, so the address is a bookmark for you - not a way to share a
conversation. On another device, or after "Delete everything", it says that the chat is not on this
device and starts a new one. The address carries the chat's id and nothing else (no text of it).

The id is a random UUID in lower case, so an address looks like
`https://agent.dudko.dev/app/chat/3f2c1b0a-9e8d-4c7b-a6f5-e4d3c2b1a098`. A chat whose id is
`chat-` and two groups of letters and digits (`/app/chat/chat-mgx3k2a1-0a1b2c3d4e5f`) opens the
same way. Any other address under `/app/chat/` (capital letters, extra parts, anything that is not
one of these two shapes) names no chat: it says so, and nothing is read.
In the Chrome extension's side panel there is one page and no such addresses; Back and Forward
still go from chat to chat there.

## Several windows and tabs

The installed app and a browser tab of the site (or two tabs) share everything this browser
keeps for the app: the keys, the chats, the files, the skills, the settings. They keep in step
without a reload:

- **Chats.** A chat started or deleted in one shows in the other's list. Both can go on with the
  same chat: neither loses the other's messages.
- **A chat the assistant is working on in another tab** shows live in this one - its steps and its
  answer as it is written - with a note above the message field. What you type there goes to that
  run (it is marked "from another tab" where it runs), and Stop stops it. A question for your
  permission (running code, writing a file, a server's tool) is answered only in the tab where the
  assistant runs: this one says it waits there. A second message started in another tab while the
  first runs waits for it, then reads its answer. If that tab is closed mid-answer, this one says
  so.
- **Keys.** A provider connected or removed in one tab is connected or gone in the others - its
  models, the roles and the menu with it. To know that, a tab lists which keys are stored; it
  decrypts none of them, and no key crosses between tabs.
- **Settings** (the consent mode, the models of the roles, pictures, skills on or off, the
  language, the appearance, ...): a change in one tab applies in the others, and a tab never writes its older copy
  over it later.
- **Files, your skills, your MCP servers, the memory** follow: a note saved, changed or deleted in
  one tab is in the other's Settings, and in its next answer; a lesson written or deleted in one is
  in the other's Settings and offered (or not) in its very next step. A file added or a chat saved in one
  tab is found by the other's search. A server removed in one tab is disconnected in
  the others; its headers stay in the encrypted vault and nowhere else.
- **"Delete everything" or "Restore from a backup"** in one tab: the other tabs start again at
  once (and say why), so none of them writes back what was deleted or replaced. A deletion that a
  tab still holds up is said after a few seconds ("Try again"), and the app starts over only once
  everything is gone.

What crosses between tabs is which thing changed, never what it changed to: no key, no header,
no message, no file. Any page of the site could send such a notice; a tab only reads its own
storage again when it hears one.

## One origin with the rest of the site

The app is served at `agent.dudko.dev/app/`, the same origin as the landing page, the docs, the
demo (`/demo/`) and Pipeline Studio (`/studio/`). A browser separates storage by origin, not
by path: script on any page of this origin could open the app's IndexedDB and ask the browser to
decrypt the vault (the non-extractable key stops copying the key material, not a same-origin
`decrypt` call). What that means for you:

- The app's keys are as safe as every page of `agent.dudko.dev`, not only the app's: all of them
  are the project's own pages.
- `/app/*` has a strict Content-Security-Policy: no inline or third-party script runs inside the
  app. It does not cover other paths.
- Skills and MCP servers you add are text and data for the model, never script on the page;
  an MCP server's own UI runs on a separate sandbox host.
- Should the app ever move to an origin of its own, you would export your data, enter your keys
  again and reinstall the app.

## License

MIT © Siarhei Dudko, except the two converters named at the top of this page. Third-party
parts have licences of their own, among them `@mlc-ai/web-llm` and misaki-js (Apache-2.0). A model
you download has a licence of its own, which its consent names.
