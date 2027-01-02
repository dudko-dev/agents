# Changelog

## 1.7.0 / 2027-01-02

- **Voice.** Voice turn by turn (the waveform button) and a voice conversation (the headphones
  button) in the chat, as in the web app: what you say is written down by OpenAI or Google with
  your key (`dudkoAgent.voice.recognition`), the answers are read aloud, and every change is still
  asked on its card. The microphone and the loudspeaker are the extension's own audio module - a
  native library on your computer, with echo cancellation, that opens no connection and writes no
  file; the microphone is open only while a voice mode is on and the chat is shown. Only in a build
  that carries the module for your system (macOS, Windows, Linux on the desktop) and not in a remote
  window: elsewhere there are no voice buttons. A conversation acts on what is said to the assistant;
  your voice never answers an approval card. `dudkoAgent.voice.bargeIn` (`off` by default) says what
  your voice does while an answer is read.
- **Agent: Audio Self-Test** records five seconds while it plays a tone and a voice-like sound, and
  saves what the microphone heard, what was played and what the chat would get, with the measured
  levels, into a folder you pick. Nothing is sent.

## 1.6.0 / 2027-01-01

- **Listen under an answer.** Each finished answer can be read aloud, with Pause, Resume and Stop:
  with this computer's voices, or with OpenAI's or Google's and your key (⚙ → Read aloud,
  `dudkoAgent.readAloud.engine` and `.voice`; user settings only). A provider's voice gets the
  answer's text, at the address your user settings use that key at (a workspace's never change it;
  more than one address: nothing is sent), and at most 12,000 characters a minute. Where there is
  nothing to read with - VS Code on Linux usually has no voice of its own - there is no button. There is still no voice input: VS Code gives an extension's view no
  microphone.

## 1.5.3 / 2026-12-28

- **A thinking model on your own OpenAI-compatible server gets room to answer.** A call that ran
  out of room before a word was written is made again, and such a model is now asked for a larger
  limit instead of the server's own, which can be small. If your server then refuses a request as
  too long, set `dudkoAgent.model.contextWindow` to the window it really gives.
- A turn whose every step was cut off says so, instead of answering "Step produced no output".

## 1.5.2 / 2026-12-25

- The line under an answer ("in 12k · out 456") is in the chat's language, not always in English.
- `/think` with a level the model does not have keeps the text and says which levels there are.
- Attached files keep their names in any language.

## 1.5.1 / 2026-12-25

- **Claude Opus 5.6 and Sonnet 5.6** are supported.

## 1.5.0 / 2026-12-25

- **Files that start with a byte-order mark** (common in Windows projects): the agent no longer
  reads the mark as a character of the first line, so an edit there does not fail on it, and a
  rewrite of the file does not write it twice.
- **Your chats are now kept in a database file** in the extension's storage (over Remote - SSH
  or WSL, on that machine), no longer in VS Code's workspace state. The chats you
  have are copied there the first time you open the chat; the old copy stays for an earlier version
  of the extension. A workspace now keeps up to 500 chats of 500 turns each (a turn is your message
  and its answer; before: 50 chats of 40). In a dev container, an attached container or a
  codespace nothing changes: chats stay in VS Code's workspace state, so rebuilding the container
  does not lose them.
- **A deleted chat stays deleted.** Before, a chat you deleted while it was answering came back
  when the answer ended. Deleting the chat on screen now stops its answer and starts a new chat.
- **Editing files with Windows line endings** (CRLF) works: an edit of several lines no longer
  fails, and the file keeps its line endings. A new file takes your `files.eol`, else LF.
- **A command that is still running keeps its terminal.** Before, a background command (a dev
  server, a watcher) could be stopped once five more terminals had been opened.
- **`/review` and the git diff** no longer come out empty when your git settings write file names
  another way (`diff.noprefix`, `diff.mnemonicPrefix`, non-English file names). When files are left
  out of a diff, the agent says how many and why instead of "no changes".
- **Custom base URLs and workspace settings**: a project may still pick its own provider and model,
  but your custom base URL is now used only with the provider you set it for. The setup screen says
  when it is not used. In Restricted Mode the workspace's provider and model settings are ignored.
- **A stopped or failed turn stays in the chat's history**: your message and a short note of the
  files it had changed, so "continue" knows what you meant and the chat is there after a reload.
- A long-running command's output is still read after it has printed a lot (the agent is told what
  was skipped), and non-English characters in output are no longer garbled.
- References and definitions quote a file as it is now, not as it was before an edit.
- The limit of 100 review comments is now per review.

## 1.4.0 / 2026-12-16

- **Signing in to MCP servers that only accept a client metadata document** now works - Vectorize
  (`vectorize.dudko.dev/mcp`, signed in through `auth.dudko.dev`) among them. The sign-in page
  opens in your system browser and comes back to a one-time address on this computer,
  `http://127.0.0.1:<port>/callback` (127.0.0.1 only, one answer, its state checked, five minutes
  at most), instead of a `vscode://` link. The client document
  (`https://agent.dudko.dev/oauth/vscode.json`) lists only that redirect. On Remote - SSH, WSL and
  containers the port is forwarded. VS Code in the browser (vscode.dev) keeps the `vscode://` way
  back with a dynamic registration, so it cannot sign in to a server that takes only a client
  document. A dynamic registration made for the old `vscode://` address is registered again at the
  next sign-in (#564).
- On the cores 1.8.1.

## 1.3.1 / 2026-12-10

- The chat is no longer rebuilt when the provider changes: an unsent message stays, the thinking chip shows the new provider's levels (#437).

## 1.3.0 / 2026-12-10

- **Thinking levels**: `dudkoAgent.thinking` (user settings only) and a chip in the chat - Default,
  Off, Low, Medium, High, and Extra high / Max where the provider takes them (#434).
- **Helper agents**: the agent can start helpers (`spawn_subagent`, `dudkoAgent.subagents`, on by
  default) - read-only unless given tools, every edit, command and push asked as before (#431).
- On the Node core 1.8.0 and agent-web-ui 1.10.0.

## 1.2.2 / 2026-12-10

- The chat: after New chat, the first message no longer leaves an empty chat until the answer comes (#425).

## 1.2.1 / 2026-12-10

- The chat: a sent message no longer vanishes for a moment when its turn starts (#422); the bundled
  cores 1.7.0: an MCP server over HTTP+SSE reconnects after a drop (#418).

## 1.2.0 / 2026-12-09

- The bundled cores 1.6.0: in the orchestrator mode a review loop ends in its builder, one node per
  item, and an answer after a failed graph says what failed (#389).
- The chat (agent-web-ui 1.9.1): commands that need their text say so and offer examples, the
  agents chip lists the run's agents, muted text at 4.5:1 in the light theme (#386, #389, #401).

## 1.1.1 / 2026-12-09

- A message typed while the agent works goes into that turn, not the next one; the local gateway says its protocol version (#381)

## 1.1.0 / 2026-12-08

- **Decisions**: `dudkoAgent.decisionModel` lets a small decision model answer the agent's closed
  questions (a direct answer or a plan, continue or finish) with a choice and a probability, in
  place of a model call: Google's or OpenAI's Decisions API with the key you already set for that
  provider, or a server of yours (llama.cpp, vLLM) that returns token logprobs
  (`openai-compatible:<base URL>#<model>`). Off by default; `dudkoAgent.decisionThreshold`
  (default 0.8) - below it, or when the model is slow or fails, the ordinary model call runs.
- An answer you give to the agent's question leads to that work in the same turn, instead of the
  turn ending after the question (#366).
- The answer never claims work that no tool did: the answering stage is told when nothing was done
  or no file was written (#362).
- The bundled cores 1.5.0 and the chat of agent-web-ui 1.7.0 (a run's decisions shown in the chat).
