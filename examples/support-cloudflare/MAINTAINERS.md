# Support chat on Cloudflare - for maintainers

The README is the example's manual, for whoever runs or deploys it, and is published on the site (https://agent.dudko.dev/docs/deploy/support/). This file is for whoever changes the example in this repository: how it is developed and tested. The site does not publish it. The rules are in [CLAUDE.md](CLAUDE.md).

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
