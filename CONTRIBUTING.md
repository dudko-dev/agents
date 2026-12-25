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
| `full-ci` | On a pull request: run the full level of CI (below). |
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

## CI

The `CI` workflow has two levels; `.github/scripts/ci-scope.mjs` decides what each runs.

| Level | When | What runs |
| --- | --- | --- |
| light | every pull request | Checks on Node 24 for the projects the change affects (`nx affected`), and the browser or language suites of the folders it touches |
| full | a `batch/**` branch, the label `full-ci`, the merge queue, a push to `main`, a run by hand | Node 22 / 24 / 26 and every suite that can see the change (on `main` and by hand: every suite), and the example workflows |

- `CI result` is the one check that stands for a run: it fails unless every job that had to run
  succeeded. Its summary names the level.
- **A green light run is not the whole suite.** It has no macOS or Windows build, no Firefox or
  WebKit, one Node version and few browser suites. Merge after a full run: through a batch, with
  the label `full-ci`, or through the merge queue.
- Adding the label `full-ci` starts the full run at once (any other label runs CI once more, after
  the run that is going).
- The label `full-ci` also starts the platform builds (`flutter-platforms.yml`,
  `dart-store-platforms.yml`) where the change is theirs.
- Push a draft as often as needed: a newer run of a pull request cancels the older one.
- A new suite goes into `ci-scope.mjs` (which changes run it at each level) and into the `needs` of
  `CI result`; `ci-scope.test.mjs` fails until both are there.

### Merging several pull requests at once

One full run for many reviewed pull requests, instead of one each:

```bash
# main plus one commit per pull request, in this order; `@<sha>` refuses one that moved since its
# review. Writes the body of the new pull request.
node .github/scripts/batch.mjs review-fixes 101 102@1a2b3c4 103 > body.md
git push -u origin batch/review-fixes
gh api -X POST 'repos/{owner}/{repo}/pulls' -f title='Review fixes' -f head=batch/review-fixes \
  -f base=main -F draft=true -F body=@body.md
```

Put a stacked pull request after its parent. CHANGELOG conflicts keep both sides' entries; any
other conflict stops the script. Merge the batch with **Rebase and merge**, so every change stays
its own commit, then close the pull requests it took.

### Merge queue (repository settings, for the owner)

The queue runs the full level on `main` plus the queued changes before it merges them. It runs
once **per pull request** (its merge limits do not combine runs), and `main` runs CI again after
the merge: for a pile of reviewed pull requests a batch is much cheaper.

Before switching it on: `autoupdate.yml` and `claude.yml` merge their pull requests with
`GITHUB_TOKEN`, which starts no `merge_group` run - their merge step needs another token or way
first.

In Settings → Rules → Rulesets → `protect` (the default branch):

1. **Require status checks to pass**: add `CI result` (GitHub Actions). Leave "Require branches to
   be up to date before merging" off.
2. **Require merge queue**:

   | Setting | Value |
   | --- | --- |
   | Merge method | Rebase and merge |
   | Build concurrency | 2 |
   | Only merge non-failing pull requests | on |
   | Minimum pull requests to merge | 1 |
   | Maximum pull requests to merge | 5 |
   | Wait time to meet the minimum | 5 minutes |
   | Status check timeout | 180 minutes |

Require no other check: the CodeQL, platform and example workflows have no `merge_group` trigger
and do not all run on every pull request.
