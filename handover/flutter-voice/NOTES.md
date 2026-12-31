# Flutter voice: handover notes

The report with heads, test results and what is open is on pull request #882. This branch holds what
belongs to no other branch. It is not for merging.

- `mutate.py` - the mutation checks of the press holds and of the fixes around them.
- `checks.sh` - both Flutter suites and the web build's size.
- `probes/` - throwaway tests written while reviewing, kept as they were. Copy one into
  `packages/agent-flutter/test/` to run it. `shots_test.dart` writes screenshots of the voice views
  into `voice-ui-shots/`. The others may not match the final API; none of them was run since.

## The one open finding (not fixed)

A double tap on **Close** of a failed conversation presses the conversation button. After a failure
the microphone is off, so the composer is offered the button while the error bar still covers the
box; its 700 ms hold runs out unseen. With `confirm: false` the second tap opens the microphone; with
`confirm` on (the default, and what the app uses) it opens the start dialog only, whose start buttons
are held. Idea: give no `entry` while the bar or the screen stands in the box's place
(`lib/src/voice/screen/controller.dart`, `parts`: `_on || _active`), and add a test for a double tap
on `voice-dismiss` to `test/voice_button_test.dart`.

## Seen on the way, outside the Flutter branches (not changed, not tested)

- The web's `VoiceStartDialog.tsx` and `VoiceApproval.tsx` have no press delay, so the same double
  taps may be possible there.
- `apps/site/src/pages/privacy.astro`: two sentences predate #885 (sites with keys "web and Chrome
  only"; on-device decisions "Google's decision model is not asked").
- The Dart port cuts a long value at a space and leaves a blank before the comma, as the TypeScript
  does; `DEFAULT_VOICE_CHAT_WORDS` and the `en.ts` catalog differ in wording.
