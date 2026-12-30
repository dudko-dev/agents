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

A change of anything a person sees is looked at in the sizes and states of
[docs/layout-checks.md](docs/layout-checks.md), a phone on its side included.

## CI

The `CI` workflow has two levels and, in a pull request, two stages; `.github/scripts/ci-scope.mjs`
decides what runs where. How a change gets to `main` with it, one task or several, is the skill
[`.claude/skills/ship-changes`](.claude/skills/ship-changes/SKILL.md) (for people as much as for
agents), with a watcher for a run.

| Level | When | What runs |
| --- | --- | --- |
| draft | a draft pull request, whatever its labels | the gate; no `CI result`, no CodeQL |
| light | a pull request that is ready for review | the gate, and the browser or language suites of the folders it touches |
| full | a `batch/**` branch, the label `full-ci`, the merge queue, a push to `main`, a run by hand | Node 22 / 24 / 26 and every suite that can see the change (on `main` and by hand: every suite), the examples, the engines and models and the platform builds |

**Two stages** (pull requests and the merge queue, at both levels):

1. **The gate**: typecheck, format check, build and unit tests of what the change affects, on Node
   24, without the site; for Dart and Flutter also format and analyze and the quick tests, and for
   Rust format, clippy and the unit tests, each only where touched.
2. **Everything else**, only when the gate is green. At the light level the first job that fails
   here cancels the run: nothing more is spent on what is known to be red. (A failed job of another
   workflow file does it once its group of workflows has ended.) Pull requests from forks cancel
   nothing: their token may not.

A full run goes to its end whatever fails: it is the run before a merge, and one run has to show
every failure, not one for each push. A push to `main` and a run by hand have no gate either.

- `CI result` is the one check that stands for a run: it fails unless every job that had to run
  succeeded. Its summary names the level.
- A light run stopped by a failed job reads "cancelled", not "failed", all over, `CI result` too (which
  no rule counts as passed). The annotation "The run is stopped" names the job; its failed step is
  red. A failed gate reads "failed" as usual.
- **A green light run is not the whole suite.** It has no macOS or Windows build, no Firefox or
  WebKit, one Node version and few browser suites. Merge after a full run: through a batch, with
  the label `full-ci`, or through the merge queue.
- Adding the label `full-ci` starts the full run at once (any other label runs CI once more, after
  the run that is going).
- Runners are shared by every pull request, so a draft gets the gate only. Mark it ready for review
  when it is to be reviewed: that starts its run. Push a draft as often as needed: a newer run of a
  pull request cancels the older one.
- The iOS and macOS builds of the Flutter app run every night on `main`, by hand, and in a full run
  only when the change touches what is Apple's own (`APPLE` in `ci-scope.mjs`): their machines are
  scarce. The repository variable `MACOS_CHECKS` set to `always` (Settings, Secrets and variables,
  Actions, Variables) brings them back into every run; deleting it spares them again.
- A job that no runner took (macOS often) is not a failure of the change: a run that failed only
  for that is run again once, by itself (`ci-rerun.yml`).
- `autoupdate.yml` and `claude.yml` merge their own pull requests by `CI result` of the full run
  they dispatch, with the live model's, CodeQL's and other apps' checks (the skill's watcher with
  `--merge`, read from `main`), and wait up to three hours for it.
- A new job goes into `ci-scope.mjs` (which changes run it at each level) and into the `needs` of
  `CI result`, waits for the gate and stops the run like the others; `ci-scope.test.mjs` fails
  until it does.

### Merging several pull requests at once

One full run for many reviewed pull requests, instead of one each:

```bash
# main plus one commit per pull request, in this order; `@<sha>` refuses one that moved since its
# review. Runs the gate on the combined tree and pushes the branch only when it is green (else it
# names what failed); writes the body of the new pull request.
node .github/scripts/batch.mjs review-fixes 101 102@1a2b3c4 103 > body.md
gh api -X POST 'repos/{owner}/{repo}/pulls' -f title='Review fixes' -f head=batch/review-fixes \
  -f base=main -F draft=false -F body=@body.md
```

Put a stacked pull request after its parent. CHANGELOG conflicts keep both sides' entries; any
other conflict stops the script. It needs the toolchains of what the batch affects (`--without
dart,rust` leaves a gate to CI on a machine without them). Merge the batch with **Rebase and
merge**, so every change stays its own commit, then close the pull requests it took.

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

Require no other check: every other job is inside `CI result`, and CodeQL has no `merge_group`
trigger.
