# Security review (OWASP-style, 2026-12-19)
- XSS: site escapes all job fields via esc() before innerHTML; verified in index.html.
- Headers live: CSP frame-ancestors none, X-Frame-Options DENY, nosniff, Referrer-Policy, Permissions-Policy, HSTS (Vercel).
- Clickjacking: DENY + frame-ancestors none.
- Open redirect: no redirect endpoint; apply links are employer/ATS URLs from APIs, rel=noopener.
- Dependencies: core pipeline Python stdlib only, zero deps to audit.
- Secrets scan: grep api_key/secret/password/token patterns — none in repo.
- Rate limit: crawler per-provider semaphore + 429 stop; API rate-limit in landing /api (120/min).
- 'artex' tool: not available/identified in this environment; used manual OWASP checks + header verification.
