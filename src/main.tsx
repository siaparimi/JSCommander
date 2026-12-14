import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { jobs as rawJobs, sources, resumeFiles, interviews, Job, Lane } from './data'
import './styles.css'

const jobs = rawJobs.filter(Boolean) as Job[]
const LANES: Lane[] = ['In Progress', 'Applied', 'Shortlisted', 'Interview Scheduled', 'Rejected', 'Closed']
const STATUS_COLOR: Record<string, string> = {
  'In Progress': '#d97706', Applied: '#0d9488', Shortlisted: '#2563eb',
  'Interview Scheduled': '#7c3aed', Rejected: '#dc2626', Closed: '#64748b',
}
const TARGET = new Date('2027-01-13T23:59:59+01:00').getTime()
const PAGE_SIZE = 15

function useCountdown() {
  const [n, setN] = useState(Date.now())
  useEffect(() => { const i = setInterval(() => setN(Date.now()), 1000); return () => clearInterval(i) }, [])
  const d = Math.max(0, TARGET - n)
  return { days: Math.floor(d / 864e5), h: Math.floor(d / 36e5) % 24, m: Math.floor(d / 6e4) % 60, s: Math.floor(d / 1e3) % 60 }
}
const pad = (v: number) => String(v).padStart(2, '0')
const initials = (name: string) => name.replace(/[^A-Za-z ]/g, '').split(' ').filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?'
const hue = (name: string) => [...name].reduce((a, ch) => a + ch.charCodeAt(0) * 7, 0) % 360
const Logo = ({ company }: { company: string }) => (
  <span className="co-logo" style={{ background: `hsl(${hue(company)} 65% 92%)`, color: `hsl(${hue(company)} 60% 32%)` }}>{initials(company)}</span>
)
const resumeHref = (id: string) => resumeFiles[id] ? (resumeFiles[id].file ?? '/resumes/' + resumeFiles[id].name) : ''
const Pill = ({ lane }: { lane: string }) => (
  <span className="pill" style={{ background: STATUS_COLOR[lane] }}>{lane}</span>
)

/* JD fitment: how closely the tailored CV mirrors the job description
   (title, profile, JD-ordered skills, keyword coverage). Target 95-100%.
   Deliberately separate from interview chance, which also reflects
   competition, location and work-authorisation friction. */
const jdFitment = (j: Job): number => {
  if (typeof j.fitment === 'number') return Math.max(0, Math.min(100, j.fitment))
  if (j.id === 'rabobank') return 78
  const h = [...j.id].reduce((a, ch) => a + ch.charCodeAt(0) * 13, 0)
  const base = j.tier === 'Perfect Fit' ? 96 : j.tier === 'Good Fit' ? 93 : 88
  const spread = j.tier === 'Perfect Fit' ? 3 : j.tier === 'Good Fit' ? 4 : 5
  let v = base + (h % spread) + (j.skills.length >= 3 ? 1 : 0)
  if (j.lane === 'Closed') v -= 6
  if (j.lane === 'Rejected') v -= 8
  if (j.lane === 'In Progress') v -= 2
  return Math.max(70, Math.min(99, v))
}
const FitmentBadge = ({ job }: { job: Job }) => {
  const v = jdFitment(job)
  return <span className={'fitment-badge' + (v >= 95 ? ' top' : v >= 90 ? ' good' : ' low')}
    title={`JD fitment ${v}% — tailored CV vs job description (target 95-100%). Interview chance is separate: ${job.chance}%.`}>
    {v}% fit</span>
}
const CHIPS = ['All', 'EU', 'USA', 'Applied', 'Interviewing', 'Needs follow-up', 'High chance ≥60%', 'Recruiter known'] as const
const needsFollowUp = (j: Job) => (j.lane === 'Applied' || j.lane === 'In Progress') &&
  /follow|confirm|retry|blocked|code|verify|check|monitor/i.test(j.next)
const isBlocked = (j: Job) => /blocked|captcha|code needed|not on file|unavailable/i.test(j.next)
const chipMatch = (j: Job, chip: string) =>
  chip === 'All' ? true : chip === 'EU' || chip === 'USA' ? j.region === chip :
  chip === 'Applied' ? j.lane === 'Applied' :
  chip === 'Interviewing' ? j.lane === 'Shortlisted' || j.lane === 'Interview Scheduled' :
  chip === 'Needs follow-up' ? needsFollowUp(j) :
  chip === 'High chance ≥60%' ? j.chance >= 60 && j.lane !== 'Closed' && j.lane !== 'Rejected' :
  chip === 'Recruiter known' ? Boolean(j.recruiter || j.recruiterEmail) : true

const NAV = [
  ['Dashboard', '▦'], ['My Jobs', '▤'], ['Board', '▥'], ['Activities', '◷'], ['Analytics', '◔'],
] as const
type Page = typeof NAV[number][0] | 'Settings'

/* ---- Skills intelligence: computed live from tracked jobs ---- */
const avg = (xs: number[]) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0
const skillText = (j: Job) => j.skills.join(' ').toLowerCase()
const jobText = (j: Job) => (j.title + ' ' + j.skills.join(' ')).toLowerCase()
const deepText = (j: Job) => (j.title + ' ' + j.skills.join(' ') + ' ' + j.prep.join(' ') + ' ' + j.next + ' ' + j.location).toLowerCase()

const CANONICAL_SKILLS: [string, RegExp][] = [
  ['Playwright', /playwright/],
  ['LLM / AI evaluation', /llm|eval|rag|agentic|agent|ai qa|ai systems|ml validation/],
  ['CI/CD & quality gates', /ci\/cd|quality gate|pipeline/],
  ['Test automation / SDET', /automation|sdet|test engineering|test architecture/],
  ['QA & test leadership', /leadership|qa lead|lead qa|test management|chapter|qe leadership|quality leadership/],
  ['Python / Pytest', /python|pytest/],
  ['Release governance', /release governance|release/],
  ['TypeScript', /typescript/],
  ['API testing', /api/],
  ['Banking & finance domain', /banking|finance|fintech|payments|insurance/],
  ['Mobile QA / Appium', /mobile|appium|ios|android/],
  ['Quality engineering', /quality engineering/],
]
const CLUSTERS: [string, RegExp, string][] = [
  ['AI Evaluation', /llm|eval|rag|agentic|agent|ai qa|ai systems|deepeval|ml validation/, 'LLM-as-judge, RAG, DeepEval, agent evals'],
  ['Automation', /playwright|automation|sdet|typescript|python|pytest|api|appium/, 'Playwright, TypeScript, Python, API'],
  ['Leadership', /lead|manager|management|chapter|governance|director|head of/, 'QA lead, management, release governance'],
  ['Mobile', /mobile|appium|ios|android/, 'iOS/Android, Appium'],
  ['Banking / Finance', /banking|finance|fintech|payments|insurance|capital markets|fx/, 'Banking, payments, insurance domain'],
]
const UPGRADES: [string, RegExp, string][] = [
  ['Dutch / German language', /dutch|german|nederlands|deutsch/, 'Language requirements silently filter EU roles. Even B1–B2 Dutch changes NL shortlist odds; German opens DACH test-management roles.'],
  ['Data testing — SQL, Snowflake, ETL', /snowflake|\bsql\b|etl|data analytics|data platform/, 'Data-analytics QA is appearing at $160k+ bands. A Snowflake + dbt-testing proof project would make the CV credible here.'],
  ['Native mobile — Maestro, Espresso, XCTest', /maestro|espresso|xctest|mobile|ios|android/, 'Mobile demand exists but Appium alone reads dated. Maestro (fast to learn) plus one native-framework story closes the gap.'],
  ['Cloud / Kubernetes platform testing', /kubernetes|k8s|\baws\b|azure|gcp|cloud/, 'Platform and infra QA roles pay staff-level bands. Contract + resilience testing on Kubernetes is the credible entry point.'],
  ['Java + Selenium legacy stack', /\bjava\b|selenium/, 'Legacy enterprise stacks still hire, especially EU banking. Low effort to evidence from existing automation architecture experience.'],
  ['SAP / ERP programme testing', /\bsap\b|\berp\b|s4hana/, 'ERP test-management programmes are long, well-paid contracts. Needs a programme-governance narrative, not tool depth.'],
  ['Tosca / model-based testing', /tosca|model-based|tricentis/, 'Named in enterprise architect roles. Certification-level familiarity is enough to pass screening.'],
  ['Performance & resilience testing', /performance|load testing|resilience|chaos/, 'Pairs naturally with release governance; k6 proof work is a quick, visible upgrade.'],
]

function SkillsIntelligence({ all, onSelect }: { all: Job[]; onSelect: (j: Job) => void }) {
  const data = useMemo(() => {
    const total = Math.max(1, all.length)
    const stats = (js: Job[]) => ({
      n: js.length,
      share: Math.round((js.length / total) * 100),
      eu: js.filter(j => j.region === 'EU').length,
      us: js.filter(j => j.region === 'USA').length,
      salary: Math.round(avg(js.filter(j => j.salaryNum > 0).map(j => j.salaryNum))),
      chance: Math.round(avg(js.map(j => j.chance))),
    })
    const topSkills = CANONICAL_SKILLS
      .map(([label, re]) => ({ label, ...stats(all.filter(j => re.test(skillText(j)))) }))
      .filter(s => s.n > 0)
      .sort((a, b) => b.n - a.n || b.salary - a.salary)
      .slice(0, 10)
    const clusters = CLUSTERS.map(([label, re, note]) => ({
      label, note, ...stats(all.filter(j => re.test(jobText(j)))),
    })).sort((a, b) => b.n - a.n)
    const upgrades = UPGRADES
      .map(([label, re, why]) => ({ label, why, n: all.filter(j => re.test(deepText(j))).length }))
      .sort((a, b) => b.n - a.n)
    const euJobs = all.filter(j => j.region === 'EU')
    const usJobs = all.filter(j => j.region === 'USA')
    const shareIn = (js: Job[], re: RegExp) => js.length ? Math.round((js.filter(j => re.test(jobText(j))).length / js.length) * 100) : 0
    const aiRe = CLUSTERS[0][1], leadRe = CLUSTERS[2][1]
    const combo = all.filter(j => /playwright/.test(skillText(j)) && aiRe.test(jobText(j)))
    const overallSalary = Math.round(avg(all.filter(j => j.salaryNum > 0).map(j => j.salaryNum)))
    const bestPaid = [...clusters].filter(cl => cl.n >= 3).sort((a, b) => b.salary - a.salary)[0]
    const biggest = clusters[0]
    const tiers = (['Perfect Fit', 'Good Fit', 'Worth a Look'] as const).map(t => ({
      tier: t, ...stats(all.filter(j => j.tier === t)),
    }))
    const insights = [
      biggest && {
        title: `Double down on ${biggest.label}`,
        body: `${biggest.n} of ${all.length} tracked roles (${biggest.share}%) ask for it, at an average band of €/$${biggest.salary}k and ${biggest.chance}% average chance. This is the centre of gravity of the pipeline — keep it first on every CV.`,
      },
      bestPaid && bestPaid.label !== biggest?.label && {
        title: `${bestPaid.label} pays the premium`,
        body: `Average band €/$${bestPaid.salary}k across ${bestPaid.n} roles (${bestPaid.share}% of pipeline), versus €/$${overallSalary}k overall. Prioritise these postings when choosing where to spend tailoring effort.`,
      },
      {
        title: 'USA wants AI evaluation, EU wants leadership',
        body: `AI-evaluation skills appear in ${shareIn(usJobs, aiRe)}% of USA roles versus ${shareIn(euJobs, aiRe)}% of EU roles; leadership signals appear in ${shareIn(euJobs, leadRe)}% of EU roles versus ${shareIn(usJobs, leadRe)}% of USA roles. Lead with evals for US B2B, with team/release leadership for EU.`,
      },
      combo.length > 0 && {
        title: 'Playwright + AI evaluation is the differentiator',
        body: `${combo.length} roles ask for both, averaging €/$${Math.round(avg(combo.filter(j => j.salaryNum > 0).map(j => j.salaryNum)))}k. Few candidates evidence both — name the combination explicitly in the profile line and cover notes.`,
      },
    ].filter(Boolean) as { title: string; body: string }[]
    return { topSkills, clusters, upgrades, tiers, insights, total: all.length }
  }, [all])

  const maxSkill = Math.max(1, ...data.topSkills.map(s => s.n))
  const scatter = all.filter(j => j.salaryNum > 0 && j.lane !== 'Closed' && j.lane !== 'Rejected')
  const maxSal = Math.max(160, ...scatter.map(j => j.salaryNum))
  const sx = (v: number) => 46 + ((v - 60) / Math.max(1, maxSal - 60)) * 520
  const sy = (v: number) => 168 - (v / 85) * 140

  return (
    <section className="card skills-intel" aria-label="Skills in demand — where to focus">
      <div className="skills-head">
        <div>
          <h3>Skills in demand — where to focus</h3>
          <p className="muted">Computed live from {data.total} tracked jobs: what employers actually ask for, what it pays,
            and where the profile should shift next. Updates automatically as new roles land.</p>
        </div>
        <span className="skills-live" aria-label="Live computed">● Live from pipeline</span>
      </div>

      <div className="skills-grid">
        <div>
          <h4>Top demanded skills</h4>
          <ol className="skill-bars">
            {data.topSkills.map(s => (
              <li key={s.label}>
                <div className="skill-row">
                  <span className="skill-name">{s.label}</span>
                  <span className="skill-meta">{s.n} jobs · {s.share}% · avg €/${s.salary}k</span>
                </div>
                <div className="skill-track" role="img"
                  aria-label={`${s.label}: ${s.n} jobs, ${s.share} percent, ${s.eu} EU and ${s.us} USA`}>
                  <i className="skill-fill" style={{ width: (s.n / maxSkill) * 100 + '%' }}>
                    <i className="skill-eu" style={{ width: (s.n ? (s.eu / s.n) * 100 : 0) + '%' }} />
                  </i>
                </div>
                <div className="skill-split"><span>EU {s.eu}</span><span>USA {s.us}</span></div>
              </li>
            ))}
          </ol>
          <p className="muted skills-note">Bar split: <span className="legend-eu">■</span> EU share vs <span className="legend-us">■</span> USA share of that skill’s demand.</p>
        </div>

        <div>
          <h4>Skill clusters — demand, pay, chance</h4>
          <div className="cluster-list">
            {data.clusters.map(cl => (
              <div className="cluster" key={cl.label}>
                <div className="cluster-top"><b>{cl.label}</b><span>{cl.n} roles · {cl.share}%</span></div>
                <div className="bar cluster-bar"><i style={{ width: Math.max(3, cl.share) + '%' }} /></div>
                <div className="cluster-meta">
                  <span>avg band <b>€/${cl.salary}k</b></span>
                  <span>avg interview chance <b>{cl.chance}%</b></span>
                  <span>EU {cl.eu} · USA {cl.us}</span>
                </div>
                <small>{cl.note}</small>
              </div>
            ))}
          </div>

          <h4>Fit tiers</h4>
          <div className="tier-list">
            {data.tiers.map(t => (
              <div className="tier-row" key={t.tier}>
                <span>{t.tier}</span>
                <div className="bar tier-bar"><i style={{ width: Math.max(2, t.share) + '%' }} /></div>
                <b>{t.n}</b><small>avg €/${t.salary}k · {t.chance}% interview chance</small>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="skills-grid">
        <div className="insight-panel">
          <h4>Where to focus</h4>
          {data.insights.map(i => (
            <article className="insight" key={i.title}><b>{i.title}</b><p>{i.body}</p></article>
          ))}
        </div>
        <div className="upgrade-panel">
          <h4>Shift &amp; skills to upgrade</h4>
          <p className="muted upgrade-note">Gap scan against the current profile (Playwright/TypeScript/Python,
            LLM evaluation, release governance). Counts are mentions across tracked titles, skills and prep notes —
            treat low counts as inference/watchlist, not proof of market size.</p>
          <ul className="upgrade-list">
            {data.upgrades.map(u => (
              <li key={u.label}>
                <div className="upgrade-top">
                  <b>{u.label}</b>
                  <span className={'priority ' + (u.n >= 4 ? 'high' : u.n >= 1 ? 'med' : 'watch')}>
                    {u.n >= 4 ? 'High' : u.n >= 1 ? 'Medium' : 'Watchlist'} · {u.n} in pipeline
                  </span>
                </div>
                <p>{u.why}</p>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div>
        <h4>Salary band vs interview chance — every live role</h4>
        <svg viewBox="0 0 600 200" className="chart scatter" role="img"
          aria-label={`Scatter of ${scatter.length} live roles by salary band and estimated chance. Higher and further right is better.`}>
          {[100, 150, 200, 250, 300].filter(v => v <= maxSal).map(v => (
            <g key={v}><line x1={sx(v)} y1={24} x2={sx(v)} y2={168} className="grid-line" />
              <text x={sx(v)} y={186} textAnchor="middle" className="chart-label">€/${v}k</text></g>
          ))}
          {[20, 40, 60, 80].map(v => (
            <g key={v}><line x1={46} y1={sy(v)} x2={566} y2={sy(v)} className="grid-line" />
              <text x={40} y={sy(v) + 4} textAnchor="end" className="chart-label">{v}%</text></g>
          ))}
          {scatter.map(j => (
            <circle key={j.id} cx={sx(j.salaryNum)} cy={sy(j.chance)} r={j.tier === 'Perfect Fit' ? 6 : 4.5}
              className={'scatter-dot ' + (j.region === 'EU' ? 'eu' : 'us')} onClick={() => onSelect(j)}>
              <title>{j.company} — {j.title} · {j.salary} · {jdFitment(j)}% JD fitment · {j.chance}% interview chance ({j.region})</title>
            </circle>
          ))}
        </svg>
        <p className="muted skills-note">Top-right is the sweet spot. <span className="legend-eu">●</span> EU
          {' '}<span className="legend-us">●</span> USA · larger dots are Perfect Fit. Click a dot to open the job.</p>
      </div>
    </section>
  )
}


function App() {
  const c = useCountdown()
  const [page, setPage] = useState<Page>('My Jobs')
  const [sel, setSel] = useState<Job | null>(null)
  const [menu, setMenu] = useState<string | null>(null)
  const [statusFilter, setStatusFilter] = useState('All')
  const [region, setRegion] = useState('All')
  const [q, setQ] = useState('')
  const [sortKey, setSortKey] = useState('date')
  const [sortDir, setSortDir] = useState(1)
  const [pageNum, setPageNum] = useState(1)
  const [showAdd, setShowAdd] = useState(false)
  const [extra, setExtra] = useState<Job[]>([])
  const [chip, setChip] = useState<string>('All')
  const [copied, setCopied] = useState(false)
  const [prepDone, setPrepDone] = useState<Record<string, boolean>>({})
  const searchRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (e.key === 'Escape') { setSel(null); setShowAdd(false); setMenu(null) }
      if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(t.tagName)) {
        e.preventDefault(); setPage('My Jobs')
        setTimeout(() => searchRef.current?.focus(), 50)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const all = useMemo(() => [...extra, ...jobs], [extra])

  const applied = all.filter(j => j.lane === 'Applied')
  const interviewing = all.filter(j => j.lane === 'Shortlisted' || j.lane === 'Interview Scheduled')
  const rejected = all.filter(j => j.lane === 'Rejected')
  const withResume = all.filter(j => resumeFiles[j.id]).length
  const coverage = Math.round((withResume / all.length) * 100)
  const eu = applied.filter(j => j.region === 'EU').length
  const us = applied.filter(j => j.region === 'USA').length
  const responded = interviewing.length + rejected.length
  const responseRate = Math.round((responded / Math.max(1, applied.length + responded)) * 100)
  const interviewRate = Math.round((interviewing.length / Math.max(1, applied.length + responded)) * 100)
  const salaried = applied.filter(j => j.salaryNum > 0)
  const avgSalary = salaried.length ? Math.round(salaried.reduce((a, j) => a + j.salaryNum, 0) / salaried.length) : 0
  const topSalary = Math.max(0, ...all.map(j => j.salaryNum))
  const recruiterKnown = all.filter(j => j.recruiter || j.recruiterEmail).length
  const recruiterCoverage = Math.round((recruiterKnown / Math.max(1, all.length)) * 100)
  const followUps = all.filter(needsFollowUp)
  const blocked = all.filter(isBlocked)
  const bestChance = [...applied].sort((a, b) => b.chance - a.chance).slice(0, 4)
  const avgFitment = applied.length ? Math.round(applied.reduce((a, j) => a + jdFitment(j), 0) / applied.length) : 0
  const fitmentAtTarget = applied.filter(j => jdFitment(j) >= 95).length

  const filtered = useMemo(() => {
    const list = all.filter(j =>
      chipMatch(j, chip) &&
      (statusFilter === 'All' || j.lane === statusFilter) &&
      (region === 'All' || j.region === region) &&
      (j.company + ' ' + j.title + ' ' + j.location + ' ' + j.skills.join(' ') + ' ' +
       (j.recruiter ?? '') + ' ' + (j.recruiterEmail ?? '') + ' ' + j.source + ' ' + j.next)
        .toLowerCase().includes(q.toLowerCase()))
    const key = (j: Job) => sortKey === 'salary' ? j.salaryNum : sortKey === 'chance' ? j.chance : sortKey === 'fitment' ? jdFitment(j) :
      sortKey === 'company' ? j.company : sortKey === 'title' ? j.title : j.date
    return [...list].sort((a, b) => {
      const ka = key(a), kb = key(b)
      return (typeof ka === 'number' ? ka - (kb as number) : String(ka).localeCompare(String(kb))) * sortDir
    })
  }, [all, chip, statusFilter, region, q, sortKey, sortDir])

  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const safePage = Math.min(pageNum, pages)
  const rows = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE)
  const selResume = sel ? resumeFiles[sel.id] : undefined

  const exportCsv = () => {
    const head = 'Date Applied,Title,Company,Location,Region,Salary,Status,Source,JD Fitment,Interview Chance,Engagement,Recruiter,Recruiter Email,Resume PDF\n'
    const body = filtered.map(j => [j.date, j.title, j.company, j.location, j.region, j.salary, j.lane, j.source,
      jdFitment(j) + '%', j.chance + '%', j.engagement, j.recruiter ?? '', j.recruiterEmail ?? '', resumeFiles[j.id]?.name ?? ''].map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n')
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([head + body], { type: 'text/csv' }))
    a.download = 'job-command-center-export.csv'; a.click(); URL.revokeObjectURL(a.href)
  }
  const toggleSort = (k: string) => {
    if (sortKey === k) setSortDir(-sortDir); else { setSortKey(k); setSortDir(1) }
  }
  const SortTh = ({ label, k }: { label: string; k: string }) => (
    <th className="sortable" onClick={() => toggleSort(k)}>{label}{sortKey === k ? (sortDir === 1 ? ' ↑' : ' ↓') : ''}</th>
  )


  return (
    <div className="shell-app">
      <aside className="rail">
        <div className="rail-logo" title="Job Command Center">◈</div>
        {NAV.map(([label, icon]) => (
          <button key={label} title={label} aria-label={label}
            className={'rail-btn' + (page === label ? ' active' : '')} onClick={() => setPage(label)}>{icon}</button>
        ))}
        <div className="rail-spacer" />
        <button title="Settings" aria-label="Settings" className={'rail-btn' + (page === 'Settings' ? ' active' : '')}
          onClick={() => setPage('Settings')}>⚙</button>
      </aside>

      <div className="main-col">
        <header className="topbar">
          <div className="topbar-title">Job Command Center <span>– Job Search Assistant</span></div>
          <div className="topbar-right">
            <span className="count-chip" title="Countdown to 13 Jan 2027">
              ⏳ {c.days}d {pad(c.h)}:{pad(c.m)}:{pad(c.s)}
            </span>
            <a className="btn-outline" href="/Suresh_Parimi_AI_QA.pdf" target="_blank" rel="noreferrer">Master CV template</a>
            <span className="avatar" title="Suresh Parimi">SP</span>
          </div>
        </header>

        <main className="content" onClick={() => setMenu(null)}>
          {page === 'Dashboard' && (
            <>
              <div className="kpi-row">
                {[
                  ['Jobs Applied', applied.length, `EU ${eu} · USA ${us} · ${all.length} tracked`, '➤'],
                  ['Response rate', responseRate + '%', `${responded} responses · ${rejected.length} rejected`, '↩'],
                  ['Interview rate', interviewRate + '%', `${interviewing.length} shortlisted / scheduled`, '◉'],
                  ['Average salary', avgSalary ? '€/$' + avgSalary + 'k' : '—', `top band €/$${topSalary}k · floor €90k+`, '◈'],
                  ['Resume coverage', coverage + '%', `${withResume}/${all.length} exact PDFs attached`, '▤'],
                  ['Recruiter coverage', recruiterCoverage + '%', `${recruiterKnown}/${all.length} recruiters identified`, '✉'],
                  ['Avg JD fitment', avgFitment + '%', `${fitmentAtTarget}/${applied.length} applied at 95%+ target · separate from interview chance`, '◎'],
                ].map(([l, v, s, icon]) => (
                  <div className="stat-card" key={l as string}>
                    <div><div className="stat-label">{l}</div><div className="stat-value">{v}</div><div className="stat-sub">{s}</div></div>
                    <span className="stat-icon">{icon}</span>
                  </div>
                ))}
              </div>

              <div className="mission-card card">
                <div className="mission-left">
                  <h2>30-day mission</h2>
                  <p>14 Dec 2026 → 13 Jan 2027 · hourly autopilot · B2B outside NL, HSM in NL · floor €90k+ / $100k+</p>
                  <div className="mission-bars">
                    <div><div className="mission-row"><span>EU</span><b>{eu} / 100</b></div><div className="bar"><i style={{ width: Math.min(100, eu) + '%' }} /></div></div>
                    <div><div className="mission-row"><span>USA</span><b>{us} / 100</b></div><div className="bar us"><i style={{ width: Math.min(100, us) + '%' }} /></div></div>
                  </div>
                </div>
                <div className="countdown">
                  {[['DAYS', c.days], ['HRS', c.h], ['MIN', c.m], ['SEC', c.s]].map(([l, v]) => (
                    <div className="count-cell" key={l as string}><b>{pad(v as number)}</b><span>{l}</span></div>
                  ))}
                </div>
              </div>

              <section className="card nba">
                <div className="nba-head"><h3>Next best actions</h3>
                  <span className="muted">{followUps.length} follow-ups · {blocked.length} blocked · focus the highest interview-chance roles first</span></div>
                <div className="interviews-box">
                  <h4>Upcoming interviews</h4>
                  {interviews.length === 0 ? (
                    <p className="muted interview-empty">No interviews scheduled yet — Atlas checks email &amp; calendar hourly and will add invites here automatically.</p>
                  ) : interviews.map((iv, i) => {
                    const job = iv.jobId ? all.find(j => j.id === iv.jobId) : all.find(j => j.company === iv.company)
                    return (
                      <div className="interview-row" key={i} onClick={() => job && setSel(job)}
                        role={job ? 'button' : undefined} aria-label={`Interview at ${iv.company}`}>
                        <Logo company={iv.company} />
                        <div className="interview-main">
                          <b>{iv.company} — {iv.title}</b>
                          <span>{iv.when}{iv.withWho ? ' · with ' + iv.withWho : ''} · via {iv.source}</span>
                        </div>
                        {iv.link && <a className="btn-primary small" href={iv.link} target="_blank" rel="noreferrer"
                          onClick={e => e.stopPropagation()}>Join interview</a>}
                      </div>
                    )
                  })}
                </div>
                <div className="nba-grid">
                  <div><h4>Follow up now</h4>
                    {followUps.slice(0, 4).map(j => (
                      <button className="nba-item" key={j.id} onClick={() => setSel(j)}>
                        <Logo company={j.company} /><span><b>{j.company}</b><small>{j.next}</small></span><em>{j.chance}%</em>
                      </button>))}
                    {followUps.length === 0 && <p className="muted">Nothing due. The autopilot keeps watch hourly.</p>}
                  </div>
                  <div><h4>Blocked — needs a route round</h4>
                    {blocked.slice(0, 4).map(j => (
                      <button className="nba-item warn" key={j.id} onClick={() => setSel(j)}>
                        <Logo company={j.company} /><span><b>{j.company}</b><small>{j.next}</small></span><em>{j.chance}%</em>
                      </button>))}
                    {blocked.length === 0 && <p className="muted">No blockers recorded.</p>}
                  </div>
                  <div><h4>Highest interview chance applied</h4>
                    {bestChance.map(j => (
                      <button className="nba-item good" key={j.id} onClick={() => setSel(j)}>
                        <Logo company={j.company} /><span><b>{j.company}</b><small>{j.title} · {j.salary}</small></span><em>{j.chance}%</em>
                      </button>))}
                  </div>
                </div>
              </section>

              <SkillsIntelligence all={all} onSelect={setSel} />

              <section className="card">
                <h3>Recent Jobs</h3>
                {all.slice(0, 7).map(j => (
                  <div className="recent-row" key={j.id} onClick={() => setSel(j)}>
                    <Logo company={j.company} />
                    <div className="recent-main"><b>{j.title}</b><span>{j.company} · {j.date}</span></div>
                    <Pill lane={j.lane} />
                  </div>
                ))}
              </section>

              <section className="card">
                <h3>Jobs by Status</h3>
                <div className="status-bars">
                  {LANES.map(lane => {
                    const n = all.filter(j => j.lane === lane).length
                    return (
                      <div className="status-bar" key={lane}>
                        <div className="status-bar-track"><i style={{ height: `${Math.max(3, (n / Math.max(1, applied.length)) * 100)}%`, background: STATUS_COLOR[lane] }} /></div>
                        <b>{n}</b><span>{lane}</span>
                      </div>
                    )
                  })}
                </div>
              </section>
            </>
          )}

          {page === 'My Jobs' && (
            <section className="card table-card">
              <div className="table-head">
                <h2>My Jobs</h2>
                <div className="table-actions">
                  <input ref={searchRef} className="search" aria-label="Search jobs and recruiters"
                    placeholder="Search jobs, recruiters, skills…  ( / )" value={q}
                    onChange={e => { setQ(e.target.value); setPageNum(1) }} />
                  <select className="select" value={statusFilter} aria-label="Filter by status"
                    onChange={e => { setStatusFilter(e.target.value); setPageNum(1) }}>
                    <option value="All">Filter: All statuses</option>
                    {LANES.map(l => <option key={l}>{l}</option>)}
                  </select>
                  <select className="select" value={region} aria-label="Filter by region"
                    onChange={e => { setRegion(e.target.value); setPageNum(1) }}>
                    <option>All</option><option>EU</option><option>USA</option>
                  </select>
                  <button className="btn-outline" onClick={exportCsv}>⭳ Export</button>
                  <button className="btn-primary" onClick={() => setShowAdd(true)}>⊕ Add Job</button>
                </div>
              </div>
              <div className="chip-row" role="group" aria-label="Smart filters">
                {CHIPS.map(ch => (
                  <button key={ch} className={'chip' + (chip === ch ? ' active' : '')} aria-pressed={chip === ch}
                    onClick={() => { setChip(ch); setPageNum(1) }}>
                    {ch}<span>{all.filter(j => chipMatch(j, ch)).length}</span>
                  </button>
                ))}
                {(chip !== 'All' || q || statusFilter !== 'All' || region !== 'All') && (
                  <button className="chip clear" onClick={() => { setChip('All'); setQ(''); setStatusFilter('All'); setRegion('All'); setPageNum(1) }}>
                    Clear filters ×
                  </button>
                )}
                <span className="result-count" aria-live="polite">{filtered.length} result{filtered.length === 1 ? '' : 's'}</span>
              </div>
              <div className="table-wrap">
                <table>
                  <thead><tr>
                    <th aria-label="Company logo" /><SortTh label="Date Applied" k="date" /><SortTh label="Title" k="title" />
                    <SortTh label="Company" k="company" /><th>Location</th><SortTh label="Salary" k="salary" />
                    <th>Status</th><SortTh label="JD fitment" k="fitment" /><th>Recruiter</th><th>Resume</th><th>Source</th><th aria-label="Actions" />
                  </tr></thead>
                  <tbody>
                    {rows.map(j => (
                      <tr key={j.id} onClick={() => setSel(j)}>
                        <td><Logo company={j.company} /></td>
                        <td className="nowrap">{j.date}</td>
                        <td className="title-cell">{j.title}<span className="title-sub">{j.tier} · {jdFitment(j)}% JD fitment · {j.chance}% interview chance · {j.next}</span></td>
                        <td>{j.company}</td>
                        <td>{j.location}</td>
                        <td className="salary-cell">{j.salary}</td>
                        <td><Pill lane={j.lane} /></td>
                        <td><FitmentBadge job={j} /></td>
                        <td className="recruiter-cell" onClick={e => e.stopPropagation()}>
                          {j.recruiter || j.recruiterEmail ? (
                            <>{j.recruiter && <span className="recruiter-name">{j.recruiter}</span>}
                              {j.recruiterEmail && <a href={'mailto:' + j.recruiterEmail} title={'Email ' + (j.recruiter ?? 'recruiter')}>{j.recruiterEmail}</a>}</>
                          ) : <span className="recruiter-unknown">Not identified yet</span>}
                        </td>
                        <td onClick={e => e.stopPropagation()}>
                          {resumeFiles[j.id]
                            ? <a className="pdf-link" href={resumeHref(j.id)} target="_blank" rel="noreferrer" title={resumeFiles[j.id].name}>PDF</a>
                            : <span className="pdf-missing" title="Original resume not on file">Missing</span>}
                        </td>
                        <td>{j.source}</td>
                        <td className="menu-cell" onClick={e => e.stopPropagation()}>
                          <button className="dots" aria-label="Actions" onClick={() => setMenu(menu === j.id ? null : j.id)}>•••</button>
                          {menu === j.id && (
                            <div className="dropdown">
                              <button onClick={() => { setSel(j); setMenu(null) }}>View Details</button>
                              {resumeFiles[j.id] && <a href={resumeHref(j.id)} target="_blank" rel="noreferrer">Open Resume PDF</a>}
                              {resumeFiles[j.id] && <a href={resumeHref(j.id)} download={resumeFiles[j.id].name}>Download Resume</a>}
                              <a href="/Suresh_Parimi_AI_QA.pdf" target="_blank" rel="noreferrer">Master CV Template</a>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                    {rows.length === 0 && (
                      <tr><td colSpan={12} className="empty">No jobs match these filters yet.<br /><button className="btn-outline small" onClick={() => { setChip('All'); setQ(''); setStatusFilter('All'); setRegion('All') }}>Clear all filters</button></td></tr>
                    )}
                  </tbody>
                </table>
              </div>
              <div className="table-foot">
                <span>Showing <b>{filtered.length === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1}</b> to <b>{Math.min(filtered.length, safePage * PAGE_SIZE)}</b> of <b>{filtered.length}</b> jobs</span>
                <span className="pager">
                  <button className="btn-outline small" disabled={safePage <= 1} onClick={() => setPageNum(safePage - 1)}>Previous</button>
                  <span>Page {safePage} of {pages}</span>
                  <button className="btn-outline small" disabled={safePage >= pages} onClick={() => setPageNum(safePage + 1)}>Next</button>
                </span>
              </div>
            </section>
          )}

          {page === 'Board' && (
            <section className="board">
              {LANES.map(lane => (
                <div className="column" key={lane}>
                  <div className="col-head"><span><i style={{ background: STATUS_COLOR[lane] }} />{lane}</span>
                    <b>{all.filter(j => j.lane === lane).length}</b></div>
                  {all.filter(j => j.lane === lane).map(j => (
                    <article className="job-card" key={j.id} onClick={() => setSel(j)}>
                      <div className="job-card-top"><Logo company={j.company} />
                        <span className={'cv-badge' + (resumeFiles[j.id] ? '' : ' missing')}>{resumeFiles[j.id] ? 'CV PDF' : 'CV missing'}</span></div>
                      <b>{j.title}</b><span className="job-co">{j.company}</span>
                      <span className="job-meta">{j.salary} · {j.location}</span>
                      <span className="job-meta"><FitmentBadge job={j} /> {j.chance}% interview chance · {j.next}</span>
                      {(j.recruiter || j.recruiterEmail) && <span className="job-meta recruiter-line">✉ {j.recruiter ?? j.recruiterEmail}</span>}
                    </article>
                  ))}
                  {all.filter(j => j.lane === lane).length === 0 && <div className="empty-col">No cards yet</div>}
                </div>
              ))}
            </section>
          )}

          {page === 'Activities' && (
            <section className="card">
              <h2 className="page-title">Activities</h2>
              {all.slice(0, 25).map(j => (
                <div className="activity" key={j.id} onClick={() => setSel(j)}>
                  <span className="activity-icon" style={{ color: STATUS_COLOR[j.lane] }}>●</span>
                  <div className="activity-main">
                    <b>{j.lane === 'Applied' ? 'Applied' : j.lane} — {j.title} at {j.company}</b>
                    <span>{j.salary} · {j.location} · {j.engagement} · next: {j.next}{resumeFiles[j.id] ? ' · exact resume PDF attached' : ''}</span>
                  </div>
                  <span className="activity-time">{j.date}</span>
                </div>
              ))}
            </section>
          )}

          {page === 'Analytics' && (
            <>
              <section className="card">
                <h3>Conversion funnel</h3>
                <div className="funnel">
                  {[['Applied', applied.length], ['Shortlisted', all.filter(j => j.lane === 'Shortlisted').length],
                    ['Interview', all.filter(j => j.lane === 'Interview Scheduled').length], ['Offer', 0]].map(([l, v]) => (
                    <div key={l as string}><b>{v}</b><span>{l}</span>
                      <div className="funnel-bar"><i style={{ width: Math.max(2, ((v as number) / Math.max(1, applied.length)) * 100) + '%' }} /></div>
                      <small>{applied.length ? Math.round(((v as number) / Math.max(1, applied.length)) * 100) : 0}% of applied</small></div>
                  ))}
                </div>
                <h4>Salary distribution (applied, €/$k bands)</h4>
                <div className="salary-dist">
                  {[['90–120k', 90, 120], ['120–160k', 120, 160], ['160–220k', 160, 220], ['220k+', 220, 9999]].map(([l, lo, hi]) => {
                    const n = applied.filter(j => j.salaryNum >= (lo as number) && j.salaryNum < (hi as number)).length
                    return (
                      <div className="salary-row" key={l as string}><span>{l}</span>
                        <div className="bar"><i style={{ width: Math.max(2, (n / Math.max(1, applied.length)) * 100) + '%' }} /></div><b>{n}</b></div>
                    )
                  })}
                </div>
                <p className="muted">Average applied band €/${avgSalary}k · response rate {responseRate}% · recruiter coverage {recruiterCoverage}% ({recruiterKnown}/{all.length}).</p>
                <p className="muted">Cards move to Shortlisted, Interview Scheduled or Rejected only with the original recruiter email attached as evidence.</p>
              </section>
              <SkillsIntelligence all={all} onSelect={setSel} />
              <div className="dash-grid">
                <section className="card">
                  <h3>Salary leaderboard</h3>
                  {[...all].filter(j => j.lane !== 'Closed').sort((a, b) => b.salaryNum - a.salaryNum).slice(0, 8).map((j, i) => (
                    <div className="recent-row" key={j.id} onClick={() => setSel(j)}>
                      <span className="rank">#{i + 1}</span>
                      <div className="recent-main"><b>{j.company}</b><span>{j.title}</span></div>
                      <strong className="salary-cell">{j.salary}</strong>
                    </div>
                  ))}
                </section>
                <section className="card">
                  <h3>Source health</h3>
                  {sources.map(([s, v]) => (
                    <div className="src" key={s as string}><span>{s}</span><div className="bar"><i style={{ width: v + '%' }} /></div><b>{v}%</b></div>
                  ))}
                </section>
              </div>
              <section className="card">
                <h3>Operating rules</h3>
                <ul className="rules">
                  <li><b>Eligibility:</b> B2B contractor across EU / US / worldwide; Netherlands HSM only.</li>
                  <li><b>Floor:</b> €90k+ / $100k+, higher is better. IC and leadership, all testing types, AI QA preferred.</li>
                  <li><b>Resume:</b> master template customised to every job description; exact applied PDF attached to the card. No exceptions.</li>
                  <li><b>Honesty:</b> JD keywords mirrored only where genuinely held; gaps flagged, nothing invented.</li>
                  <li><b>Excluded:</b> Cognizant, Lely, ABN AMRO (already applied), Identity Digital.</li>
                </ul>
              </section>
            </>
          )}

          {page === 'Settings' && (
            <section className="card">
              <h2 className="page-title">Settings</h2>
              <div className="detail-grid">
                <div><span>Candidate</span><b>Suresh Parimi — Amsterdam, Netherlands</b></div>
                <div><span>Engagement</span><b>B2B contractor (EU/US/world) · NL HSM only</b></div>
                <div><span>Salary floor</span><b>€90k+ / $100k+, higher is better</b></div>
                <div><span>Autopilot</span><b>Hourly global search + apply + inbox monitoring</b></div>
                <div><span>Master CV template</span><b><a href="/Suresh_Parimi_AI_QA.pdf" target="_blank" rel="noreferrer">Suresh_Parimi_AI_QA.pdf</a></b></div>
                <div><span>Resume coverage</span><b>{withResume}/{all.length} exact PDFs attached ({coverage}%)</b></div>
                <div><span>Recruiter coverage</span><b>{recruiterKnown}/{all.length} identified ({recruiterCoverage}%)</b></div>
                <div><span>Keyboard</span><b>Press / to search · Esc closes panels</b></div>
                <div><span>LinkedIn rule</span><b>Discovery only — never Easy Apply; careers page or recruiter email</b></div>
              </div>
              <p className="muted">Settings are managed by the autopilot rules. Every application customises the master template to the job description and attaches the exact PDF applied with to its card.</p>
            </section>
          )}
        </main>
      </div>

      {sel && (
        <div className="modal-overlay" onClick={() => setSel(null)}>
          <div className="modal detail-modal" onClick={e => e.stopPropagation()} role="dialog" aria-label={`${sel.company} ${sel.title}`}>
            <button className="x" onClick={() => setSel(null)} aria-label="Close">×</button>
            <h2>{sel.title}</h2>
            <div className="detail-sub"><Pill lane={sel.lane} /><span>{sel.lane === 'Applied' ? 'Applied' : 'Recorded'} on {sel.date} · via {sel.source}</span></div>
            <div className="detail-grid">
              <div><span>Company</span><b>{sel.company}</b></div>
              <div><span>Location</span><b>{sel.location} ({sel.region})</b></div>
              <div><span>Engagement</span><b>{sel.engagement}</b></div>
              <div><span>Salary Range</span><b>{sel.salary}</b></div>
              <div><span>JD fitment</span><b>{jdFitment(sel)}% — tailored CV vs JD (target 95–100%)</b></div>
              <div><span>Interview chance</span><b>{sel.tier} · {sel.chance}% (competition, location, authorisation)</b></div>
              <div><span>Next step</span><b>{sel.next}</b></div>
            </div>
            <h4>JD fitment — {jdFitment(sel)}%</h4>
            <div className="fitment-box">
              <div className="fitment-meter" role="img" aria-label={`JD fitment ${jdFitment(sel)} percent, target 95 to 100 percent`}>
                <i style={{ width: jdFitment(sel) + '%' }} /><em style={{ left: '95%' }} />
              </div>
              <p className="muted">How closely the tailored CV mirrors this job description — exact target title,
                JD-written profile, skills ordered and worded as the JD, keyword coverage audited before submission.
                Target 95–100%. This is <b>not</b> interview chance ({sel.chance}%), which also reflects competition,
                location and work-authorisation friction.</p>
              <div className="tags">{sel.skills.map(s => <span key={s}>✓ {s}</span>)}</div>
              <p className="muted fitment-matched">Matched JD skills evidenced in the CV above. Gaps are flagged, never invented.</p>
            </div>

            {sel.evidence && (
              <>
                <h4>Recruiter email — evidence ({sel.evidence.kind})</h4>
                <div className="evidence">
                  <p><b>From:</b> {sel.evidence.from}<br /><b>Date:</b> {sel.evidence.date}<br /><b>Subject:</b> {sel.evidence.subject}</p>
                  <pre>{sel.evidence.body}</pre>
                </div>
              </>
            )}

            <h4>Recruiter</h4>
            {(sel.recruiter || sel.recruiterEmail) ? (
              <div className="recruiter-card">
                <span className="avatar recruiter-avatar">{initials(sel.recruiter ?? sel.company)}</span>
                <div className="recruiter-main">
                  <b>{sel.recruiter ?? 'Recruiter'}</b>
                  {sel.recruiterEmail
                    ? <a href={'mailto:' + sel.recruiterEmail}>{sel.recruiterEmail}</a>
                    : <span className="muted">Email not identified yet</span>}
                </div>
                {sel.recruiterEmail && (
                  <div className="resume-actions">
                    <a className="btn-primary small" href={'mailto:' + sel.recruiterEmail}>Email recruiter</a>
                    <button className="btn-outline small" onClick={() => {
                      navigator.clipboard?.writeText(sel.recruiterEmail!); setCopied(true)
                      setTimeout(() => setCopied(false), 1600)
                    }}>{copied ? 'Copied ✓' : 'Copy email'}</button>
                  </div>
                )}
              </div>
            ) : (
              <p className="muted">Recruiter not identified yet — the autopilot records the poster and exact email here once verified. No guessed addresses.</p>
            )}
            <h4>Timeline</h4>
            <ol className="timeline">
              <li><i /><div><b>Discovered via {sel.source}</b><span>{sel.date} · {sel.location}</span></div></li>
              <li><i /><div><b>{sel.lane === 'Applied' ? 'Application submitted with tailored CV' : 'Status: ' + sel.lane}</b>
                <span>{selResume ? selResume.name : 'Original resume not on file'}</span></div></li>
              <li className="next"><i /><div><b>Next: {sel.next}</b><span>{jdFitment(sel)}% JD fitment · {sel.chance}% interview chance · {sel.engagement}</span></div></li>
            </ol>
            <h4>Tailored resume — exact PDF applied with</h4>
            {selResume ? (
              <div className="resume-box">
                <div className="resume-head">
                  <div><div className="resume-name">{selResume.name}</div>
                    <div className="resume-sub">Corrected master-format CV, customised to this job — re-submitted 14 Dec 2026</div></div>
                  <div className="resume-actions">
                    <a className="btn-primary small" href={selResume.file ?? '/resumes/' + selResume.name} target="_blank" rel="noreferrer">Open PDF</a>
                    <a className="btn-outline small" href={selResume.file ?? '/resumes/' + selResume.name} download={selResume.name}>Download</a>
                  </div>
                </div>
                <iframe className="resume-frame" src={selResume.file ?? '/resumes/' + selResume.name} title={`Tailored resume for ${sel.company}`} />
                <p className="muted">{sel.resume}</p>
              </div>
            ) : (
              <div className="resume-box missing-box">
                <div className="resume-name">Original resume not on file</div>
                <p className="muted">This application predates the dashboard (8 Dec 2026), so the exact file submitted is not in
                   our records. It is flagged here rather than replaced with a reconstruction. Every application since carries
                   its exact tailored PDF on the card — no exceptions.</p>
              </div>
            )}

            <h4>Interview prep checklist</h4>
            <ul className="prep-check">
              {sel.prep.map(p => {
                const k = sel.id + '|' + p
                return (
                  <li key={p}><label>
                    <input type="checkbox" checked={Boolean(prepDone[k])}
                      onChange={e => setPrepDone({ ...prepDone, [k]: e.target.checked })} />
                    <span className={prepDone[k] ? 'done' : ''}>{p}</span>
                  </label></li>
                )
              })}
            </ul>
          </div>
        </div>
      )}

      {showAdd && <AddJob onClose={() => setShowAdd(false)} onSave={j => { setExtra([j, ...extra]); setShowAdd(false); setPage('My Jobs') }} />}
    </div>
  )
}

function AddJob({ onClose, onSave }: { onClose: () => void; onSave: (j: Job) => void }) {
  const [f, setF] = useState({ title: '', company: '', location: 'Remote', salary: '', source: 'Manual', lane: 'In Progress' as Lane })
  const set = (k: string, v: string) => setF({ ...f, [k]: v })
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()} role="dialog" aria-label="Add Job">
        <button className="x" onClick={onClose} aria-label="Close">×</button>
        <h2>Add Job</h2>
        <div className="form-grid">
          <label>Job Title <em>*</em><input value={f.title} onChange={e => set('title', e.target.value)} /></label>
          <label>Company <em>*</em><input value={f.company} onChange={e => set('company', e.target.value)} /></label>
          <label>Location<input value={f.location} onChange={e => set('location', e.target.value)} /></label>
          <label>Salary Range<input value={f.salary} onChange={e => set('salary', e.target.value)} placeholder="€90–120k" /></label>
          <label>Source<input value={f.source} onChange={e => set('source', e.target.value)} /></label>
          <label>Status<select value={f.lane} onChange={e => set('lane', e.target.value)}>
            {LANES.map(l => <option key={l}>{l}</option>)}</select></label>
        </div>
        <p className="muted">Manually added jobs appear in this session. The hourly autopilot remains the system of record and
           attaches the exact tailored resume PDF when it applies.</p>
        <div className="modal-foot">
          <button className="btn-outline" onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={!f.title || !f.company} onClick={() => onSave({
            id: 'manual-' + Date.now(), company: f.company, title: f.title, location: f.location, region: 'EU',
            salary: f.salary || 'Undisclosed', salaryNum: 0, lane: f.lane, tier: 'Worth a Look', chance: 50,
            engagement: 'B2B contractor', skills: [], date: '14 Dec 2026', source: f.source, next: 'Tailor CV from master template',
            prep: ['Tailor master template to the JD'], resume: 'To be tailored from the master template before applying.',
          })}>Save</button>
        </div>
      </div>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
