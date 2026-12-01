import starlight from '@astrojs/starlight'
import { defineConfig } from 'astro/config'
import starlightLlmsTxt from 'starlight-llms-txt'

const SITE = 'https://agent.dudko.dev'
const DESCRIPTION =
  'Planning AI agents in TypeScript for Node and the browser: plan, execute, replan and answer over MCP tools, with React bindings and a live demo.'
// The docs share the site's card (public/og.png, drawn by scripts/og-cards.mjs): a docs page's own
// title and description are what a link preview shows next to it.
const OG_IMAGE_ALT = 'dudko.dev agents: planning AI agents for Node and the browser'

// One site: the landing page (src/pages/index.astro), the documentation (Starlight, generated
// from the packages' and the examples' own Markdown by scripts/sync-docs.mjs) and the demo, which is built by
// apps/demo and copied under /demo/ by scripts/assemble.mjs - with the pipeline editor, a second
// page of that project, under /pipeline/ - and the app (apps/app), copied under /app/.
export default defineConfig({
  site: SITE,
  trailingSlash: 'always',
  integrations: [
    starlight({
      title: 'dudko.dev agents',
      description: DESCRIPTION,
      logo: { src: './src/assets/mark.svg', alt: '' },
      favicon: '/favicon.svg',
      social: [
        { icon: 'github', label: 'GitHub', href: 'https://github.com/dudko-dev/agents' },
        { icon: 'npm', label: 'npm', href: 'https://www.npmjs.com/org/dudko.dev' },
      ],
      // Every docs page's footer brings the support chat (the round button; the chat loads on open).
      components: { Footer: './src/components/DocsFooter.astro' },
      editLink: { baseUrl: 'https://github.com/dudko-dev/agents/edit/main/' },
      customCss: ['./src/styles/tokens.css', './src/styles/docs.css'],
      // Dark only: one code theme, so a visitor whose system is light never gets light-theme ink.
      expressiveCode: { themes: ['night-owl'] },
      head: [
        { tag: 'link', attrs: { rel: 'icon', href: '/favicon.ico', sizes: '32x32' } },
        { tag: 'link', attrs: { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' } },
        { tag: 'link', attrs: { rel: 'manifest', href: '/manifest.webmanifest' } },
        { tag: 'meta', attrs: { property: 'og:image', content: `${SITE}/og.png` } },
        { tag: 'meta', attrs: { property: 'og:image:width', content: '1200' } },
        { tag: 'meta', attrs: { property: 'og:image:height', content: '630' } },
        { tag: 'meta', attrs: { property: 'og:image:alt', content: OG_IMAGE_ALT } },
        { tag: 'meta', attrs: { name: 'twitter:card', content: 'summary_large_image' } },
      ],
      sidebar: [
        { label: 'Start here', items: [{ label: 'Overview', slug: 'docs' }] },
        { label: 'Node agent', items: [{ label: '@dudko.dev/agent', slug: 'docs/node' }] },
        {
          label: 'Deploy',
          items: [
            { label: 'Overview', slug: 'docs/deploy' },
            { label: 'Temporal + Postgres', slug: 'docs/deploy/temporal' },
            { label: 'Cloudflare', slug: 'docs/deploy/cloudflare' },
            { label: 'Google Cloud', slug: 'docs/deploy/gcp' },
            { label: 'AWS', slug: 'docs/deploy/aws' },
            { label: 'Pipelines executor', slug: 'docs/deploy/pipelines' },
            { label: 'Support chat', slug: 'docs/deploy/support' },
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
            { label: '@dudko.dev/agent-web-vue', slug: 'docs/vue' },
            { label: '@dudko.dev/agent-web-angular', slug: 'docs/angular' },
            { label: '@dudko.dev/agent-web-svelte', slug: 'docs/svelte' },
            { label: '@dudko.dev/agent-web-ui', slug: 'docs/ui' },
          ],
        },
        { label: 'App', link: '/app/', attrs: { 'data-astro-reload': '' } },
        { label: 'Live demo', link: '/demo/', attrs: { 'data-astro-reload': '' } },
        { label: 'Pipeline editor (live)', link: '/pipeline/', attrs: { 'data-astro-reload': '' } },
        { label: 'Pipeline Studio', link: '/studio/', attrs: { 'data-astro-reload': '' } },
        // /support/ must never get lost: the docs reach it from every page's sidebar.
        { label: 'Support the project', link: '/support/' },
      ],
      plugins: [
        starlightLlmsTxt({
          projectName: 'dudko.dev agents',
          description: DESCRIPTION,
        }),
      ],
    }),
  ],
})
