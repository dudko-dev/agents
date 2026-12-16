# Publishing to pub.dev

For the maintainers of `dudko_agent` (this package) and `dudko_agent_flutter`
(`packages/agent-flutter`). Neither file ships in the archive on pub.dev (`.pubignore`).

Both packages belong to the verified publisher `dudko.dev`. A release is published by
`.github/workflows/publish-pub.yml`, started ONLY by a tag:

| Package               | Directory                | Tag                             |
| --------------------- | ------------------------ | ------------------------------- |
| `dudko_agent`         | `packages/agent-dart`    | `dudko_agent-v<version>`         |
| `dudko_agent_flutter` | `packages/agent-flutter` | `dudko_agent_flutter-v<version>` |

Nothing else publishes them: not a push to `main`, not CI, not `release.yml` (npm only). No token
is stored anywhere - pub.dev takes the workflow's GitHub OIDC token.

## Once: the first version, by hand

pub.dev enables automated publishing only for a package that already exists, so the first
version of each package is published from a maintainer's machine. The Dart core first: the Flutter
package depends on it from pub.dev.

Publishing is permanent: a version can be retracted, never deleted or replaced, and a package's
name is taken for good.

1. The Dart core, from a clean checkout of `main`:

   ```bash
   cd packages/agent-dart
   dart pub get
   dart pub publish --dry-run   # 0 warnings
   dart pub publish             # signs in with a Google account in the browser, asks to confirm
   ```

2. Move it to the publisher: https://pub.dev/packages/dudko_agent/admin → "Transfer to
   publisher" → `dudko.dev`. (A package of a publisher cannot go back to a personal account.)

3. On the same Admin tab → "Automated publishing":
   - "Enable publishing from GitHub Actions";
   - Repository: `dudko-dev/agents`;
   - Tag pattern: `dudko_agent-v{{version}}`;
   - "Require GitHub Actions environment": `pub.dev`.

   Turn on publishing from BOTH `push` events and `workflow_dispatch` events: a release's tag is
   made by `tag-pub-release.yml`, which starts the publish on that tag by a dispatch (below).

4. The Flutter package, once `dudko_agent` is on pub.dev:

   ```bash
   cd packages/agent-flutter
   # Without the monorepo's override, against the core on pub.dev - what its users get:
   mv pubspec_overrides.yaml /tmp/ && flutter pub get && flutter analyze --fatal-infos
   mv /tmp/pubspec_overrides.yaml . && git checkout pubspec.lock && flutter pub get
   flutter pub publish --dry-run   # 0 warnings; one hint, about pubspec_overrides.yaml (below)
   flutter pub publish
   ```

5. https://pub.dev/packages/dudko_agent_flutter/admin: the same as steps 2 and 3, with the tag
   pattern `dudko_agent_flutter-v{{version}}`.

6. On GitHub, the repository's Settings → Environments → "New environment", named exactly
   `pub.dev`. Recommended there: "Required reviewers" (a run then waits for an approval before it
   publishes) and "Deployment branches and tags" → "Selected branches and tags" with the two tag
   rules `dudko_agent-v*` and `dudko_agent_flutter-v*`.

7. Optional: tag what was published by hand, so the history has it. The workflow sees the version
   on pub.dev and publishes nothing ("Tag a pub.dev release", run by hand on `main`, does the same
   for a version that has no tag):

   ```bash
   git tag dudko_agent-v0.1.0 <the published commit> && git push origin dudko_agent-v0.1.0
   git tag dudko_agent_flutter-v0.1.0 <the published commit> && git push origin dudko_agent_flutter-v0.1.0
   ```

## A release after that

1. A release pull request (its own, as for the npm packages) that, for the package(s) to publish:
   - bumps `version` in `pubspec.yaml`;
   - adds a `## <version>` entry at the top of `CHANGELOG.md`;
   - runs `flutter pub get` in `packages/agent-flutter` and `apps/app-flutter` when the core's
     version changed (their `pubspec.lock` records it) and commits the result;
   - when the Flutter package needs the new core, raises its `dudko_agent: ^…` constraint. Below
     1.0.0 a caret stops at the next MINOR: `^0.1.0` does not accept `0.2.0`, so a core 0.2.0 needs
     a Flutter release that asks for `^0.2.0`.
2. Merge it once CI is green.
3. Nothing by hand: `.github/workflows/tag-pub-release.yml` sees the merged `pubspec.yaml`, tags
   the merge commit (`dudko_agent-v0.2.0`, `dudko_agent_flutter-v0.2.0`) and starts
   `publish-pub.yml` on the tag - the core first; the Flutter package's run starts when the
   core's has finished (it is checked against the core on pub.dev). Each run waits in the
   `pub.dev` environment for its approval, where the owner set reviewers.

   For this, each package's Admin tab on pub.dev needs "Enable publishing from
   `workflow_dispatch` events" ON as well: a tag made by a workflow starts no workflow, so the
   publish is started on the tag by a dispatch. A tag pushed by hand still works
   (`git tag dudko_agent-v0.2.0 <merge commit> && git push origin dudko_agent-v0.2.0`), and so
   does running "Publish to pub.dev" from the Actions tab on a tag (a run that failed for a
   passing reason, or a Flutter tag whose core was not listed yet).

The workflow refuses a tag whose version is not the pubspec's, that has no changelog entry, or
that is not on `main`; runs the package's analyze, format check and tests (the Flutter package also
without the override, against the core on pub.dev - so a Flutter tag pushed before its core is
published fails there, and is run again afterwards); then `pub publish --dry-run` and the publish
in the `pub.dev` environment. A failed run is re-run from the Actions tab: the tag stays.

## How the Flutter package finds the core

`packages/agent-flutter/pubspec.yaml` asks for `dudko_agent: ^<version>` from pub.dev - a published
package may depend only on hosted and SDK packages. `pubspec_overrides.yaml` beside it points at
`../agent-dart`, so everything in the monorepo (nx, CI) runs on the local copy; pub never puts that
file in an archive, and reads it only where the package is the root of the resolution. The Flutter app
(`apps/app-flutter`) has the same override in its own `pubspec.yaml`. `pub publish` mentions the
override as a hint ("Non-dev dependencies are overridden in pubspec_overrides.yaml"): expected.

## What ships

`lib/`, `example/`, `README.md`, `CHANGELOG.md`, `LICENSE`, `pubspec.yaml`, `analysis_options.yaml`.
`.pubignore` keeps out the tests and their fixtures, `tool/` (the Node generators), `bin/` (the
conformance harness), `pubspec.lock`, the nx project and the maintainers' files - none of them can
be used outside the monorepo. `dart pub publish --dry-run` lists the archive.
