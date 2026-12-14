#!/usr/bin/env python3
"""Every crate in Cargo.lock's graph must carry a licence this project may ship.

Allowed: MIT, BSD, Apache-2.0, ISC, Unicode, Zlib and the like; MPL-2.0 only as an unmodified
dependency. Refused: GPL, LGPL, AGPL, PolyForm, anything non-commercial, and a crate that names no
licence. An `A OR B` expression passes when one side is allowed; `A AND B` needs both.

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
    expr = expr.replace("/", " OR ")
    expr = re.sub(r"[()]", " ", expr)
    for alt in re.split(r"\s+OR\s+", expr):
        parts = [p.strip() for p in re.split(r"\s+AND\s+", alt) if p.strip()]
        if parts and all(p in ALLOWED for p in parts):
            return True
    return False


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
