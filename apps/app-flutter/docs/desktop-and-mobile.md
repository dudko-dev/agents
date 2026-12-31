# AI Agent for desktop and mobile

**AI Agent by dudko.dev** is the assistant as an app of its own, for **macOS, Windows, Linux and
Android**. It plans a task, works through it step by step with its tools - files, small programs,
SQL tables, web search, your MCP servers - and writes the answer. There is no account and no server
of ours in between: you connect a provider with **your own API key**, your own model server, or a
model that runs on the device. Your keys, chats and files stay there too.

![The app on a Mac: the chats on the left, an answer with a budget table and the files it wrote in the middle, and the files panel on the right with a cover picture the assistant made](screenshots/desktop-chat.png)

## Get it

| Device | Where | What it needs |
| --- | --- | --- |
| **macOS** | [Download](https://agent.dudko.dev/download/) | macOS 14 or newer. Signed and notarized by Apple |
| **Windows** | [Download](https://agent.dudko.dev/download/) | Windows 10 or 11, 64-bit (x64). Not signed yet: Windows may warn at the first start |
| **Linux** | [Download](https://agent.dudko.dev/download/) | x86-64, glibc 2.38 or newer (Ubuntu 24.04, Debian 13, Fedora 39), GTK 3 and a running keyring |
| **Android** | [Google Play](https://play.google.com/store/apps/details?id=dev.dudko.agent) | Android 7 or newer |

The [download page](https://agent.dudko.dev/download/) has the steps of the first start on each
system, the packages Linux needs, and each file's SHA-256. The app is not in the App Store. On
an iPhone, or with nothing to install, [Agent App](../../app) runs in the browser.

## Start

1. Open the app and choose a provider: Google AI, Anthropic, OpenAI, OpenRouter, DeepSeek, Qwen,
   Kimi or your Cloudflare AI Gateway ([what each needs](../../app/README.md#providers)).
2. Paste an API key (for the gateway: its address and tokens). **Where to get a key** on that screen opens the provider's page.
3. Write a task. Before the first message goes to a provider, the app names who receives it and
   asks you.

Without a provider there are two more ways:

- **Your server (OpenAI-compatible)**: Ollama, LM Studio, llama.cpp, vLLM. Plain http works for a
  server on this computer and on another one in your network; there the key and the chat travel
  unencrypted, and the app says so.
- **Chat on this device**: a model you download once. Nothing you write leaves the device.

To move from the web app or from another device, choose **Restore from a backup** on the start
screen (see [Backup](#backup-and-moving-between-devices)).

## What it can do

![The app on a phone, twice. Left: a task to plan a hiking trip, three finished steps with the file each one saved, and the answer below. Right: the app asks before it writes a file, with the text it is about to save and the buttons Allow once, Always allow and Deny](screenshots/phone-chat.png)

- **Plans and steps.** Each step shows the tools it called and what came back. Write to the
  assistant while it works, or stop it.
- **Asks first.** By default it reads on its own and asks before it changes anything. Settings →
  Tools → Approvals changes that.
- **Files.** Attach documents, tables, PDFs and pictures; what the assistant writes is in the files
  panel, to open, save or delete. On a computer, drop files on the chat or paste them.
- **Exact answers.** It runs small JavaScript programs and SQL over your tables, on the device.
- **Pictures, voice, web search** through a provider you connected that offers them.
- **Reads web pages** from the sites on your list (Settings → Tools → Reading sites); for another
  site it asks first.
- **Changes settings by asking.** Ask in words and it proposes the change on a card; nothing changes
  until you press **Allow once**. It never changes keys, approvals, limits or backups.
- **Memory and search.** Notes and lessons kept between chats, and search in your files and past
  chats.
- **Skills and MCP servers.** Your own instructions for kinds of tasks, and tools of servers you
  add over HTTP, with sign-in (OAuth) where a server asks for it.

[App help](https://agent.dudko.dev/help/) goes through every screen and setting.

### Models on this device

Chat, speech to text, reading aloud, search by meaning, decisions and pictures can each run on the
device. Every model is optional; before a download the app shows its size, its source and its
licence, and it says which models are too big for this device. Some models run on ONNX Runtime,
which is not offered on a Mac with an Intel processor.

### The menu bar on a Mac

**AI Agent** opens Settings (⌘,), each of its sections, and Back Up and Restore. **Chat** has New
Chat (⌘N) and Stop (⌘.). **Help** has About, Check for Updates, the help and Quit (⌘Q).

## Several chats at once

A chat goes on answering while you read or write in another: up to three at a time, one with a
model on this device. The list of chats shows which are working, which wait for you and which have
a new answer. Before something would end them - quitting, closing the window, Android's Back,
removing a key, restoring or deleting your data - the app asks.

## Updates

- **From Google Play**: the store updates the app.
- **From the site (macOS, Windows, Linux)**: the app checks `agent.dudko.dev` for a new version when
  it starts, and offers it in a band across the window. **Update** downloads it, checks it and restarts
  the app; nothing is installed without your click. Settings → App and data → Updates has **Check
  for updates** and the switch that turns the automatic check off.

An update replaces the app's folder, so on Windows and Linux keep the app in a folder of its own,
one you can write to.

## Your data

- **Keys** are in the system's own protected storage: the Keychain on macOS, Windows' data
  protection, the keyring on Linux, and on Android encrypted with a key of the Android Keystore. A
  key is sent only to its provider.
- **Chats, files, notes and settings** are in the app's storage on the device.
- **What leaves the device**: your messages and what the tools return go to the providers and
  servers you connected and allowed. Settings → App and data → Your data lists them and takes a
  permission back.
- **To remove everything**, use Settings → App and data → **Delete everything on this device**
  before you delete the app: removing an app from a computer can leave its data and keys behind.

The [privacy policy](https://agent.dudko.dev/privacy/) says it in full.

### Backup and moving between devices

Settings → App and data → Backup → **Back up** saves one `.zip` with your chats, settings, skills,
MCP servers, notes and, if you choose, files. Your keys go in only when you set a passphrase, and
encrypted with it. **Restore from a backup** reads it on any other device. The same file works in
[Agent App](../../app), and a backup made there works here; what the other app does not have is left
out, and the app tells you what.

Each app keeps its own data: nothing is synchronised between devices.

## Which app to choose

| | This app | [Agent App](../../app) | [Chrome extension](../../chrome) |
| --- | --- | --- | --- |
| Runs in | a window or on the phone | a browser tab | Chrome's side panel |
| To install | yes | no | yes |
| Your model server on another computer over plain http | yes | no | no |
| Works on the pages and tabs you have open | no | no | yes, on the sites you allow |

The chat of this app is a package you can put into your own: [`dudko_agent_flutter`](../../../packages/agent-flutter).
