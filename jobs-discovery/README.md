# CommandYourCareer Jobs — independent hourly jobs discovery

Runs anywhere with Python 3.11+ stdlib. No agent/LLM/proprietary API required.

## Run once
    python3 scripts/pipeline.py

## Hourly options (pick any)
- GitHub Actions: `.github/workflows/hourly-jobs.yml` (cron `17 * * * *`),
  commits `jobs.json` back; optional Vercel deploy if `VERCEL_TOKEN`,
  `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` secrets are set.
- Docker: `docker build -t cyc-jobs . && docker run --rm -v $PWD:/app cyc-jobs`
- cron: `17 * * * * cd /path/to/repo && python3 scripts/pipeline.py >> pipeline.log 2>&1`

## Data
`data/companies.csv` employer registry (12k+ ATS boards), `jobs.json` published
jobs, `data/crawl-state.json` once/day/site state, `data/review-report.json`.

## Optional LLM
Set `LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL` (any OpenAI-compatible provider)
for future re-ranking; unset = fully deterministic. See AGENT.md.
