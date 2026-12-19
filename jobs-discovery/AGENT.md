# AGENT.md — CommandYourCareer Jobs (mandatory read for every agent/human/tool)

Vendor-neutral. This service must run independent of Muse, any agent, LLM or
proprietary tool. Plain Python 3 stdlib, data as JSON/CSV in git.

## Goal
Host ALL qualifying real jobs (EU + US), discovered hourly, growing far beyond
the initial 1,111. Free listings; Premium is a product layer, never a data gate
on correctness.

## Pipeline (hourly)
1. `scripts/discover.py` — crawl employer ATS boards from `data/companies.csv`
   (Greenhouse/Lever/Ashby/Workable/SmartRecruiters/Recruitee/Personio/
   Teamtailor/BambooHR/Breezy/Rippling/Pinpoint + Arbeitnow/Remotive aggregators).
   Shard: each board at most ONCE PER DAY (`data/crawl-state.json`), hourly
   rotation, provider 429 = stop that provider for the run. Publish every
   qualifying employer/aggregator job; NO LinkedIn cross-check/exclusion.
2. `scripts/filter_agent.py` — deterministic merge/dedupe/prune. Salary shown
   only if disclosed (never estimated); visa=true only with explicit evidence
   snippet, else "not stated"; newest first; direct job + employer links.
3. `scripts/reviewer_agent.py` — deterministic audit; FAIL blocks publish.
4. Publish `jobs.json` + site; deploy changed-files only; stop on HTTP 429.

## Rules (non-negotiable)
- Real jobs only. Never fabricate jobs, salary, visa, dates, employers.
- QA/AI-QA first, then engineering/data/platform/security/IT. No internships.
- Disclosed salary floor ~EUR80k EU / ~$100k US; undisclosed = senior+ only,
  labelled "salary not disclosed".
- Respect robots/rate limits; polite UA; public ATS APIs only; no credentials,
  no applications, no scraping behind login, no LinkedIn/Indeed scraping.
- LLM is OPTIONAL and pluggable (`LLM_API_KEY`/`LLM_BASE_URL`/`LLM_MODEL`,
  any provider) for re-ranking only; deterministic filter/reviewer is default
  and sufficient. No proprietary API is required to run this service.
- Any agent/tool/human changing this repo must read this file first and keep
  `jobs.json` schema `{meta, jobs[]}` stable.

## Parallel workers + shard claiming
Multiple independent workers (scripts, cron hosts, GitHub Actions matrix, or
optional LLM agents — Muse/ChatGPT/any) may run in parallel. Each worker
claims a shard before crawling: shard = hash(ats:slug) mod N, or a claim file
`data/claims/<date>-<shard>.json` / GitHub issue labelled `shard:<n>`; never
crawl a board another worker claimed today. Workers write
`data/candidates-<worker>.json`; filter_agent merges/dedupes all, reviewer
audits the merged result. Source adapters are independent modules; adding an
aggregator/employer-site adapter must not break ATS adapters.

## Posted date rule
`date_posted` is the SOURCE posting date only (record `date_field`), never
discovered/found/scraped date. Sort/filter by source date; UI label
"Posted <date>"; unknown date = null, labelled "Posted date not stated",
excluded from date filters, sorted last.

## Security
Escape all job data in HTML (no innerHTML with unescaped fields), CSP +
security headers, no open redirects (allowlist employer/ATS hosts for apply
links), no secrets in repo, rate-limit any API, dependency-free stdlib core.
