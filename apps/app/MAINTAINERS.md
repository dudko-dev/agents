# Agent App - for maintainers

The README is the app's user guide, published on the site (https://agent.dudko.dev/docs/app/).
This file is for whoever builds or tests it; the site does not publish it. The layout and the rules
are in [CLAUDE.md](CLAUDE.md).

## Build and test

```bash
pnpm nx build app         # → apps/app/dist
pnpm --filter app preview # http://localhost:4173/app/
pnpm nx test app          # unit tests
pnpm nx test:e2e app      # browser tests, every provider scripted
```

## The storage switch

The web app's build moves a person's data into `@dudko.dev/agent-store-indexeddb` at their first
start with it (`src/switch/`). It is set in `vite.config.ts` and is on for `vite build`; a host's
build (`APP_HOST`: the Chrome extension) and `vite dev` are without it, and
`APP_STORAGE_SWITCH=on` or `off` says otherwise. The variable is part of the nx hash of every
target that builds the app. The extension has a line of its own for it, off
(`apps/chrome/MAINTAINERS.md`, "The storage switch").

**Only forward.** The move raises the versions of the old databases, so a build without the switch
is refused them on a moved device: it shows "a newer version of the app has taken it over" and
nothing else, with no way back for that person. So once a build with the switch has been deployed,
none without it may be - not a rollback to an earlier deployment either. A fault is fixed by
deploying a new build **with** the switch. A device whose move did not happen (no room, another tab,
a failure) is on the old databases in the same build, and is moved by a later start - but where
the room ran out part way no start tries again by itself: only "Try again" does.

**Settings chosen right before a reload.** The new storage writes a setting a moment after the
click. Until the write commits the choice is in `localStorage` too (`src/storage/unwritten.ts`), and
the next start writes it. It never makes a permission looser than the store has it, so one switched
on right before a reload can read as off after it.

## The model licences of "Chat on this device"

The licence each row names is read from Hugging Face's model API into
`tests/fixtures/device-chat/licences.json`, with the date: `node scripts/webllm-licences.mjs`
(the rules are in [CLAUDE.md](CLAUDE.md)).

## One origin with the rest of the site: a decision

The app shares `agent.dudko.dev` with the landing page, the docs, the demo and Studio, so an
XSS-class bug on ANY page of the origin is a path to the app's keys (the README says what that
means for a user). The project keeps one origin and accepts that: a change to the demo, the docs
or the site that renders third-party content is judged with that in mind. `/app/*`'s CSP is in
`apps/site/public/_headers`; the app's code makes requests in two places only, which
`tests/mcp.test.ts` holds by scanning the source. Moving the app to an origin of its own would cost
every user an export, their keys entered again and a reinstalled PWA.

## A reload right after an answer

The chat is saved as soon as the answer is in (`answeredHere` in the React package's
`use-chat-history.ts`), not once the run is over: after its answer a run still writes its memory and
may compact the conversation, which takes a model call. What is left is the write itself: about
40 ms from the finished answer through the storage switch, whose save reads before it writes, and
about 10 ms on the old databases (headless Chromium, a scripted model). A page reloaded or closed
within it still reads "Interrupted before the answer was finished" for that turn. Through the switch
a run that ends at once gains nothing: that write is the whole window. A browser test that reloads
right after an answer waits for the saved chat first (`answerSaved` / `turnSaved` in
`e2e/saved.ts`); `e2e/interrupted.spec.ts` holds the run's end and reloads.

## A permission question and a reload

A call's row and its permission question are two events (`step.tool-call`, from the model's stream;
`tool.approval-requested`, from inside the tool), so a chat saved as the question appears may or may
not hold the row. Read again, it has no row for a call still waiting (`asLoaded` in agent-web-ui):
that call never began. A question carries no call id: the row is the last one of its step with the
same tool and arguments.

## Recovering data after the storage move

The move never writes to the old databases and never deletes them: they stay (`agent-app*`, at a
raised version) with what they held. When a person says something is missing after it, what they
have can be listed against that and picked back. Nothing runs by itself and there is no screen.

1. Ask them not to use "Delete everything" (it removes the old databases too), to save a backup
   first (Settings → App and data) and to close the app's other tabs and windows.
2. Build the script, from the commit their app runs (a backup's manifest names it) or a later one:
   `pnpm nx build app && pnpm --filter app run build:recovery` → `apps/app/dist-recovery/recovery.js`.
3. With them, on their device: open the app, paste the whole file into the console of the
   browser's developer tools, then `await agentAppRecovery.list()`. It writes nothing. The script
   loads nothing and sends nothing.
4. Each entry is something the old side has and the new store lacks: `store` (which old store),
   `label` (a chat's title, a message's beginning, a file's path), `deleted`, `id`.
   - `deleted: true`: it was removed in the app. Restore it only if the person asks for that.
   - A conversation the person deleted is one entry, the chat's: its transcript
     (`agent-app.sessions`) went with it and comes back when the chat is picked. A transcript has
     an entry of its own only where it is lacking for another reason (its chat is there, was lost,
     or there is none).
5. `await agentAppRecovery.restore([id, ...])` with the ids the person picked. Only those are
   written (with a deleted chat, its transcript); nothing that is there is replaced. A transcript
   that could not be written is in `failed` under the id the next `list()` names it by.
6. Reload the app and look at what came back.

What it cannot do: anything written after the move exists in the new store only; a record that is
still there with other content is not listed (nothing is replaced); the settings, the model lists
and the search index are not looked at. Where the whole new store is gone, the app asks about the
old copy itself at its next start.
