#!/usr/bin/env python3
"""Filter agent (deterministic, stdlib only): merge candidates into jobs.json.
Rules: real employer/aggregator postings only, dedupe URL+company/title/location,
prune >180d, salary shown only if disclosed, visa=true only with evidence,
newest first. Optional LLM re-rank only if LLM_API_KEY+LLM_BASE_URL+LLM_MODEL set;
default none. Never fabricates jobs/salary/visa."""
import json,os,sys
from datetime import datetime,timezone,timedelta
from pathlib import Path
ROOT=Path(__file__).resolve().parent.parent
def load(p):
    try: return json.loads(Path(p).read_text())
    except Exception: return {"jobs":[]}
def main():
    cand=load(sys.argv[1] if len(sys.argv)>1 else ROOT/"data/candidates.json")
    cur=load(ROOT/"jobs.json")
    if not cur.get("jobs"):
        import glob
        cur={"jobs":[j for fn in sorted(glob.glob(str(ROOT/"data/jobs-part*.json"))) for j in load(fn).get("jobs",[])]}
    cutoff=(datetime.now(timezone.utc)-timedelta(days=180)).date().isoformat()
    pool={}
    for j in cur.get("jobs",[])+cand.get("jobs",[]):
        if not j.get("job_url","").startswith("http") or not j.get("title") or not j.get("company"): continue
        if (j.get("date_posted") or "")<cutoff: continue
        if str(j.get('visa_sponsorship')).lower()=='true' and not j.get("visa_evidence"):
            j["visa_sponsorship"]="not stated"
        if j.get("salary_label") not in (None,"salary not disclosed") and not j.get("salary_text") and not j.get("salary"):
            j["salary_label"]="salary not disclosed"
        pool[j["job_url"]]=j
    jobs=sorted(pool.values(),key=lambda j:j.get("date_posted") or "",reverse=True)
    seen=set(); out=[]
    for j in jobs:
        k=(j["company"].lower(),j["title"].lower(),(j.get("location") or "").lower())
        if k in seen: continue
        seen.add(k); out.append(j)
    meta=dict(cur.get("meta",{})); meta.update(count=len(out),
        updated_at=datetime.now(timezone.utc).isoformat(timespec="seconds"),
        scope_label="EU+US employer-direct + aggregator tech/QA jobs; salary only if disclosed; visa only if explicitly stated.")
    (ROOT/"jobs.json").write_text(json.dumps({"meta":meta,"jobs":out},indent=1))
    print(f"filter_agent: {len(cur.get('jobs',[]))} existing + {len(cand.get('jobs',[]))} candidates -> {len(out)} jobs")
if __name__=="__main__": main()
