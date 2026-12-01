# Security policy

## Supported versions

Security fixes go into the latest published version of each `@dudko.dev/*` package. Upgrade to
it before reporting. The apps at https://agent.dudko.dev are always deployed from `main`.

## Reporting a vulnerability

**Do not open a public issue, pull request or discussion for a vulnerability.**

Report it privately through GitHub:
[Security → Report a vulnerability](https://github.com/dudko-dev/agents/security/advisories/new).

Please include:

- the package (or app / example) and its version, or the commit;
- what an attacker can do, and under which conditions;
- the steps or a minimal proof of concept to reproduce it;
- any fix or mitigation you have in mind.

Never include real API keys, tokens or personal data - yours or anyone else's.

## What to expect

- An acknowledgement within a few days.
- An assessment and, when the report is confirmed, a fix and a patched release; the advisory is
  published after the release, with credit to you unless you prefer otherwise.

## Scope

Of particular interest are the project's security boundaries: the safe fetch / egress policy, the
OAuth 2.1 flows, the encrypted key vault, consent and approval gates, the MCP Apps and code
sandboxes, the learning guards, and the Chrome and VS Code extensions' permissions and guards.

Out of scope: issues in third-party model providers or MCP servers, and anything that needs an
already compromised device or browser profile.
