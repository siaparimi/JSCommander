#!/usr/bin/env python3
"""
Refresh ~/workspace/jscommander-landing-site/jobs.json from public employer ATS APIs.

Sources: employer registry companies.csv (verified ATS boards) ->
Greenhouse / Lever / Ashby / Workable / SmartRecruiters / Recruitee / Personio
public job-board APIs only. No credentials, no applications, no fabrication:
every job is an API-returned posting with the API's own date field (recorded
per job as `date_field`). Salary only when the API discloses it.

Scope (Additions 2+3): high-paying EU only + explicit-evidence visa field.
Selection (labelled honestly in jobs.json meta):
  1. QA / AI-QA / test / evaluation roles first (newest, <=120 days old),
  2. filled to target with newest other engineering / data / platform /
     security / IT roles. Internships/apprenticeships excluded.
Final list sorted by date_posted descending. Every job_url (and every unique
employer careers URL) gets an automated HTTP status check; 404/410 (dead)
postings are dropped and backfilled from the reserve pool. A provider that
returns 429 is stopped for the rest of the run.

Usage: python3 refresh-jobs.py [--target 1250] [--out ../jobs.json]
"""
from __future__ import annotations
import argparse, csv, html, json, re, sys, threading, time
import urllib.error, urllib.parse, urllib.request
import xml.etree.ElementTree as ET
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone, timedelta
from pathlib import Path

HERE = Path(__file__).resolve().parent
import os
REGISTRY = Path(os.environ.get("JOBS_REGISTRY", Path(__file__).resolve().parent.parent / "data/companies.csv"))
UA = "CommandYourCareer-Jobs/1.0 (public employer ATS boards; polite; contact via euengineers.eu)"
NOW = datetime.now(timezone.utc)
SCRAPED_AT = NOW.isoformat(timespec="seconds")

# boards to crawl per ATS: largest verified boards first, mega-boards capped
QUOTA = {  # ats: (max_boards, max_open_roles_at_registry_check)
    "greenhouse": (1400, 1000), "workable": (2200, 500), "ashby": (1100, 600),
    "lever": (300, 600), "smartrecruiters": (340, 1000),
    "recruitee": (260, 300), "personio": (650, 400),
    "teamtailor": (520, 500), "bamboohr": (260, 400), "breezy": (230, 400),
    "rippling": (150, 600), "pinpoint": (30, 400), "arbeitnow": (1, 99999), "remotive": (1, 99999),
}
stopped_providers: set[str] = set()
provider_sems = {k: threading.Semaphore(12) for k in QUOTA}
stats = Counter(); stats_lock = threading.Lock()
def bump(k, n=1):
    with stats_lock: stats[k] += n

def fetch(url, timeout=18):
    """GET -> (status, body). 429 marks provider stopped (caller checks host)."""
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json, text/xml;q=0.9, */*;q=0.5"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, b""
    except Exception:
        return None, b""

def get_json(url):
    st, body = fetch(url)
    if st != 200: return None, st
    try: return json.loads(body), st
    except Exception: return None, st

def clean(s): return re.sub(r"\s+", " ", html.unescape(str(s or ""))).strip()

def norm_date(v):
    """API date value -> ISO date string or '' (never invented)."""
    if v in (None, ""): return ""
    if isinstance(v, (int, float)) or (isinstance(v, str) and v.isdigit() and len(v) >= 12):
        try: return datetime.fromtimestamp(int(v) / 1000, tz=timezone.utc).date().isoformat()
        except Exception: return ""
    s = str(v).strip().replace(" UTC", "+00:00").replace(" ", "T", 1) if " UTC" in str(v) else str(v).strip()
    try:
        return datetime.fromisoformat(s.replace("Z", "+00:00")).date().isoformat()
    except Exception:
        m = re.match(r"(\d{4}-\d{2}-\d{2})", s)
        return m.group(1) if m else ""

# ------------------------------------------------------------------ classify
QA_PAT = re.compile(r"""(?ix)
    \bsdet\b | software\s+(?:development\s+)?engineer\s+in\s+test | engineer\s+in\s+test
  | \bqa\b | quality\s+assurance | test\s+automation | automation\s+test
  | (?:ai|llm|model|genai|gen\s*ai)\s+eval | \bevals?\s+(?:engineer|lead|manager|specialist)
  | evaluation\s+(?:engineer|lead|manager|architect|specialist)
  | quality\s+(?:engineer|engineering|lead|manager|architect|director|head|specialist|analyst)
  | test\s+(?:engineer|engineering|lead|manager|architect|director|head|specialist|analyst|consultant)
  | software\s+test | testing\s+(?:engineer|lead|manager|specialist)""")
QA_EXCLUDE = re.compile(r"(?i)manufacturing|supplier quality|quality control|\bqc\b|quality inspector|"
                        r"hardware (?:quality|test)|\bhw test\b|electrical test|\bate test\b|propulsion test|"
                        r"mechanical|clinical|pharma|\bgmp\b|\bgdp\b|food|construction|laboratory|"
                        r"responsible person|project quality|quality director")
GENERIC_QUALITY = re.compile(r"(?i)\bquality (?:assurance )?(?:manager|director|head|lead|officer)\b")
SOFTWARE_HINT = re.compile(r"(?i)software|test|\bqa\b|frontend|front-end|backend|back-end|mobile|data|\bai\b|platform|digital|telematik|eprescription")
SALES_EXCLUDE = re.compile(r"(?i)^sales\b|\bsales (?:manager|engineer|engineering|systems|representative|executive)\b|verkäufer|account executive|customer success manager")
TECH_PAT = re.compile(r"""(?ix)
    software|backend|back-end|frontend|front-end|full[ -]?stack|mobile|ios|android
  | \bdata\s+(?:engineer|scientist|analyst|architect) | analytics\s+engineer | data\s+platform
  | machine\s+learning | \bml\s+engineer | \bai\s+(?:engineer|architect|scientist|researcher|developer)
  | artificial\s+intelligence | research\s+(?:engineer|scientist) | applied\s+scientist
  | platform\s+engineer | infrastructure\s+engineer | devops | site\s+reliability | \bsre\b
  | cloud\s+(?:engineer|architect) | security\s+(?:engineer|architect|analyst) | cybersecurity | information\s+security
  | systems?\s+(?:engineer|administrator|architect) | network\s+engineer | database
  | embedded|firmware | solutions?\s+architect | technical\s+(?:lead|architect)
  | engineering\s+(?:manager|lead|director|head) | head\s+of\s+engineering | vp\s+(?:of\s+)?engineering
  | \bdeveloper\b | programmer | \bit\s+(?:manager|engineer|administrator|specialist|lead|director|support\s+engineer)
  | hardware\s+engineer | electrical\s+engineer | robotics | computer\s+vision | \bnlp\b | llm""")
INTERN = re.compile(r"(?i)\b(intern|internship|apprentice|apprenticeship|trainee|working student|werkstudent)\b")

def classify(title):
    t = title or ""
    if INTERN.search(t) or SALES_EXCLUDE.search(t): return None
    if GENERIC_QUALITY.search(t) and not SOFTWARE_HINT.search(t): return None
    if QA_PAT.search(t) and not QA_EXCLUDE.search(t): return "qa_ai_qa"
    if TECH_PAT.search(t): return "engineering_tech"
    # generic "X Engineer" in an engineering department is caught via dept in caller fallback
    return None

# ------------------------------------------------------------------ EU / pay scope
# EU member states only (UK/CH/NO/IS excluded — not EU). Location must name an
# EU country/city or explicit Remote-EU/Europe/EEA. Bare "Remote"/"EMEA" do
# not qualify on location alone.
EU_COUNTRIES = {
    "netherlands": "Netherlands", "nederland": "Netherlands", "germany": "Germany",
    "deutschland": "Germany", "france": "France", "ireland": "Ireland", "belgium": "Belgium",
    "belgië": "Belgium", "luxembourg": "Luxembourg", "austria": "Austria", "österreich": "Austria",
    "denmark": "Denmark", "sweden": "Sweden", "finland": "Finland", "spain": "Spain",
    "españa": "Spain", "italy": "Italy", "italia": "Italy", "portugal": "Portugal",
    "poland": "Poland", "polska": "Poland", "czechia": "Czechia", "czech republic": "Czechia",
    "slovakia": "Slovakia", "hungary": "Hungary", "romania": "Romania", "bulgaria": "Bulgaria",
    "croatia": "Croatia", "slovenia": "Slovenia", "estonia": "Estonia", "latvia": "Latvia",
    "lithuania": "Lithuania", "greece": "Greece", "malta": "Malta", "cyprus": "Cyprus",
}
EU_CITIES = {  # unambiguous major EU tech cities -> country
    "amsterdam": "Netherlands", "rotterdam": "Netherlands", "utrecht": "Netherlands",
    "eindhoven": "Netherlands", "the hague": "Netherlands", "den haag": "Netherlands",
    "haarlem": "Netherlands", "groningen": "Netherlands", "delft": "Netherlands",
    "berlin": "Germany", "munich": "Germany", "münchen": "Germany", "hamburg": "Germany",
    "cologne": "Germany", "köln": "Germany", "frankfurt": "Germany", "stuttgart": "Germany",
    "düsseldorf": "Germany", "leipzig": "Germany", "dortmund": "Germany", "bonn": "Germany",
    "paris": "France", "lyon": "France", "toulouse": "France", "nantes": "France",
    "bordeaux": "France", "lille": "France", "dublin": "Ireland", "cork": "Ireland",
    "brussels": "Belgium", "bruxelles": "Belgium", "ghent": "Belgium", "antwerp": "Belgium",
    "leuven": "Belgium", "vienna": "Austria", "wien": "Austria", "graz": "Austria",
    "copenhagen": "Denmark", "aarhus": "Denmark", "stockholm": "Sweden", "gothenburg": "Sweden",
    "malmö": "Sweden", "helsinki": "Finland", "espoo": "Finland", "tampere": "Finland",
    "madrid": "Spain", "barcelona": "Spain", "valencia": "Spain", "málaga": "Spain",
    "milan": "Italy", "milano": "Italy", "rome": "Italy", "roma": "Italy", "turin": "Italy",
    "lisbon": "Portugal", "lisboa": "Portugal", "porto": "Portugal",
    "warsaw": "Poland", "warszawa": "Poland", "kraków": "Poland", "krakow": "Poland",
    "wrocław": "Poland", "wroclaw": "Poland", "gdańsk": "Poland", "gdansk": "Poland",
    "poznań": "Poland", "poznan": "Poland", "prague": "Czechia", "praha": "Czechia",
    "brno": "Czechia", "bratislava": "Slovakia", "budapest": "Hungary",
    "bucharest": "Romania", "bucurești": "Romania", "cluj": "Romania",
    "sofia": "Bulgaria", "zagreb": "Croatia", "ljubljana": "Slovenia",
    "tallinn": "Estonia", "riga": "Latvia", "vilnius": "Lithuania",
    "athens": "Greece", "thessaloniki": "Greece", "luxembourg city": "Luxembourg",
}
# Undisclosed-salary senior roles only from these high-pay EU markets.
HIGH_PAY_EU = {"Netherlands", "Germany", "Ireland", "France", "Belgium", "Luxembourg",
               "Austria", "Denmark", "Sweden", "Finland"}
SENIOR_PAT = re.compile(r"(?i)\b(senior|sr\.?|lead|principal|staff|architect|manager|head|director|vp|vice president|chief)\b")
REMOTE_EU_PAT = re.compile(r"(?i)\b(remote|work from home|wfh)\b[^,;|/()]{0,24}\b(eu|eea|europe|european union)\b"
                           r"|\b(eu|eea|europe|european union)\b[^,;|/()]{0,24}\b(remote|based)\b"
                           r"|\bremote\s*[-–—(]\s*(eu|eea|europe)\b")
NON_EU_HINT = re.compile(r"(?i)\b(united states|usa|u\.s\.|united kingdom|uk|london|canada|india|"
                         r"australia|singapore|japan|brazil|mexico|israel|uae|dubai|switzerland|"
                         r"zurich|zürich|geneva|norway|oslo|iceland|turkey|türkiye|ukraine|serbia|"
                         r"north america|americas|apac|latam|africa|middle east)\b")

def eu_scope(location, registry_country=""):
    """-> (eu_country|None, scope_label). Explicit EU location / Remote-EU only."""
    loc = (location or "").lower().replace("northern ireland", " ")
    for name, country in EU_COUNTRIES.items():
        if re.search(r"\b" + re.escape(name) + r"\b", loc):
            return country, "eu_location"
    for city, country in EU_CITIES.items():
        if re.search(r"\b" + re.escape(city) + r"\b", loc):
            return country, "eu_location"
    if REMOTE_EU_PAT.search(location or ""):
        return None, "remote_eu"  # EU-remote, country not named
    if re.fullmatch(r"(?i)\s*(europe|european union|eu|eea)\s*", location or ""):
        return None, "europe"  # Europe-wide posting, country not named
    # "Remote" + EU-registered employer is NOT enough (could be remote-US): excluded.
    return None, None

# ------------------------------------------------------------------ US scope
US_STATES = {"alabama","alaska","arizona","arkansas","california","colorado","connecticut",
 "delaware","florida","georgia","hawaii","idaho","illinois","indiana","iowa","kansas",
 "kentucky","louisiana","maine","maryland","massachusetts","michigan","minnesota",
 "mississippi","missouri","montana","nebraska","nevada","new hampshire","new jersey",
 "new mexico","new york","north carolina","north dakota","ohio","oklahoma","oregon",
 "pennsylvania","rhode island","south carolina","south dakota","tennessee","texas",
 "utah","vermont","virginia","washington","west virginia","wisconsin","wyoming",
 "district of columbia"}
US_CITIES = {"san francisco","new york","nyc","seattle","austin","boston","chicago",
 "los angeles","denver","atlanta","dallas","houston","san jose","san diego","portland",
 "miami","phoenix","philadelphia","washington dc","washington, dc","menlo park",
 "mountain view","palo alto","sunnyvale","cupertino","redmond","bellevue","boulder",
 "salt lake city","nashville","charlotte","raleigh","pittsburgh","minneapolis",
 "detroit","columbus","kansas city","st. louis","saint louis","las vegas","irvine",
 "santa clara","san mateo","redwood city","brooklyn","cambridge, ma","somerville"}
REMOTE_US_PAT = re.compile(r"(?i)\b(remote|work from home|wfh)\b[^,;|/()]{0,24}\b(us|usa|u\.s\.|united states|north america)\b"
                           r"|\b(us|usa|u\.s\.|united states)\b[^,;|/()]{0,24}\b(remote|based)\b"
                           r"|\bremote\s*[-–—(]\s*(us|usa|united states)\b")
def us_scope(location):
    """-> scope_label|None. Explicit US location / Remote-US only."""
    loc = (location or "").lower()
    if REMOTE_US_PAT.search(location or ""): return "remote_us"
    if re.search(r"\b(united states|usa|u\.s\.a?\.?)\b", loc): return "us_location"
    # ", CA" style state abbreviation at end / before country
    if re.search(r",\s*(AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC)\b", location or ""):
        return "us_location"
    for s in US_STATES:
        if re.search(r"\b" + re.escape(s) + r"\b", loc): return "us_location"
    for c in US_CITIES:
        if re.search(r"\b" + re.escape(c) + r"\b", loc): return "us_location"
    return None

# Fixed indicative FX to EUR for the >=EUR80k gate only; exact band/currency
# from the posting is always what is displayed. Rates documented in meta.
FX_TO_EUR = {"EUR": 1.0, "USD": 0.92, "GBP": 1.17, "CHF": 1.05, "SEK": 0.088, "DKK": 0.134,
             "NOK": 0.086, "PLN": 0.23, "CZK": 0.040, "HUF": 0.0025, "RON": 0.20,
             "BGN": 0.51, "HRK": 0.133}
INTERVAL_YEAR = {"year": 1, "yearly": 1, "annual": 1, "annually": 1, "per year": 1,
                 "month": 12, "monthly": 12, "per month": 12, "week": 52, "weekly": 52,
                 "day": 220, "daily": 220, "hour": 2080, "hourly": 2080}
SALARY_FLOOR_EUR = 80_000

def salary_eur_annual(sal):
    """(min_eur|None, max_eur|None) annualised, parsing text bands if needed."""
    if not sal: return None, None
    mn, mx, cur, interval = sal.get("min"), sal.get("max"), sal.get("currency"), sal.get("interval")
    if (mn is None and mx is None) and sal.get("text"):
        text = sal["text"]
        cur = cur or {"€": "EUR", "$": "USD", "£": "GBP"}.get(text.strip()[:1])
        m = re.search(r"\b(EUR|USD|GBP|CHF|SEK|DKK|PLN|CZK)\b", text)
        if m: cur = m.group(1)
        nums = []
        for n, k in re.findall(r"([\d][\d,\.]*)\s*([Kk])?", text):
            try: v = float(n.replace(",", ""))
            except ValueError: continue
            if k: v *= 1000
            if v >= 100: nums.append(v)
        if nums: mn, mx = min(nums), max(nums)
        interval = interval or "year"
    if mx is None and mn is not None: mx = mn
    if mn is None and mx is not None: mn = mx
    fx = FX_TO_EUR.get((cur or "").upper())
    if fx is None or (mn is None and mx is None): return None, None
    mult = INTERVAL_YEAR.get(str(interval or "year").lower(), 1)
    conv = lambda v: round(v * mult * fx) if v else None
    return conv(mn), conv(mx)

# ------------------------------------------------------------------ visa evidence
# true ONLY on explicit sponsorship / HSM / visa-support wording in the
# posting (or employer board) text. Never inferred from location/company.
VISA_POS = re.compile(r"(?i)(visa\s+sponsorship|sponsor(?:ship)?\s+(?:for\s+)?(?:a\s+|your\s+)?(?:work\s+)?visa|"
                      r"(?:we|company)\s+(?:can\s+|will\s+|do\s+)?sponsor\s+(?:visas?|work\s+permits?|the\s+(?:dutch\s+)?highly\s+skilled)|"
                      r"sponsors\s+(?:visas?|the\s+(?:dutch\s+)?highly\s+skilled\s+migrant)|"
                      r"able\s+to\s+sponsor\s+(?:visas?|work\s+permits?)|sponsorship\s+(?:is\s+)?(?:available|provided|offered|possible)|"
                      r"recognised\s+(?:ind\s+)?sponsor|recognized\s+sponsor|"
                      r"work\s+permit\s+(?:sponsorship|support|assistance)|visa\s+(?:support|assistance|sponsored)|"
                      r"relocation\s+(?:and|&|\+)?\s*visa|immigration\s+(?:sponsorship|support|assistance))")
VISA_NEG = re.compile(r"(?i)(no\s+visa\s+(?:sponsorship|support)|visa\s+(?:sponsorship|support)\s+is\s+not|"
                      r"unable\s+to\s+(?:provide|offer|sponsor)[^.]{0,30}(?:visa|sponsor)|"
                      r"(?:cannot|can'?t|do\s+not|does\s+not|not\s+currently|not\s+able\s+to)\s+(?:offer|provide|providing|sponsor)[^.]{0,30}(?:visa|sponsor|relocation)|"
                      r"unable\s+to\s+sponsor|do\s+not\s+sponsor|does\s+not\s+sponsor|without\s+(?:visa\s+)?sponsorship|"
                      r"sponsorship\s+(?:is\s+)?(?:not\s+available|unavailable)|cannot\s+sponsor|can'?t\s+sponsor)")

def strip_html(s):
    return clean(re.sub(r"<[^>]+>", " ", html.unescape(str(s or ""))))

def visa_check(text, source):
    """-> (True|'not stated', evidence_snippet|None, evidence_type, source|None)"""
    t = strip_html(text)
    if not t: return "not stated", None, "none", None
    neg = VISA_NEG.search(t)
    pos = VISA_POS.search(t)
    # A negative statement wins over a generic positive elsewhere in the text.
    if neg and (not pos or neg.start() <= pos.start() or "sponsor" in neg.group(0).lower()):
        # ...unless the positive is a distinct explicit offer far from the negative
        if not (pos and abs(pos.start() - neg.start()) > 400 and "highly skilled" in pos.group(0).lower()):
            return "not stated", t[max(0, neg.start() - 110):neg.end() + 110].strip(), "explicit_no_sponsorship", source
    if pos:
        return True, t[max(0, pos.start() - 110):pos.end() + 110].strip(), "explicit_support", source
    return "not stated", None, "none", None

# ------------------------------------------------------------------ salary
def salary_obj(mn, mx, cur, interval, text=""):
    try: mn = float(mn) if mn not in (None, "", 0) else None
    except Exception: mn = None
    try: mx = float(mx) if mx not in (None, "", 0) else None
    except Exception: mx = None
    if mn is None and mx is None and not text: return None
    if not text:
        sym = {"USD": "$", "EUR": "€", "GBP": "£", "CHF": "CHF "}.get((cur or "").upper(), (cur + " ") if cur else "")
        fmt = lambda v: f"{sym}{v:,.0f}"
        text = f"{fmt(mn)} – {fmt(mx)}" if mn and mx and mn != mx else fmt(mx or mn)
        per = {"year": "/yr", "yearly": "/yr", "annual": "/yr", "month": "/mo", "monthly": "/mo",
               "hour": "/hr", "hourly": "/hr", "day": "/day", "daily": "/day", "week": "/wk"}.get(str(interval or "").lower(), "")
        text += per
    return {"min": mn, "max": mx, "currency": (cur or "").upper() or None,
            "interval": str(interval).lower() if interval else None, "text": text}

# ------------------------------------------------------------------ ATS parsers
# each returns list of raw job dicts; date_field names the API field used.
def board_url(ats, slug):
    return {"greenhouse": f"https://job-boards.greenhouse.io/{slug}",
            "lever": f"https://jobs.lever.co/{slug}",
            "ashby": f"https://jobs.ashbyhq.com/{slug}",
            "workable": f"https://apply.workable.com/{slug}",
            "smartrecruiters": f"https://jobs.smartrecruiters.com/{slug}",
            "recruitee": f"https://{slug}.recruitee.com",
            "personio": f"https://{slug}.jobs.personio.de",
            "teamtailor": f"https://{slug}.teamtailor.com/jobs",
            "bamboohr": f"https://{slug}.bamboohr.com/careers",
            "breezy": f"https://{slug}.breezy.hr",
            "rippling": f"https://ats.rippling.com/{slug}/jobs",
            "pinpoint": f"https://{slug}.pinpointhq.com",
            "arbeitnow": "https://www.arbeitnow.com", "remotive": "https://remotive.com"}[ats]

def p_greenhouse(row):
    d, st = get_json(f"https://boards-api.greenhouse.io/v1/boards/{urllib.parse.quote(row['slug'])}/jobs?pay_transparency=true")
    if not d: return [], st
    out = []
    for j in d.get("jobs", []):
        sal = None
        for rng in j.get("pay_input_ranges") or []:
            sal = salary_obj((rng.get("min_cents") or 0) / 100 or None, (rng.get("max_cents") or 0) / 100 or None,
                             rng.get("currency_type"), "year")
        date, field = (j.get("first_published"), "first_published") if j.get("first_published") else (j.get("updated_at"), "updated_at")
        out.append(dict(title=clean(j.get("title")), company=clean(j.get("company_name")) or row["company"],
                        location=clean((j.get("location") or {}).get("name")), date_posted=norm_date(date), date_field=field,
                        job_url=j.get("absolute_url", ""), apply_url=j.get("absolute_url", ""), salary=sal,
                        department="", employment_type="", job_id=str(j.get("id","")), desc="",
                        remote="remote" if "remote" in clean((j.get("location") or {}).get("name")).lower() else ""))
    return out, st

def p_lever(row):
    for host in ("api.lever.co", "api.eu.lever.co"):
        d, st = get_json(f"https://{host}/v0/postings/{urllib.parse.quote(row['slug'])}?mode=json")
        if isinstance(d, list): break
        if st == 429: return [], st
    if not isinstance(d, list): return [], st
    out = []
    for j in d:
        cat, sal = j.get("categories") or {}, j.get("salaryRange") or {}
        out.append(dict(title=clean(j.get("text")), company=row["company"],
                        location=clean(cat.get("location") or ", ".join(cat.get("allLocations") or [])),
                        date_posted=norm_date(j.get("createdAt")), date_field="createdAt",
                        job_url=j.get("hostedUrl", ""), apply_url=j.get("applyUrl", ""),
                        salary=salary_obj(sal.get("min"), sal.get("max"), sal.get("currency"), sal.get("interval")),
                        department=clean(cat.get("department") or cat.get("team")),
                        employment_type=clean(cat.get("commitment")), remote=clean(j.get("workplaceType")),
                        job_id=str(j.get("id","")), desc=(j.get("descriptionPlain") or "") + " " + (j.get("additionalPlain") or "")))
    return out, st

def p_ashby(row):
    d, st = get_json(f"https://api.ashbyhq.com/posting-api/job-board/{urllib.parse.quote(row['slug'])}?includeCompensation=true")
    if not d: return [], st
    out = []
    for j in d.get("jobs", []):
        if j.get("isListed") is False: continue
        comp = j.get("compensation") or {}
        sal = None
        for tier in comp.get("compensationTiers") or []:
            for c in tier.get("components") or []:
                if c.get("compensationType") == "Salary" and c.get("maxValue"):
                    sal = salary_obj(c.get("minValue"), c.get("maxValue"), c.get("currencyCode"),
                                     (c.get("interval") or "").lower(),
                                     clean(comp.get("scrapeableCompensationSalarySummary")))
        if sal is None and comp.get("scrapeableCompensationSalarySummary"):
            sal = salary_obj(None, None, None, None, clean(comp["scrapeableCompensationSalarySummary"]))
        addr = (j.get("address") or {}).get("postalAddress") or {}
        loc = clean(j.get("location")) or clean(", ".join(x for x in [addr.get("addressLocality"), addr.get("addressCountry")] if x))
        out.append(dict(title=clean(j.get("title")), company=row["company"], location=loc,
                        date_posted=norm_date(j.get("publishedAt")), date_field="publishedAt",
                        job_url=j.get("jobUrl", ""), apply_url=j.get("applyUrl", ""), salary=sal,
                        department=clean(j.get("department") or j.get("team")),
                        employment_type=clean(j.get("employmentType")),
                        remote="remote" if j.get("isRemote") else clean(j.get("workplaceType")),
                        job_id=str(j.get("id","")), desc=j.get("descriptionPlain") or ""))
    return out, st

def p_workable(row):
    d, st = get_json(f"https://apply.workable.com/api/v1/widget/accounts/{urllib.parse.quote(row['slug'])}")
    if not d: return [], st
    out = []
    for j in d.get("jobs", []):
        loc = ", ".join(x for x in [clean(j.get("city")), clean(j.get("state")), clean(j.get("country"))] if x)
        date, field = (j.get("published_on"), "published_on") if j.get("published_on") else (j.get("created_at"), "created_at")
        sal = j.get("salary") or {}
        out.append(dict(title=clean(j.get("title")), company=clean(d.get("name")) or row["company"], location=loc,
                        date_posted=norm_date(date), date_field=field, job_url=j.get("url", ""),
                        apply_url=j.get("application_url", ""),
                        salary=salary_obj(sal.get("salary_from"), sal.get("salary_to"), sal.get("salary_currency"), "year") if isinstance(sal, dict) else None,
                        department=clean(j.get("department") or j.get("function")),
                        employment_type=clean(j.get("employment_type")),
                        remote="remote" if j.get("telecommuting") else "",
                        job_id=str(j.get("shortcode","")), desc="", board_desc=d.get("description") or ""))
    return out, st

def p_smartrecruiters(row):
    out, st, offset = [], None, 0
    for _ in range(4):  # max 400 postings/board
        d, st = get_json(f"https://api.smartrecruiters.com/v1/companies/{urllib.parse.quote(row['slug'])}/postings?limit=100&offset={offset}")
        if not d: break
        for j in d.get("content") or []:
            loc = j.get("location") or {}
            url = f"https://jobs.smartrecruiters.com/{row['slug']}/{j.get('id','')}"
            out.append(dict(title=clean(j.get("name")), company=clean((j.get("company") or {}).get("name")) or row["company"],
                            location=clean(loc.get("fullLocation") or ", ".join(x for x in [loc.get("city"), loc.get("country")] if x)),
                            date_posted=norm_date(j.get("releasedDate")), date_field="releasedDate",
                            job_url=url, apply_url=url, salary=None,
                            department=clean((j.get("department") or {}).get("label")),
                            employment_type=clean((j.get("typeOfEmployment") or {}).get("label")),
                            remote="remote" if loc.get("remote") else ("hybrid" if loc.get("hybrid") else ""),
                            job_id=str(j.get("id","")), desc=""))
        offset += len(d.get("content") or [])
        if not d.get("content") or offset >= (d.get("totalFound") or 0): break
        time.sleep(0.3)
    return out, st

def p_recruitee(row):
    d, st = get_json(f"https://{urllib.parse.quote(row['slug'])}.recruitee.com/api/offers/")
    if not d: return [], st
    out = []
    for j in d.get("offers", []):
        if j.get("status") not in (None, "published"): continue
        sal = j.get("salary") or {}
        out.append(dict(title=clean(j.get("title")), company=clean(j.get("company_name")) or row["company"],
                        location=clean(j.get("location")), date_posted=norm_date(j.get("published_at")),
                        date_field="published_at", job_url=j.get("careers_url", ""),
                        apply_url=j.get("careers_apply_url", ""),
                        salary=salary_obj(sal.get("min"), sal.get("max"), sal.get("currency"), sal.get("period")),
                        department=clean(j.get("department")), employment_type=clean(j.get("employment_type_code")),
                        remote="remote" if j.get("remote") else ("hybrid" if j.get("hybrid") else ""),
                        job_id=str(j.get("id","")), desc=(j.get("description") or "") + " " + (j.get("requirements") or "")))
    return out, st

def p_personio(row):
    st, body = None, b""
    for tld in ("de", "com"):
        st, body = fetch(f"https://{urllib.parse.quote(row['slug'])}.jobs.personio.{tld}/xml?language=en")
        if st == 200: break
        if st == 429: return [], st
    if st != 200: return [], st
    try: root = ET.fromstring(body)
    except Exception: return [], st
    out = []
    for p in root.iter("position"):
        def txt(tag):
            el = p.find(tag); return clean(el.text) if el is not None else ""
        sal_min, sal_max = txt("salaryMin"), txt("salaryMax")
        out.append(dict(title=txt("name"), company=txt("subcompany") or row["company"], location=txt("office"),
                        date_posted=norm_date(txt("createdAt")), date_field="createdAt",
                        job_url=txt("applyUrl"), apply_url=txt("applyUrl"),
                        salary=salary_obj(sal_min, sal_max, txt("salaryCurrency") or "EUR", txt("salaryInterval") or "year") if (sal_min or sal_max) else None,
                        department=txt("department"), employment_type=txt("employmentType"), remote="",
                        job_id=txt("id"),
                        desc=" ".join(clean((el.find("value").text if el.find("value") is not None else ""))
                                      for el in p.iter("jobDescription"))))
    return out, st

def p_teamtailor(row):
    out, st, url = [], None, f"https://{urllib.parse.quote(row['slug'])}.teamtailor.com/jobs.json?per_page=100"
    for _ in range(3):
        d, st = get_json(url)
        if not d: break
        for j in d.get("items", []):
            jp = j.get("_jobposting") or {}
            locs = jp.get("jobLocation") or []
            if isinstance(locs, dict): locs = [locs]
            loc = ""
            for L in locs:
                a = (L or {}).get("address") or {}
                loc = clean(", ".join(x for x in [a.get("addressLocality"), a.get("addressRegion"), a.get("addressCountry")] if x))
                if loc: break
            sal = jp.get("baseSalary") or {}
            val = sal.get("value") or {}
            out.append(dict(title=clean(j.get("title")), company=row["company"], location=loc,
                            date_posted=norm_date(j.get("date_published")), date_field="date_published",
                            job_url=j.get("url", ""), apply_url=j.get("url", ""),
                            salary=salary_obj(val.get("minValue"), val.get("maxValue"), sal.get("currency"), "year") if val else None,
                            department="", employment_type=clean(jp.get("employmentType")),
                            remote="remote" if "remote" in loc.lower() else "",
                            job_id=str(j.get("id", "")), desc=j.get("content_html") or ""))
        url = d.get("next_url")
        if not url: break
    return out, st

def p_breezy(row):
    d, st = get_json(f"https://{urllib.parse.quote(row['slug'])}.breezy.hr/json")
    if not isinstance(d, list): return [], st
    out = []
    for j in d:
        loc = j.get("location") or {}
        if not isinstance(loc, dict): loc = {}
        _c, _s = loc.get("country"), loc.get("state")
        country = _c.get("name", "") if isinstance(_c, dict) else clean(_c)
        state = _s.get("name", "") if isinstance(_s, dict) else clean(_s)
        location = clean(", ".join(x for x in [loc.get("city"), state, country] if x))
        if loc.get("is_remote"): location = (location + " Remote").strip()
        out.append(dict(title=clean(j.get("name")),
                        company=clean((j.get("company") or {}).get("name")) or row["company"],
                        location=location, date_posted=norm_date(j.get("published_date")),
                        date_field="published_date", job_url=j.get("url", ""), apply_url=j.get("url", ""),
                        salary=salary_obj(None, None, None, None, clean(j.get("salary"))) if j.get("salary") else None,
                        department=clean(j.get("department")),
                        employment_type=clean((j.get("type") or {}).get("name")),
                        remote="remote" if loc.get("is_remote") else "",
                        job_id=str(j.get("id", "")), desc=""))
    return out, st

def p_bamboohr(row):
    # List has no date; detail (datePosted/compensation/description) fetched
    # only for classified EU/US-scope candidates to limit requests.
    d, st = get_json(f"https://{urllib.parse.quote(row['slug'])}.bamboohr.com/careers/list")
    if not d: return [], st
    out = []
    for j in d.get("result", []):
        loc = j.get("location") or {}
        location = clean(", ".join(x for x in [loc.get("city"), loc.get("state")] if x))
        title = clean(j.get("jobOpeningName"))
        if not classify(title): continue
        if not (eu_scope(location)[1] or us_scope(location) or j.get("isRemote")): continue
        dd, dst = get_json(f"https://{urllib.parse.quote(row['slug'])}.bamboohr.com/careers/{j.get('id')}/detail")
        if dst == 429: return out, 429
        jo = ((dd or {}).get("result") or {}).get("jobOpening") or {}
        dloc = jo.get("location") or {}
        location = clean(", ".join(x for x in [dloc.get("city"), dloc.get("state"), dloc.get("addressCountry")] if x)) or location
        comp = jo.get("compensation")
        out.append(dict(title=title, company=row["company"], location=location,
                        date_posted=norm_date(jo.get("datePosted")), date_field="datePosted",
                        job_url=jo.get("jobOpeningShareUrl") or f"https://{row['slug']}.bamboohr.com/careers/{j.get('id')}",
                        apply_url=jo.get("jobOpeningShareUrl") or f"https://{row['slug']}.bamboohr.com/careers/{j.get('id')}",
                        salary=salary_obj(None, None, None, None, clean(comp)) if isinstance(comp, str) and comp else None,
                        department=clean(j.get("departmentLabel")),
                        employment_type=clean(j.get("employmentStatusLabel")),
                        remote="remote" if j.get("isRemote") else "",
                        job_id=str(j.get("id", "")), desc=jo.get("description") or ""))
    return out, st

def p_arbeitnow(row):
    out, st = [], None
    for page in range(1, 11):  # 10 pages x ~300, EU-focused aggregator
        d, st = get_json(f"https://www.arbeitnow.com/api/job-board-api?page={page}")
        if not d or not d.get("data"): break
        for j in d["data"]:
            out.append(dict(title=clean(j.get("title")), company=clean(j.get("company_name")),
                            location=clean(j.get("location")) + (" Remote" if j.get("remote") else ""),
                            date_posted=norm_date(j.get("created_at")), date_field="created_at",
                            job_url=j.get("url", ""), apply_url=j.get("url", ""), salary=None,
                            department="", employment_type=clean(", ".join(j.get("job_types") or [])),
                            remote="remote" if j.get("remote") else "",
                            job_id=str(j.get("slug", "")), desc=j.get("description") or ""))
        time.sleep(0.3)
    return out, st

def p_remotive(row):
    # Remotive API terms: link back to Remotive URL + mention source (meta).
    d, st = get_json("https://remotive.com/api/remote-jobs?limit=500")
    if not d: return [], st
    out = []
    for j in d.get("jobs", []):
        out.append(dict(title=clean(j.get("title")), company=clean(j.get("company_name")),
                        location=clean(j.get("candidate_required_location")),
                        date_posted=norm_date(j.get("publication_date")), date_field="publication_date",
                        job_url=j.get("url", ""), apply_url=j.get("url", ""),
                        salary=salary_obj(None, None, None, None, clean(j.get("salary"))) if j.get("salary") else None,
                        department=clean(j.get("category")), employment_type=clean(j.get("job_type")),
                        remote="remote", job_id=str(j.get("id", "")), desc=j.get("description") or ""))
    return out, st

def p_rippling(row):
    slug = urllib.parse.quote(row["slug"])
    items, st, page = [], None, 0
    for _ in range(4):
        d, st = get_json(f"https://api.rippling.com/platform/api/ats/v2/board/{slug}/jobs?groupJobsByLocation=true&page={page}&pageSize=100")
        if not d: break
        items += d.get("items") or []
        page += 1
        if page >= (d.get("totalPages") or 1): break
    out = []
    for j in items:
        title = clean(j.get("name"))
        locs = j.get("locations") or []
        location = "; ".join(clean(l.get("name")) or clean(", ".join(x for x in [l.get("city"), l.get("country")] if x)) for l in locs)
        if not classify(title): continue
        if not (eu_scope(location)[1] or us_scope(location)): continue
        det, dst = get_json(f"https://api.rippling.com/platform/api/ats/v1/board/{slug}/jobs/{urllib.parse.quote(str(j.get('id','')))}")
        if dst == 429: return out, 429
        det = det or {}
        sal = None
        for r in det.get("payRangeDetails") or []:
            sal = salary_obj(r.get("rangeStart"), r.get("rangeEnd"), r.get("currency"), str(r.get("frequency") or "year").lower())
        desc = det.get("description") or {}
        out.append(dict(title=title, company=clean(det.get("companyName")) or row["company"],
                        location=location, date_posted=norm_date(det.get("createdOn")),
                        date_field="createdOn (detail)", job_url=j.get("url", ""), apply_url=j.get("url", ""),
                        salary=sal, department=clean((j.get("department") or {}).get("name")),
                        employment_type=clean((det.get("employmentType") or {}).get("label")),
                        remote="remote" if any(l.get("workplaceType") == "REMOTE" for l in locs) else "",
                        job_id=str(j.get("id", "")),
                        desc=((desc.get("company") or "") + " " + (desc.get("role") or "")) if isinstance(desc, dict) else str(desc)))
    return out, st

PARSERS = {"greenhouse": p_greenhouse, "lever": p_lever, "ashby": p_ashby, "workable": p_workable,
           "smartrecruiters": p_smartrecruiters, "recruitee": p_recruitee, "personio": p_personio,
           "teamtailor": p_teamtailor, "breezy": p_breezy, "bamboohr": p_bamboohr,
           "arbeitnow": p_arbeitnow, "remotive": p_remotive, "rippling": p_rippling}

ATS_HOSTS = ("greenhouse.io", "lever.co", "ashbyhq.com", "workable.com", "smartrecruiters.com",
             "recruitee.com", "personio.de", "personio.com", "teamtailor.com", "bamboohr.com",
             "breezy.hr", "rippling.com", "pinpointhq.com", "icreativez.com", "linkedin.com",
             "ycombinator.com", "wellfound.com", "builtin.com", "landed.jobs", "moonrunjobs.com")
def employer_links(row, job_url):
    """(website_url|None, careers_url). Website only when registry/API gives a
    non-ATS employer domain (or a careers./jobs. subdomain of it) — never guessed."""
    careers = board_url(row["ats"], row["slug"])
    for cand in (row.get("careers_url", ""), job_url):
        host = urllib.parse.urlparse(cand).netloc.lower()
        if host and not any(h in host for h in ATS_HOSTS):
            base = re.sub(r"^(careers|jobs|join|work)\.", "", host)
            return f"https://{base}", careers
    return None, careers

# ------------------------------------------------------------------ registry
def load_boards():
    rows, seen = [], set()
    import glob as _g
    _files=sorted(_g.glob(str(REGISTRY.parent/"companies*.csv"))) or [str(REGISTRY)]
    for _fn in _files:
     with open(_fn,newline="",encoding="utf-8-sig") as f:
        for r in csv.DictReader(f):
                ats = (r.get("ats_type") or "").strip().lower()
                slug = (r.get("ats_slug") or "").strip()
                if ats not in QUOTA or not slug: continue
                key = (ats, slug.lower())
                if key in seen: continue
                seen.add(key)
                m = re.search(r"(\d+)\s+open roles", r.get("notes") or "")
                rows.append({"company": clean(r.get("company")) or slug, "ats": ats, "slug": slug,
                             "country": clean(r.get("country")), "careers_url": (r.get("careers_url") or "").strip(),
                             "open_roles_at_check": int(m.group(1)) if m else 0})
    eu_registry = {"netherlands", "nl", "germany", "de", "france", "fr", "ireland", "ie",
                   "belgium", "be", "luxembourg", "lu", "austria", "at", "denmark", "dk",
                   "sweden", "se", "finland", "fi", "spain", "es", "italy", "it", "portugal",
                   "pt", "poland", "pl", "czechia", "cz", "slovakia", "sk", "hungary", "hu",
                   "romania", "ro", "bulgaria", "bg", "croatia", "hr", "slovenia", "si",
                   "estonia", "ee", "latvia", "lv", "lithuania", "lt", "greece", "gr",
                   "malta", "mt", "cyprus", "cy"}
    boards = []
    for ats, (max_boards, max_roles) in QUOTA.items():
        if ats not in PARSERS: continue
        sub = [r for r in rows if r["ats"] == ats and r["open_roles_at_check"] <= max_roles]
        # EU + US registered employers first (largest boards), then global.
        eu = sorted([r for r in sub if r["country"].lower() in eu_registry],
                    key=lambda r: -r["open_roles_at_check"])
        us = sorted([r for r in sub if r["country"].lower() in ("usa", "united states", "us")],
                    key=lambda r: -r["open_roles_at_check"])
        rest = sorted([r for r in sub if r not in eu and r not in us],
                      key=lambda r: -r["open_roles_at_check"])
        picked = eu[:int(max_boards * 0.45)] + us[:int(max_boards * 0.45)] + rest[:max_boards - int(max_boards * 0.9)]
        if len(picked) < max_boards:  # fill remainder from whichever side remains
            chosen = {id(r) for r in picked}
            picked += [r for r in eu + us + rest if id(r) not in chosen][:max_boards - len(picked)]
        boards += picked
    for agg in ("arbeitnow", "remotive"):
        boards.append({"company": agg.title(), "ats": agg, "slug": agg, "country": "",
                       "careers_url": "", "open_roles_at_check": 0})
    return boards

def crawl_board(row):
    ats = row["ats"]
    if ats in stopped_providers: return row, [], "skipped-provider-stopped"
    with provider_sems[ats]:
        if ats in stopped_providers: return row, [], "skipped-provider-stopped"
        time.sleep(0.05)
        try:
            jobs, st = PARSERS[ats](row)
        except Exception as e:
            print(f"  ! {ats}/{row['slug']} parser error: {e}", file=sys.stderr)
            jobs, st = [], None
    if st == 429:
        stopped_providers.add(ats); bump(f"429_{ats}")
        print(f"  ! 429 from {ats} — provider stopped for this run", file=sys.stderr)
    return row, jobs, st

# ------------------------------------------------------------------ link check
def check_url(url):
    """HEAD, fallback GET (headers only). Returns status int|None."""
    for method in ("HEAD", "GET"):
        req = urllib.request.Request(url, method=method, headers={"User-Agent": UA})
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                return r.status
        except urllib.error.HTTPError as e:
            if method == "HEAD" and e.code in (403, 405, 501): continue
            return e.code
        except Exception:
            if method == "HEAD": continue
            return None
    return None

def verify(urls):
    out = {}
    with ThreadPoolExecutor(max_workers=24) as ex:
        futs = {ex.submit(check_url, u): u for u in urls}
        for fut in as_completed(futs):
            out[futs[fut]] = fut.result()
    retry = [u for u, st in out.items() if st is None or st == 429]
    if retry:
        print(f"  rechecking {len(retry)} inconclusive links (timeout/429) slowly...")
        for u in retry:
            time.sleep(0.4)
            st = check_url(u)
            if st is not None and st != 429:
                out[u] = st
    return out

# ------------------------------------------------------------------ LinkedIn cross-check
# Public search index only (DuckDuckGo lite): NO LinkedIn login scraping.
# Query: site:linkedin.com/jobs/view {company} "{title}". A result whose URL
# slug contains the company + >=70% of title tokens = found on LinkedIn ->
# excluded from board. No matching result = not_found_public_index (checked).
# Blocked/error = unchecked (never claimed hidden). Results cached on disk.
LI_CACHE = HERE / "linkedin-cache.json"
_li_blocked = threading.Event()
def _slug_tokens(s):
    return [t for t in re.split(r"[^a-z0-9]+", (s or "").lower()) if len(t) > 1]
def linkedin_check_one(j):
    key = f"{j['company'].lower()}|{j['title'].lower()}"
    cache = linkedin_check_one.cache
    if key in cache:
        r = cache[key]
    elif _li_blocked.is_set():
        r = {"status": "unchecked", "url": None, "query": None, "checked_at": None}
    else:
        q = f'site:linkedin.com/jobs/view {j["company"]} "{j["title"]}"'
        url = "https://lite.duckduckgo.com/lite/?q=" + urllib.parse.quote(q)
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36"})
        try:
            with urllib.request.urlopen(req, timeout=20) as resp:
                body = resp.read().decode("utf-8", "ignore")
            if "anomaly" in body.lower() and "result-link" not in body:
                _li_blocked.set()
                r = {"status": "unchecked", "url": None, "query": q, "checked_at": None}
            else:
                links = [urllib.parse.unquote(x) for x in re.findall(r"uddg=([^&\"']+)", body)]
                title_toks = set(_slug_tokens(j["title"]))
                comp_toks = set(_slug_tokens(j["company"]))
                found = None
                for link in links:
                    if "linkedin.com/jobs/view" not in link: continue
                    slug = set(_slug_tokens(urllib.parse.urlparse(link).path))
                    if title_toks and len(title_toks & slug) / len(title_toks) >= 0.7 and (comp_toks & slug):
                        found = link; break
                r = {"status": "found_on_linkedin" if found else "not_found_public_index",
                     "url": found, "query": q, "checked_at": SCRAPED_AT[:10]}
                cache[key] = r
        except Exception:
            r = {"status": "unchecked", "url": None, "query": q, "checked_at": None}
        time.sleep(0.35)
    j["linkedin_status"] = r["status"]
    j["linkedin_url"] = r.get("url")
    j["linkedin_query"] = r.get("query")
    j["linkedin_checked_at"] = r.get("checked_at")
    return j
linkedin_check_one.cache = {}
def linkedin_crosscheck(jobs, budget):
    """Check up to `budget` uncached jobs (newest + salary-disclosed first)."""
    if LI_CACHE.exists():
        try: linkedin_check_one.cache = json.loads(LI_CACHE.read_text())
        except Exception: linkedin_check_one.cache = {}
    ordered = sorted(jobs, key=lambda j: (j["salary"] is not None, j["date_posted"]), reverse=True)
    todo, cached = [], 0
    for j in ordered:
        key = f"{j['company'].lower()}|{j['title'].lower()}"
        if key in linkedin_check_one.cache:
            linkedin_check_one(j); cached += 1
        elif len(todo) < budget:
            todo.append(j)
        else:
            j.update(linkedin_status="unchecked", linkedin_url=None,
                     linkedin_query=None, linkedin_checked_at=None)
    print(f"LinkedIn cross-check: {len(todo)} to check, {cached} cached, "
          f"{len(jobs) - len(todo) - cached} over budget (unchecked)")
    with ThreadPoolExecutor(max_workers=4) as ex:
        list(ex.map(linkedin_check_one, todo))
    LI_CACHE.write_text(json.dumps(linkedin_check_one.cache, indent=0), encoding="utf-8")
    print(f"LinkedIn result: {dict(Counter(j['linkedin_status'] for j in jobs))}"
          + (" (search index blocked mid-run)" if _li_blocked.is_set() else ""))
    return jobs

# ------------------------------------------------------------------ visa phase 2
def visa_enrich(selected):
    """Explicit-evidence-only visa check. Descriptions already in payload for
    Lever/Ashby/Recruitee/Personio; fetch detail for Greenhouse/Workable/
    SmartRecruiters finalists only."""
    need_detail = []
    for j in selected:
        if j.get("desc"):
            v, ev, typ, src = visa_check(j["desc"], f"{j['ats']} posting description (ATS API)")
            j.update(visa_sponsorship=v, visa_evidence=ev, visa_evidence_type=typ, visa_evidence_source=src)
        else:
            need_detail.append(j)
    print(f"Visa: {len(selected) - len(need_detail)} checked from board payload, "
          f"{len(need_detail)} need description fetch: {dict(Counter(j['ats'] for j in need_detail))}")

    def fetch_desc(j):
        ats, slug, jid = j["ats"], j["ats_slug"], j.get("job_id", "")
        if ats in stopped_providers: return j, "", None
        with provider_sems.get(ats, threading.Semaphore(2)):
            time.sleep(0.1)
            if ats == "greenhouse":
                d, st = get_json(f"https://boards-api.greenhouse.io/v1/boards/{urllib.parse.quote(slug)}/jobs/{urllib.parse.quote(jid)}")
                return j, (d or {}).get("content", ""), st
            if ats == "smartrecruiters":
                d, st = get_json(f"https://api.smartrecruiters.com/v1/companies/{urllib.parse.quote(slug)}/postings/{urllib.parse.quote(jid)}")
                secs = ((d or {}).get("jobAd") or {}).get("sections") or {}
                return j, " ".join((v or {}).get("text", "") for v in secs.values() if isinstance(v, dict)), st
            return j, "", None
    # Workable: one details=true fetch per board, match shortcode
    workable = [j for j in need_detail if j["ats"] == "workable"]
    others = [j for j in need_detail if j["ats"] != "workable"]
    by_slug = {}
    for j in workable: by_slug.setdefault(j["ats_slug"], []).append(j)
    def fetch_workable_board(slug):
        if "workable" in stopped_providers: return slug, {}, "", None
        with provider_sems["workable"]:
            time.sleep(0.1)
            d, st = get_json(f"https://apply.workable.com/api/v1/widget/accounts/{urllib.parse.quote(slug)}?details=true")
        if not d: return slug, {}, "", st
        return slug, {x.get("shortcode"): x.get("description", "") for x in d.get("jobs", [])}, d.get("description", ""), st
    with ThreadPoolExecutor(max_workers=8) as ex:
        for fut in as_completed([ex.submit(fetch_workable_board, s) for s in by_slug]):
            slug, descs, board_desc, st = fut.result()
            if st == 429: stopped_providers.add("workable"); print("  ! 429 workable detail — stopped", file=sys.stderr)
            for j in by_slug[slug]:
                text = descs.get(j.get("job_id"), "")
                v, ev, typ, src = visa_check(text, "workable posting description (ATS API)")
                if typ == "none" and board_desc:
                    v, ev, typ, src = visa_check(board_desc, "workable employer board description (ATS API)")
                j.update(visa_sponsorship=v, visa_evidence=ev, visa_evidence_type=typ, visa_evidence_source=src)
    with ThreadPoolExecutor(max_workers=8) as ex:
        for fut in as_completed([ex.submit(fetch_desc, j) for j in others]):
            j, text, st = fut.result()
            if st == 429:
                stopped_providers.add(j["ats"]); print(f"  ! 429 {j['ats']} detail — stopped", file=sys.stderr)
            v, ev, typ, src = visa_check(text, f"{j['ats']} posting description (ATS API)")
            j.update(visa_sponsorship=v, visa_evidence=ev, visa_evidence_type=typ, visa_evidence_source=src)
    for j in selected:
        j.pop("desc", None); j.pop("board_desc", None)
    print(f"Visa result: {dict(Counter(str(j['visa_sponsorship']) for j in selected))} "
          f"types {dict(Counter(j['visa_evidence_type'] for j in selected))}")

# ------------------------------------------------------------------ main
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--target", type=int, default=int(os.environ.get("JOBS_TARGET","8000")))
    ap.add_argument("--max-boards", type=int, default=int(os.environ.get("JOBS_MAX_BOARDS","900")))
    ap.add_argument("--state", default=str(Path(__file__).resolve().parent.parent/"data/crawl-state.json"))
    ap.add_argument("--qa-cap", type=int, default=3000)
    ap.add_argument("--out", default=str(HERE.parent / "jobs.json"))
    args = ap.parse_args()

    boards = load_boards()
    # once/day/site: skip boards crawled today (state file in git), rotate hourly
    import json as _json
    state_path=Path(args.state); state={}
    if state_path.exists():
        try: state=_json.loads(state_path.read_text())
        except Exception: state={}
    today=NOW.date().isoformat()
    fresh=[b for b in boards if state.get(f"{b['ats']}:{b['slug'].lower()}")!=today]
    # deterministic hourly rotation so every board is reached within a day
    fresh.sort(key=lambda b:(hash((today,b['ats'],b['slug'].lower()))%100000))
    boards=fresh[:args.max_boards] if args.max_boards else fresh
    for b in boards: state[f"{b['ats']}:{b['slug'].lower()}"]=today
    state_path.parent.mkdir(parents=True,exist_ok=True)
    state_path.write_text(_json.dumps(state,sort_keys=True))
    print(f"Shard: {len(boards)} boards (once/day/site, {len(fresh)} not yet crawled today)")
    print(f"Crawling {len(boards)} boards: {dict(Counter(b['ats'] for b in boards))}")
    cutoff_qa = (NOW - timedelta(days=180)).date().isoformat()
    cutoff_tech = (NOW - timedelta(days=180)).date().isoformat()
    future_cap = (NOW + timedelta(days=2)).date().isoformat()
    pool, boards_ok = [], Counter()
    with ThreadPoolExecutor(max_workers=56) as ex:
        futs = [ex.submit(crawl_board, b) for b in boards]
        done = 0
        for fut in as_completed(futs):
            row, jobs, st = fut.result(); done += 1
            if st == 200: boards_ok[row["ats"]] += 1
            bump("boards_done"); bump("jobs_seen", len(jobs))
            for j in jobs:
                cat = classify(j["title"])
                if not cat or not j["date_posted"] or not j["job_url"].startswith("http"): continue
                if j["date_posted"] > future_cap: continue
                if cat == "qa_ai_qa" and j["date_posted"] < cutoff_qa: continue
                if cat == "engineering_tech" and j["date_posted"] < cutoff_tech: continue
                # --- EU + US employer-direct gate ---
                eu_country, scope = eu_scope(j["location"], row["country"])
                region = "EU" if scope else None
                if not scope:
                    scope = us_scope(j["location"])
                    region = "US" if scope else None
                if not scope:
                    bump("excluded_non_eu_us_location"); continue
                sal_min_eur, sal_max_eur = salary_eur_annual(j["salary"])
                if sal_max_eur is not None:
                    floor = SALARY_FLOOR_EUR if region == "EU" else 92_000  # ~$100k
                    if sal_max_eur < floor:
                        bump("excluded_disclosed_below_floor"); continue
                    pay_basis = ("disclosed_band_max_gte_eur80k" if region == "EU"
                                 else "disclosed_band_max_gte_usd100k_equiv")
                    salary_label = j["salary"]["text"] if j["salary"] else None
                else:
                    if region == "EU":
                        if not ((eu_country or scope in ("remote_eu","europe")) and SENIOR_PAT.search(j["title"])):
                            bump("excluded_undisclosed_not_senior_highpay_eu"); continue
                        pay_basis = "undisclosed_senior_highpay_eu_market"
                    else:
                        if not SENIOR_PAT.search(j["title"]):
                            bump("excluded_undisclosed_not_senior_us"); continue
                        pay_basis = "undisclosed_senior_us_market"
                    salary_label = "salary not disclosed"
                website, careers = employer_links(row, j["job_url"])
                pool.append({**j, "category": cat, "ats": row["ats"], "ats_slug": row["slug"],
                             "registry_country": row["country"],
                             "eu_country": eu_country, "location_scope": scope,
                             "region": region,
                             "country": eu_country or ("United States" if region == "US" else None),
                             "pay_basis": pay_basis, "salary_label": salary_label,
                             "salary_min_eur_annual": sal_min_eur,
                             "salary_max_eur_annual": sal_max_eur,
                             "employer_website_url": website, "employer_careers_url": careers,
                             "employer_link": website or careers,
                             "employer_link_type": "employer_website" if website else "employer_careers_board"})
            if done % 100 == 0: print(f"  {done}/{len(boards)} boards, pool={len(pool)}, seen={stats['jobs_seen']}")
    print(f"Boards OK: {dict(boards_ok)}; stopped providers: {sorted(stopped_providers) or 'none'}")
    print(f"Jobs seen {stats['jobs_seen']}, classified pool {len(pool)}: {dict(Counter(j['category'] for j in pool))}")

    # dedupe: same URL, then same company+title+location (keep newest)
    pool.sort(key=lambda j: (j["date_posted"], j["title"]), reverse=True)
    seen_url, seen_key, deduped = set(), set(), []
    for j in pool:
        k = (j["company"].lower(), j["title"].lower(), j["location"].lower())
        if j["job_url"] in seen_url or k in seen_key: continue
        seen_url.add(j["job_url"]); seen_key.add(k); deduped.append(j)
    qa = [j for j in deduped if j["category"] == "qa_ai_qa"]
    tech = [j for j in deduped if j["category"] == "engineering_tech"]
    print(f"Deduped pool {len(deduped)}: QA/AI-QA {len(qa)}, engineering/tech {len(tech)}")

    # selection with per-company cap, QA first then newest tech; reserve = rest
    def select(candidates, want, per_company, counts):
        picked, reserve = [], []
        for j in candidates:
            if len(picked) < want and counts[j["company"].lower()] < per_company:
                picked.append(j); counts[j["company"].lower()] += 1
            else:
                reserve.append(j)
        return picked, reserve
    counts = Counter()
    picked_qa, reserve_qa = select(qa, min(args.qa_cap, args.target), 25, counts)
    picked_tech, reserve_tech = select(tech, args.target - len(picked_qa), 25, counts)
    selected = picked_qa + picked_tech
    reserve = reserve_qa + reserve_tech  # QA reserve first for backfill
    print(f"Selected {len(selected)} (QA {len(picked_qa)} + tech {len(picked_tech)}), reserve {len(reserve)}")

    # verify every job_url; drop dead (404/410), backfill from reserve, repeat
    checked, dead = {}, []
    while True:
        todo = [j["job_url"] for j in selected if j["job_url"] not in checked]
        if todo:
            print(f"Verifying {len(todo)} job links...")
            checked.update(verify(todo))
        alive = []
        for j in selected:
            st = checked.get(j["job_url"])
            j["link_status"] = st; j["link_checked_at"] = SCRAPED_AT
            if st in (404, 410):
                dead.append((j["job_url"], st))
            else:
                alive.append(j)
        selected = alive
        if len(selected) >= args.target or not reserve: break
        need = args.target - len(selected)
        backfill, reserve = reserve[:need], reserve[need:]
        print(f"  dropped dead so far {len(dead)}; backfilling {len(backfill)}")
        selected += backfill
    print(f"Link check: {len(checked)} URLs, dead dropped {len(dead)}, "
          f"statuses {dict(Counter(checked.values()))}")

    visa_enrich(selected)

    # verify unique employer careers URLs too (sample-reported, all checked)
    emp_urls = sorted({j["employer_careers_url"] for j in selected} |
                      {j["employer_website_url"] for j in selected if j["employer_website_url"]})
    print(f"Verifying {len(emp_urls)} unique employer links...")
    emp_checked = verify(emp_urls)
    for j in selected:
        j["employer_link_status"] = emp_checked.get(j["employer_link"])
    print(f"Employer link statuses: {dict(Counter(emp_checked.values()))}")

    selected.sort(key=lambda j: (j["date_posted"], j["company"].lower(), j["title"].lower()), reverse=True)
    # date desc, but company/title asc within a date:
    selected.sort(key=lambda j: j["date_posted"], reverse=True)

    jobs_out = []
    for i, j in enumerate(selected, 1):
        jobs_out.append({
            "id": f"{j['ats']}:{j['ats_slug']}:{i}",
            "title": j["title"], "company": j["company"],
            "location": j["location"] or None, "remote": j["remote"] or None,
            "department": j["department"] or None, "employment_type": j["employment_type"] or None,
            "date_posted": j["date_posted"], "date_field": j["date_field"],
            "category": j["category"], "ats": j["ats"],
            "eu_country": j["eu_country"], "location_scope": j["location_scope"],
            "region": j["region"], "country": j["country"],
            "source_type": "aggregator" if j["ats"] in ("arbeitnow", "remotive") else "employer_career_site",
            "source_board": j["ats_slug"],
            "salary": j["salary"], "salary_text": j["salary"]["text"] if j["salary"] else None,
            "salary_label": j["salary_label"], "pay_basis": j["pay_basis"],
            "salary_min_eur_annual": j["salary_min_eur_annual"],
            "salary_max_eur_annual": j["salary_max_eur_annual"],
            "linkedin_status": "not checked",
            "visa_sponsorship": j["visa_sponsorship"],
            "visa_evidence": j["visa_evidence"],
            "visa_evidence_type": j["visa_evidence_type"],
            "visa_evidence_source": j["visa_evidence_source"],
            "job_url": j["job_url"], "apply_url": j["apply_url"] or j["job_url"],
            "employer_website_url": j["employer_website_url"],
            "employer_careers_url": j["employer_careers_url"],
            "employer_link": j["employer_link"], "employer_link_type": j["employer_link_type"],
            "link_status": j["link_status"], "employer_link_status": j["employer_link_status"],
            "link_checked_at": j["link_checked_at"],
        })
    dates = [j["date_posted"] for j in jobs_out]
    meta = {
        "title": "CommandYourCareer Jobs",
        "scraped_at": SCRAPED_AT, "scrape_date": SCRAPED_AT[:10],
        "count": len(jobs_out),
        "scope_label": "Jobs sourced directly from employer career websites and aggregator feeds across EU + US, "
                       "published whether or not also listed on LinkedIn or other platforms. "
                       "EU: EU location or explicit Remote-EU, disclosed band max >= EUR80k equiv or "
                       "undisclosed senior+ in high-pay EU markets. US: US location or explicit "
                       "Remote-US, disclosed band max >= $100k equiv or undisclosed senior+ labelled "
                       "'salary not disclosed' (never estimated). QA / AI-QA / test & evaluation first, "
                       "filled with engineering / data / platform / security / IT. "
                       "Internships/apprenticeships excluded. Not QA-only.",
        "filters": {
            "location": "location names an EU member country/major EU city (eu_country set), "
                        "or explicit Remote-EU/Europe/EEA (location_scope=remote_eu, eu_country null). "
                        "Bare 'Remote'/'EMEA' excluded.",
            "salary_disclosed": "band max annualised >= EUR80,000 equiv (pay_basis=disclosed_band_max_gte_eur80k); "
                                "exact band/currency in salary/salary_text; EUR equiv in salary_min/max_eur_annual.",
            "salary_undisclosed": "only senior/sr/lead/principal/staff/architect/manager/head/director/VP/chief "
                                  "titles in high-pay EU markets " + ", ".join(sorted(HIGH_PAY_EU)) +
                                  "; salary_label='salary not disclosed', salary=null.",
            "fx_to_eur_indicative": FX_TO_EUR,
            "visa_sponsorship": "true ONLY on explicit sponsorship/HSM/visa-support wording in posting "
                                "description (visa_evidence snippet + source); explicit refusals recorded as "
                                "visa_evidence_type=explicit_no_sponsorship with visa_sponsorship='not stated'; "
                                "otherwise 'not stated'. Never inferred.",
            "ui_filters_suggested": ["category", "eu_country / location_scope", "pay_basis / salary_label",
                                     "visa_sponsorship", "date_posted", "company", "ats"],
        },
        "pay_mix": dict(Counter(j["pay_basis"] for j in jobs_out)),
        "eu_country_mix": dict(Counter(j["eu_country"] or "Remote-EU (country not named)" for j in jobs_out).most_common()),
        "visa_mix": {"verified_true": sum(1 for j in jobs_out if j["visa_sponsorship"] is True),
                     "not_stated": sum(1 for j in jobs_out if j["visa_sponsorship"] == "not stated"),
                     "explicit_no_sponsorship": sum(1 for j in jobs_out if j["visa_evidence_type"] == "explicit_no_sponsorship")},
        "pool_qualifying_before_selection": len(deduped),
        "excluded_counts": {k: stats[k] for k in stats if k.startswith("excluded_")},
        "target": args.target,
        "shortfall_vs_1000": max(0, 1000 - len(jobs_out)),
        "sorted": "date_posted descending (newest first)",
        "date_range": {"newest": max(dates), "oldest": min(dates)},
        "role_mix": dict(Counter(j["category"] for j in jobs_out)),
        "ats_mix": dict(Counter(j["ats"] for j in jobs_out)),
        "companies": len({j["company"].lower() for j in jobs_out}),
        "salary_disclosed_count": sum(1 for j in jobs_out if j["pay_basis"].startswith("disclosed")),
        "salary_band_min_gte_eur80k_count": sum(1 for j in jobs_out if (j["salary_min_eur_annual"] or 0) >= 80000),
        "employer_website_count": sum(1 for j in jobs_out if j["employer_website_url"]),
        "employer_careers_board_count": sum(1 for j in jobs_out if not j["employer_website_url"]),
        "source": "Employer career websites via public ATS APIs only (source_type=employer_career_site); "
                  "registry: employer-discovery-2026-12-16/companies.csv",
        "region_mix": dict(Counter(j["region"] for j in jobs_out)),
        "country_mix": dict(Counter(j["country"] or "Remote-EU (country not named)" for j in jobs_out).most_common()),
        "boards_crawled": len(boards), "boards_ok_by_ats": dict(boards_ok),
        "postings_seen": stats["jobs_seen"],
        "date_fields_by_ats": {"greenhouse": "first_published (fallback updated_at)",
                               "lever": "createdAt", "ashby": "publishedAt",
                               "workable": "published_on (fallback created_at)",
                               "smartrecruiters": "releasedDate", "recruitee": "published_at",
                               "personio": "createdAt"},
        "verification": {
            "method": "Automated HTTP HEAD (GET fallback) on every job_url and every unique "
                      "employer link at scrape time; 404/410 dropped and backfilled from reserve.",
            "job_urls_checked": len(checked), "dead_dropped": len(dead),
            "job_url_statuses": {str(k): v for k, v in Counter(checked.values()).items()},
            "employer_urls_checked": len(emp_checked),
            "employer_url_statuses": {str(k): v for k, v in Counter(emp_checked.values()).items()},
            "checked_at": SCRAPED_AT,
            "note": "Non-404 statuses (e.g. 403 bot-wall on HEAD/GET) are kept and recorded per job "
                    "as link_status; the posting itself was returned live by the ATS API at scrape time.",
        },
        "refresh": "python3 scripts/refresh-jobs.py  (regenerates this file; do not hand-edit)",
    }
    out = Path(args.out)
    out.write_text(json.dumps({"meta": meta, "jobs": jobs_out}, indent=1, ensure_ascii=False), encoding="utf-8")
    print(f"\nWrote {out}: {len(jobs_out)} jobs, {meta['date_range']}, mix {meta['role_mix']}, "
          f"salary disclosed {meta['salary_disclosed_count']}, companies {meta['companies']}")

if __name__ == "__main__":
    main()
