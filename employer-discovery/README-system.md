# Employer ATS Crawl System — prototype (2026-12-16)

Purpose: discover QA / Test / SDET / Quality / AI-evaluation roles directly from
employers' own public ATS boards, instead of relying only on job boards and
LinkedIn. This is a **discovery** layer only: no browser, no forms, no
applications, no credentials. Applying stays with the existing copilot flow.

Files in this folder:

| File | What |
|---|---|
| `crawl_ats.py` | The crawler. Python 3 standard library only, no installs. |
| `seed-companies.csv` | 8 verified seed boards, one+ per ATS, used for the test run. |
| `slice-*.csv` / `companies.csv` | Production registry. As of 2026-12-16: `slice-A-nl-benelux.csv` (185 rows) + `slice-C-usa-startups.csv` (190 rows) = 375 rows, of which **112 have a resolved ATS+slug and are crawlable today** (51 Ashby, 31 Greenhouse, 18 Lever, 6 Recruitee, 5 Workable, 1 Personio); 263 rows are skipped with a summary count until their ATS/slug is resolved. If no registry files exist, the script falls back to the built-in seed and says so. |
| `queue.csv` | Output: relevant, deduped roles for the apply handoff. |
| `crawl-log.json` | Per-board status + totals for the last run. |

Run it:

```bash
cd ~/workspace/goals/100k-ai-qa-jobs-in-the-netherlands/hidden_files/employer-discovery-2026-12-16
python3 crawl_ats.py                    # slice-*.csv + companies.csv if present, else seed
python3 crawl_ats.py --seed             # built-in verified seed boards
python3 crawl_ats.py --registry seed-companies.csv --delay 1.0
python3 crawl_ats.py --self-test        # offline filter/salary/dedupe checks
# flags: --out PATH --seen PATH --limit-companies N --keep-below-floor --keep-seen
```

## Public ATS endpoints used

All unauthenticated GETs — the same feeds that power each company's careers
page. Verified live 2026-12-16 (test run below). Official docs: Greenhouse
Job Board API (docs.greenhouse.io/job-board.html), Ashby Job Postings API
(developers.ashbyhq.com/docs/public-job-posting-api); Lever/Workable/
SmartRecruiters/Recruitee/Personio endpoints cross-checked against multiple
Dec-2026 public-feed references and then confirmed by the live test run.

| ATS | Endpoint | Slug comes from | Quirks that matter |
|---|---|---|---|
| Greenhouse | `GET boards-api.greenhouse.io/v1/boards/{token}/jobs?pay_transparency=true` | `job-boards.greenhouse.io/{token}` | No pagination. `content=true` adds full HTML descriptions (large; not used — JD is fetched at apply time). `pay_input_ranges` present but often empty. Unknown token → 404. |
| Lever | `GET api.lever.co/v0/postings/{site}?mode=json` | `jobs.lever.co/{site}` | EU-hosted tenants live on `api.eu.lever.co` and 404 on the global host — script retries EU once on 404 (`ats=lever-eu` forces EU). `salaryRange{min,max,currency,interval}` when disclosed. Dates are epoch ms. |
| Ashby | `GET api.ashbyhq.com/posting-api/job-board/{name}?includeCompensation=true` | `jobs.ashbyhq.com/{name}` | Richest data: `isRemote`, `workplaceType`, structured `compensation` tiers. Script reads only `compensationType=Salary` components, never equity/bonus. Needs a User-Agent header or it can 403. Unlisted jobs (`isListed=false`) skipped. |
| Workable | `GET apply.workable.com/api/v1/widget/accounts/{sub}?details=true` | `apply.workable.com/{sub}` | Widget feed; salary rarely structured → usually `undisclosed`. |
| SmartRecruiters | `GET api.smartrecruiters.com/v1/companies/{id}/postings?limit=100&offset=N` | `jobs.smartrecruiters.com/{Id}` | **Slug is case-sensitive** (`Avaloq1`, `Canva`). Paginated, 100/page. List has no description/salary (detail is one extra call per posting — deliberately not fetched for all jobs). Unknown company returns **200 with 0 results**, indistinguishable from "no openings" — treat persistent 0 as suspect slug. |
| Recruitee | `GET {company}.recruitee.com/api/offers/` | `{company}.recruitee.com` | `salary{min,max,period,currency}` often null. Note: Recruitee has announced unauthenticated careers-API calls will need an `X-Careers-Sites-Token` after 10 Feb 2027 — re-check before then. |
| Personio | `GET {company}.jobs.personio.de/xml?language=en` | `{company}.jobs.personio.de` | XML, not JSON. `.com` fallback tried on failure. XML feed must be enabled by the employer; disabled → 404/empty. No structured salary/country, office name only. |

Not covered (no public feed): Workday, iCIMS, Taleo, SAP SuccessFactors,
custom portals. Those employers stay on the browser/search discovery path.

## Registry format — adding companies

One row per employer board. Minimum columns: `company,ats,slug`. A
`careers_url` alone also works — the script derives ATS + slug from the URL
patterns in the table above. Extra columns (`region`, `notes`, …) are ignored
but useful for humans. Column aliases accepted: `name/employer`,
`ats_type/platform` (values like `Ashby (via jobs.mollie.com)` are normalised),
`ats_slug/board_token/board/site/company_identifier/subdomain`,
`url/board_url`. Duplicate `(ats, slug)` rows across files are collapsed.

```csv
company,ats,slug,careers_url,region,notes
bunq,recruitee,bunq,https://bunq.recruitee.com,NL,Amsterdam HQ
Avaloq,smartrecruiters,Avaloq1,https://jobs.smartrecruiters.com/Avaloq1,CH,case-sensitive slug
Example BV,lever-eu,example,,EU,EU-hosted Lever tenant
```

How to find a company's slug: open its careers page and read the ATS host in
the URL (table above). If the careers page is on the company's own domain,
the apply link usually reveals the ATS host. Never guess a slug from the
company name alone — a wrong slug 404s (or, SmartRecruiters, silently
returns 0) and looks like "no jobs".

Production layout: shard the registry as `slice-eu-01.csv`, `slice-us-01.csv`,
… (a few hundred boards each) so batches can rotate. `companies.csv` is for
the always-hot subset (target employers polled most often).

## Filtering (what lands in queue.csv)

1. **Title-first relevance.** Must match QA / quality assurance / SDET /
   engineer-in-test / test automation / test-or-quality
   engineer-lead-manager-architect / AI-LLM-model evaluation / evaluation
   engineer-lead-manager. Scoring favours SDET/test-automation/AI-eval and
   senior/lead/manager/architect titles; queue is sorted score-desc, then
   newest first.
2. **Hard exclusions** even if a keyword matches: ML engineer / AI engineer /
   research scientist / data roles, generic SWE (frontend/backend/full-stack/
   platform/DevOps/SRE/security — unless the title itself says in-test/
   quality/eval/QA), manufacturing/production/supplier quality, quality
   control/inspector, hardware/mechanical/electrical test, pharma/clinical/
   lab, sales/recruiting/product/design/support, and junior/intern/trainee/
   entry-level (below Suresh's level).
3. **Salary floor only when disclosed.** Annualised maximum (hourly×2080,
   daily×220, monthly×12) must clear EUR 90k / USD 100k / GBP 75k / CHF 110k /
   CAD 130k / AUD 150k. Undisclosed pay is **kept** and marked
   `salary_verdict=undisclosed` — most EU postings disclose nothing, so
   dropping them would gut discovery. `--keep-below-floor` overrides.
4. **Dedupe.** Against `../seen-2026-12-14.md` (URL match, or exact title +
   company both present in the prose) and within the run (URL / company+
   title+location). The seen file is prose with abbreviated titles, so this
   is a floor, not proof of novelty — see handoff checks.
5. **Eligibility hint** per row: NL locations → `NL: HSM only`; everything
   else → `non-NL/remote: B2B contractor (verify remote eligibility)`.
   This is a hint from the location string, not a legal determination.

Deliberately **not** filtered yet (apply-handoff judgement, see below):
geography/remote-eligibility, posting age, language requirements,
visa/permit restrictions buried in the JD. A queued role is a lead, not an
apply decision.

## Cadence and rate limits

These are public feeds, but they are other companies' infrastructure. The
script is sequential with `--delay 1.0` s between boards by default, sends an
identifying User-Agent, times out at 25 s, and retries only 429/5xx (max 2,
backoff, honours `Retry-After` capped at 30 s). 404 is final. A board that
fails is logged in `crawl-log.json` and the run continues.

Measured pace: 8 boards / 953 jobs in ~45 s including delays (≈1–4 s per
board; big boards and SmartRecruiters pagination are the slow tail). Scaling
arithmetic for the 10k EU + 10k USA employer rule: at ~3 s/board average,
1,000 boards ≈ 50 min, 20,000 boards ≈ 17 h. So:

- **Never poll the full registry hourly.** Rotate slices: e.g. 2,000–3,000
  boards/day in 2–3 batches, each slice revisited every ~7 days. New QA
  postings rarely close inside a week; weekly revisit catches them.
- **Hot subset hourly/daily:** `companies.csv` with named target employers
  (a few hundred max) can ride the hourly copilot.
- If an ATS host starts returning persistent 429s, stop polling that host for
  the run and lengthen `--delay` next run — do not parallelise around it.
  (Future optimisation, if needed: small per-host concurrency cap, e.g. 2–3,
  with the same aggregate delay. Not in the prototype.)
- Diffing: queue.csv is a snapshot. Next iteration should keep a state file
  of seen job IDs per board so each run reports only **new** and **closed**
  roles instead of re-queueing everything still open.

## Dashboard / apply handoff

For each queue.csv row the copilot/apply step must, before applying:

1. Open `url`/`apply_url`, confirm the role is still live and read the full
   JD (the crawler does not fetch descriptions — Greenhouse `content=true`
   and SmartRecruiters detail calls are apply-time, per-role fetches).
2. Check geography + eligibility: NL → HSM only; elsewhere B2B contractor;
   confirm remote-from-NL / relocation / permit / language constraints in
   the JD. Drop on-site roles in ineligible locations even if queued.
3. Check freshness (`posted_at`), seniority, and disclosed pay against the
   floor; undisclosed-pay roles need the usual expectation framing
   (€650/day B2B, CHF 850/day Swiss, etc.).
4. Dedupe again against the Job Command Center dashboard and Gmail
   confirmations (the seen-file check alone is not sufficient).
5. JD-fitment audit (gate ≥70%, target 100% tailoring), master-format CV,
   apply via the employer careers page / recruiter email (never LinkedIn
   Easy Apply), attach the exact submitted PDF to the dashboard card, move
   the card to Applied, and append the role to `seen-2026-12-14.md` so the
   next crawl dedupes it.

## Test run — actual results (2026-12-16, seed boards)

`python3 crawl_ats.py --registry seed-companies.csv` — 8/8 boards OK,
953 jobs scanned, 6 title-matched, 3 removed as already-seen, **3 queued**,
0 below salary floor (all 3 undisclosed pay). `--self-test` passes
(17 title cases + salary/slug checks).

| Board | Jobs | Queued |
|---|---|---|
| greenhouse:gitlab | 235 | 1 |
| lever:palantir | 311 | 0 |
| ashby:ramp | 185 | 0 |
| ashby:helpscout | 8 | 0 |
| workable:huggingface | 7 | 0 |
| smartrecruiters:Avaloq1 | 122 | 2 |
| recruitee:bunq | 21 | 0 |
| personio:personio | 64 | 0 |

Queued roles (honest read — the seed was chosen for ATS coverage, not
geography, so only one is plausibly in scope):

1. Avaloq — Avaloq Test Manager — Bioggio, Switzerland — posted 2026-12-15 —
   pay undisclosed — https://jobs.smartrecruiters.com/Avaloq1/744000167098980
   *(In-scope geography; verify vs. the Avaloq roles already applied to.)*
2. Avaloq — Software Development Engineer in Test (SDET) - Senior/Java —
   Makati City, Philippines, hybrid — posted 2026-07-10 — pay undisclosed.
   *(Geo/staleness mismatch — handoff would drop it.)*
3. GitLab — Quality Assurance Engineer — Bangalore, India — posted
   2026-12-09 — pay undisclosed. *(Geo mismatch — handoff would drop it.)*

The 3 deduped matches were Avaloq test roles already in the seen file,
which confirms dedupe is firing. Zero-queue boards (Palantir, Ramp, bunq,
Personio…) genuinely had no QA/test/quality/eval titles open that day —
that is the expected base rate (~0.6% of postings title-match) and exactly
why the registry needs to be thousands of employers wide.
