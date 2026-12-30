---
name: ship-changes
description: How a change gets from a task to main in this repository - one task (its own pull request) or several at once (feature pull requests, then one batch with one full CI run). Use when starting, reviewing, merging or batching pull requests, when several agents work in parallel, or when CI is red or its queue is long.
---

# Shipping changes

```
one task:       feature branch ──────────────────────> main ──> site, releases
several tasks:  feature branches 1..N ──> batch/<name> ──> main ──> site, releases
```

- A draft gets the **gate** only: runners are shared by everybody. A pull request that is ready for
  review gets the **light** CI run: a quick answer to "is it broken".
- Every pull request run goes in two stages: the gate (typecheck, format, build, unit tests of what
  changed), and the rest only when the gate is green. At the light level the first job that fails after it cancels
  the run; a full run goes to its end and shows every failure.
- What goes into `main` has had one **full** run: with the label `full-ci` (one task) or on the
  batch (several).
- The site is deployed from `main` on every merge. There is no release branch: what is merged is
  live, so nothing goes in without the full run.

What each level and stage runs is in [CONTRIBUTING.md](../../../CONTRIBUTING.md), "CI".

## Which way

| Situation | Way |
| --- | --- |
| One task, nothing else waiting for review or merge | Single |
| Two or more pull requests reviewed at about the same time | Batch |
| Urgent (the site or a release is broken) | Single, at once; the batch is built again on the new `main` |
| A change to CI itself | Single, before the batch: the batch then runs on the new rules |
| A release (version bumps) | Single, after what it releases is in `main` |

Before a release of the Flutter app or its packages, run `flutter-platforms.yml` by hand on `main` and
wait for it to be green: a merge does not build iOS and macOS (CONTRIBUTING.md, "CI").

Do not hold a ready pull request to fill a batch: if no other one will be reviewed within the
hour, it goes in alone.

## Single

1. Branch from a fresh `main`. One task, its tests and its docs in one draft pull request.
2. Before each push run the checks of the affected projects (`pnpm affected`). Push once, not per
   commit.
3. Review the diff. A finding is fixed on the same branch. What a person sees is looked at in the
   sizes and states of [docs/layout-checks.md](../../../docs/layout-checks.md).
4. Add the label `full-ci`, mark it ready for review (that starts the full run; a draft gets none)
   and watch it (below). A change of only `.md` files needs no full run.
5. Green (the check `CI result`): **Squash and merge**, with the head commit that was reviewed.
6. After the merge: delete the branch, check that the site was redeployed if the change touches it.

## Batch

1. **Split.** One task, one branch, one draft pull request, one worktree per executor. Tasks that
   change the same files go to one executor, or one is stacked on the other (say so in its body).
   Executors never merge.
2. **Feature pull requests** get the light run only: no `full-ci` label on them. Each is marked
   ready for review when it is done, not before: without its green light run the batch refuses it.
3. **Review** each one and write down the head commit that was reviewed. An executor does not push
   after that; a later fix is a new pull request.
4. **Build the batch** from a fresh `main`, a stacked pull request after its parent:

   ```bash
   node .github/scripts/batch.mjs <name> 101@<sha> 102@<sha> 103@<sha> > body.md
   ```

   It runs the gate on the combined tree here, because two green pull requests can break each
   other (a test that names a line another one changed, a generated file), and pushes the branch
   only when the gate is green; else it names what failed. The gate leaves out the Flutter tests
   and the browsers, so the script refuses a pull request whose `CI result` is not green at that
   very commit: a cancelled or missing run is not a pass. Then open one pull request (not a draft) with
   the body it printed (the command is printed too).
5. **Watch** it (below).
6. Green: **Rebase and merge**, so each task stays its own commit. Never squash a batch.
7. After the merge: close the pull requests it took with a link to it, delete the batch branch,
   move what was stacked on them (`git rebase --onto origin/main <old base> <branch>`), check the
   site.

The next batch gets a new branch from the new `main`. A batch branch is never reused.

## Watching CI

```bash
node .claude/skills/ship-changes/scripts/watch-ci.mjs <full head sha>
```

Start it in the background right after the push (after adding `full-ci`, the label starts a new
run of the same commit). **It never waits longer than it has to:**

- It looks every 30 seconds and ends at the **first** real failure, naming the job that failed and
  not the ones cancelled with it. A stopped light run reads "cancelled" all over on GitHub, the
  failed job too: do not judge it by the list of checks, find the job with a failed step and read
  its log before any re-run. A full run goes on after a failure: start on the first one at once,
  and before you push read every failed job of the run, so that one push answers them all.
- It ends green only when `CI result` succeeded and nothing else of the commit is unfinished. While
  the gate runs, the later jobs are not there at all: no check list is complete before that.
- A job that no runner took is run again as soon as its workflow has ended, up to 10 times (CI
  also does it once by itself).
- When nothing has moved for 40 minutes (no job started or finished) it ends and names what it is
  waiting for: look why, do not start it again blindly. In all it waits 3 hours at most.
- Its answer is acted on at once, before other work: green is merged, red is read.

One watcher per head commit. After a new push the old one is stopped and a new one started.

- **A failure:** read that job's log at once. Find the cause; a re-run is an answer only for a job
  that died before its tests began (no runner, a failed download).
- **In a batch:** read every failed job of the run before you push, not only the first: fix it in one commit on the batch and run the failed job's tests locally first, since every
  push is a new full run. If the fault belongs to one pull request and is not quick to fix, build
  the batch again without it.
- **A flaky test** that passed on a retry does not hold the merge up, but look at why: a test that
  races the app often shows a real fault of the app. Never skip or disable it.
- A reviewed pull request that is ready while a batch is being fixed goes in with the fix.
- Runners are short: cancel runs whose result nobody needs (an older head, a pull request already
  in a batch).

## Never

- Push to `main`, or force-push a branch somebody else works on.
- Merge a head other than the one that was reviewed and is green.
- Bump a version in a feature pull request.
- Merge a feature pull request on its light run alone (but `.md` only).
