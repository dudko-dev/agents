# meet-bot

A server that a person or a company runs themselves. Give it the link of a Google Meet call: it asks
to join as a guest, somebody in the call admits it, and then it listens, answers when it is
addressed, and works on tasks.

## Read this first

- **Google offers no official way to do this.** The bot is an automated browser on Meet's page.
- **Google's terms may forbid it.** They name automated access against a page's `robots.txt` as abuse,
  and Meet's `robots.txt` disallows meeting links. Whether to run it is your decision.
- **It may be refused, and it may stop working any day.** The bot does not hide what it is: no faked
  browser, no captcha solving. If Meet refuses it, it says so and stops.
- **Nobody has run it in a real call yet.** Its tests run against a stand-in for Meet. Start with the
  check below, then the [first real call](#the-first-real-call).

## Does Meet let it in? A check without a model or a key

You need a call of your own, Node 22.18 or newer, and pnpm.

```bash
pnpm install
pnpm --filter meet-bot exec playwright install chromium
pnpm --filter meet-bot probe https://meet.google.com/abc-defg-hij
```

1. Start the call in your browser and run the last line with its link.
2. A guest "Probe (AI assistant)" asks to join. Admit it. If you see no request, look for a second
   list of requests in the people panel: Meet puts guests it doubts there.
3. Say something. The guest beeps every four seconds and leaves after 40.

It prints each state it sees and how loud it heard the call (-100 dB is silence), and saves the last
picture of the page as `probe.png` in `examples/meet-bot`. The picture may show names. If the result is
`blocked` or `unknown`, run it once more with `--headed` at the end: then you see the browser.

## Run it

You need a Gemini API key for the voice and, for tasks, a model of any provider the
[Node agent](../../packages/agent/README.md) knows.

1. Make a token for each person, and keep its hash for the config:

   ```bash
   pnpm --filter meet-bot token
   ```

2. Copy [`meet-bot.example.json`](meet-bot.example.json) to `meet-bot.json` and fill it in.
3. Start the server, from the repository's root:

   ```bash
   docker build -f examples/meet-bot/Dockerfile -t meet-bot .
   docker run --rm -p 127.0.0.1:8080:8080 --read-only --tmpfs /tmp --shm-size 1g --cap-drop ALL \
     --security-opt seccomp=unconfined \
     -v "$PWD/config:/config:ro" -e GEMINI_API_KEY -e NOTES_TOKEN meet-bot
   ```

   with the config at `config/meet-bot.json`. Or without a container, in `examples/meet-bot`, after
   `pnpm nx run-many -t build -p @dudko.dev/agent @dudko.dev/agent-web-ui`: `pnpm start`.

4. Open `http://localhost:8080`, enter your token and the link of a call.

The server speaks plain HTTP. Put it behind a proxy with HTTPS before anyone reaches it over a network:
tokens and transcripts pass through it.

**Chromium's sandbox.** The browser shows pages from the internet, so its sandbox is on. In a container
it needs user namespaces, which Docker's default seccomp profile refuses: hence `seccomp=unconfined`
above. On Ubuntu 24.04 the host may refuse them too (`kernel.apparmor_restrict_unprivileged_userns`).
If you cannot allow them, `-e CHROMIUM_NO_SANDBOX=1` turns the sandbox off, and the container is then the
only wall around the browser. The server opens the browser once when it starts, and stops with this
reason if it cannot.

## A call

You send a link. The bot opens a fresh browser, without an account, and asks to join as
"Nova (AI assistant)". Somebody in the call admits it.

| State | Meaning |
| --- | --- |
| `opening`, `asking` | The page loads; it is typing its name |
| `waiting` | It asked. It waits `waitMinutes`, then gives up |
| `in-call` | It is in |
| `ended` | With a `reason` and, for the person who sent the link, a hint what to do |

If nobody sees the request, look for a second list of requests in the people panel. Meet puts guests it
doubts there, shows it to the host only, and turns it down by default.

In the call it says that it is an AI, that it listens, and that the sound goes to an AI provider. Until this
was heard it answers nothing: if somebody speaks over it, or the bot is muted, it says it again. Then:

- **It hears everybody and answers only when spoken to**: by its name, or within `exchangeSeconds` of its
  own words. Everything else is background. The server decides this on the transcript, not the model. A
  rare, clear name of two or three syllables works best. If your language's speech recognition writes
  it differently, add that spelling to `alsoHeardAs`.
- **It works on tasks** in the background and says how each one went. If somebody speaks over that, it says
  it again, up to four times. While it is muted it waits; it cannot turn its
  microphone on, and the page says so. Anyone who speaks to it can start,
  change or stop a task.
- **It leaves** when it is told to on the page, after `silenceMinutes` without a word while no task
  runs, or after `maxMinutes`.

No sound is stored. Words are kept only with `"transcript": true`, in memory, for the person who sent the
link, until `keepEndedMinutes` after the call.

Several calls run at once, two by default. Each has its own browser, voice, tasks and transcript. A link
over the limit is refused at once, not queued.

## What it can do in a call

The bot runs on autopilot: nobody approves anything. What it can use is what you connect in
`mcpServers`, with the Node agent's own permissions:

```json
"mcpServers": {
  "notes": { "url": "https://notes.example/mcp", "headers": { "authorization": "Bearer ${NOTES_TOKEN}" } }
},
"toolApproval": {
  "mode": "autopilot",
  "rules": { "notes__delete_*": "deny", "notes__add_tag": "allow" }
}
```

A rule names a tool as `server__tool`, or several with `*`.

| Tool | What happens |
| --- | --- |
| Marked read-only by its server | Runs |
| Any other | The bot says what it is about to do, with every detail (a long one is only begun), and waits `pauseSeconds` and a little more. Any words but a plain "yes" cancel it, and so do speaking over the announcement and a loud noise. So does anything that keeps the call from hearing the bot, as when a host mutes it |
| Rule `allow` | Runs at once, without a pause: for what can be undone |
| Rule `deny` | Refused |
| Rule `ask` | Refused too: nobody in a call can be asked |

The server logs at its start which tool falls where, and which server gave no tools.

> **Everybody in the call who speaks to the bot can use everything you connect**, and hears what it
> reads. Words in the call, or a text it reads, may try to talk it into using a tool. Give it accounts
> of its own with narrow rights, and deny what a call does not need.

## The config

| Field | Default | Meaning |
| --- | --- | --- |
| `name` | | The bot's name: what it joins as and answers to |
| `alsoHeardAs` | `[]` | Other spellings of the name |
| `lang` | | The language of the calls with its region, as `en-US` |
| `people` | | `{ id, tokenSha256 }`: who may send links. Each sees and ends only their own calls |
| `operators` | `[]` | `{ id, tokenSha256 }`: see which calls run and end them; read nothing of what is in them |
| `receivers` | `[]` | `{ id, tokenSha256, for }`: programs that send links for the people in `for`, and can do nothing else |
| `voice` | | `{ provider: "gemini-live", keyEnv, model?, voice? }` |
| `agent` | none | The tasks' model: `{ provider, model, keyEnv?, baseURL?, maxTokensPerTask, maxTasksAtOnce }`. Without it the bot only talks |
| `mcpServers` | `{}` | The Node agent's [MCP servers](../../packages/agent/README.md) |
| `toolApproval` | autopilot | `{ mode: "autopilot", rules }` |
| `maxCalls` | 2 | Calls at once |
| `waitMinutes` | 5 | How long it waits to be admitted |
| `maxMinutes` | 120 | The longest call |
| `silenceMinutes` | 10 | Leaves after so long without a word |
| `exchangeSeconds` | 8 | How long after its own words it needs no name |
| `pauseSeconds` | 4 | Between announcing an action and doing it |
| `transcript` | `false` | Keep the words of a call for its sender |
| `keepEndedMinutes` | 60 | How long an ended call can still be looked at |
| `words` | | Its fixed sentences, in place of the built-in English and Russian ([`src/words.ts`](src/words.ts)). Each keeps the `{...}` of the built-in one |

Keys are never in the file: `keyEnv` names an environment variable, and `${NAME}` inside `mcpServers` is
replaced by one. The process also reads `MEET_BOT_CONFIG` (the file's path), `PORT`, `HOST`,
`CHROMIUM_PATH` (a browser of your own) and `CHROMIUM_NO_SANDBOX`.

## The API

JSON, with `Authorization: Bearer <token>`.

| Request | |
| --- | --- |
| `POST /calls` | `{ link, name?, sender?: { name?, email? }, for? }`. `name` is another name for this call. `sender` is told to the model and gives no rights. A receiver names its person in `for` |
| `GET /calls` | Your calls; for an operator, all |
| `GET /calls/:id` | One call: state, tasks, transcript |
| `POST /calls/:id/leave` | End it |
| `POST /calls/:id/tasks/:task/stop` | Stop a task |
| `GET /healthz` | Without a token |

Only `https://meet.google.com/abc-defg-hij` is accepted as a link. A refusal has `error` and `message`:
429 `busy` over the limit, 409 `already-there`, 404 for a call that is not yours.

To have the bot join by invitation, let whatever reads its mailbox send the link here with a receiver's
token.

## What it costs

**The voice.** Everybody's sound goes to Google under your key and that key's terms. On the free tier
Google may use the content to improve its products; you choose the key. On 30 December 2026 the
[price list](https://aistudio.google.com/docs/pricing) said $0.005 a minute heard and $0.018 a minute
spoken: about $0.48 for an hour in which the bot speaks ten minutes. Earlier parts of a long call that
the model reads again, and the tasks' models, come on top.

**The machine.** Measured with `pnpm measure` on 30 December 2026 (4 Intel Xeon cores at 2.1 GHz, headless
Chromium, one minute each, on the stand-in for Meet):

| | Memory | CPU |
| --- | --- | --- |
| No call | 101 MB | |
| One call | 528 MB | 0.20 of a core |
| Two calls | 740 MB | 0.34 of a core |

Meet's own page is much heavier than the stand-in, so expect more and measure your own.

## The first real call

1. Run [the check](#does-meet-let-it-in-a-check-without-a-model-or-a-key) as a guest. Go on only if it
   got in and the call was heard both ways.
2. Start the server with no `mcpServers`. Read the log: `tools in calls: none`, then the port.
3. Start a call, send its link on the page, and admit "Nova (AI assistant)". The page should go from
   `asking` through `waiting` to `in-call`.
4. Everyone in the call should hear its first sentence, clearly and without echo.
5. Talk to each other for a minute without its name: it should stay silent. Then ask it something by
   name, and go on without the name.
6. Connect one MCP server with a harmless tool that changes something. Ask for it: the bot should
   announce it and wait. Say "stop" once and let it run once. Try an action with a number and an address in it too. The voice
   may read those otherwise than they are written, and then the bot cancels the action.
7. Two calls at once, with two people's tokens: each bot should answer only in its own call, and neither
   person should see the other's call. Remove one bot; the other should go on.
8. Turn a request down, and let another one time out: the page should say why.
9. Speak over the bot while it tells how a task went: it should say it again.
10. Ask for the action again and mute the bot as the host while it waits: it must not act, and the page
    should say that the call does not hear it.
11. End the call on the page: the bot should disappear from the list of participants.

## What is not there

- A Google account for the bot. A meeting that takes no guests is refused with that reason.
- Knowing who speaks. It hears one mix of everybody, so there is no "obey only me".
- Reading the chat or a shared screen.
- Voices of other providers.
