# Prototype: hear a call and speak into it from a Chrome extension

**Throwaway. Never merged to `main`, not a workspace package, not the real extension (`apps/chrome`).**

Question: can a Manifest V3 extension let an agent hear a video call in a tab and speak into it
through the person's own seat, with no server?

Answer so far: **yes on a local WebRTC page**, both directions, 16 of 16 automated tests, Chrome for
Testing 159.0.8154.112 on Linux. **Not tried on a real Meet, Zoom or Teams call**: the checklist
below is for that.

## How it speaks

`extension/main-world.js` runs in the page's own world at `document_start` and offers two places to
add the voice:

| Strategy | What is replaced | Good | Bad |
| --- | --- | --- | --- |
| `track` (default) | The audio track `getUserMedia` returns: microphone + voice | Works whatever the page sends it with (WebRTC, WebSocket, WebAssembly); mute and stop are natural | The page's own noise suppression processes the voice; needs call mode on before the page takes its microphone |
| `sender` | The track an `RTCRtpSender` transmits | Works in a call already in progress; after all of the page's processing; the page keeps its real track | Only for pages that send audio with WebRTC; mute has to be mirrored |

`track` falls back to the sender swap when the page took its microphone earlier. With call mode off
the page gets its original stream. The voice is 16-bit PCM made in the service worker and sent in
200 ms pieces, the way a real speech stream would arrive: a tone, or "babble" (a buzz through vowel
formants, closer to speech, for a call that filters tones). No key, no service.

How it hears: `tabCapture.getMediaStreamId` in the service worker, the stream opened in an offscreen
document, connected back to the speakers (capturing mutes the tab otherwise) and to an analyser.

## Load and try it

1. `chrome://extensions` → Developer mode → Load unpacked → `prototypes/meet-mic-extension/extension`.
2. Open the call page, click the extension's icon (or Alt+Shift+J) → **Call mode ON** → **Speak**.
3. **Listen to this tab** → Allow. Chrome's prompt closes the popup: open it and click Listen again.

## Running the tests

```bash
NODE_PATH=<directory with playwright> test/run.sh [part of a test's name]
```

Needs `Xvfb`, Python 3 with `libXtst` (real X11 clicks: Chrome's permission prompt and the action's
shortcut are not reachable from Playwright) and Playwright's Chromium. The script takes
`/tmp/agents-heavy.lock` without leaking it to its children. The local page is served under
`default-src 'none'; script-src 'self'` plus Trusted Types.

## Results (29.12.2026)

The remote side's level in dB from an FFT of the received track. The fake microphone is a 700 Hz
tone, the injected voice 1900 Hz, 3100 Hz is the noise floor.

| Test | Result | 700 | 1900 | 3100 |
| --- | --- | --- | --- | --- |
| Call mode off | PASS | -26 | -120 | -131 |
| `track`, voice playing | PASS | -26 | -26 | -101 |
| `track`, voice stopped | PASS | -26 | -120 | -137 |
| `track`, switched off while speaking | PASS | -26 | -114 | -135 |
| `track`, muted by the page (`enabled = false`) | PASS | -200 | -200 | -200 |
| `track`, the page's own audio graph in between | PASS | -26 | -26 | -101 |
| `track`, default constraints (Chrome's AEC, NS, AGC), after 8 s | PASS | -33 | -26 | -96 |
| Call in progress: sender swapped | PASS | -26 | -26 | -94 |
| Call in progress: off, original track restored | PASS | -26 | -122 | -132 |
| `sender`, voice playing | PASS | -25 | -26 | -96 |
| `sender`, after the page's own `replaceTrack` | PASS | -32 | -26 | -99 |
| `sender`, muted by the page | PASS | -147 | -143 | -150 |
| `getUserMedia` from a fresh `about:blank` frame | PASS | -21 | -26 | -99 |
| Page joins by itself, no click ever | PASS | -25 | -26 | -101 |
| Extension loaded into an open call, page polls `getStats()` | PASS | -26 | -26 | -97 |
| Extension loaded into an open call, page touches nothing | **does not work, as expected** | -26 | -123 | -135 |

Also measured:

- Command in the service worker to sound at the remote side: 124-130 ms (loopback, no network, no
  speech model). The delay added to the person's own voice was not measured.
- Babble from the popup's buttons: +25 to +53 dB in five bands at the remote side.
- Capture: a page playing 1300 Hz gives a 1297 Hz peak, -15 dB RMS in the offscreen document; paused,
  -180 dB. During a call it hears the remote side (700 and 1900 Hz) while the voice is being sent.

### What the page can see

Same as without the extension: kind, `readyState`, label, `getSettings()` (the real microphone's,
its `deviceId` found by `enumerateDevices()`), capabilities, constraints, clone, stream id, video.
Different: `getUserMedia.toString()` is not native code; `window.__meetMicProto` exists; with
`sender`, the outgoing track in `getStats()` and SDP was not compared. No attempt is made to hide
this: the settings are forwarded so that a page's device picker works, not to evade detection.
Chrome itself did not change `echoCancellation` through `applyConstraints` on the live fake
microphone, with or without the extension, so that path is only shown to answer the same.
(`groupId` differed between two page loads; it is passed on from the real track.)

### Permissions on demand

| Fact | Source |
| --- | --- |
| `tabCapture` and `offscreen` can both be `optional_permissions` | Tried: no manifest warning, both granted at run time. Docs: neither is in the ["can not be optional"](https://developer.chrome.com/docs/extensions/reference/api/permissions) list |
| The request needs a click | Tried: "This function must be called during a user gesture" |
| `offscreen` is granted with no prompt | Tried |
| `tabCapture` prompts with "Read and change all your data on all websites" | Tried, and in the [permissions list](https://developer.chrome.com/docs/extensions/reference/permissions-list). Misleading for a call, so the interface must explain it first |
| Asked from an action popup, the prompt closes the popup; the code after `request()` is lost | Tried. The side panel was not tried |
| Both APIs appear in the running service worker, no reload | Tried |
| The permission is not enough: the person must also invoke the extension on that tab (icon, shortcut) | Tried: "Extension has not been invoked for the current page" before, a stream after |

Automation notes: `--use-fake-ui-for-media-stream` makes tab capture fail with "Requested device not
found", so those tests run without it. Chrome's `--allowlisted-extension-id` would skip the
invocation; it is not used, so the real path is what is tested.

## Proven here / needs a real call

| Proven here | Not provable without a real call |
| --- | --- |
| Voice and microphone reach the other end of a WebRTC connection | That Meet, Zoom or Teams send their microphone in a way these hooks catch |
| Voice survives Chrome's own echo cancellation, noise suppression and gain control (it is added after them) | That it survives the call page's own noise cancellation (try babble, then `sender`) |
| The page's mute through `track.enabled` silences the voice with both strategies; `stop()` ends the mix (`track`) | How each call page mutes |
| Swapping in a call in progress, also when the extension came late, if the page touches its connection | That the real page does (a page polling `getStats()` does) |
| Strict CSP and Trusted Types do not get in the way | The real pages' frames, workers and policies |
| The tab's sound reaches the offscreen document and is routed to an audio output | That the person still hears it: the test machine has no speakers |
| | Echo with speakers and a real microphone; long calls; background tabs; macOS and Windows |

## How a real page could defeat it

- **CSP**: not a barrier here (only Web Audio nodes, no worklet, no `blob:`).
- **Frames**: a cross-origin frame outside the matches is not hooked; same-origin and `about:blank`
  frames are. The first version sent the voice twice through a frame; frames now share their list.
- **Workers**: a connection cannot live in a worker, but a track can be transferred to one
  (`MediaStreamTrackProcessor`) and sent over WebSocket, WebTransport or a data channel. `track`
  covers that, `sender` cannot.
- **Cached original functions**: harmless when the script is there at `document_start` (the test page
  caches `getUserMedia` in its first line). In a tab opened before the extension, only a call the
  page makes on its connection reveals it; otherwise reload the tab.
- **Page audio processing**: noise cancellation can eat a tone or music; `sender` goes around it.
- **Mute detection or integrity checks**: a page can see that `getUserMedia` is not native.
- **Known gaps**: the page can read and forge the prototype's `postMessage` traffic (a page could
  make the agent "say" something); a page that mutes only inside its own audio graph does not mute
  the voice with `sender`; tab audio shared by `getDisplayMedia` is left alone only if the
  extension was there first.

## Chrome Web Store review risks

From the [Program Policies](https://developer.chrome.com/docs/webstore/program-policies/policies)
(read 29.12.2026). The page says nothing specific about microphones or calls; the reading is ours.

- **Speaking for the person** (spam): "We don't allow extensions that send messages on behalf of the
  user without giving the user the ability to confirm the content and intended recipients." Written
  about messages, but the closest rule to a voice in a call. Needs a visible switch, a stop button
  and an agent that speaks only when asked.
- **User data**: "Prominently disclose what user data will be collected and how it will be used.
  Obtain the user's affirmative and informed consent for such use." Applies to other people's speech
  sent to a provider.
- **Single purpose**: "An extension must have a single purpose that is narrow and easy to
  understand." A call mode inside a browser agent has to fit the listing's purpose.
- **Permissions**: "Request access to the narrowest permissions necessary"; no "future proof"
  permissions. Optional ones asked at use fit; the "all websites" wording of `tabCapture` still shows.
- **Unexpected behaviour**: "Any changes to device settings must be made with the user's knowledge
  and consent and be easily reversible by the user"; no "non-obvious functionality".

The rules of the call services and local laws on recording were not researched.

## Five minutes on a real Meet call (the owner)

Two devices or accounts: the laptop with the extension, a phone as the listener. Headphones on.

1. Laptop: load the extension, open the meeting's page, stay on the "ready to join" screen. Popup →
   strategy `track` → **Call mode ON**, reload the tab, join. Phone: join.
2. **Speak: babble**. Does the phone hear it? Then **tone**. Talk over it: does the phone hear you too?
3. Mute in Meet, press babble: the phone must hear nothing. Unmute, press again: heard?
4. Popup → **Listen** → Allow → open it again → **Listen**. Talk on the phone: does the level move, and
   do you still hear the phone?
5. Leave. Popup → OFF, choose `sender`, ON, **reload** (changing the strategy under a page that already
   holds a mixed track is not supported), join. Babble again: heard?
6. Leave, reload, join with call mode OFF, then switch it ON in the running call. Babble: heard?

Write down for each step: heard or not, and copy the JSON the popup shows (`pageMixes`,
`senderMixes`, `connections`, `log`). If step 2 fails with `pageMixes: 1`, the page's noise
cancellation is the first suspect: turn it off in Meet's audio settings and repeat.
