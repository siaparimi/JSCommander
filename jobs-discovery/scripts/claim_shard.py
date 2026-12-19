#!/usr/bin/env python3
"""Claim a crawl shard for parallel workers. Usage: claim_shard.py <worker> <shard> <n_shards>
Writes data/claims/<date>-shard<shard>.json; exit 2 if already claimed today by another."""
import json,sys
from datetime import datetime,timezone
from pathlib import Path
worker,shard,n=sys.argv[1],int(sys.argv[2]),int(sys.argv[3])
d=Path(__file__).resolve().parent.parent/"data/claims"; d.mkdir(parents=True,exist_ok=True)
f=d/f"{datetime.now(timezone.utc).date()}-shard{shard}of{n}.json"
if f.exists():
    c=json.loads(f.read_text())
    if c["worker"]!=worker: print(f"shard claimed by {c['worker']}"); sys.exit(2)
f.write_text(json.dumps({"worker":worker,"shard":shard,"n_shards":n,
  "claimed_at":datetime.now(timezone.utc).isoformat()}))
print(f"claimed shard {shard}/{n} for {worker}")
