# Publishing to pub.dev

For the maintainers of the nine Dart packages of this repository: `dudko_agent` (this package), the
four on it, the plugin `dudko_agent_flutter_tts` (on nothing here), and the storage packages: `dudko_agent_store` (the ports, pure Dart, which depends on
none of them), `dudko_agent_store_sqlite` (the SQLite backend, on the ports) and
`dudko_agent_store_indexeddb` (the IndexedDB backend for the web, on the ports). This file ships in
no archive on pub.dev (`.pubignore`).

The packages belong to the verified publisher `dudko.dev`. A release is published by
`.github/workflows/publish-pub.yml`, started ONLY by a tag:

| Package                         | Directory                          | Tag                                       |
| ------------------------------- | ---------------------------------- | ----------------------------------------- |
| `dudko_agent`                   | `packages/agent-dart`              | `dudko_agent-v<version>`                   |
| `dudko_agent_flutter`           | `packages/agent-flutter`           | `dudko_agent_flutter-v<version>`           |
| `dudko_agent_quickjs`           | `packages/agent-dart-quickjs`      | `dudko_agent_quickjs-v<version>`           |
| `dudko_agent_sqlite`            | `packages/agent-dart-sqlite`       | `dudko_agent_sqlite-v<version>`            |
| `dudko_agent_flutter_llamadart` | `packages/agent-flutter-llamadart` | `dudko_agent_flutter_llamadart-v<version>` |
| `dudko_agent_flutter_tts`       | `packages/agent-flutter-tts`       | `dudko_agent_flutter_tts-v<version>`       |
| `dudko_agent_store`             | `packages/agent-store-dart`        | `dudko_agent_store-v<version>`             |
| `dudko_agent_store_sqlite`      | `packages/agent-store-sqlite-dart` | `dudko_agent_store_sqlite-v<version>`      |
| `dudko_agent_store_indexeddb`   | `packages/agent-store-indexeddb-dart` | `dudko_agent_store_indexeddb-v<version>` |

The four on the core depend on `dudko_agent` from pub.dev, so the core is always published before
them. `dudko_agent_store` depends on nothing of this repository (only `crypto` from pub.dev): it
goes by its own tag at any time, and **before** `dudko_agent_store_sqlite` and
`dudko_agent_store_indexeddb` (which depend on it) and `dudko_agent_flutter` (which depends on it, and on `dudko_agent_store_sqlite` in its tests). A
release that publishes several of them goes in the order of what depends on what: the core and the
ports, then the two backends and the packages on the core, the Flutter package last - the
workflows start each one when the packages it depends on are listed on pub.dev.

Nothing else publishes them: not a push to `main`, not CI, not `release.yml` (npm only). No token
is stored anywhere - pub.dev takes the workflow's GitHub OIDC token.

## Once: the first version, by hand

pub.dev enables automated publishing only for a package that already exists, so the first
version of each package is published from a maintainer's machine. The Dart core first: the other
four depend on it from pub.dev. `dudko_agent` and `dudko_agent_flutter` are on pub.dev already
(steps 1-5); `dudko_agent_quickjs`, `dudko_agent_sqlite`, `dudko_agent_flutter_llamadart`,
`dudko_agent_store`, `dudko_agent_store_sqlite` and `dudko_agent_store_indexeddb` are not yet -
their first versions are steps 6 and 7. **The storage packages go in order: `dudko_agent_store`
first (step 7), then the backends (steps 7b and 7c), and only then the next release of
`dudko_agent_flutter`** (it depends on the ports and on the SQLite one).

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

6. QuickJS, SQLite and llamadart (`0.1.0` each), once `dudko_agent` is on pub.dev, from the
   repository root of a clean, up-to-date checkout of `main`. Each depends on the hosted
   `dudko_agent` (`^0.2.0`); the monorepo's `pubspec_overrides.yaml` beside it is never in the
   archive. Before the upload, each is checked WITHOUT the override, against the core on pub.dev -
   what its users get. Dart 3.10 or newer (the build hooks); QuickJS and SQLite are compiled by the
   machine's C compiler in `dart test`, llamadart's hook downloads its native libraries.

   ```bash
   # Each, one at a time (stop at the first failure):
   cd packages/agent-dart-quickjs      # then agent-dart-sqlite, then agent-flutter-llamadart
   # Against the core on pub.dev, without the monorepo's override:
   mv pubspec_overrides.yaml /tmp/ && dart pub get && dart analyze --fatal-infos
   mv /tmp/pubspec_overrides.yaml . && git checkout pubspec.lock && dart pub get
   dart test --concurrency=1    # llamadart: dart test test/download_test.dart test/runtime_test.dart
   dart pub publish --dry-run   # 0 warnings; one hint, about pubspec_overrides.yaml (below)
   cd ../..

   (cd packages/agent-dart-quickjs && dart pub publish)
   (cd packages/agent-dart-sqlite && dart pub publish)
   (cd packages/agent-flutter-llamadart && dart pub publish)
   ```

   Each `dart pub publish` lists the archive and asks to confirm (`y`); the first one signs in
   with a Google account in the browser. Then, for each of the three, the same as steps 2 and 3:

   | Admin tab                                                     | Tag pattern                                  |
   | ------------------------------------------------------------- | -------------------------------------------- |
   | https://pub.dev/packages/dudko_agent_quickjs/admin            | `dudko_agent_quickjs-v{{version}}`           |
   | https://pub.dev/packages/dudko_agent_sqlite/admin             | `dudko_agent_sqlite-v{{version}}`            |
   | https://pub.dev/packages/dudko_agent_flutter_llamadart/admin  | `dudko_agent_flutter_llamadart-v{{version}}` |

   - "Transfer to publisher" → `dudko.dev`;
   - "Automated publishing" → "Enable publishing from GitHub Actions", Repository
     `dudko-dev/agents`, the tag pattern above, "Enable publishing from `push` events" and
     "Enable publishing from `workflow_dispatch` events" ON, "Require GitHub Actions environment"
     `pub.dev`.

7. The storage ports (`dudko_agent_store` `0.1.0`), from the repository root of a clean,
   up-to-date checkout of `main`. Pure Dart, no native code; it needs no core. Its tests need the
   contract (`packages/agent-protocol/storage`) in the checkout, and its generated schema is
   checked against it.

   ```bash
   pnpm install --frozen-lockfile
   cd packages/agent-store-dart
   dart pub get
   dart analyze --fatal-infos
   dart run tool/generate_schema.dart --check
   dart test --concurrency=1
   dart pub publish --dry-run   # 0 warnings
   dart pub publish
   ```

   Then the same as steps 2 and 3 at https://pub.dev/packages/dudko_agent_store/admin, tag
   pattern `dudko_agent_store-v{{version}}`.

   7b. The SQLite backend (`dudko_agent_store_sqlite` `0.1.0`), AFTER 7 (it asks for
   `dudko_agent_store` from pub.dev). Dart 3.10 or newer (`sqlite3`'s build hook). Its tests need
   the contract's runner: `pnpm install` first.

   ```bash
   pnpm install --frozen-lockfile
   cd packages/agent-store-sqlite-dart
   # Against the ports on pub.dev, without the monorepo's override - what its users get:
   mv pubspec_overrides.yaml /tmp/ && dart pub get && dart analyze --fatal-infos
   mv /tmp/pubspec_overrides.yaml . && git checkout pubspec.lock && dart pub get
   dart test --concurrency=1    # the SQLite amalgamation is compiled by the hook
   dart pub publish --dry-run   # 0 warnings; one hint, about pubspec_overrides.yaml (below)
   dart pub publish
   ```

   Then the same as steps 2 and 3 at https://pub.dev/packages/dudko_agent_store_sqlite/admin, tag
   pattern `dudko_agent_store_sqlite-v{{version}}`.

   7c. The IndexedDB backend (`dudko_agent_store_indexeddb` `0.1.0`), AFTER 7 (it asks for
   `dudko_agent_store` from pub.dev). Its tests run a browser: `pnpm install` first, and a Chromium
   for Playwright and a Chrome for `dart test` (`pnpm --filter @dudko.dev/agent-web-react exec
   playwright install chromium`).

   ```bash
   pnpm install --frozen-lockfile
   cd packages/agent-store-indexeddb-dart
   # Against the ports on pub.dev, without the monorepo's override - what its users get:
   mv pubspec_overrides.yaml /tmp/ && dart pub get && dart analyze --fatal-infos
   mv /tmp/pubspec_overrides.yaml . && git checkout pubspec.lock && dart pub get
   dart test --concurrency=1    # the VM tests drive Chromium; the browser tests run in Chrome
   dart pub publish --dry-run   # 0 warnings; one hint, about pubspec_overrides.yaml (below)
   dart pub publish
   ```

   Then the same as steps 2 and 3 at https://pub.dev/packages/dudko_agent_store_indexeddb/admin,
   tag pattern `dudko_agent_store_indexeddb-v{{version}}`.

   7d. The plugin (`dudko_agent_flutter_tts` `0.1.0`), at any time: it depends on nothing of this
   repository.

   ```bash
   cd packages/agent-flutter-tts
   flutter pub get
   flutter analyze --fatal-infos
   flutter test
   flutter pub publish --dry-run   # 0 warnings
   flutter pub publish
   ```

   Then the same as steps 2 and 3 at https://pub.dev/packages/dudko_agent_flutter_tts/admin, tag
   pattern `dudko_agent_flutter_tts-v{{version}}`.

8. On GitHub, the repository's Settings → Environments → "New environment", named exactly
   `pub.dev` (it exists already for the first two packages). Recommended there: "Required
   reviewers" (a run then waits for an approval before it publishes) and "Deployment branches and
   tags" → "Selected branches and tags" with a tag rule per package: `dudko_agent-v*`,
   `dudko_agent_flutter-v*`, `dudko_agent_quickjs-v*`, `dudko_agent_sqlite-v*`,
   `dudko_agent_flutter_llamadart-v*`, `dudko_agent_flutter_tts-v*`, `dudko_agent_store-v*`, `dudko_agent_store_sqlite-v*`,
   `dudko_agent_store_indexeddb-v*`. Add the missing ones to the existing environment.

9. Tag what was published by hand, so the history has it: Actions → "Tag a pub.dev release" →
   "Run workflow" on `main`. It tags every version that has a changelog entry and no tag yet on
   the current `main` commit; publish-pub.yml sees the version on pub.dev and publishes nothing.
   Until a package exists on pub.dev that workflow does not tag it (a merge to `main` before the
   first upload does nothing for it), and publish-pub.yml refuses it with a message pointing
   here. By hand instead:

   ```bash
   git tag dudko_agent_quickjs-v0.1.0 <the published commit> && git push origin dudko_agent_quickjs-v0.1.0
   git tag dudko_agent_sqlite-v0.1.0 <the published commit> && git push origin dudko_agent_sqlite-v0.1.0
   git tag dudko_agent_flutter_llamadart-v0.1.0 <the published commit> && git push origin dudko_agent_flutter_llamadart-v0.1.0
   git tag dudko_agent_store-v0.1.0 <the published commit> && git push origin dudko_agent_store-v0.1.0
   git tag dudko_agent_store_sqlite-v0.1.0 <the published commit> && git push origin dudko_agent_store_sqlite-v0.1.0
   git tag dudko_agent_store_indexeddb-v0.1.0 <the published commit> && git push origin dudko_agent_store_indexeddb-v0.1.0
   ```

## A release after that

1. A release pull request (its own, as for the npm packages) that, for the package(s) to publish:
   - bumps `version` in `pubspec.yaml`;
   - adds a `## <version>` entry at the top of `CHANGELOG.md`;
   - runs `flutter pub get` in `packages/agent-flutter` and `apps/app-flutter`, and `dart pub get`
     in the three other packages, when the core's version changed (their `pubspec.lock` records
     it) and commits the result;
   - when a package on the core needs the new core, raises its `dudko_agent: ^…` constraint. Below
     1.0.0 a caret stops at the next MINOR: `^0.1.0` does not accept `0.2.0`, so a core 0.2.0 needs
     a release of each package on it that asks for `^0.2.0`.
2. Merge it once CI is green.
3. Nothing by hand: `.github/workflows/tag-pub-release.yml` sees the merged `pubspec.yaml`, tags
   the merge commit (`dudko_agent-v0.2.0`, `dudko_agent_flutter-v0.2.0`, ...) and starts
   `publish-pub.yml` on the tag - the core first; the runs of the packages on it start when the
   core's has finished (each is checked against the core on pub.dev). Each run waits in the
   `pub.dev` environment for its approval, where the owner set reviewers.

   For this, each package's Admin tab on pub.dev needs "Enable publishing from
   `workflow_dispatch` events" ON as well: a tag made by a workflow starts no workflow, so the
   publish is started on the tag by a dispatch. A tag pushed by hand still works
   (`git tag dudko_agent-v0.2.0 <merge commit> && git push origin dudko_agent-v0.2.0`), and so
   does running "Publish to pub.dev" from the Actions tab on a tag (a run that failed for a
   passing reason, or a Flutter tag whose core was not listed yet).

The workflow refuses a tag whose version is not the pubspec's, that has no changelog entry, or
that is not on `main`, or whose package is not on pub.dev yet; runs the package's analyze, format
check and tests (every package on the core also without the override, against the core on pub.dev -
so such a tag pushed before its core is published fails there, and is run again afterwards; the storage package needs no core and is checked as it is); then `pub publish --dry-run` and the publish
in the `pub.dev` environment. A failed run is re-run from the Actions tab: the tag stays.

## How the packages on the core find it

`packages/agent-flutter/pubspec.yaml` (and the pubspecs of `agent-dart-quickjs`,
`agent-dart-sqlite`, `agent-flutter-llamadart`) asks for `dudko_agent: ^<version>` from pub.dev - a
published package may depend only on hosted and SDK packages. `pubspec_overrides.yaml` beside each
points at `../agent-dart`, so everything in the monorepo (nx, CI) runs on the local copy; pub never puts that
file in an archive, and reads it only where the package is the root of the resolution. The Flutter app
(`apps/app-flutter`) has the same override in its own `pubspec.yaml`. `pub publish` mentions the
override as a hint ("Non-dev dependencies are overridden in pubspec_overrides.yaml"): expected.

## What ships

### `dudko_agent`

`lib/`, `example/`, `README.md`, `CHANGELOG.md`, `LICENSE`, `pubspec.yaml`, `analysis_options.yaml`.
`.pubignore` keeps out the tests and their fixtures, `tool/` (the Node generators), `bin/` (the
conformance harness), `pubspec.lock`, the nx project and the maintainers' files - none of them can
be used outside the monorepo. `dart pub publish --dry-run` lists the archive.

### The others

Each one's `.pubignore` keeps out `test/`, `pubspec.lock`, `project.json`, `CLAUDE.md` and the build
output; `pub publish --dry-run` lists the rest. Native code:

- `dudko_agent_quickjs`: ships `hook/build.dart`, `src/dudko_quickjs.c` and the QuickJS sources
  (`third_party/quickjs-ng`, quickjs-ng v0.18.0, MIT, unmodified, its `LICENSE` and `VERSION.md`)
  and a `NOTICE`. The build hook compiles them with the app's C compiler (`native_toolchain_c`); no
  binary in the archive, nothing downloaded.
- `dudko_agent_sqlite`: ships `hook/build.dart`, `src/dudko_sqlite.c` and the SQLite amalgamation
  (`third_party/sqlite`, 3.55.0, public domain, unmodified - `VERSION.md` has its SHA-256s) and a
  `NOTICE`. Compiled the same way; no binary, nothing downloaded. About 2 MB compressed.
- `dudko_agent_store`: pure Dart, no native code and no archive of anything: the ports, the key
  rule, the merge of a chat and the check of a call's arguments (`crypto` is its only dependency).
  `.pubignore` keeps out `test/` and `tool/` (they read the contract).
- `dudko_agent_store_sqlite`: no native code of its own and no archive of SQLite either:
  `sqlite3` (MIT), a dependency, brings the library - its build hook downloads the binary its
  maintainers publish, or compiles SQLite when an app's `pubspec.yaml` says
  `hooks.user_defines.sqlite3: {source: source, path: ...}` (the package's README, "The SQLite
  library"). The `hooks:` section of this package's own `pubspec.yaml` points at the monorepo's
  amalgamation and is read only when the package is the root of the build (its tests, the
  native check in CI); an app that depends on it ignores it. `.pubignore` also keeps out `bin/`
  (the contract's harness) and `tool/`.
- `dudko_agent_store_indexeddb`: pure Dart on `package:web` (the Dart team's bindings, BSD-3-Clause)
  and `crypto`; no native code, no archive of anything, nothing downloaded. It is for the web only
  (`platforms: web:`). `.pubignore` keeps out `test/`, `web/` and `tool/` (they read the contract
  and drive a browser).
- `dudko_agent_flutter_tts`: Kotlin, Swift and C++ on the platform's own speech APIs; nothing
  third-party, no binary, nothing downloaded.
- `dudko_agent_flutter_llamadart`: no native code of its own. `llamadart` (MIT) is a dependency;
  ITS build hook downloads prebuilt llama.cpp (MIT) libraries from the GitHub releases of
  `leehack/llamadart-native`, each archive checked against a SHA-256 pinned in llamadart's
  source, when an app is built. Its README says so first.

