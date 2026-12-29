# Results, 2026-12-29

Real calls from the real page (`test/live.cjs`) in headless Chromium 159, in a cloud container.

**Read the numbers with this in mind**

- The container is in a data centre: the numbers compare paths. They are not what you get at home.
- The "person" is ten recordings of ElevenLabs speech, cleaner than a live voice, with no room, noise or
  loudspeaker. Nothing here says anything about echo or barge-in.
- OpenAI's and ElevenLabs' keys were added to HTTPS requests by the container's proxy, which cannot
  do it for WebSockets. So **OpenAI Realtime and ElevenLabs' realtime recognition were not measured**.
- Google's keys were free-tier ones; limits and latency may differ on a paid key.

## Latency: end of speech to the first sound of the answer

| Path | Turns | Median | p95 | Range | Connect |
| --- | --- | --- | --- | --- | --- |
| Gemini Live, `gemini-live-1`, WebSocket | 20 | **1.21 s** | 1.26 s | 1.12-1.26 | 224 ms |
| Gemini Live, `gemini-4-live`, WebSocket | 6 | **1.23 s** | 1.28 s | 1.20-1.28 | 431 ms |
| Chain: OpenAI, OpenAI, ElevenLabs voice (Flash v2.5, HTTP) | 20 | **2.36 s** | 2.66 s | 1.97-3.36 | - |
| Chain: OpenAI, OpenAI, OpenAI voice (`gpt-4o-mini-tts`) | 20 | **2.84 s** | 3.84 s | 2.36-4.09 | - |
| Chain: all Google, first key | 7 | 7.55 s | 13.98 s | 2.54-13.98 | - |
| Chain: all Google, second key | 6 | 2.32 s | 3.87 s | 2.19-3.87 | - |
| OpenAI Realtime, both models | 0 | not measured | | | |

With 6 or 7 turns the p95 is just the slowest turn. The chains used `gpt-transcribe` and `gpt-6-luna`, or
`gemini-transcribe-1`, `gemini-3.5-flash-lite` and `gemini-3.8-flash-lite-tts`; answers were capped at 64
tokens (OpenAI only).

Where the chain's time goes, medians in ms (600 ms of silence to end the phrase come first):

| Chain | Recognition | First sentence of the answer | Its first synthesised audio |
| --- | --- | --- | --- |
| OpenAI voice | 600 | 880 | 559 |
| ElevenLabs voice | 564 | 895 | 161 |
| Google, second key | 608 | 688 | 386 |

Against the stop criterion (chain's median above 2.5 s): the chain fails it with OpenAI's voice and
passes with ElevenLabs' voice, narrowly, and only from a data centre. Google's chain was not settled:
the chat model took over 5 s to a first token in five of seven turns of the first run (it also answered 503 "high
demand"), and the free tier allows 10 synthesis requests a day per model.

## Access from the page

"Works" means: from the page's own JavaScript, `Origin: http://localhost:8765`, CORS as the browser applies it.

| Way in | Result |
| --- | --- |
| Google Live, WebSocket, key in the URL | works |
| Google Live, token minted by the page | works |
| Google chat, transcription, speech | works |
| OpenAI: mint a client secret with the standard key | works |
| OpenAI chat, transcription, speech | works |
| OpenAI WebRTC with the standard key | the SDP exchange works (OpenAI answered); no media: "WebRTC did not connect in 15 s (ICE: checking)". Tried once; the container most likely has no way out for it |
| OpenAI WebRTC with the client secret | **not testable here**: the proxy replaced the secret with the standard key, and OpenAI answered 400 `missing_model` |
| OpenAI WebSocket, client secret or standard key | **not testable here**: the proxy drops the upgrade (405) |
| ElevenLabs speech over HTTP with the key | works |
| ElevenLabs: mint single-use tokens (both kinds) | works |
| ElevenLabs sockets: speech with the key, speech with a token, recognition with a token | **not testable here**: the proxy drops the upgrade (404) |

The three "not testable" rows say nothing about the providers. Before the keys were saved here, the same
sockets answered the handshake from this container (README, "Evidence").

## Function calls

`task_start` was called when it should be and only then in every answered turn: 20 of 20 on
`gemini-live-1`, 6 of 6 on `gemini-4-live`, 20 of 20 on each OpenAI chain, 7 of 7 and 6 of 6 on Google's
chain. The second Google file says 5 of 6: after a failed answer the script's list was one phrase ahead of
what was said, so that run is judged here by the recognised text.

- **Talking meanwhile.** Gemini Live says a sentence, starts the task, and answers the next question while it
  runs (12 s); then it announces the result by itself. The non-blocking declaration does what it should.
  In the chains the model is told "started" at once, so the page, not the model, makes this work.
- **It invents results.** The stub returns only "the task is ready". `gemini-live-1` said «Нашёл несколько
  отличных вариантов прямо рядом с проспектом», and once «Поискал подходящие кофейни» before the task had even
  finished. `gpt-6-luna` started the search and then said it has no access to the internet. The real tool
  result and the instruction must be explicit about what was done.

## Recognised Russian

All 10 sentences came back word for word from every recogniser (`gpt-transcribe`, `gemini-transcribe-1`, Gemini
Live's own transcript, Scribe v2 over HTTP). What differs is only the writing:

| Said | OpenAI | Google chain | Gemini Live | Scribe v2 (HTTP) |
| --- | --- | --- | --- | --- |
| Сколько будет семнадцать умножить на три? | as said | 17 умножить на 3 | 17 умножить на 3 (`gemini-4-live`: 17 * 3) | 17 умножить на три |
| слово «собеседник» | no quotes | not asked | no quotes | no quotes |
| отчёт, чёрного | отчет, черного | отчёт | отчёт, чёрного (`gemini-4-live`: отчет) | отчет, черного |

Such clean speech does not separate them: your own voice has to. Scribe v2 over HTTP took 0.28 s (median of ten,
measured with `curl`, one request each), about half of what `gpt-transcribe` took from the page.

## Usage and estimated cost

| Provider | Counted | Estimate |
| --- | --- | --- |
| OpenAI | `gpt-transcribe` 162 s; `gpt-6-luna` 62,330 tokens in, 2,189 out; `gpt-4o-mini-tts` 3,059 characters, about 269 s of audio; Realtime: 0 turns | about $0.09 (0.012 + 0.007 + 0.067, the last at about $0.015 a minute, my estimate) |
| ElevenLabs | 3,344 characters of Flash v2.5 (cap 4,000); Scribe v2 over HTTP 29 s; realtime recognition 0 s | about $0.14 at $0.04 per 1,000 characters; the account's counter moved by 745 credits |
| Google | 26 turns of Live, 15 questions through the chain, one access check | free tier |

## Not done

- OpenAI Realtime (20 + 6 turns): no WebSocket and no WebRTC media from this container.
- ElevenLabs' realtime recognition, its turn prediction and its speech socket: the same reason. Its path was
  replaced by the chain with ElevenLabs' voice over HTTP and `gpt-transcribe`.
- Google's chain: 13 answered turns of 20, stopped at the free tier's daily limit after one change of key.

Raw files: `results/`. The first turn of each file includes opening connections.
