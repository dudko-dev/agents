# Voice transports: a throwaway prototype

**Not for merge.** One page that measures, in your own browser and with your own API keys, whether a
hands-free voice agent can talk to voice providers directly from a web page, and how fast. No server
of ours, no build, no dependencies. It lives on the branch `proto/voice-transports` only.

**First real measurements, 2026-12-29: [RESULTS.md](RESULTS.md).** They cover Gemini Live and the chains, from
a data centre with recorded speech. OpenAI Realtime, ElevenLabs' sockets and everything about loudspeakers
still need you. The table "Verified by me / needs your keys" below describes the state before them.

## Run it

```bash
git fetch origin && git switch proto/voice-transports
python3 -m http.server 8765 --bind 127.0.0.1 --directory prototypes/voice-transports
```

Open <http://localhost:8765> in Chrome (the microphone needs a secure context; `localhost` is one).
Then Safari and Firefox, for the echo test.

**About your keys.** They stay in the tab's memory: not in `localStorage`, not in the page's address,
the log or the saved file, and the page's CSP lets it connect to the three providers only. One
exception you should know: a browser cannot set headers on a WebSocket, so for Gemini Live Google
documents the key as a query parameter of its own `wss://` address; your DevTools Network tab shows it.
Use keys with a spending limit and revoke them afterwards. Everything here is billed to your accounts,
and what you say goes to the provider you picked. The saved file has the text of what you said.

## What to do, in order

1. **Check access** (no talking). Type the keys, press _Check access_. Every way in is tried once with
   a tiny request, and the table shows what a page with your key really gets, the provider's error text
   included. This alone answers "does a direct call work at all".
2. **Talk.** Pick a path, _Connect and talk_, read the phrases aloud, one per turn; wait for the end
   of each answer. Go through the ten phrases twice: 20 turns make a usable 95th percentile. Phrases
   marked "should start a task" test the function call; phrase 3 comes while the task still runs.
3. **Stay silent** (loudspeakers on, no headphones, normal volume). The agent tells long stories and
   you say nothing: every interruption is its own echo. Set 300 s for the stop criterion.
4. **Cut in.** The agent tells a story; when the red line appears, say «Стоп, подожди». Measured: from
   the start of your voice to silence.
5. Repeat 3 and 4 with echo cancellation `"all"` (disconnect and connect again), then in Safari and
   Firefox. The table shows what was asked for and what the browser really runs.
6. **Save as JSON** at the end. A reload loses the results.

### The four paths

| Path | What it does |
| --- | --- |
| 1. Gemini Live | A WebSocket with the key, or with an ephemeral token the page mints. `task_start` is declared `NON_BLOCKING`, its result goes back with `scheduling: WHEN_IDLE`. |
| 2. OpenAI Realtime | WebRTC or WebSocket; with a client secret the page mints from your standard key, or with the standard key itself. |
| 3. Chained | `fetch` only: transcription of the finished phrase, a streamed chat answer, synthesis requested per sentence and played in order. OpenAI or Google for each part. |
| 4. ElevenLabs | The same chain with Scribe realtime (a WebSocket and a single-use token the page mints) and Flash v2.5 synthesis (HTTP with the key, or a WebSocket). It has no chat model of its own here: an OpenAI or Google key is needed too. |

The stub `task_start` "works" for 10 seconds. In paths 1 and 2 its result arrives only then, so you hear
whether the model keeps talking meanwhile (`agentHeardWhileRunningMs` in the file). In paths 3 and 4
the model is told "started" at once and gets a message when the task is done.

### How it is measured

- **First sound**: from the last moment the local detector heard your voice to the moment the first
  sound of the answer is audible (the browser's estimate of the output device's latency included; the
  microphone's own latency not, because a page cannot know it). One detector and one meter for all
  paths, so the numbers compare. Over WebRTC the browser plays the track itself and the meter listens
  to a copy, so that number is less exact.
- **Percentile**: nearest rank. With ten turns the 95th percentile is simply the slowest one.
- **False interruptions per 5 min**: per five minutes of the agent's _speech_ in the silent test.
- The end of your phrase is decided by the server in paths 1, 2 and (by default) 4, and by the local
  detector in path 3: 600 ms of silence, which is part of path 3's latency. Lower it on the page to see
  what it costs in cut phrases.
- The local detector is **a plain energy threshold in an AudioWorklet**. Enough for timing, not for the
  product: a door slam is "speech". In paths 3 and 4 it also does the barge-in, so a real speech model
  (Silero VAD) should give fewer false interruptions than you see there.

## Stop criteria (from the design)

- If the chained path's **median is above 2.5 s**, the chain stays only a fallback and the streaming
  transport is built first.
- If there is **more than one false interruption in 5 minutes** on loudspeakers, version 1 requires
  headphones or a push-to-talk button.
- If a **direct connection from the browser works with no provider**, streaming models move to the "own
  server" path, and keys in the browser get only the chain.
- If a streaming model's **Russian is clearly worse** than the chain's, the chain is the default.

## Verified by me / needs your keys

| Question | Verified without keys | Needs you |
| --- | --- | --- |
| The page's timing, percentiles, barge-in, tool and export logic | Yes: `test/`, all providers mocked, in headless Chromium | |
| WebRTC path | Yes, against a loopback peer in the same page | The real OpenAI answer; your network's UDP |
| CORS allows each request with its key header | Preflights only (below) | An authenticated call |
| The sockets accept a page's `Origin` | Yes: all five upgrade with `Origin: http://localhost:8765` (below) | That they accept the credential |
| Google: key and minted token in the browser | | Check access, path 1 |
| OpenAI: a page mints a client secret with a standard key; WebRTC / WebSocket with it | | Check access, path 2 |
| OpenAI: the standard key itself in the browser | | Check access |
| ElevenLabs: HTTP synthesis with the key; tokens; both sockets | | Check access, path 4 |
| Message shapes, model ids | Written from the documentation; the mocks use the same reading of it, so they cannot catch a wrong one | The first connection of each path |
| Latency, Russian recognition, when the function is called, talking during a task | | Step 2 |
| Echo and barge-in on loudspeakers, `"all"` against `true` | Only the fallback: the test's Chromium refused `"all"` and ran with `true`; `"all"` itself has not run | Steps 3 to 5, Chrome, Safari, Firefox |

## Evidence: requests without a key, 2026-12-29

Sent with `curl` from a Linux machine with `Origin: http://localhost:8765`. This is not proof that an
authenticated call works.

| Endpoint | Preflight: status, `allow-origin`, `allow-headers` | The same call without a key |
| --- | --- | --- |
| `POST api.openai.com/v1/realtime/client_secrets` | 200, `*`, `authorization,content-type` | 401, body readable (`allow-origin: *`) |
| `POST api.openai.com/v1/realtime/calls` | 200, `*`, `authorization,content-type` | 401, readable |
| `POST api.openai.com/v1/audio/transcriptions` | 200, the origin, `authorization` | 401, readable |
| `POST api.openai.com/v1/chat/completions` | 200, the origin, `authorization,content-type` | 401, readable |
| `POST api.openai.com/v1/audio/speech` | 200, the origin, `authorization,content-type` | 401, readable |
| `POST generativelanguage.googleapis.com/v1beta/auth_tokens` | 200, the origin, `x-goog-api-key,content-type` | 403, readable |
| `POST generativelanguage.googleapis.com/v1beta/interactions` | 200, the origin, `x-goog-api-key,content-type` | 403, readable |
| `POST api.elevenlabs.io/v1/single-use-token/realtime_scribe` | 200, `*`, `*` | 401, readable |
| `POST api.elevenlabs.io/v1/single-use-token/tts_websocket` | 200, `*`, `*` | not sent |
| `POST api.elevenlabs.io/v1/text-to-speech/{voice}/stream` | 200, `*`, `*` | 401, readable |

WebSockets have no CORS; a server may refuse an `Origin` in the handshake. None did, without a key:

| Socket | Answer |
| --- | --- |
| `generativelanguage.googleapis.com` `...v1beta.GenerativeService.BidiGenerateContent` and `...BidiGenerateContentConstrained` | 101 |
| `api.openai.com/v1/realtime?model=gpt-realtime-2.1-mini`, protocol `realtime` | 101, then the error "Missing bearer or basic authentication in header" |
| `api.elevenlabs.io/v1/speech-to-text/realtime` | 101, then `auth_error` "You must be authenticated to use this endpoint." |
| `api.elevenlabs.io/v1/text-to-speech/{voice}/stream-input` | 101, then the same `auth_error` |

One more, by accident: an early version of the browser test did not intercept WebSockets, so the page in
Chromium sent made-up credentials to the real sockets. Google's answer to a made-up token reached the
page's log in full: close code 1007, "Missing or malformed auth token in request. Obtain one from
CreateAuthToken and pass it in an `access_token` query paramete" (cut there by Google). So a refusal on
that socket is readable from a page. The tests now run behind a dead proxy and cannot reach a provider.

## Checked in the vendors' docs, 2026-12-29

**Google** ([WebSocket](https://aistudio.google.com/docs/live-api/get-started-websocket),
[tokens](https://aistudio.google.com/docs/live-api/ephemeral-tokens),
[tools](https://aistudio.google.com/docs/live-api/tools),
[capabilities](https://aistudio.google.com/docs/live-api/capabilities),
[TTS](https://aistudio.google.com/docs/speech-generation),
[transcription](https://aistudio.google.com/docs/transcribe),
[streaming](https://aistudio.google.com/docs/streaming))

- `gemini-live-1` on `v1beta`; the key as `?key=`, a token as `?access_token=` on
  `BidiGenerateContentConstrained`. Functions are `NON_BLOCKING` by default. With thinking level low or
  above, `scheduling` is not supported: the page leaves the level at its default (minimal).
- Without `languageCode` the voice is conditioned to `en-US`: the page sends `ru-RU`.
- A session with no input for 120 s is closed with code 1008.
- The chain uses `gemini-transcribe-1`, `gemini-3.5-flash-lite` and `gemini-3.8-flash-lite-tts`, all over
  `/v1beta/interactions`, with `store: false`.

**OpenAI** ([WebRTC](https://developers.openai.com/api/docs/guides/realtime-webrtc),
[WebSocket](https://developers.openai.com/api/docs/guides/realtime-websocket),
[VAD](https://developers.openai.com/api/docs/guides/realtime-vad),
[interruptions and tools](https://developers.openai.com/api/docs/guides/realtime-conversations),
[transcription](https://developers.openai.com/api/docs/guides/speech-to-text),
[retirements](https://developers.openai.com/api/docs/deprecations))

- `gpt-realtime-2.1` and `gpt-realtime-2.1-mini`; `/v1/realtime/client_secrets`, `/v1/realtime/calls`. The docs
  say to use a standard key "on the server, not in the browser": minting from the page is what this
  prototype tests, against that advice.
- A browser WebSocket passes its credential as the subprotocol `openai-insecure-api-key.<credential>`.
- `gpt-transcribe` takes `languages[]`, not `language`. The API reference recommends it for committed audio
  "over WebSocket"; I found no statement on whether a WebRTC session accepts it as its input transcriber.
  If the log shows a transcription error there, put another model into the field.
- Every model of `/v1/audio/speech` stops on 2027-01-06; `whisper-1` and the `gpt-4o` transcription models
  on 2027-02-26. So path 3 synthesises with Google by default.
- `gpt-6-luna` in Chat Completions calls functions only with `reasoning_effort: "none"`.

**ElevenLabs** ([realtime STT](https://elevenlabs.io/docs/api-reference/speech-to-text/v-1-speech-to-text-realtime),
[client side](https://elevenlabs.io/docs/eleven-api/guides/how-to/speech-to-text/realtime/client-side-streaming),
[turn prediction](https://elevenlabs.io/docs/eleven-api/guides/how-to/speech-to-text/realtime/transcripts-and-commit-strategies),
[tokens](https://elevenlabs.io/docs/api-reference/tokens/create),
[TTS stream](https://elevenlabs.io/docs/api-reference/text-to-speech/stream),
[TTS WebSocket](https://elevenlabs.io/docs/api-reference/text-to-speech/v-1-text-to-speech-voice-id-stream-input),
[models](https://elevenlabs.io/docs/overview/models))

- Realtime recognition takes the key only in a header, which a browser's WebSocket cannot set: from a
  page it needs a single-use token (`realtime_scribe`, 15 minutes). The synthesis socket takes the key in
  its first message or a `tts_websocket` token.
- `scribe_v3_live` has `commit_strategy=turn_prediction` (the end of a turn by meaning, not only by
  silence); it is path 4's default.
- `eleven_flash_v2_5` is on the plain HTTP stream. The docs point the newer `eleven_v4_turbo` to the Text to
  Dialogue WebSocket, which this prototype does not have.

**Browsers** ([MDN: `echoCancellation`](https://developer.mozilla.org/en-US/docs/Web/API/MediaTrackConstraints/echoCancellation),
[Chrome's intent to ship](https://groups.google.com/a/chromium.org/g/blink-dev/c/x5nfoaUAUWY))

- `"all"`: Chrome 141 on desktop. A browser without it falls back to `true`, and the page says so. The
  headless Chromium 159 on Linux used for the tests refused `"all"` (it lists `true`, `false` and
  `"remote-only"`), so the version alone does not decide: look at the "asked → got" column on your machine.

### What differs from the design

- Gemini Live over WebRTC and `gemini-live-duplex-1` use Google's separate Live Interactions API, with
  tokens of its own. The design names that API; this prototype tests the WebSocket one only.
- ElevenLabs needs a token, not the key, for realtime recognition from a page, and Scribe v3 Live
  predicts the end of a turn itself, so that path may not need a turn model of ours.
- I found no contradiction in the model ids, the retirement dates or the endpoints this page uses.

## Tests

```bash
node --test prototypes/voice-transports/test/unit.test.mjs
NODE_PATH=$(npm root -g) node --test prototypes/voice-transports/test/browser.test.mjs   # needs Playwright
```
