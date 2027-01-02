#!/usr/bin/env python3
"""What `check_licenses.py` lets through. Run by `rust:licenses` before the check itself."""
import sys
import unittest

sys.dont_write_bytecode = True  # (no __pycache__ beside the sources)

from check_licenses import allowed  # noqa: E402


class Allowed(unittest.TestCase):
    def test_what_may_ship(self):
        for expr in [
            "MIT",
            "MIT OR Apache-2.0",
            "MIT/Apache-2.0",
            "GPL-3.0 OR MIT",
            "MIT AND BSD-3-Clause",
            "(MIT OR Apache-2.0) AND Unicode-3.0",
            "Apache-2.0 WITH LLVM-exception OR GPL-2.0",
            "MIT OR GPL-3.0 AND LGPL-3.0",
            "((MIT))",
        ]:
            self.assertTrue(allowed(expr), expr)

    def test_what_may_not(self):
        for expr in [
            "GPL-3.0",
            "(MIT OR Apache-2.0) AND GPL-3.0",
            "GPL-3.0 AND (MIT OR Apache-2.0)",
            "MIT AND (GPL-3.0 OR LGPL-3.0)",
            "MIT AND GPL-3.0",
            "GPL-2.0 WITH Classpath-exception-2.0",
            "PolyForm-Noncommercial-1.0.0",
            # Not readable: not allowed.
            "",
            "MIT OR",
            "(MIT",
            "MIT)",
            "MIT Apache-2.0",
            "AND MIT",
            "MIT WITH",
        ]:
            self.assertFalse(allowed(expr), expr)


if __name__ == "__main__":
    unittest.main()
