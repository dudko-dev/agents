# app — the agent at agent.dudko.dev/app/

An everyday assistant that runs entirely in the browser, built on
[`@dudko.dev/agent-web-react`](../../packages/agent-web-react) and
[`@dudko.dev/agent-web`](../../packages/agent-web). Private; the site's build mounts it under
`/app/`.

- **Bring your own key**: Google AI, Anthropic, OpenAI, OpenRouter, Cloudflare (AI Gateway),
  DeepSeek, Qwen (Alibaba Cloud Model Studio) or Kimi (Moonshot AI).
  Every call goes from the page straight to the provider; keys are kept encrypted in the
  browser (the core's vault) and are never sent anywhere else. Qwen and Kimi keys are made per
  region, so their key form asks for it: Qwen - International (Singapore,
  `dashscope-intl.aliyuncs.com`) or China (Beijing, `dashscope.aliyuncs.com`); Kimi -
  International (`api.moonshot.ai`) or China (`api.moonshot.cn`). Qwen's US (Virginia) region is
  not offered: its endpoint refuses a browser's preflight for chat calls, and the app has no
  proxy. These three make no images here.
- **Three models, picked for you** from the provider's own list: a smart one plans and writes the
  answer, a balanced one does the work, a fast one takes the light steps. Each can be changed.
- **Computes instead of guessing**: `run_js` (a sandboxed JavaScript engine, asks first) and
  `run_sql` (an in-memory SQLite for the task).
- **Asks before it changes something**: running code, writing or deleting a file, and (later) a
  tool of a server you added show a card first. Making a picture, converting a PDF and tracing an
  image do not ask - they only add a file to the workspace - unless that file is already there:
  replacing it asks.
- **Files and documents, on the device**: a workspace of files in the browser (attach with "+",
  paste or drop; the Files panel; download one or all as a .zip; delete) that the assistant reads and writes
  (`fs_list` / `fs_read` / `fs_write` / `fs_delete`). An attached PDF becomes Markdown in a Web
  Worker ([`@dudko.dev/pdf-to-md-core`](https://pdf2md.dudko.dev), no OCR: a scan is said so);
  a picture becomes an SVG (`vectorize_image`,
  [`@dudko.dev/vectorize-core`](https://vectorize.dudko.dev)); a CSV or JSON file becomes a table
  (`sql_load_file`), and `run_js` reads the files (`fs.readFile`). Nothing is uploaded anywhere.
- **Reads and makes pictures**: an attached image goes to a chat model that can see it (downscaled
  first); `generate_image` uses an image model of Google AI, OpenAI or OpenRouter, picked from the
  key's own listing (Settings → Images; each picture is paid for with the key; at most 4 an
  answer, no consent card).
- **Installable** (PWA): opens offline (answers need the network), in 33 languages.

```bash
pnpm nx build app         # → apps/app/dist
pnpm --filter app preview # http://localhost:4173/app/
pnpm nx test app          # unit tests
pnpm nx test:e2e app      # browser tests, every provider scripted
```

See [CLAUDE.md](CLAUDE.md) for the layout and the rules.

## Files: what is kept where, and the limits

| | |
| --- | --- |
| Where | IndexedDB database `agent-app-files` (its own: deleting files never touches the keys) |
| Folders | `/attachments` (sent with a message), `/uploads` (the Files panel), `/media` (generated pictures), anything else the assistant wrote |
| One file | at most 10 MB; a larger one, or one the browser has no room for, is refused in words |
| An attached PDF | converted when attached, saved when the message is SENT: the PDF as it came, plus `name.md`; one removed before sending leaves nothing. A document over 40 000 characters is sent as its beginning (`name.excerpt.md`) with the path of the whole text |
| Download all (.zip) | made in the browser: every file under its path; up to 512 MB of files together, otherwise said in words |
| An HTML file | drawn in a sandboxed frame: static (its scripts never run), no network, no access to the app; "Source" shows its text |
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

## One origin with the rest of the site (a decision, not an accident)

The app is served at `agent.dudko.dev/app/`, the same origin as the landing page, the docs, the
demo (`/demo/`) and the pipeline editor (`/pipeline/`). A browser separates storage by origin, not
by path: script on any page of this origin can open the app's IndexedDB and ask the browser to
decrypt the vault (the non-extractable key stops copying the key material, not a same-origin
`decrypt` call). The owner chose to keep one origin and accept that: the pages of this origin are
ours. What follows from it:

- An XSS-class bug on ANY page of `agent.dudko.dev` is a path to the app's keys. A change to the
  demo, the docs or the site that renders third-party content is judged with that in mind.
- `/app/*` has a strict Content-Security-Policy (`apps/site/public/_headers`): no inline or
  third-party script runs inside the app. It does not protect against script on other paths.
- Skills and MCP servers a user adds are text and data for the model, never script on the page;
  an MCP server's own UI runs on a separate sandbox host.
- Moving the app to an origin of its own later means every user exports their data, enters their
  keys again and reinstalls the PWA.
