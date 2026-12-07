# Support chat on Cloudflare - for maintainers

The README is the example's manual, for whoever deploys a public chat of their own from it, and is
published on the site (https://agent.dudko.dev/docs/deploy/support/). It names no instance: every
address in it is a placeholder (`your-site.example`). This file is for whoever changes the example
in this repository and for the owner who runs OUR instance - the support chat of agent.dudko.dev:
how it is developed and tested, and its addresses, aliases and deploy runbook. The site does not
publish it (`apps/site/scripts/sync-docs.mjs` refuses a page that names our hosts or aliases). The
rules are in [CLAUDE.md](CLAUDE.md).

## Tests

```bash
pnpm nx run-many -t typecheck format:check build test -p support-cloudflare   # unit, no network
CI=1 pnpm nx run support-cloudflare:test:e2e                                  # Playwright, wrangler dev
```

The e2e (`e2e/serve.ts`): `wrangler dev` on port 8791 with the demo page, a scripted Anthropic
Messages API and a fake siteverify on 8792 (`e2e/scripted.ts`), obvious fake secrets, state in a
temporary directory; Turnstile's widget stubbed in the page. It checks: Turnstile passed, a library
question answered (a foreign link drawn as text); an off-topic message refused before the agent; a
file or image rejected; `429` with `Retry-After`; exactly one plain-text e-mail through the fake
binding, spam not sent; another visitor's `404` on a session that is not theirs; `open_site_page`'s
result in the stream (live; a path off the site refused; not live after a reload); no sideways
scroll at 320 px. CI: `.github/workflows/support-cloudflare.yml`.

## The README's pictures and the knowledge file

The README's screenshots (`docs/support-*.png`) are `e2e/renders.spec.ts`: `RENDERS=1` writes them.
`src/knowledge.generated.json` is not committed: the nx target `knowledge` generates it before
typecheck, build, test and test:e2e, from the sources as they are - nothing to regenerate by hand
after editing a README.

## Our instance: the support chat of agent.dudko.dev

What the example ships as is ours: the prompt, the skills, the knowledge, `SITE_ORIGIN`, the link
list, `OWN_DOMAINS`, the Turnstile site key in `src/config.ts` / `wrangler.jsonc` /
`public/index.html` all name agent.dudko.dev. The values that are not in the repository:

| What | Ours |
| --- | --- |
| The site | `https://agent.dudko.dev` (`CORS_ORIGINS`, `SUPPORT_AGENT_TURNSTILE_HOSTNAMES`) |
| The Worker | `agent-support`, on the Custom Domain `support.agent.dudko.dev` (`SUPPORT_BACKEND` in `apps/site/src/data/site.ts`; the site's CSP note in the root `CLAUDE.md`) |
| The model | Anthropic, a Console workspace for this Worker only, with a monthly spend limit; its key is stored in the gateway, not in the Worker |
| AI Gateway | `ai-dudko-dev`, the key under the BYOK alias `ai-dudko-dev-ant` (`SUPPORT_AGENT_AI_GATEWAY_KEY_ALIAS`), on the custom domain `https://ai.dudko.dev` (`SUPPORT_AGENT_AI_GATEWAY_URL`) behind Cloudflare Access with a Service Auth policy |
| Turnstile | the widget for `agent.dudko.dev` and `localhost`, managed mode; its site key is `DEFAULT_TURNSTILE_SITE_KEY` |
| E-mail | Email Routing on `dudko.dev`, the author's address a verified destination; the sender `support@dudko.dev` |

### Deploy runbook

Workers Builds builds and deploys `agent-support` from `dudko-dev/agents`, branch `main`:

| Setting | Value |
| --- | --- |
| Root directory | `examples/support-cloudflare` (NOT `/`: the root's `wrangler.jsonc` is the site's) |
| Build command | `cd ../.. && pnpm nx build support-cloudflare` |
| Deploy command | `npx wrangler deploy` |
| Non-production branch builds | off |

If Cloudflare offers a pull request that renames the root `wrangler.jsonc`'s Worker, close it: that
file deploys the site.

The dashboard's variables and secrets (Settings → Variables and Secrets; `keep_vars` keeps them
across deploys):

| Name | Kind | Value |
| --- | --- | --- |
| `SUPPORT_AGENT_AUTHOR_EMAIL` | variable | the author's address (never in the repository) |
| `SUPPORT_AGENT_EMAIL_FROM` | variable | `support@dudko.dev` |
| `SUPPORT_AGENT_AI_GATEWAY_URL` | variable | `https://ai.dudko.dev` |
| `SUPPORT_AGENT_AI_GATEWAY_KEY_ALIAS` | variable | `ai-dudko-dev-ant` |
| `VISITOR_SECRET` | secret | 32+ random characters |
| `SUPPORT_AGENT_TURNSTILE_SECRET` | secret | the widget's secret key |
| `SUPPORT_AGENT_CF_ACCESS_CLIENT_ID` / `_SECRET` | secret | the Access service token |
| `SUPPORT_AGENT_AI_GATEWAY_TOKEN` | secret | optional |

By hand, from a checkout, instead of Workers Builds:

```bash
pnpm install && pnpm nx build support-cloudflare
cd examples/support-cloudflare
npx wrangler secret put VISITOR_SECRET                 # openssl rand -hex 32
npx wrangler secret put SUPPORT_AGENT_TURNSTILE_SECRET
npx wrangler secret put SUPPORT_AGENT_CF_ACCESS_CLIENT_ID
npx wrangler secret put SUPPORT_AGENT_CF_ACCESS_CLIENT_SECRET
npx wrangler deploy \
  --var SUPPORT_AGENT_AI_GATEWAY_URL:https://ai.dudko.dev \
  --var SUPPORT_AGENT_AI_GATEWAY_KEY_ALIAS:ai-dudko-dev-ant \
  --var SUPPORT_AGENT_AUTHOR_EMAIL:<the author's address> \
  --var SUPPORT_AGENT_EMAIL_FROM:support@dudko.dev
```

In front of it, a WAF rate-limiting rule:

```
(http.host eq "support.agent.dudko.dev" and http.request.method eq "POST"
 and starts_with(http.request.uri.path, "/sessions"))
same IP, 20 requests per 1 minute -> Block for 10 minutes
```

On the site: `SUPPORT_BACKEND` and `SUPPORT_LINK_HOSTS` in `apps/site/src/data/site.ts` (the same
list as `src/links.ts`); the chat is `apps/site/src/components/SupportChat.astro`, loaded on the
first open by `src/scripts/support-chat.ts`, and `src/scripts/open-page.ts` is the page's own check
of `open_site_page` (`apps/site/tests/open-page.test.ts`, the site's `e2e/support-chat.spec.ts`).
