#!/usr/bin/env python3
"""
Employer ATS crawl prototype — public, unauthenticated job-board APIs only.

Reads a company registry (slice-*.csv and/or companies.csv in this folder,
or files given with --registry), polls each employer's public ATS board,
keeps QA / Test / SDET / Quality / AI-evaluation titles, drops ML/SWE/
manufacturing titles, applies a salary floor only when pay is disclosed,
dedupes against seen-2026-12-14.md, and writes queue.csv.

No browser, no forms, no applications, no credentials. Standard library only.

Public endpoints (verified 2026-12-16, see README-system.md):
  greenhouse       GET boards-api.greenhouse.io/v1/boards/{token}/jobs?pay_transparency=true
  lever            GET api.lever.co/v0/postings/{site}?mode=json   (EU: api.eu.lever.co)
  ashby            GET api.ashbyhq.com/posting-api/job-board/{name}?includeCompensation=true
  workable         GET apply.workable.com/api/v1/widget/accounts/{sub}?details=true
  smartrecruiters  GET api.smartrecruiters.com/v1/companies/{id}/postings?limit=100&offset=N
  recruitee        GET {company}.recruitee.com/api/offers/
  personio         GET {company}.jobs.personio.de/xml?language=en   (.com fallback)

Usage:
  python3 crawl_ats.py                 # registry CSVs in this folder, else seed list
  python3 crawl_ats.py --seed          # built-in verified seed boards only
  python3 crawl_ats.py --registry slice-eu.csv --registry slice-us.csv
  python3 crawl_ats.py --self-test     # offline filter/salary/dedupe checks
"""
from __future__ import annotations

import argparse
import csv
import html
import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
USER_AGENT = "EU-Engineers-ATS-Crawl/0.1 (personal job search; polite sequential polling; contact via euengineers.eu)"

# Annualised salary floors, applied ONLY when a posting discloses pay.
# Undisclosed pay is kept and flagged, never assumed to pass or fail.
SALARY_FLOORS = {"EUR": 90_000, "USD": 100_000, "GBP": 75_000, "CHF": 110_000,
                 "CAD": 130_000, "AUD": 150_000, "INR": 2_500_000}
INTERVAL_MULTIPLIER = {  # to annual
    "year": 1, "yearly": 1, "annual": 1, "annually": 1, "per year": 1, "yr": 1,
    "month": 12, "monthly": 12, "per month": 12,
    "week": 52, "weekly": 52,
    "day": 220, "daily": 220, "per day": 220,
    "hour": 2080, "hourly": 2080, "per hour": 2080, "hr": 2080,
}

# Built-in seed: one+ verified public board per ATS (checked live 2026-12-16).
SEED = [
    {"company": "GitLab", "ats": "greenhouse", "slug": "gitlab"},
    {"company": "Palantir", "ats": "lever", "slug": "palantir"},
    {"company": "Ramp", "ats": "ashby", "slug": "ramp"},
    {"company": "Help Scout", "ats": "ashby", "slug": "helpscout"},
    {"company": "Hugging Face", "ats": "workable", "slug": "huggingface"},
    {"company": "Avaloq", "ats": "smartrecruiters", "slug": "Avaloq1"},
    {"company": "bunq", "ats": "recruitee", "slug": "bunq"},
    {"company": "Personio", "ats": "personio", "slug": "personio"},
]

ATS_ALIASES = {
    "greenhouse": "greenhouse", "gh": "greenhouse",
    "lever": "lever", "lever-eu": "lever-eu", "lever_eu": "lever-eu",
    "ashby": "ashby",
    "workable": "workable",
    "smartrecruiters": "smartrecruiters", "smart": "smartrecruiters", "sr": "smartrecruiters",
    "recruitee": "recruitee",
    "personio": "personio", "personio-com": "personio-com", "personio_com": "personio-com",
}

# ---------------------------------------------------------------- relevance
# Title-first filtering. A title must match INCLUDE and not match EXCLUDE.
# This deliberately rejects generic SWE/ML titles even at AI companies:
# "Machine Learning Engineer" is out, "AI Evaluation Engineer" is in,
# "Software Engineer in Test" is in, "Software Engineer, Quality" is in.
INCLUDE = [
    (r"\bsdet\b", 40, "SDET"),
    (r"software (?:development )?engineer in test|engineer in test|developer in test", 40, "engineer-in-test"),
    (r"test automation|automation test|automated test", 38, "test-automation"),
    (r"\bqa\b|quality assurance", 36, "QA"),
    (r"(?:ai|llm|model|genai|gen ai) eval", 38, "AI-evaluation"),
    (r"evaluation (?:engineer|lead|manager|architect|specialist)|evals? (?:engineer|lead|manager)", 36, "evaluation-role"),
    (r"quality (?:engineer|engineering|lead|manager|architect|director|head|specialist|analyst)", 34, "quality-role"),
    (r"test (?:engineer|engineering|lead|manager|architect|director|head|specialist|analyst|consultant)", 34, "test-role"),
    (r"test architect|quality architect", 34, "test/quality-architect"),
    (r"release quality", 24, "release-quality"),
    (r"validation (?:engineer|lead|manager|specialist)", 14, "validation"),
    (r"quality (?:&|and) (?:evaluation|testing|reliability)", 34, "quality+evaluation"),
]
EXCLUDE = [
    r"\b(?:junior|intern|internship|trainee|apprentice|entry[- ]level|graduate)\b",
    r"manufacturing|production quality|supplier quality|quality control|\bqc\b|quality inspector",
    r"hardware (?:quality|test|validation)|mechanical|electrical test|firmware test",
    r"machine learning engineer|\bml engineer\b|ai engineer|research scientist|data scientist|data engineer",
    r"frontend|front-end|backend|back-end|full[ -]?stack|mobile engineer|ios engineer|android engineer",
    r"sales|account (?:manager|executive)|recruit|product manager|product designer|\bdesigner\b|marketing",
    r"customer (?:support|success)|support engineer|solutions? (?:engineer|architect)|pre-?sales",
    r"pharma|clinical|gmp|laboratory|lab technician|food quality|construction",
]
# Generic SWE is excluded unless an INCLUDE pattern above already claimed it
# (e.g. "Software Engineer in Test", "Software Engineer, Quality & Evals").
GENERIC_SWE = r"software engineer|software developer|platform engineer|infrastructure engineer|devops|site reliability|\bsre\b|security engineer"
SENIORITY_BONUS = [(r"\b(?:head|director|vp|principal|staff)\b", 8),
                   (r"\b(?:lead|manager|architect|senior|sr\.?)\b", 5)]


def classify(title: str) -> tuple[bool, int, str]:
    t = title.lower()
    for pat in EXCLUDE:
        if re.search(pat, t):
            return False, 0, f"excluded:{pat[:28]}"
    score, reasons = 0, []
    for pat, pts, label in INCLUDE:
        if re.search(pat, t):
            score = max(score, pts)
            reasons.append(label)
    if not reasons:
        return False, 0, "no QA/test/quality/evaluation title match"
    if re.search(GENERIC_SWE, t) and not re.search(
            r"in test|quality|eval|\bqa\b|test", t):
        return False, 0, "generic SWE"
    for pat, pts in SENIORITY_BONUS:
        if re.search(pat, t):
            score += pts
            break
    return True, score, "+".join(sorted(set(reasons)))


# ------------------------------------------------------------------- salary
def annualise(amount, interval) -> float | None:
    if amount in (None, "", 0):
        return None
    try:
        amount = float(str(amount).replace(",", "").replace("$", "").strip())
    except ValueError:
        return None
    mult = INTERVAL_MULTIPLIER.get(str(interval or "year").strip().lower(), 1)
    return amount * mult


def salary_verdict(sal_min, sal_max, currency, interval) -> tuple[str, float | None]:
    """-> (pass|below-floor|undisclosed|unknown-currency, annualised max)."""
    annual_max = annualise(sal_max, interval) or annualise(sal_min, interval)
    if annual_max is None:
        return "undisclosed", None
    floor = SALARY_FLOORS.get((currency or "").upper())
    if floor is None:
        return "unknown-currency", annual_max
    return ("pass" if annual_max >= floor else "below-floor"), annual_max


def parse_salary_text(text: str):
    """Best-effort '$140K - $225K' / '€90,000' extraction from a summary string."""
    if not text:
        return None, None, ""
    cur = {"$": "USD", "€": "EUR", "£": "GBP"}.get(text.strip()[:1], "")
    m = re.search(r"(USD|EUR|GBP|CHF|CAD|AUD)\b", text)
    if m:
        cur = m.group(1)
    nums = []
    for n, k in re.findall(r"([\d][\d,]*\.?\d*)\s*([Kk])?", text):
        v = float(n.replace(",", ""))
        if k:
            v *= 1000
        if v >= 20:  # ignore stray small numbers (years, %)
            nums.append(v)
    if not nums:
        return None, None, cur
    return min(nums), max(nums), cur


# ------------------------------------------------------------------ fetching
@dataclass
class FetchResult:
    status: int | None
    body: bytes = b""
    error: str = ""


def fetch(url: str, timeout: int = 25, retries: int = 2) -> FetchResult:
    """One polite GET. Retries only 429/5xx with backoff; 404 is final."""
    delay = 2.0
    for attempt in range(retries + 1):
        req = urllib.request.Request(url, headers={
            "User-Agent": USER_AGENT, "Accept": "application/json, text/xml;q=0.9, */*;q=0.5"})
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return FetchResult(r.status, r.read())
        except urllib.error.HTTPError as e:
            if e.code in (429, 500, 502, 503, 504) and attempt < retries:
                retry_after = e.headers.get("Retry-After") if e.headers else None
                wait = min(float(retry_after), 30) if (retry_after or "").isdigit() else delay
                print(f"  ! HTTP {e.code} {url} — backing off {wait:.0f}s", file=sys.stderr)
                time.sleep(wait)
                delay *= 2.5
                continue
            return FetchResult(e.code, b"", f"HTTP {e.code}")
        except Exception as e:  # DNS, timeout, TLS — log and move on, never crash the run
            if attempt < retries:
                time.sleep(delay)
                delay *= 2.5
                continue
            return FetchResult(None, b"", f"{type(e).__name__}: {e}")
    return FetchResult(None, b"", "retries exhausted")


def get_json(url: str):
    r = fetch(url)
    if r.status != 200:
        return None, r
    try:
        return json.loads(r.body), r
    except json.JSONDecodeError as e:
        return None, FetchResult(r.status, b"", f"bad JSON: {e}")


# ---------------------------------------------------------------- normalising
@dataclass
class Job:
    company: str
    ats: str
    slug: str
    job_id: str = ""
    title: str = ""
    location: str = ""
    remote: str = ""
    department: str = ""
    employment_type: str = ""
    posted_at: str = ""
    url: str = ""
    apply_url: str = ""
    salary_min: object = None
    salary_max: object = None
    currency: str = ""
    salary_interval: str = ""
    salary_text: str = ""
    score: int = 0
    match_reason: str = ""
    extra: dict = field(default_factory=dict)


def clean(s) -> str:
    return re.sub(r"\s+", " ", html.unescape(str(s or ""))).strip()


def epoch_ms_to_iso(v) -> str:
    try:
        return datetime.fromtimestamp(int(v) / 1000, tz=timezone.utc).date().isoformat()
    except (TypeError, ValueError, OSError):
        return ""


def from_greenhouse(company, slug):
    data, r = get_json(f"https://boards-api.greenhouse.io/v1/boards/{urllib.parse.quote(slug)}/jobs?pay_transparency=true")
    if data is None:
        return [], r
    jobs = []
    for j in data.get("jobs", []):
        sal_min = sal_max = None
        cur = ""
        for rng in j.get("pay_input_ranges") or []:
            if rng.get("min_cents"):
                sal_min = rng["min_cents"] / 100
            if rng.get("max_cents"):
                sal_max = rng["max_cents"] / 100
            cur = rng.get("currency_type") or cur
        jobs.append(Job(company=clean(j.get("company_name")) or company, ats="greenhouse", slug=slug,
                        job_id=str(j.get("id", "")), title=clean(j.get("title")),
                        location=clean((j.get("location") or {}).get("name")),
                        posted_at=(j.get("first_published") or j.get("updated_at") or "")[:10],
                        url=j.get("absolute_url", ""), apply_url=j.get("absolute_url", ""),
                        salary_min=sal_min, salary_max=sal_max, currency=cur,
                        salary_interval="year" if sal_max else ""))
    return jobs, r


def from_lever(company, slug, eu=False):
    host = "api.eu.lever.co" if eu else "api.lever.co"
    data, r = get_json(f"https://{host}/v0/postings/{urllib.parse.quote(slug)}?mode=json")
    if data is None and not eu and r.status == 404:
        # EU-hosted Lever tenants 404 on the global host; try EU once.
        return from_lever(company, slug, eu=True)
    if data is None:
        return [], r
    jobs = []
    for j in data if isinstance(data, list) else []:
        cat = j.get("categories") or {}
        sal = j.get("salaryRange") or {}
        jobs.append(Job(company=company, ats="lever-eu" if eu else "lever", slug=slug,
                        job_id=str(j.get("id", "")), title=clean(j.get("text")),
                        location=clean(cat.get("location") or ", ".join(cat.get("allLocations") or [])),
                        remote=clean(j.get("workplaceType")), department=clean(cat.get("department") or cat.get("team")),
                        employment_type=clean(cat.get("commitment")),
                        posted_at=epoch_ms_to_iso(j.get("createdAt")),
                        url=j.get("hostedUrl", ""), apply_url=j.get("applyUrl", ""),
                        salary_min=sal.get("min"), salary_max=sal.get("max"),
                        currency=sal.get("currency", ""), salary_interval=sal.get("interval", "")))
    return jobs, r


def from_ashby(company, slug):
    data, r = get_json(f"https://api.ashbyhq.com/posting-api/job-board/{urllib.parse.quote(slug)}?includeCompensation=true")
    if data is None:
        return [], r
    jobs = []
    for j in data.get("jobs", []):
        if j.get("isListed") is False:
            continue
        sal_min = sal_max = None
        cur, interval, sal_text = "", "", ""
        comp = j.get("compensation") or {}
        sal_text = clean(comp.get("scrapeableCompensationSalarySummary")
                         or comp.get("compensationTierSummary"))
        # Prefer structured salary components; never take equity/bonus as salary.
        for tier in comp.get("compensationTiers") or []:
            for c in tier.get("components") or []:
                if c.get("compensationType") == "Salary" and c.get("maxValue"):
                    sal_min, sal_max = c.get("minValue"), c.get("maxValue")
                    cur = c.get("currencyCode") or cur
                    interval = (c.get("interval") or "").lower()
        if sal_max is None and sal_text:
            sal_min, sal_max, cur = parse_salary_text(sal_text)
            interval = "year" if sal_max else ""
        addr = (j.get("address") or {}).get("postalAddress") or {}
        loc = clean(j.get("location")) or clean(", ".join(
            x for x in [addr.get("addressLocality"), addr.get("addressCountry")] if x))
        jobs.append(Job(company=company, ats="ashby", slug=slug, job_id=str(j.get("id", "")),
                        title=clean(j.get("title")), location=loc,
                        remote="remote" if j.get("isRemote") else clean(j.get("workplaceType")),
                        department=clean(j.get("department") or j.get("team")),
                        employment_type=clean(j.get("employmentType")),
                        posted_at=(j.get("publishedAt") or "")[:10],
                        url=j.get("jobUrl", ""), apply_url=j.get("applyUrl", ""),
                        salary_min=sal_min, salary_max=sal_max, currency=cur,
                        salary_interval=interval, salary_text=sal_text))
    return jobs, r


def from_workable(company, slug):
    data, r = get_json(f"https://apply.workable.com/api/v1/widget/accounts/{urllib.parse.quote(slug)}?details=true")
    if data is None:
        return [], r
    jobs = []
    for j in data.get("jobs", []):
        loc = ", ".join(x for x in [clean(j.get("city")), clean(j.get("state")), clean(j.get("country"))] if x)
        jobs.append(Job(company=clean(data.get("name")) or company, ats="workable", slug=slug,
                        job_id=str(j.get("shortcode", "")), title=clean(j.get("title")),
                        location=loc, remote="remote" if j.get("telecommuting") else "",
                        department=clean(j.get("department")), employment_type=clean(j.get("employment_type")),
                        posted_at=(j.get("published_on") or j.get("created_at") or "")[:10],
                        url=j.get("url", ""), apply_url=j.get("application_url", "")))
    return jobs, r


def from_smartrecruiters(company, slug, max_pages=10):
    """Paginated (100/page). List has no description/salary — by design we do
    not fetch every posting's detail; the apply step fetches the JD for
    queued roles only. Unknown company returns 200 with 0 results."""
    jobs, offset, last = [], 0, None
    for _ in range(max_pages):
        data, last = get_json(
            f"https://api.smartrecruiters.com/v1/companies/{urllib.parse.quote(slug)}/postings?limit=100&offset={offset}")
        if data is None:
            return jobs, last
        content = data.get("content") or []
        for j in content:
            loc = j.get("location") or {}
            jobs.append(Job(company=clean((j.get("company") or {}).get("name")) or company,
                            ats="smartrecruiters", slug=slug, job_id=str(j.get("id", "")),
                            title=clean(j.get("name")),
                            location=clean(loc.get("fullLocation") or ", ".join(
                                x for x in [loc.get("city"), loc.get("country")] if x)),
                            remote="remote" if loc.get("remote") else ("hybrid" if loc.get("hybrid") else ""),
                            department=clean((j.get("department") or {}).get("label")),
                            employment_type=clean((j.get("typeOfEmployment") or {}).get("label")),
                            posted_at=(j.get("releasedDate") or "")[:10],
                            # ref is the API detail URL; public page is jobs.smartrecruiters.com/{slug}/{id}
                            url=f"https://jobs.smartrecruiters.com/{slug}/{j.get('id','')}",
                            apply_url=f"https://jobs.smartrecruiters.com/{slug}/{j.get('id','')}"))
        offset += len(content)
        if not content or offset >= (data.get("totalFound") or 0):
            break
        time.sleep(0.5)
    return jobs, last


def from_recruitee(company, slug):
    data, r = get_json(f"https://{urllib.parse.quote(slug)}.recruitee.com/api/offers/")
    if data is None:
        return [], r
    jobs = []
    for j in data.get("offers", []):
        if j.get("status") not in (None, "published"):
            continue
        sal = j.get("salary") or {}
        jobs.append(Job(company=clean(j.get("company_name")) or company, ats="recruitee", slug=slug,
                        job_id=str(j.get("id", "")), title=clean(j.get("title")),
                        location=clean(j.get("location")), remote="remote" if j.get("remote") else "",
                        department=clean(j.get("department")), employment_type=clean(j.get("employment_type_code")),
                        posted_at=(j.get("published_at") or "")[:10],
                        url=j.get("careers_url", ""), apply_url=j.get("careers_apply_url", ""),
                        salary_min=sal.get("min"), salary_max=sal.get("max"),
                        currency=sal.get("currency") or "", salary_interval=sal.get("period") or ""))
    return jobs, r


def from_personio(company, slug, tld="de"):
    r = fetch(f"https://{urllib.parse.quote(slug)}.jobs.personio.{tld}/xml?language=en")
    if r.status != 200 and tld == "de":
        return from_personio(company, slug, tld="com")
    if r.status != 200:
        return [], r
    try:
        root = ET.fromstring(r.body)
    except ET.ParseError as e:
        return [], FetchResult(r.status, b"", f"bad XML: {e}")
    jobs = []
    for p in root.iter("position"):
        def txt(tag):
            el = p.find(tag)
            return clean(el.text) if el is not None else ""
        jobs.append(Job(company=txt("subcompany") or company, ats="personio", slug=slug,
                        job_id=txt("id"), title=txt("name"), location=txt("office"),
                        department=txt("department"), employment_type=txt("employmentType"),
                        posted_at=txt("createdAt")[:10], url=txt("applyUrl"), apply_url=txt("applyUrl")))
    return jobs, r


FETCHERS = {
    "greenhouse": from_greenhouse,
    "lever": lambda c, s: from_lever(c, s, eu=False),
    "lever-eu": lambda c, s: from_lever(c, s, eu=True),
    "ashby": from_ashby,
    "workable": from_workable,
    "smartrecruiters": from_smartrecruiters,
    "recruitee": from_recruitee,
    "personio": lambda c, s: from_personio(c, s, "de"),
    "personio-com": lambda c, s: from_personio(c, s, "com"),
}

# ------------------------------------------------------------------- registry
def slug_from_url(url: str) -> tuple[str, str]:
    """Derive (ats, slug) from a careers URL when the CSV only has the URL."""
    u = urllib.parse.urlparse(url if "://" in url else "https://" + url)
    host, parts = u.netloc.lower(), [p for p in u.path.split("/") if p]
    if "greenhouse.io" in host and parts:
        return "greenhouse", parts[0]
    if host in ("jobs.lever.co",) and parts:
        return "lever", parts[0]
    if host == "jobs.eu.lever.co" and parts:
        return "lever-eu", parts[0]
    if host == "jobs.ashbyhq.com" and parts:
        return "ashby", parts[0]
    if host == "apply.workable.com" and parts:
        return "workable", parts[0]
    if host == "jobs.smartrecruiters.com" and parts:
        return "smartrecruiters", parts[0]  # case-sensitive, preserve
    if host.endswith(".recruitee.com"):
        return "recruitee", host.split(".")[0]
    if ".jobs.personio." in host:
        return "personio", host.split(".")[0]
    return "", ""


def normalise_ats(value: str) -> str:
    v = (value or "").strip().lower()
    if v in ATS_ALIASES:
        return ATS_ALIASES[v]
    for name in ("smartrecruiters", "greenhouse", "recruitee", "workable",
                 "personio", "ashby", "lever"):  # e.g. "Ashby (via jobs.mollie.com)"
        if name in v:
            return ATS_ALIASES[name]
    return ""


def load_registry(paths: list[Path]) -> list[dict]:
    rows, seen_keys, skipped = [], set(), 0
    for path in paths:
        with path.open(newline="", encoding="utf-8-sig") as f:
            for raw in csv.DictReader(f):
                row = {(k or "").strip().lower(): (v or "").strip() for k, v in raw.items()}
                company = row.get("company") or row.get("name") or row.get("employer") or ""
                ats = normalise_ats(row.get("ats") or row.get("ats_type")
                                    or row.get("platform") or "")
                slug = (row.get("slug") or row.get("ats_slug") or row.get("board_token") or row.get("board")
                        or row.get("site") or row.get("company_identifier")
                        or row.get("identifier") or row.get("subdomain") or "")
                url = row.get("careers_url") or row.get("url") or row.get("board_url") or ""
                if url and (not ats or not slug):
                    u_ats, u_slug = slug_from_url(url)
                    ats, slug = ats or u_ats, slug or u_slug
                if not ats or not slug:
                    skipped += 1  # unresolved ATS/slug — needs registry enrichment, not a crawl error
                    continue
                key = (ats, slug.lower())
                if key in seen_keys:
                    continue
                seen_keys.add(key)
                rows.append({"company": company or slug, "ats": ats, "slug": slug,
                             "source_file": path.name})
    if skipped:
        print(f"  registry: {skipped} rows skipped (ATS/slug unresolved — enrich registry to include them)",
              file=sys.stderr)
    return rows


def default_registry_files() -> list[Path]:
    files = sorted(HERE.glob("slice-*.csv"))
    if (HERE / "companies.csv").exists():
        files.append(HERE / "companies.csv")
    return files


# --------------------------------------------------------------------- dedupe
def load_seen(path: Path | None) -> tuple[set[str], str]:
    if not path or not path.exists():
        return set(), ""
    text = path.read_text(encoding="utf-8", errors="ignore")
    urls = {u.rstrip(".,)") for u in re.findall(r"https?://[^\s)\]]+", text)}
    return urls, text.lower()


def is_seen(job: Job, seen_urls: set[str], seen_text: str) -> bool:
    if job.url and job.url in seen_urls:
        return True
    if job.apply_url and job.apply_url in seen_urls:
        return True
    # Prose seen-file: exact title + company both present counts as seen.
    # (Titles there are often abbreviated, so this is a floor, not proof of
    # novelty — the apply step still checks the dashboard/Gmail.)
    if seen_text and job.title and job.title.lower() in seen_text \
            and job.company.lower() in seen_text:
        return True
    return False


NL_HINT = re.compile(r"netherlands|amsterdam|rotterdam|utrecht|eindhoven|the hague|den haag|haarlem|groningen|maastricht|,\s*nl\b", re.I)


def eligibility_hint(job: Job) -> str:
    if NL_HINT.search(job.location):
        return "NL: HSM only"
    return "non-NL/remote: B2B contractor (verify remote eligibility)"


# ----------------------------------------------------------------------- main
QUEUE_FIELDS = ["score", "company", "title", "location", "remote", "department",
                "employment_type", "posted_at", "ats", "slug", "job_id", "url",
                "apply_url", "salary_min", "salary_max", "currency",
                "salary_interval", "salary_annualised_max", "salary_verdict",
                "match_reason", "eligibility_hint", "source_file", "crawled_at"]


def run(args) -> int:
    if args.seed:
        registry, source = [dict(s, source_file="builtin-seed") for s in SEED], "builtin seed"
    else:
        files = [Path(p) for p in args.registry] if args.registry else default_registry_files()
        if files:
            registry, source = load_registry(files), ", ".join(f.name for f in files)
        else:
            registry = [dict(s, source_file="builtin-seed") for s in SEED]
            source = "no slice-*.csv/companies.csv found — builtin seed"
    if args.limit_companies:
        registry = registry[:args.limit_companies]
    seen_path = Path(args.seen) if args.seen else HERE.parent / "seen-2026-12-14.md"
    if not seen_path.exists() and (HERE / "seen-2026-12-14.md").exists():
        seen_path = HERE / "seen-2026-12-14.md"
    seen_urls, seen_text = load_seen(seen_path)
    print(f"Registry: {len(registry)} boards ({source}); seen file: "
          f"{seen_path if seen_text else 'NOT FOUND — no dedupe'} ({len(seen_urls)} URLs)")

    queue, log, dedupe_keys = [], [], set()
    totals = {"boards_ok": 0, "boards_failed": 0, "jobs_seen": 0, "title_matched": 0,
              "below_floor": 0, "deduped_seen": 0, "deduped_run": 0, "queued": 0}
    for i, entry in enumerate(registry):
        if i:
            time.sleep(args.delay)  # sequential + polite; see README rate limits
        company, ats, slug = entry["company"], entry["ats"], entry["slug"]
        jobs, r = FETCHERS[ats](company, slug)
        status = "ok" if r.status == 200 else f"FAILED {r.error or r.status}"
        if r.status == 200:
            totals["boards_ok"] += 1
        else:
            totals["boards_failed"] += 1
        matched = 0
        for job in jobs:
            totals["jobs_seen"] += 1
            ok, score, reason = classify(job.title)
            if not ok:
                continue
            totals["title_matched"] += 1
            verdict, annual_max = salary_verdict(job.salary_min, job.salary_max,
                                                 job.currency, job.salary_interval)
            if verdict == "below-floor" and not args.keep_below_floor:
                totals["below_floor"] += 1
                continue
            key = (job.url or f"{job.company}|{job.title}|{job.location}").lower()
            if key in dedupe_keys:
                totals["deduped_run"] += 1
                continue
            dedupe_keys.add(key)
            if is_seen(job, seen_urls, seen_text) and not args.keep_seen:
                totals["deduped_seen"] += 1
                continue
            job.score, job.match_reason = score, reason
            queue.append((job, verdict, annual_max, entry.get("source_file", "")))
            matched += 1
        print(f"[{i+1}/{len(registry)}] {ats}:{slug} ({company}) {status} "
              f"jobs={len(jobs)} queued={matched}")
        log.append({"company": company, "ats": ats, "slug": slug, "status": status,
                    "jobs": len(jobs), "queued": matched})

    queue.sort(key=lambda x: (-x[0].score, x[0].posted_at), reverse=False)
    queue.sort(key=lambda x: x[0].posted_at, reverse=True)
    queue.sort(key=lambda x: -x[0].score)  # stable: score, then newest first
    crawled_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
    out = Path(args.out) if args.out else HERE / "queue.csv"
    with out.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=QUEUE_FIELDS)
        w.writeheader()
        for job, verdict, annual_max, source_file in queue:
            w.writerow({
                "score": job.score, "company": job.company, "title": job.title,
                "location": job.location, "remote": job.remote, "department": job.department,
                "employment_type": job.employment_type, "posted_at": job.posted_at,
                "ats": job.ats, "slug": job.slug, "job_id": job.job_id, "url": job.url,
                "apply_url": job.apply_url, "salary_min": job.salary_min or "",
                "salary_max": job.salary_max or "", "currency": job.currency,
                "salary_interval": job.salary_interval,
                "salary_annualised_max": round(annual_max) if annual_max else "",
                "salary_verdict": verdict, "match_reason": job.match_reason,
                "eligibility_hint": eligibility_hint(job), "source_file": source_file,
                "crawled_at": crawled_at})
    totals["queued"] = len(queue)
    log_path = out.with_name("crawl-log.json")
    log_path.write_text(json.dumps({"crawled_at": crawled_at, "registry_source": source,
                                    "seen_file": str(seen_path), "totals": totals,
                                    "boards": log}, indent=2), encoding="utf-8")
    print(f"\nTotals: {totals}\nQueue: {out} ({len(queue)} roles)\nLog:   {log_path}")
    for job, verdict, annual_max, _ in queue:
        sal = f"{job.currency} {round(annual_max):,}/yr max" if annual_max else "pay undisclosed"
        print(f"  {job.score:3d} {job.company} — {job.title} | {job.location or '?'} | "
              f"{job.posted_at or '?'} | {sal} | {job.url}")
    return 0


def self_test() -> int:
    cases = [
        ("Senior QA Automation Engineer", True), ("Staff SDET", True),
        ("Software Engineer in Test", True), ("AI Evaluation Engineer", True),
        ("Quality Engineering Lead", True), ("Test Manager", True),
        ("Machine Learning Engineer", False), ("Senior Software Engineer, Backend", False),
        ("Manufacturing Quality Engineer", False), ("Supplier Quality Manager", False),
        ("Product Manager, Quality", False), ("ML Engineer, Evals", False),
        ("Research Engineer, AI Evals", True), ("Account Manager", False),
        ("SDET - Junior/Java", False), ("Banking Specialist - Testing and Onboarding", False),
        ("Software Release Engineer - Manager", False),
    ]
    for title, expected in cases:
        ok, score, reason = classify(title)
        assert ok == expected, f"{title}: got {ok} ({reason}), want {expected}"
    assert salary_verdict(60_000, 80_000, "EUR", "year")[0] == "below-floor"
    assert salary_verdict(90_000, 120_000, "EUR", "year")[0] == "pass"
    assert salary_verdict(None, None, "", "")[0] == "undisclosed"
    assert salary_verdict(50, 65, "USD", "hour")[0] == "pass"       # 65*2080=135k
    assert salary_verdict(400, 500, "EUR", "day")[0] == "pass"       # 500*220=110k
    assert parse_salary_text("$211.4K - $290.6K") == (211400.0, 290600.0, "USD")
    assert slug_from_url("https://jobs.ashbyhq.com/ramp/abc") == ("ashby", "ramp")
    assert slug_from_url("https://bunq.recruitee.com/o/x") == ("recruitee", "bunq")
    assert slug_from_url("https://jobs.smartrecruiters.com/Avaloq1/123") == ("smartrecruiters", "Avaloq1")
    print("self-test: all assertions passed")
    return 0


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--registry", action="append", help="registry CSV (repeatable); default slice-*.csv + companies.csv here")
    ap.add_argument("--seed", action="store_true", help="use built-in verified seed boards")
    ap.add_argument("--out", help="queue CSV path (default queue.csv beside script)")
    ap.add_argument("--seen", help="seen-file path (default ../seen-2026-12-14.md)")
    ap.add_argument("--delay", type=float, default=1.0, help="seconds between boards (default 1.0)")
    ap.add_argument("--limit-companies", type=int, default=0)
    ap.add_argument("--keep-below-floor", action="store_true")
    ap.add_argument("--keep-seen", action="store_true")
    ap.add_argument("--self-test", action="store_true")
    a = ap.parse_args()
    sys.exit(self_test() if a.self_test else run(a))
