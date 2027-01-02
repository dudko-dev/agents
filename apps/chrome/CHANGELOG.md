# Changelog

The extension's own versions (`manifest.json`), newest first. Not published on the site.

## Unreleased

- **No prices in the side panel.** Voice, speech to text, read aloud, web search and Search by
  meaning say who bills you and show no amount: prices are between you and the provider, and a
  number built into an app goes stale unnoticed. A price is shown only where the provider's own
  model list gives it (OpenRouter).

## 1.8.0 / 2027-01-01

- **Voice modes in the side panel, as in the web app**: turn by turn (the waveform button under the
  message box) and the voice conversation (Settings → Voice, on by default). A mode that is refused
  the microphone offers **Allow the microphone…**, which opens the extension's page where Chrome
  asks. A voice mode's autopilot (on by default, after a warning) runs what the chat's Auto mode
  runs, also while the chat asks before changes: opening and moving tabs and opening a window happen
  with no card, while closing a tab or a window, an Ask site, password and card fields and code on a
  page still ask. Typing into a password or card field, closing a tab or a window and running code
  on a page are answered by the button only, never by a spoken yes. A conversation's tasks run one
  at a time.
- **"Delete everything" says when it is not done**: where something still holds your data after a
  few seconds, it says so and offers Try again, and the panel starts over only once all of it is
  deleted. It can no longer stay waiting with every button off.
- **Settings has a Tools tab**: a switch for each built-in tool, Reading sites (the assistant reads
  the sites on your list, or any public site), Questions to you, and Approvals.
- **Sites with keys**: a Bearer token or headers of your own for one site (Settings → Tools). The
  assistant does not see them, and changes data there only if you allow it.
- **A thinking level per role**: the Smart and the Balanced cards in Settings → Models each have
  Thinking.
- **Long chats are compacted with a model that thinks**, too; a summary that cannot be written no
  longer stops it, and room is kept for the answer.
- **A backup carries the new settings** as well: the list of sites, sites with keys (their keys only
  under the passphrase), questions to you and what the assistant may change when you ask.
- **A site that is not on your list** is asked about in the chat (Once, Always or No); Always adds
  it to the list in Settings → Tools, marked as added from chat.
- **The site's whole name is shown** in the bar above the message box.
- **The chat fits a short panel**: the message box, its Send button and the header stay in view.

## 1.7.2 / 2026-12-29

- **Replace the key** of a connected provider in Settings, without removing it first: the saved key
  stays until the provider accepts the new one.
- Settings' tabs scroll away with the page; in the Glass look the cards showed through them.
- A backup made in the phone or desktop app brings its choice of models.

## 1.7.1 / 2026-12-28

- **Restoring from the wrong file says so**: a ZIP that is not a backup of the app is called that,
  not a damaged backup.
- **Dictation through your Cloudflare AI Gateway** is named after the gateway in Settings → Voice.
  It said "with your key" before.
- The buttons in the chat's bar are round, as the bar's ends are.

## 1.7.0 / 2026-12-27

- **Cloudflare AI Gateway** is a provider of its own: chat, search by meaning, pictures, read aloud
  and speech to text through your gateway, with its token and your Cloudflare Access keys if it asks
  for them. It takes a gateway on a domain of your own that lets the extension read its answers: a
  browser cannot call `gateway.ai.cloudflare.com`. A model that Automatic picked and that turns out
  to be retired, missing or waiting for its licence to be accepted is passed over for the next one.
- **Choose which of your server's models are used**: its Models screen → "Choose models", for
  everything, whole groups or single models. **A server that lists more than 200 models now asks
  you to choose**, and the chat says so: until you do, only the models you picked yourself or named
  in its settings are used.
- **A refused request is shown as an error**, not as the assistant's answer. With your own server
  or gateway the error quotes what it said, with your keys taken out.
- **Thinking models on your own server get room to answer.** Before, many ended with "Step produced
  no output" because the thinking used up the answer's length limit.
- **A backup of the Flutter app** now brings each of your servers, your choice of their models and
  your Cloudflare AI Gateway (keys with the passphrase). A server on plain http on another computer
  is left out, as before, and the restore says so.

## 1.6.2 / 2026-12-25

- **Settings no longer stop an answer** on its way, and a message or files not sent yet are still
  there when you come back. The same for Back.
- **An MCP server that was off when the extension opened connects by itself** once it is up.
- **A wrong Google key is said to be wrong**, not "try again later".
- Attached files keep their names in any language.
- With one model chosen for the chat, the Models screens no longer show others as in use.

## 1.6.1 / 2026-12-25

- **"All models…" in the chat's menu opens every model of every connected provider**, with a search:
  the one you press answers in the chat.
- **Settings → Providers shows who really answers in the chat**, and "Use for the chat" makes that
  provider answer alone.
- **A provider's new models appear on their own**: the list is read again once a day.
- **Claude Opus 5.6 and Sonnet 5.6** are supported.

## 1.6.0 / 2026-12-25

- **Your data moves to a new storage format at the first start.** The panel says "Moving your data
  to the new storage" and opens the chat when it is done. Keep the panel open until then; if it is
  closed, or Chrome stops, the move goes on the next time you open it. With a lot of data the first
  start can take a few minutes.
- **Nothing is deleted.** The copy the earlier version kept stays on your device, until "Delete
  everything on this device" or until you remove the extension. So what you delete from now on can
  still be in that copy.
- If there is not enough free disk space, the panel says so and works on your data as before. Free
  some space, then choose "Try again".
- An older version of the extension cannot read the moved data: 1.5.0 and earlier would open as if
  new. The data stays on your device, and this version or a later one shows it again.
- The extension now has the `unlimitedStorage` permission, with no new warning from Chrome: Chrome
  does not delete your data when the disk runs low.
- **Enter is pressed once**: when the assistant types into a field and presses Enter, a page that
  sends on Enter by itself now gets the message once, and Enter in a box of several lines no longer
  sends the whole form.
- **Fields the assistant cannot see** (inside a frame, as many payment forms are, or a closed part
  of a page) are treated like password fields when it types with the keyboard: you are asked every
  time, and the card says the field cannot be seen.
- **Pressing a key**, the card now says what has the focus, and if the focus has moved by the time
  you answer, nothing is pressed.
- **You read the page you allowed**: reading a page, taking its picture or reading its console is
  now held to the page you were asked about - if the tab has moved on, nothing is read. The console
  and network lists start again when a tab goes to another site.
- **Sharing the selected text and the focused element** keeps working after the extension updates.
- DevTools: two requests about one tab at once both work, and closing the panel in one window no
  longer disconnects the panels in the others.
- Less memory: the last pictures of a few tabs are kept, not of every tab the assistant has seen.

## 1.5.0 / 2026-12-16

- **Signing in to MCP servers that only accept a client metadata document** now works - Vectorize
  (`vectorize.dudko.dev/mcp`, signed in through `auth.dudko.dev`) among them: the extension from
  the store introduces itself with its own description, `agent.dudko.dev/oauth/chrome.json`, whose
  one redirect is its `chromiumapp.org` address. Other servers are unchanged; an unpacked build
  still registers itself. No new permission (#562).
- **Tools you can switch off**: Settings → App and data → Tools - "Run JavaScript", "SQL tables"
  and "Files", each on by default. Off, the assistant does not get that tool at all; turning Files
  off deletes none of your files (#470).
- **A backup of the Flutter app** (AI Agent by dudko.dev on Android, iOS, the desktop and the web)
  can be restored here too, with the same dialog; what does not come back is listed before you
  restore (#552).
- MCP servers see one name for the extension, "Agent (agent.dudko.dev)", when it connects and when
  it signs in (#556).
- On the cores 1.8.1.

## 1.4.0 / 2026-12-10

- **How hard it thinks**: a chip in the composer - Default, Off, Low, Medium, High, and Extra high /
  Max where the models take them; Default keeps each model's own setting; a level the current
  models lack falls back to Default and says so (#435).
- **Helper agents**: the assistant can start helpers on its own (`spawn_subagent`) - same models,
  this chat's budget, the same consent cards; a switch in Settings → Models (#429).
- After New chat, the first message no longer leaves an empty chat until the answer (#425).
- On the cores 1.8.0 and agent-web-ui 1.10.0.

## 1.3.2 / 2026-12-10

- On agent-web-react 1.8.3 (#425).

## 1.3.1 / 2026-12-10

- A sent message no longer vanishes for a moment when its turn starts (#422); muted text at 4.5:1 in
  the light theme; on the cores 1.7.0 (an MCP server over HTTP+SSE reconnects after a drop, #418)
  and agent-web-ui 1.9.2.

## 1.3.0 / 2026-12-09

- **The graph of agents** (`/orchestrate <task>`): the command waits for its task and offers a
  multi-step example; a review loop ends in its builder; the planner makes one node per item; click
  a node to see each visit - what it was asked, its steps and tool calls, its answer, the route and
  why, tokens, time, the error in full; nodes that never ran are marked; the answer after a failed
  graph says what failed (#386, #389).
- **The agents chip** in the composer: the run's agents with Stop, and the graph (#389).
- **A message typed while the agent works** goes into that turn; the assistant's questions and one
  card per approval (#381).
- New chats get a UUID id; the open chat is kept in the panel's history (Back / Forward) (#387, #391).
- Muted text reads at 4.5:1 in the light theme; agent words translated in every language (#389, #401).
- On the cores 1.6.0 and agent-web-ui 1.9.1.

## 1.2.0 / 2026-12-08

- **One choice per capability** (#361, #363, #368, #370): images, speech to text, read aloud, search
  by meaning and decisions each have one picker, with "On this device" as a provider and every
  model's state (downloaded, download with its size, not available here and why). The assistant
  sees what can run now and uses the model in Settings; another one, and a paid one above all,
  only when you name it or pick it - a model that is not downloaded is never run in its place.

- **Decisions** (Settings → Models, off by default): a small decision model answers the agent's
  closed questions (a direct answer or a plan, continue or finish after a failed step) with a
  choice and a probability, in place of a model call - Google's or OpenAI's Decisions API, or
  OpenRouter's, with the key you already connected; a model of your own server that returns
  token logprobs; or a multilingual classifier on this device (mDeBERTa-v3 XNLI, about 340 MB,
  downloaded once after a consent, run by the bundled onnxruntime). Below its threshold, or when
  it is slow or fails, the ordinary model call runs. Its calls are counted in the usage.
- **Fine settings** (#367): per model - context window, thinking, output cap, tool calls - and
  Settings → Models → Advanced for the agent (compaction, plan and step limits, budgets); all on
  Auto by default.
- **Model lists** (#357, #358): only models that can run the agent in the chat lists ("Show all
  models" for the rest, with why); a searchable picker for catalogues of thousands.
- **A chat moved to a smaller model** is summarised to fit its window; a failed run says why, in
  words (#356). An answer you give the assistant's question leads to that work in the same run (#366).
- **Appearance** (#352): Standard, Glass, Paper or High contrast.
- **More models on this device**, where the extension's build runs them (on the processor):
  LCM-Dreamshaper v7 pictures, Parakeet TDT, Canary, Nemotron, Moonshine Streaming and Qwen3-ASR
  speech to text, Kitten TTS and Phonon voices (#324-#341).
- On the cores 1.5.0 and agent-web-ui 1.7.0.
