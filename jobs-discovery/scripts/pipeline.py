#!/usr/bin/env python3
"""Hourly pipeline: discover (shard, once/day/site) -> filter -> reviewer -> build site.
Stdlib only. Env: JOBS_TARGET, JOBS_MAX_BOARDS. Exit non-zero on reviewer FAIL."""
import subprocess,sys
from pathlib import Path
S=Path(__file__).resolve().parent
def run(*a): print("+",*a); subprocess.run([sys.executable,*a],check=True)
run(str(S/"discover.py"),"--out",str(S.parent/"data/candidates.json"))
run(str(S/"filter_agent.py"),str(S.parent/"data/candidates.json"))
run(str(S/"reviewer_agent.py"))
print("pipeline OK")
