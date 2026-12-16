import agent from '../../../../packages/agent/package.json'
import agentWeb from '../../../../packages/agent-web/package.json'
import agentWebAngular from '../../../../packages/agent-web-angular/package.json'
import agentWebElement from '../../../../packages/agent-web-element/package.json'
import agentWebReact from '../../../../packages/agent-web-react/package.json'
import agentWebSvelte from '../../../../packages/agent-web-svelte/package.json'
import agentWebUi from '../../../../packages/agent-web-ui/package.json'
import agentWebVue from '../../../../packages/agent-web-vue/package.json'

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

export const TERMS_UPDATED = '2026-12-16'
/** The date of the privacy policy (`/privacy/`, its effective date): change it with the text. */
export const PRIVACY_UPDATED = '2026-12-16'
/** Where to write about privacy (`/privacy/`, "Contact"), and the contact form's fallback. */
export const SUPPORT_EMAIL = 'support@dudko.dev'

/**
 * The contact form (`/contact/`, src/pages/contact.astro): the public site key of ITS Cloudflare
 * Turnstile widget (action "contact"), whose secret is the root Worker's `TURNSTILE_SECRET`
 * (apps/worker, `/api/contact`).
 *
 * TODO(owner): create a Turnstile widget for agent.dudko.dev and put its site key here (the
 * secret goes to the Worker: `wrangler secret put TURNSTILE_SECRET`, or the dashboard). While
 * this is the placeholder, the form on agent.dudko.dev says it is not available and shows the
 * address instead; on any other host (localhost, the e2e) the page uses Cloudflare's test key.
 */
export const CONTACT_TURNSTILE_SITE_KEY = 'TODO-contact-turnstile-site-key'
/** Cloudflare's documented always-passes TEST site key: every host but the site's own. */
export const TURNSTILE_TEST_SITE_KEY = '1x00000000000000000000AA'
export const TITLE = 'Planning AI agents for Node and the browser'
export const DESCRIPTION =
  'Open-source TypeScript agents that plan, call MCP tools and answer. One loop for Node and the browser, with a chat for React, Vue, Angular, Svelte or any page.'

/**
 * The packages, with the versions in this repository (so the page cannot state a stale one): the
 * two agents, then the layers that put the agent's chat on a page.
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
] as const
