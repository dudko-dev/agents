#!/usr/bin/env python3
"""Every crate in Cargo.lock's graph must carry a licence this project may ship.

Allowed: MIT, BSD, Apache-2.0, ISC, Unicode, Zlib and the like; MPL-2.0 only as an unmodified
dependency. Refused: GPL, LGPL, AGPL, PolyForm, anything non-commercial, and a crate that names no
licence. An `A OR B` expression passes when one side is allowed; `A AND B` needs both
(tools/test_check_licenses.py).

    python3 tools/check_licenses.py            # check, print a summary, exit 1 on a refusal
"""
import json
import re
import subprocess
import sys
from collections import Counter

ALLOWED = {
    "MIT",
    "MIT-0",
    "Apache-2.0",
    "Apache-2.0 WITH LLVM-exception",
    "BSD-2-Clause",
    "BSD-3-Clause",
    "0BSD",
    "ISC",
    "Zlib",
    "Unicode-3.0",
    "Unicode-DFS-2016",
    "Unlicense",
    "CC0-1.0",
    "BSL-1.0",
    "CDLA-Permissive-2.0",
    "MPL-2.0",
}


def allowed(expr: str) -> bool:
    """An SPDX expression, read as SPDX reads it: WITH, then AND, then OR, parentheses before all.
    An old "A/B" is an OR. What cannot be read is not allowed."""
    tokens = re.findall(r"[()/]|[^\s()/]+", expr)
    at = 0

    def peek() -> str:
        return tokens[at] if at < len(tokens) else ""

    def take() -> str:
        nonlocal at
        at += 1
        return tokens[at - 1] if at <= len(tokens) else ""

    def either() -> bool:
        ok = both()
        while peek() in ("OR", "/"):
            take()
            # (Both sides are read, whatever the first one said.)
            ok = both() or ok
        return ok

    def both() -> bool:
        ok = one()
        while peek() == "AND":
            take()
            ok = one() and ok
        return ok

    def one() -> bool:
        token = take()
        if token == "(":
            ok = either()
            if take() != ")":
                raise ValueError("a parenthesis is not closed")
            return ok
        if not token or token in ("OR", "AND", "WITH", ")", "/"):
            raise ValueError("a licence is missing")
        if peek() == "WITH":
            take()
            token = f"{token} WITH {take()}"
        return token in ALLOWED

    try:
        ok = either()
    except ValueError:
        return False
    return ok and at == len(tokens)


def main() -> int:
    meta = json.loads(
        subprocess.run(
            ["cargo", "metadata", "--format-version", "1", "--locked"],
            check=True,
            capture_output=True,
            text=True,
        ).stdout
    )
    own = set(meta["workspace_members"])
    counts: Counter[str] = Counter()
    refused = []
    for p in meta["packages"]:
        if p["id"] in own:
            continue
        lic = p.get("license") or ""
        counts[lic or "(none)"] += 1
        if not lic or not allowed(lic):
            refused.append(f"{p['name']} {p['version']}: {lic or 'no licence named'}")
    for lic, n in sorted(counts.items(), key=lambda kv: (-kv[1], kv[0])):
        print(f"{n:4d}  {lic}")
    print(f"{sum(counts.values())} crates")
    if refused:
        print("\nNOT ALLOWED:", file=sys.stderr)
        for r in refused:
            print(f"  {r}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
