# CLAUDE.md

> The workspace project `meet-bot` at `examples/meet-bot`. The root `CLAUDE.md` has the workspace
> commands and the shared rules; this file is about this project only. `README.md` is the user's
> guide. It is not a page of the site, on purpose (below).

## What it is

A server its user runs: given a link, it joins a Google Meet call as a guest, hears it, speaks in it and
works on tasks. **Private, never published** (not in `.github/scripts/release-plan.mjs`; keep it out). No
version bumps, no CHANGELOG.

## Boundaries (the owner's decisions)

- There is no official way to do this and Google's terms may forbid it: the README opens with that. The
  site neither publishes nor advertises it.
- **No disguise**: no stealth plugin, no faked browser, no captcha solving. Refused = said, and stopped.
- Never join a real call, sign in to Google or use a key from code, a test or CI.
- Visible under "<name> (AI assistant)", never hidden; it says that it is an AI and listens.
- No sound is stored. No link, name or word of a call in the log.
- Autopilot only: no approvals, no page or route for them. Permissions are the core's own
  (`toolApproval.rules`): add no list of tools here.
- No "obey only me": the sound is one mix, so a setting like that would be a lie.

## Layout

- `src/page/` - Meet's page: `state.ts` (what the page shows, by its words), `meet.ts` (the browser and
  joining), `audio.ts` (runs IN the page: remote tracks out, a made microphone in). Everything that
  depends on Meet's markup is in `state.ts` and `meet.ts`.
- `src/voice/` - the call's sound for the transport, and `addressed.ts`: releases an utterance to the
  model only when `address.ts` says it was for the bot, and stops what the model says unasked. A
  transport must release nothing before `respond` (`agent-web-ui`'s `voice/transport.ts`).
- `src/tasks.ts` - the agent of ONE call (the core's board and dispatcher). `onAutopilot`: the core runs in
  `ask-writes` and its questions are answered by announcing (`pause.ts`), or refused.
- `src/call.ts` one call, `src/calls.ts` all of them and who may do what, `src/http.ts`, `src/ui.ts`.

## Guards

Each has a `guard:` test and is mutation-checked; keep it so: the link (`meet-url.ts`), tokens
(`people.ts`), ownership and the limit (`calls.ts`), body size and strict fields (`http.ts`), addressing
(`address.ts`, `voice/addressed.ts`, `mayAct` in `call.ts`), the pause (`pause.ts`: also refused while the
voice reconnects, the page is not in the call or the bot is muted), the announcement (`actionWords`: nothing
left out unsaid), saying again what was spoken over or not heard (`tell`, `sayHeard` in `call.ts`),
nothing answered before the greeting was heard (`introduced`), leaving before the tools are closed,
what only a person may approve (`tasks.ts`), the browser's environment without keys and its sandbox
(`launchOptions` in `page/meet.ts`), texts as text (`ui.ts`), and two calls at once that share nothing
(`e2e/server.test.ts`).

## Tests

```bash
pnpm nx run-many -t typecheck format:check test -p meet-bot
pnpm nx run meet-bot:test:e2e      # the server and a real browser; as root: CHROMIUM_NO_SANDBOX=1
pnpm --filter meet-bot measure     # memory and CPU of one and two calls, for the README
```

`e2e/fake-meet.ts` answers for `meet.google.com` inside the browser: no request leaves. It is what we
think Meet looks like; a real call is the only proof.
