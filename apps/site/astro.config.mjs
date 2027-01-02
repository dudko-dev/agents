import starlight from '@astrojs/starlight'
import { defineConfig } from 'astro/config'
import starlightLlmsTxt from 'starlight-llms-txt'

const SITE = 'https://agent.dudko.dev'
const DESCRIPTION =
  'Planning AI agents for Node, the browser, Flutter and Rust: plan, execute, replan and answer over MCP tools, with UI bindings, apps and a live demo.'
// The docs' own card (public/og/docs.png, drawn by scripts/og-cards.mjs): a docs page's own
// title and description are what a link preview shows next to it.
const OG_IMAGE_ALT =
  'The documentation of dudko.dev agents: planning AI agents for Node and the browser'

// llms.txt, after the summary: what an assistant needs to answer "what is this, who makes it, what
// can I use here" - the same facts as the pages (the apps' descriptions are their index.html's).
const LLMS_DETAILS = `Free and open source (MIT), by Siarhei Dudko (https://dudko.dev). The packages are on npm under @dudko.dev, the source is at https://github.com/dudko-dev/agents.

## Apps on this site

- [Agent](${SITE}/app/): a calm AI assistant in the browser on your own key - Google, Anthropic, OpenAI, OpenRouter, DeepSeek, Qwen or Kimi - or a model on the device; what you do stays on your device.
- [Live demo](${SITE}/demo/): a planning AI agent in a browser tab that edits a sticky-notes board, calls your MCP servers and plays chess.
- [AI Agent by dudko.dev](${SITE}/app-flutter/): the agent chat as a Flutter app compiled to WebAssembly, on your own provider key or an agent server, with your MCP servers; for Android [on Google Play](https://play.google.com/store/apps/details?id=dev.dudko.agent).
- [Pipeline Studio](${SITE}/studio/): draw pipelines of AI agents on a canvas, save versions and run them in the browser or on your own executor.
- [Chrome extension](${SITE}/docs/chrome/): Agent by dudko.dev in Chrome's side panel, on your own provider key, with tools for the browser's tabs and the pages you allow; [in the Chrome Web Store](https://chromewebstore.google.com/detail/agent-by-dudkodev/jkkejkcocnbfmijgepkmophoamgkngll).
- [VS Code extension](${SITE}/docs/vscode/): an agent in VS Code that works on your project, on your own provider key; [on the Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=dudko-dev.dudko-agent).

## Start here

- [Overview](${SITE}/docs/): which package to use.
- [Node agent](${SITE}/docs/node/): @dudko.dev/agent, for servers and CLIs, over MCP servers.
- [Audio for Node and Electron](${SITE}/docs/audio-native/): @dudko.dev/agent-audio-native, the microphone, the loudspeaker and echo cancellation as a native module.
- [Browser agent](${SITE}/docs/browser/): @dudko.dev/agent-web, the same loop in a browser tab.
- [React bindings](${SITE}/docs/react/): @dudko.dev/agent-web-react.
- [Chat element](${SITE}/docs/element/): @dudko.dev/agent-web-element, the chat as a web component, for a page without React.
- [Vue](${SITE}/docs/vue/), [Angular](${SITE}/docs/angular/) and [Svelte](${SITE}/docs/svelte/) bindings: @dudko.dev/agent-web-vue, @dudko.dev/agent-web-angular and @dudko.dev/agent-web-svelte.
- [Headless UI](${SITE}/docs/ui/): @dudko.dev/agent-web-ui, the UI logic and stylesheets without a framework.
- [Storage on IndexedDB](${SITE}/docs/store-indexeddb/): @dudko.dev/agent-store-indexeddb, the agent's chats and files in the browser.
- [Agent protocol](${SITE}/docs/protocol/): @dudko.dev/agent-protocol, the HTTP + SSE API and storage contract, with conformance runners.
- [Dart agent](${SITE}/docs/dart/) and [Flutter chat](${SITE}/docs/flutter/): dudko_agent and dudko_agent_flutter on pub.dev.
- Storage in Dart: [dudko_agent_store](${SITE}/docs/dart/store/), the contract, with [dudko_agent_store_sqlite](${SITE}/docs/dart/store-sqlite/) on a device and [dudko_agent_store_indexeddb](${SITE}/docs/dart/store-indexeddb/) in a browser.
- More for the Dart agent: [dudko_agent_sqlite](${SITE}/docs/dart/sqlite/) (SQL tools), [dudko_agent_quickjs](${SITE}/docs/dart/quickjs/) (run_js on the Dart VM) and [dudko_agent_flutter_llamadart](${SITE}/docs/flutter/llamadart/) (a model on the device).
- [Rust agent](${SITE}/docs/rust/): the dudko-agent crate, with an HTTP + SSE gateway.
- [Deploy](${SITE}/docs/deploy/): one process, or a swarm on Temporal, Cloudflare, Google Cloud or AWS.
- [Desktop and Android app](${SITE}/docs/desktop-and-mobile/): AI Agent by dudko.dev on macOS, Windows, Linux and Android - installing, starting, updates, data and backups.
- [Desktop downloads](${SITE}/download/): AI Agent by dudko.dev for macOS, Windows and Linux, with sizes and SHA-256 checksums.
- [Help for the mobile app](${SITE}/help/): how to use AI Agent by dudko.dev on Android and iOS - connecting a provider, tasks, files, voice, settings, MCP servers, your data.
- [Terms of use](${SITE}/terms/) · [Privacy policy](${SITE}/privacy/) · [License](${SITE}/license/) · [Contact](${SITE}/contact/) · [Support the project](${SITE}/support/)`

// One site: the landing page (src/pages/index.astro), the documentation (Starlight, generated
// from the packages' and the examples' own Markdown by scripts/sync-docs.mjs) and the demo, which is built by
// apps/demo and copied under /demo/ by scripts/assemble.mjs, the app (apps/app), copied under
// /app/, and Pipeline Studio (apps/studio), copied under /studio/.
export default defineConfig({
  site: SITE,
  trailingSlash: 'always',
  integrations: [
    starlight({
      // The pages' title suffix and og:site_name; the bar shows "Agent Docs" (DocsSiteTitle.astro).
      title: 'dudko.dev agents',
      description: DESCRIPTION,
      // The site's own 404 (src/pages/404.astro): Starlight's carried a canonical to /404/.
      disable404Route: true,
      logo: { src: './src/assets/mark.svg', alt: '' },
      favicon: '/favicon.svg',
      social: [
        { icon: 'github', label: 'GitHub', href: 'https://github.com/dudko-dev/agents' },
        { icon: 'npm', label: 'npm', href: 'https://www.npmjs.com/org/dudko.dev' },
      ],
      // Every docs page's footer brings the support chat (the round button; the chat loads on open).
      components: {
        Footer: './src/components/DocsFooter.astro',
        // The family's title style: "Agent" plain, "Docs" in the accent (as "Pipeline Studio").
        SiteTitle: './src/components/DocsSiteTitle.astro',
      },
      // Every docs page's JSON-LD (a TechArticle with its own title and description).
      routeMiddleware: './src/route-data.ts',
      editLink: { baseUrl: 'https://github.com/dudko-dev/agents/edit/main/' },
      customCss: ['./src/styles/tokens.css', './src/styles/docs.css'],
      // Dark only: one code theme, so a visitor whose system is light never gets light-theme ink.
      expressiveCode: { themes: ['night-owl'] },
      head: [
        { tag: 'link', attrs: { rel: 'icon', href: '/favicon.ico', sizes: '32x32' } },
        { tag: 'link', attrs: { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' } },
        { tag: 'link', attrs: { rel: 'manifest', href: '/manifest.webmanifest' } },
        // Replaces Starlight's "en": Open Graph's locale is language_TERRITORY.
        { tag: 'meta', attrs: { property: 'og:locale', content: 'en_US' } },
        { tag: 'meta', attrs: { property: 'og:image', content: `${SITE}/og/docs.png` } },
        { tag: 'meta', attrs: { property: 'og:image:type', content: 'image/png' } },
        { tag: 'meta', attrs: { property: 'og:image:width', content: '1200' } },
        { tag: 'meta', attrs: { property: 'og:image:height', content: '630' } },
        { tag: 'meta', attrs: { property: 'og:image:alt', content: OG_IMAGE_ALT } },
        { tag: 'meta', attrs: { name: 'twitter:card', content: 'summary_large_image' } },
      ],
      sidebar: [
        {
          label: 'Start here',
          items: [{ label: 'Overview', slug: 'docs' }],
        },
        {
          label: 'Apps',
          items: [
            { label: 'Agent App', slug: 'docs/app' },
            { label: 'Desktop and Android app', slug: 'docs/desktop-and-mobile' },
            { label: 'Chrome extension', slug: 'docs/chrome' },
            { label: 'VS Code extension', slug: 'docs/vscode' },
            { label: 'Pipeline Studio', slug: 'docs/studio' },
          ],
        },
        {
          label: 'Node agent',
          items: [
            { label: '@dudko.dev/agent', slug: 'docs/node' },
            { label: 'Capabilities', slug: 'docs/node/capabilities' },
            { label: 'The dd-agent CLI', slug: 'docs/node/cli' },
            { label: 'Session memory', link: '/docs/node/capabilities/#session-memory' },
            {
              label: 'SQLite store',
              link: '/docs/node/capabilities/#storing-chats-and-files-the-sqlite-store',
            },
            {
              label: 'Search in files and chats',
              link: '/docs/node/capabilities/#searching-files-and-past-chats',
            },
            { label: 'Audio for Node and Electron', slug: 'docs/audio-native' },
          ],
        },
        {
          label: 'Browser agent',
          items: [
            { label: '@dudko.dev/agent-web', slug: 'docs/browser' },
            { label: 'Capabilities', slug: 'docs/browser/capabilities' },
            { label: 'Providers', slug: 'docs/browser/providers' },
            { label: 'Security', slug: 'docs/browser/security' },
            { label: 'Design', slug: 'docs/browser/design' },
            { label: 'Storage on IndexedDB', slug: 'docs/store-indexeddb' },
          ],
        },
        {
          label: 'Dart and Flutter',
          items: [
            { label: 'dudko_agent (Dart)', slug: 'docs/dart' },
            { label: 'dudko_agent_flutter', slug: 'docs/flutter' },
            { label: 'Storage contract', slug: 'docs/dart/store' },
            { label: 'Storage on SQLite', slug: 'docs/dart/store-sqlite' },
            { label: 'Storage on IndexedDB', slug: 'docs/dart/store-indexeddb' },
            { label: 'SQL tools', slug: 'docs/dart/sqlite' },
            { label: 'JavaScript sandbox', slug: 'docs/dart/quickjs' },
            { label: 'On-device models', slug: 'docs/flutter/llamadart' },
          ],
        },
        {
          label: 'Rust',
          items: [
            { label: 'dudko-agent (Rust)', slug: 'docs/rust' },
            { label: 'Storage', link: '/docs/rust/#storage' },
            { label: 'Storage in Postgres', link: '/docs/rust/#in-postgres' },
            {
              label: 'Gateway runs in storage',
              link: '/docs/rust/#runs-and-conversations-in-the-storage-ports',
            },
          ],
        },
        {
          label: 'React',
          items: [
            { label: '@dudko.dev/agent-web-react', slug: 'docs/react' },
            { label: 'Chat components', slug: 'docs/react/chat' },
            { label: 'Pipeline editor', slug: 'docs/react/pipeline' },
          ],
        },
        {
          label: 'Any framework',
          items: [
            { label: '<dd-agent-chat> web component', slug: 'docs/element' },
            {
              label: '<dd-pipeline-editor> web component',
              link: '/docs/element/#the-pipeline-editor-dd-pipeline-editor',
            },
            { label: '@dudko.dev/agent-web-vue', slug: 'docs/vue' },
            { label: 'Pipelines in Vue', link: '/docs/vue/#pipelines-usepipeline' },
            { label: '@dudko.dev/agent-web-angular', slug: 'docs/angular' },
            { label: 'Pipelines in Angular', link: '/docs/angular/#pipelines-injectpipeline' },
            { label: '@dudko.dev/agent-web-svelte', slug: 'docs/svelte' },
            { label: 'Pipelines in Svelte', link: '/docs/svelte/#pipelines-createpipeline' },
            { label: '@dudko.dev/agent-web-ui', slug: 'docs/ui' },
            { label: 'Styling the chat', slug: 'docs/styling' },
          ],
        },
        {
          label: 'Deploy',
          items: [
            { label: 'Overview', slug: 'docs/deploy' },
            { label: 'Temporal + Postgres', slug: 'docs/deploy/temporal' },
            { label: 'Cloudflare', slug: 'docs/deploy/cloudflare' },
            { label: 'Google Cloud', slug: 'docs/deploy/gcp' },
            { label: 'AWS', slug: 'docs/deploy/aws' },
            { label: 'Pipelines executor', slug: 'docs/deploy/pipelines' },
            { label: 'The agent protocol', slug: 'docs/protocol' },
            { label: 'A chat on your site', slug: 'docs/deploy/support' },
          ],
        },
        { label: 'Open the app', link: '/app/', attrs: { 'data-astro-reload': '' } },
        { label: 'Live demo', link: '/demo/', attrs: { 'data-astro-reload': '' } },
        { label: 'Open Pipeline Studio', link: '/studio/', attrs: { 'data-astro-reload': '' } },
        // /support/ must never get lost: the docs reach it from every page's sidebar.
        { label: 'Support the project', link: '/support/' },
      ],
      plugins: [
        starlightLlmsTxt({
          projectName: 'dudko.dev agents',
          description: DESCRIPTION,
          details: LLMS_DETAILS,
          // The chat configurator's poster (scripts/chat-configurator.mjs) is UI, not documentation.
          customSelectors: { all: ['[data-chat-configurator]'] },
        }),
      ],
    }),
  ],
})
