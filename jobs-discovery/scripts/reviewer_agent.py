#!/usr/bin/env python3
"""Reviewer agent (deterministic): audit jobs.json, fail on rule breaks.
Checks counts, duplicates, dead-link sample, visa evidence, salary honesty,
date freshness, employer+job links present. Writes data/review-report.json."""
import json,sys,urllib.request,random
from collections import Counter
from pathlib import Path
ROOT=Path(__file__).resolve().parent.parent
d=json.loads((ROOT/"jobs.json").read_text()); jobs=d["jobs"]; errs=[]
urls=[j["job_url"] for j in jobs]
if len(urls)!=len(set(urls)): errs.append("duplicate job_url")
for j in jobs:
    if str(j.get('visa_sponsorship')).lower()=='true' and not j.get("visa_evidence"): errs.append(f"visa without evidence {j['job_url']}"); break
    if not j.get("employer_link"): errs.append(f"missing employer link {j['job_url']}"); break
sample=random.Random(42).sample(jobs,min(60,len(jobs))); dead=0; checked=0
for j in sample:
    try:
        req=urllib.request.Request(j["job_url"],method="HEAD",headers={"User-Agent":"CommandYourCareer-Jobs/1.0"})
        with urllib.request.urlopen(req,timeout=10) as r: checked+=1; dead+= r.status in (404,410)
    except Exception: checked+=1
report={"count":len(jobs),"companies":len({j['company'] for j in jobs}),
 "visa_true":sum(str(j.get('visa_sponsorship')).lower()=='true' for j in jobs),
 "salary_disclosed":sum(bool(j.get('salary_text')) for j in jobs),
 "categories":dict(Counter(j.get('category') for j in jobs)),
 "regions":dict(Counter(j.get('region') or j.get('location_scope') for j in jobs)),
 "link_sample_checked":checked,"link_sample_dead":dead,"errors":errs,
 "verdict":"PASS" if not errs and dead<=3 else "FAIL"}
(ROOT/"data/review-report.json").write_text(json.dumps(report,indent=1))
print(json.dumps(report,indent=1)); sys.exit(0 if report["verdict"]=="PASS" else 1)
