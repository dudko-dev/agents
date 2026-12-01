# Contributing

Thanks for your interest in the project.

## Issues

- **Bugs, features, docs**: open an issue from one of the
  [templates](https://github.com/dudko-dev/agents/issues/new/choose). Search first - a duplicate
  is closed in favour of the older issue.
- **Questions**: the [docs](https://agent.dudko.dev/docs/) and the support chat on
  [agent.dudko.dev](https://agent.dudko.dev) answer most of them.
- **Vulnerabilities**: never in a public issue - see [SECURITY.md](SECURITY.md).
- Never paste API keys, tokens or personal data into an issue, a log or a screenshot.

### Labels

| Label | Meaning |
| --- | --- |
| `bug` | Something does not work as documented. |
| `enhancement` | A new capability or a change to one. |
| `documentation` | Docs, READMEs, examples. |
| `question` | More information is needed from the author of the issue. |
| `good first issue` | Small and well-scoped, good for a first pull request. |
| `help wanted` | A pull request is welcome. |
| `duplicate` / `invalid` / `wontfix` | Closed without a change, with a comment saying why. |

An issue waiting on its author (`question`) for more than a month may be closed; reopening it with
the missing details is always welcome.

## Pull requests

1. For anything larger than a small fix, open an issue first so the approach can be agreed on.
2. Work on a branch; `main` takes changes only through pull requests.
3. Needs Node ≥ 22.6 and pnpm 10 (`corepack enable`), then `pnpm install`.
4. Run `pnpm affected` (or `pnpm check`) before pushing - typecheck, format, build and tests must
   pass. Each package's `CLAUDE.md` describes its layout and conventions.
5. Document a new config field, event, export, env var or label in the same pull request.
6. Do not bump package versions in a feature pull request - a release is its own pull request.
7. Link the issue (`Fixes #123`).

By contributing you agree that your contribution is licensed under the [MIT License](LICENSE).
