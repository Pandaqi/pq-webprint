"""Check that the generic core does not depend on one particular book series."""

from __future__ import annotations

import os
import re
import subprocess
import sys
import unittest
from pathlib import Path

CORE = Path(__file__).resolve().parents[1] / "bookpipe"
FORBIDDEN = (
    r"saga of life",
    r"de levenssaga",
    r"levenssaga",
    r"tiamo",
    r"pastoor",
    r"rode panda",
    r"wayward",
    r"\bsaga\b",
)


class CoreIndependenceTests(unittest.TestCase):
    def test_core_source_has_no_series_names(self):
        offenders = []
        for path in sorted(CORE.rglob("*")):
            if path.suffix.lower() not in (".py", ".json", ".md", ".html", ".css", ".txt"):
                continue
            text = path.read_text(encoding="utf-8", errors="replace").lower()
            for pattern in FORBIDDEN:
                if re.search(pattern, text):
                    offenders.append(f"{path.relative_to(CORE)}: {pattern}")
        self.assertEqual(offenders, [], "core mentions a book-series name: " + "; ".join(offenders))

    def test_importing_core_does_not_load_saga_plugins(self):
        env = dict(os.environ)
        package_root = str(Path(__file__).resolve().parents[1])
        existing = env.get("PYTHONPATH", "")
        env["PYTHONPATH"] = package_root + (os.pathsep + existing if existing else "")
        command = (
            "import sys; import bookpipe, bookpipe.cli, bookpipe.stores.fill, bookpipe.stores.kdp, "
            "bookpipe.stores.d2d; "
            "bad = [name for name in sys.modules if name == 'pipelines' or name.startswith('pipelines.')]; "
            "assert not bad, bad"
        )
        result = subprocess.run([sys.executable, "-c", command], env=env, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)


if __name__ == "__main__":
    unittest.main()
