# Job Command Center Pro
Corporate-grade rebuild inspired by crchalfant/Job-Search-Autopilot (Kanban tiers, Health/source analytics, Skipped reasons), adapted to Suresh's 30-day mission.
- Lanes: In Progress / Applied / Shortlisted / Rejected / Closed; click card → right panel (resume, salary, skills, prep, chances, next step)
- Live countdown every second to 13 Jan 2027; today 100 EU + 100 USA mission bars
- Funnel, velocity KPIs, salary leaderboard, source health, skipped reasons, 30-day plan
- No personal phone/address/email in the app
## Deploy (GitHub + Vercel)
npm install && npm run build
Push to GitHub repo `job-command-center`, import in Vercel (framework: Vite, output: dist). vercel.json included.
## Update data
Edit src/data.ts (jobs array) — move `lane` as applications progress; redeploy / hourly sync commits.

## Recruiter-email evidence rule
Any card moved to **Rejected / Shortlisted / Interview Scheduled** must carry `evidence:{kind,from,date,subject,body}` with the ORIGINAL recruiter/company email, shown in the right panel. Rabobank rejection (8 Dec 2026) is seeded as the example. Hourly Gmail sync attaches evidence on lane move; personal footer lines are stripped.
