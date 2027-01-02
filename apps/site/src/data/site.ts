import agent from '../../../../packages/agent/package.json'
import agentAudioNative from '../../../../packages/agent-audio-native/package.json'
import agentProtocol from '../../../../packages/agent-protocol/package.json'
import agentStoreIndexeddb from '../../../../packages/agent-store-indexeddb/package.json'
import agentWeb from '../../../../packages/agent-web/package.json'
import agentWebAngular from '../../../../packages/agent-web-angular/package.json'
import agentWebElement from '../../../../packages/agent-web-element/package.json'
import agentWebReact from '../../../../packages/agent-web-react/package.json'
import agentWebSvelte from '../../../../packages/agent-web-svelte/package.json'
import agentWebUi from '../../../../packages/agent-web-ui/package.json'
import agentWebVue from '../../../../packages/agent-web-vue/package.json'
import agentDartPubspec from '../../../../packages/agent-dart/pubspec.yaml?raw'
import agentDartQuickjsPubspec from '../../../../packages/agent-dart-quickjs/pubspec.yaml?raw'
import agentDartSqlitePubspec from '../../../../packages/agent-dart-sqlite/pubspec.yaml?raw'
import agentFlutterPubspec from '../../../../packages/agent-flutter/pubspec.yaml?raw'
import agentLlamadartPubspec from '../../../../packages/agent-flutter-llamadart/pubspec.yaml?raw'
import agentTtsPubspec from '../../../../packages/agent-flutter-tts/pubspec.yaml?raw'
import agentStorePubspec from '../../../../packages/agent-store-dart/pubspec.yaml?raw'
import agentStoreIndexeddbPubspec from '../../../../packages/agent-store-indexeddb-dart/pubspec.yaml?raw'
import agentStoreSqlitePubspec from '../../../../packages/agent-store-sqlite-dart/pubspec.yaml?raw'
import agentRustCargo from '../../../../packages/agent-rust/Cargo.toml?raw'

export const SITE = 'https://agent.dudko.dev'
export const REPO = 'https://github.com/dudko-dev/agents'

/**
 * The extensions' pages in their stores: the landing page's "In your browser and your editor"
 * band and the footer link them (the same addresses as apps/chrome/README.md and
 * apps/vscode/README.md, from which the docs pages are generated).
 */
export const CHROME_STORE =
  'https://chromewebstore.google.com/detail/agent-by-dudkodev/jkkejkcocnbfmijgepkmophoamgkngll'
export const VSCODE_MARKETPLACE =
  'https://marketplace.visualstudio.com/items?itemName=dudko-dev.dudko-agent'
/**
 * The Flutter app ("AI Agent by dudko.dev", apps/app-flutter) on Google Play: the landing page
 * links it next to the app's web build (the same address as apps/app-flutter/README.md and the
 * Dart / Flutter packages' READMEs).
 */
export const GOOGLE_PLAY = 'https://play.google.com/store/apps/details?id=dev.dudko.agent'

/**
 * Where to donate: the same list as the repository's `.github/FUNDING.yml` and the packages'
 * `funding` (one source for /support/ and the terms page). A donation buys nothing: /terms/.
 */
export const DONATE = [
  {
    label: 'Donate',
    href: 'https://dudko.dev/donate',
    note: "Every way to give, on the author's site.",
  },
  {
    label: 'Buy Me a Coffee',
    href: 'https://www.buymeacoffee.com/dudko.dev',
    note: 'A one-off gift by card, no account needed.',
  },
  { label: 'PayPal', href: 'https://paypal.me/dudkodev', note: 'Any amount, through PayPal.' },
  { label: 'Patreon', href: 'https://patreon.com/dudko_dev', note: 'A monthly contribution.' },
] as const

/**
 * Who sponsors the project: shown on /support/ under "Sponsors", each a card with its preview and
 * mark (files in public/sponsors/, taken from the sponsor's own site: its og image, its logo).
 */
export const SPONSORS = [
  {
    name: 'I/E Siarhei Dudko',
    site: 'dudko.dev',
    href: 'https://dudko.dev',
    about: 'Software development company. We can automate any business — all we need is your idea.',
    logo: '/sponsors/dudko-dev.svg',
    preview: '/sponsors/dudko-dev.webp',
  },
] as const

/** When /terms/ last changed: shown at its top. */
/**
 * The support chat (src/components/SupportChat.astro): the support Worker it talks to
 * (examples/support-cloudflare, on a Custom Domain of the same site - its visitor cookie is
 * `SameSite=Strict`) and the public site key of its Cloudflare Turnstile widget.
 */
export const SUPPORT_BACKEND = 'https://support.agent.dudko.dev'
export const TURNSTILE_SITE_KEY = '0x4AAAAAAGaApN5OvxgjFhEi'
/** The hosts an answer may link to; any other link is drawn as text (the element's `link-hosts`). */
export const SUPPORT_LINK_HOSTS = [
  'dudko.dev',
  'agent.dudko.dev',
  'github.com/dudko-dev',
  'chromewebstore.google.com/detail/agent-by-dudkodev',
  'npmjs.com/package/@dudko.dev',
  'www.npmjs.com/package/@dudko.dev',
  'patreon.com/dudko_dev',
  'www.patreon.com/dudko_dev',
  'paypal.me/dudkodev',
  'www.paypal.me/dudkodev',
  'buymeacoffee.com/dudko.dev',
  'www.buymeacoffee.com/dudko.dev',
] as const

/**
 * The pages of the site that Astro does not build: other projects' builds mounted by
 * scripts/assemble.mjs, each with the page its title and description come from. With the pages of
 * src/pages and the docs, the support chat's list of pages its bot may open
 * (SupportChat.astro, examples/support-cloudflare's scripts/knowledge.mjs).
 */
export const APPS = [
  { path: '/app/', html: 'apps/app/index.html' },
  { path: '/demo/', html: 'apps/demo/index.html' },
  { path: '/app-flutter/', html: 'apps/app-flutter/web/index.html' },
  { path: '/studio/', html: 'apps/studio/index.html' },
] as const

export const TERMS_UPDATED = '2026-12-28'
/** The date of the privacy policy (`/privacy/`, its effective date): change it with the text. */
export const PRIVACY_UPDATED = '2027-01-02'
/** Where to write about privacy (`/privacy/`, "Contact"), and the contact form's fallback. */
export const SUPPORT_EMAIL = 'support@dudko.dev'

/**
 * The contact form (`/contact/`, src/pages/contact.astro) uses the support chat's Turnstile widget
 * (its own action, "contact"): one widget for the site. Its secret must also be the root Worker's
 * `TURNSTILE_SECRET` (apps/worker, `/api/contact`; `wrangler secret put TURNSTILE_SECRET` or the
 * dashboard). On any other host (localhost, the e2e) the page uses Cloudflare's test key.
 */
export const CONTACT_TURNSTILE_SITE_KEY = TURNSTILE_SITE_KEY
/** Cloudflare's documented always-passes TEST site key: every host but the site's own. */
export const TURNSTILE_TEST_SITE_KEY = '1x00000000000000000000AA'
export const TITLE = 'AI agents for Node, browser, Flutter and Rust'
export const DESCRIPTION =
  'Open-source agents that plan, call MCP tools and answer. One loop for Node, the browser, Flutter and Rust, with a chat for React, Vue, Angular and Svelte.'

/**
 * The packages, with the versions in this repository (so the page cannot state a stale one): the
 * two agents, the layers that put the agent's chat on a page, then what is around them (storage,
 * the server protocol, audio).
 */
export const PACKAGES = [
  {
    name: agent.name,
    version: agent.version,
    group: 'agent',
    where: 'Node / server',
    summary:
      'The planning loop over stdio and HTTP MCP servers, with OAuth 2.1, a REPL CLI, persistence and resume, OpenTelemetry and a safe fetch.',
    install: `npm install ${agent.name}`,
    docs: '/docs/node/',
  },
  {
    name: agentWeb.name,
    version: agentWeb.version,
    group: 'agent',
    where: 'Browser',
    summary:
      'The same loop with no server: bring-your-own-key cloud models or local WebGPU models, an encrypted key vault, HTTP MCP and a virtual file system.',
    install: `npm install ${agentWeb.name}`,
    docs: '/docs/browser/',
  },
  {
    name: agentWebReact.name,
    version: agentWebReact.version,
    group: 'chat',
    where: 'React',
    summary:
      'A useAgent hook, a provider and a drop-in chat: transcript with every tool call, consent prompts, attachments, saved chats and a workspace.',
    install: `npm install ${agentWebReact.name} ${agentWeb.name}`,
    docs: '/docs/react/',
  },
  {
    name: agentWebElement.name,
    version: agentWebElement.version,
    group: 'chat',
    where: 'Any page',
    summary:
      'The same chat as one tag, <dd-agent-chat>, in its own Shadow DOM: for a site on any stack, or plain HTML with no build step.',
    install: `npm install ${agentWebElement.name} ${agentWeb.name}`,
    docs: '/docs/element/',
  },
  {
    name: agentWebVue.name,
    version: agentWebVue.version,
    group: 'chat',
    where: 'Vue 3',
    summary:
      'One composable, useAgent(): the transcript, the status, tool calls waiting for consent and the methods to drive them, as Vue state.',
    install: `npm install ${agentWebVue.name} ${agentWeb.name}`,
    docs: '/docs/vue/',
  },
  {
    name: agentWebAngular.name,
    version: agentWebAngular.version,
    group: 'chat',
    where: 'Angular',
    summary:
      'One function, injectAgent(): the chat state as signals, and its methods, tied to the life of your component.',
    install: `npm install ${agentWebAngular.name} ${agentWeb.name}`,
    docs: '/docs/angular/',
  },
  {
    name: agentWebSvelte.name,
    version: agentWebSvelte.version,
    group: 'chat',
    where: 'Svelte 4 and 5',
    summary:
      'One function, createAgent(): the chat as a Svelte store that carries the agent’s methods. Safe to render on the server.',
    install: `npm install ${agentWebSvelte.name} ${agentWeb.name}`,
    docs: '/docs/svelte/',
  },
  {
    name: agentWebUi.name,
    version: agentWebUi.version,
    group: 'chat',
    where: 'No framework',
    summary:
      'What the chat shows, worked out with no framework: the state, a controller, labels in 33 languages, Markdown as a tree and never as HTML. The others are built on it.',
    install: `npm install ${agentWebUi.name} ${agentWeb.name}`,
    docs: '/docs/ui/',
  },
  {
    name: agentStoreIndexeddb.name,
    version: agentStoreIndexeddb.version,
    group: 'data',
    where: 'Browser storage',
    summary:
      'Chats, runs, files, settings and the search index in one IndexedDB database: one transaction per call, and a chat two tabs save is merged.',
    install: `npm install ${agentStoreIndexeddb.name}`,
    docs: '/docs/store-indexeddb/',
  },
  {
    name: agentProtocol.name,
    version: agentProtocol.version,
    group: 'data',
    where: 'Your own server',
    summary:
      'The HTTP + SSE API between an agent backend and its chat UIs, and the storage contract, with conformance runners for a server in any language.',
    install: `npm install --save-dev ${agentProtocol.name}`,
    docs: '/docs/protocol/',
  },
  {
    name: agentAudioNative.name,
    version: agentAudioNative.version,
    group: 'audio',
    where: 'Node and Electron · audio',
    summary:
      'The microphone, the loudspeaker and echo cancellation between them, as a native module for a program with no audio API of its own.',
    install: `npm install ${agentAudioNative.name}`,
    docs: '/docs/audio-native/',
  },
] as const

/** The first `version` of a pubspec.yaml or a Cargo.toml (its package's, at the top). */
const versionOf = (text: string, file: string): string => {
  const m = /^version\s*[:=]\s*"?([0-9][^"\s]*)"?\s*$/m.exec(text)
  if (!m) throw new Error(`no version in ${file}`)
  return m[1]!
}

/**
 * The ports of the agent to other languages and the Dart packages around them, with the versions in
 * this repository: the landing page's "In Dart, Flutter and Rust" group, three to a row on a wide
 * screen (the agents, then storage, then what a Dart agent or a Flutter app can be given). Each
 * has a docs page (scripts/sync-docs.mjs PAGES) but the plugin for reading aloud, which links its
 * README.
 */
export const PORTS = [
  {
    name: 'dudko_agent',
    version: versionOf(agentDartPubspec, 'packages/agent-dart/pubspec.yaml'),
    where: 'Dart',
    summary:
      'The same loop in pure Dart, for the Dart VM and Flutter on every platform: your own key over HTTP, MCP over HTTP, files, consent and persistence.',
    install: 'dart pub add dudko_agent',
    docs: '/docs/dart/',
    registry: { label: 'pub.dev', href: 'https://pub.dev/packages/dudko_agent' },
  },
  {
    name: 'dudko_agent_flutter',
    version: versionOf(agentFlutterPubspec, 'packages/agent-flutter/pubspec.yaml'),
    where: 'Flutter',
    summary:
      'Its chat as Flutter widgets for Android, iOS, desktop and the web: the agent on the device, or one on a server through its gateway.',
    install: 'flutter pub add dudko_agent dudko_agent_flutter',
    docs: '/docs/flutter/',
    registry: { label: 'pub.dev', href: 'https://pub.dev/packages/dudko_agent_flutter' },
  },
  {
    name: 'dudko-agent',
    version: versionOf(agentRustCargo, 'packages/agent-rust/Cargo.toml'),
    where: 'Rust',
    summary:
      'The loop as a crate on tokio: providers over HTTP, MCP, persistence, and an HTTP + SSE gateway that the web and Flutter chats connect to.',
    install: 'cargo add dudko-agent --features gateway',
    docs: '/docs/rust/',
    registry: { label: 'crates.io', href: 'https://crates.io/crates/dudko-agent' },
  },
  {
    name: 'dudko_agent_store',
    version: versionOf(agentStorePubspec, 'packages/agent-store-dart/pubspec.yaml'),
    where: 'Dart · storage contract',
    summary:
      'The ports every storage backend implements, the merge of a chat two windows save and the one key rule. Pure Dart, no native code.',
    install: 'dart pub add dudko_agent_store',
    docs: '/docs/dart/store/',
    registry: { label: 'pub.dev', href: 'https://pub.dev/packages/dudko_agent_store' },
  },
  {
    name: 'dudko_agent_store_sqlite',
    version: versionOf(agentStoreSqlitePubspec, 'packages/agent-store-sqlite-dart/pubspec.yaml'),
    where: 'Dart · storage on a device',
    summary:
      'Chats, runs, files, blobs, settings and the search index over one SQLite file, on Android, iOS, macOS, Linux and Windows.',
    install: 'dart pub add dudko_agent_store_sqlite',
    docs: '/docs/dart/store-sqlite/',
    registry: { label: 'pub.dev', href: 'https://pub.dev/packages/dudko_agent_store_sqlite' },
  },
  {
    name: 'dudko_agent_store_indexeddb',
    version: versionOf(
      agentStoreIndexeddbPubspec,
      'packages/agent-store-indexeddb-dart/pubspec.yaml',
    ),
    where: 'Dart · storage in a browser',
    summary:
      'The same storage over one IndexedDB database, for Dart on the web: a chat two tabs save is merged, blobs go in parts.',
    install: 'dart pub add dudko_agent_store_indexeddb',
    docs: '/docs/dart/store-indexeddb/',
    registry: { label: 'pub.dev', href: 'https://pub.dev/packages/dudko_agent_store_indexeddb' },
  },
  {
    name: 'dudko_agent_sqlite',
    version: versionOf(agentDartSqlitePubspec, 'packages/agent-dart-sqlite/pubspec.yaml'),
    where: 'Dart · SQL tools',
    summary:
      'run_sql, sql_tables and sql_load_file: SQL over an in-memory SQLite database that lasts for one run, compiled from source.',
    install: 'dart pub add dudko_agent dudko_agent_sqlite',
    docs: '/docs/dart/sqlite/',
    registry: { label: 'pub.dev', href: 'https://pub.dev/packages/dudko_agent_sqlite' },
  },
  {
    name: 'dudko_agent_quickjs',
    version: versionOf(agentDartQuickjsPubspec, 'packages/agent-dart-quickjs/pubspec.yaml'),
    where: 'Dart · JavaScript sandbox',
    summary:
      'The engine of run_js on the Dart VM: QuickJS compiled from source, a fresh isolate per run, with time, memory and stack limits.',
    install: 'dart pub add dudko_agent dudko_agent_quickjs',
    docs: '/docs/dart/quickjs/',
    registry: { label: 'pub.dev', href: 'https://pub.dev/packages/dudko_agent_quickjs' },
  },
  {
    name: 'dudko_agent_flutter_llamadart',
    version: versionOf(agentLlamadartPubspec, 'packages/agent-flutter-llamadart/pubspec.yaml'),
    where: 'Dart · on-device model',
    summary:
      'A GGUF model on the device through llama.cpp, with a guarded download: Android, iOS, macOS, Linux and Windows. No key, no server.',
    install: 'dart pub add dudko_agent dudko_agent_flutter_llamadart',
    docs: '/docs/flutter/llamadart/',
    registry: {
      label: 'pub.dev',
      href: 'https://pub.dev/packages/dudko_agent_flutter_llamadart',
    },
  },
  {
    name: 'dudko_agent_flutter_tts',
    version: versionOf(agentTtsPubspec, 'packages/agent-flutter-tts/pubspec.yaml'),
    where: 'Flutter · reading aloud',
    summary:
      'A text read aloud with the device’s own voices on Android, iOS, macOS and Windows: a plugin with no speech engine and no voice of its own.',
    install: 'flutter pub add dudko_agent_flutter_tts',
    docs: `${REPO}/tree/main/packages/agent-flutter-tts#readme`,
    registry: { label: 'pub.dev', href: 'https://pub.dev/packages/dudko_agent_flutter_tts' },
  },
] as const
