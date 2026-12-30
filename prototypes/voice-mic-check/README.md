# Voice microphone check: a throwaway prototype

**Not for merge.** One page that holds a real conversation with Gemini Live through the code on `main`
(`@dudko.dev/agent-web-ui/voice-session`, model `gemini-live-1`) and counts what only a real room can
show: echo, cutting in, latency, Safari and iOS, a long session. It lives on the branch
`proto/voice-mic-check` only.

## Open it

```bash
git fetch origin && git switch proto/voice-mic-check
python3 prototypes/voice-mic-check/serve.py
```

- **Laptop:** <http://localhost:8766>.
- **Phone, same Wi-Fi:** the `https://...:8767` address the command prints. The certificate is made for this
  run, so the phone warns: iPhone "Show Details", "visit this website"; Android "Advanced", "Proceed".
  macOS may ask whether Python may accept connections: allow.
- **If the phone does not open it or gives no microphone:** `cloudflared tunnel --url http://localhost:8766`
  and open the address it prints. The page then comes through Cloudflare; the key still goes from the
  phone to Google only.

The key is typed into the page, stays in the tab's memory and goes to Google only (in the address of the
WebSocket, the one place a browser can put it). Use a key with a spending limit. A session costs money
while it is open, silence included.

## What each setting changes

| Setting | What it is in the code |
| --- | --- |
| Microphone, echo cancellation, noise suppression, gain control | the constraints of `getUserMedia`, through the transport's `getStream`. The page shows what the browser says it switched on |
| Speech starts / ends, pause | the transport's `turnDetection`: `startSensitivity`, `endSensitivity`, `silenceMs`, sent to Google |
| Echo guard | the session's `approvals.echoGuardMs`. It decides only which "yes" to a question for approval counts. It does not affect ordinary talk or cutting in: use "Ask me a yes / no question" |
| The session closes by itself | `silenceTimeoutMs` and `maxDurationMs` |
| Output | `setSinkId` on the library's `AudioContext`, which the page catches: the library has no option for it. Chrome and Edge |
| Headphones | nothing: a note in the report. The library has no such option |

## What is counted

- **First sound:** from the last moment the page's level detector heard you to the first audible sound of the
  answer, the output latency the browser reports included.
- **Played on after you began:** from the start of your voice to the page stopping the sound. What was already in
  the output device plays on for its latency.
- **Suspected self-interruption:** the agent was cut off and no words came within 1.5 s of the end of the
  sound; or the words were the agent's own; or it happened in the silent test. A cough looks the same.
- **Microphone while the agent talks / quiet room:** close numbers mean that the browser removes the echo well.

The page cannot know the microphone's own latency, how loud the speaker is, or what a Bluetooth device adds
when the browser does not tell. The level detector is a plain threshold: in a noisy room
"First sound" may be missing or wrong.

## The bundle

`vendor/voice-session.js` is the entry's source at `main` 194b730c61, unchanged. To make it again:

```bash
npx esbuild@0.27 packages/agent-web-ui/src/voice-session.ts --bundle --format=esm --target=safari16 \
  --charset=utf8 --outfile=prototypes/voice-mic-check/vendor/voice-session.js
```

## Test

```bash
NODE_PATH=$(npm root -g) node --test prototypes/voice-mic-check/test/page.test.mjs   # needs Playwright, python3, openssl
```

Chromium with a fake microphone and Google mocked. No real call to Google was made from this page yet, and
nobody has opened it in Safari, on iOS or on Android.
