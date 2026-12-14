import React, { useEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { jobs as rawJobs, sources, resumeFiles, Job, Lane } from './data'
const jobs = rawJobs.filter(Boolean) as Job[]
import './styles.css'

const LANES: Lane[] = ['In Progress', 'Applied', 'Shortlisted', 'Interview Scheduled', 'Rejected', 'Closed']
const LANE_COLOR: Record<string, string> = {
  'In Progress': '#f5b544', Applied: '#34d399', Shortlisted: '#60a5fa',
  'Interview Scheduled': '#c084fc', Rejected: '#fb7185', Closed: '#64748b',
}
const TARGET = new Date('2027-01-13T23:59:59+01:00').getTime()

function useCountdown() {
  const [n, setN] = useState(Date.now())
  useEffect(() => { const i = setInterval(() => setN(Date.now()), 1000); return () => clearInterval(i) }, [])
  const d = Math.max(0, TARGET - n)
  return { days: Math.floor(d / 864e5), h: Math.floor(d / 36e5) % 24, m: Math.floor(d / 6e4) % 60, s: Math.floor(d / 1e3) % 60 }
}
const pad = (v: number) => String(v).padStart(2, '0')
const tierClass = (t: string) => t === 'Perfect Fit' ? 'tier-perfect' : t === 'Good Fit' ? 'tier-good' : 'tier-look'

function App() {
  const c = useCountdown()
  const [sel, setSel] = useState<Job | null>(null)
  const [region, setRegion] = useState('All')
  const [tier, setTier] = useState('All')
  const [q, setQ] = useState('')
  const [sort, setSort] = useState('chance')
  const [tab, setTab] = useState('Board')

  const filtered = useMemo(() => {
    const list = jobs.filter(j =>
      (region === 'All' || j.region === region) &&
      (tier === 'All' || j.tier === tier) &&
      (j.company + j.title + j.location + j.skills.join(' ')).toLowerCase().includes(q.toLowerCase()))
    return [...list].sort((a, b) =>
      sort === 'salary' ? b.salaryNum - a.salaryNum :
      sort === 'company' ? a.company.localeCompare(b.company) : b.chance - a.chance)
  }, [region, tier, q, sort])

  const applied = jobs.filter(j => j.lane === 'Applied')
  const eu = applied.filter(j => j.region === 'EU').length
  const us = applied.filter(j => j.region === 'USA').length
  const interviewing = jobs.filter(j => j.lane === 'Shortlisted' || j.lane === 'Interview Scheduled').length
  const withResume = jobs.filter(j => resumeFiles[j.id]).length
  const coverage = Math.round((withResume / jobs.length) * 100)
  const selResume = sel ? resumeFiles[sel.id] : undefined

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">JC</div>
          <div>
            <div className="brand-name">Job Command Center</div>
            <div className="brand-sub">Autonomous job-search operations · Suresh Parimi</div>
          </div>
        </div>
        <div className="topbar-stats">
          <span className="stat-chip"><i style={{ background: LANE_COLOR.Applied }} /><strong>{applied.length}</strong> Applied</span>
          <span className="stat-chip"><i style={{ background: LANE_COLOR['In Progress'] }} /><strong>{jobs.filter(j => j.lane === 'In Progress').length}</strong> In progress</span>
          <span className="stat-chip"><i style={{ background: LANE_COLOR['Interview Scheduled'] }} /><strong>{interviewing}</strong> Interviewing</span>
          <span className="stat-chip"><i style={{ background: LANE_COLOR.Rejected }} /><strong>{jobs.filter(j => j.lane === 'Rejected').length}</strong> Rejected</span>
        </div>
        <nav className="tab-nav">
          {['Board', 'Analytics', 'Skipped', '30-Day Plan'].map(t => (
            <button key={t} className={'tab-btn' + (tab === t ? ' active' : '')} onClick={() => setTab(t)}>
              {t}{t === 'Skipped' && <span className="badge">{jobs.filter(j => j.lane === 'Closed' || j.lane === 'Rejected').length}</span>}
            </button>
          ))}
        </nav>
        <a className="template-btn" href="/Suresh_Parimi_AI_QA.pdf" target="_blank" rel="noreferrer">Master CV template</a>
      </header>

      <main className="shell">
        <section className="hero">
          <div className="hero-copy">
            <span className="eyebrow"><span className="live-dot" /> Live mission · 14 Dec 2026 → 13 Jan 2027 · hourly autopilot</span>
            <h1>Find the job.<br />Every second counts.</h1>
            <p>Global search and application, running hourly. Outside the Netherlands: B2B contractor. Netherlands: HSM only.
               Floor €90k+ / $100k+, higher is better. Every application is tailored from the master CV template to the job
               description — and the exact resume applied with is attached to every card.</p>
            <div className="hero-actions">
              <a className="btn-primary" href="/Suresh_Parimi_AI_QA.pdf" target="_blank" rel="noreferrer">View master CV template</a>
              <span className="coverage-note">Resume attachments: <strong>{withResume}/{jobs.length} cards ({coverage}%)</strong>
                {withResume < jobs.length && ' — the one exception is flagged on its card, never hidden.'}</span>
            </div>
          </div>
          <div className="countdown" aria-label="Countdown to 13 January 2027">
            {[['DAYS', c.days], ['HRS', c.h], ['MIN', c.m], ['SEC', c.s]].map(([l, v]) => (
              <div className="count-cell" key={l as string}><b>{pad(v as number)}</b><span>{l}</span></div>
            ))}
          </div>
        </section>

        <section className="kpi-grid">
          {[
            ['Pipeline', jobs.filter(j => j.lane !== 'Closed').length, 'active cards on the board', '#f5b544'],
            ['Applied', applied.length, 'confirmed submissions', '#34d399'],
            ['Resume coverage', `${coverage}%`, `${withResume} of ${jobs.length} exact CVs attached`, '#60a5fa'],
            ['Top salary', '$350k', 'Clera AI Evals ceiling', '#c084fc'],
            ['Velocity', 'Hourly', 'global search + apply + inbox', '#f5b544'],
          ].map(([l, v, s, a]) => (
            <div className="kpi-card" key={l as string} style={{ '--kpi-accent': a } as React.CSSProperties}>
              <span className="kpi-label">{l}</span><span className="kpi-value">{v}</span><span className="kpi-foot">{s}</span>
            </div>
          ))}
        </section>

        <section className="mission panel">
          <div>
            <div className="mission-row"><span>EU mission</span><b>{eu} / 100 applied</b></div>
            <div className="bar"><i style={{ width: Math.min(100, eu) + '%' }} /></div>
          </div>
          <div>
            <div className="mission-row"><span>USA mission</span><b>{us} / 100 applied</b></div>
            <div className="bar us"><i style={{ width: Math.min(100, us) + '%' }} /></div>
          </div>
        </section>

        {tab === 'Board' && (
          <>
            <section className="toolbar panel">
              <input className="toolbar-field" placeholder="Search company, title, location, skill…" value={q} onChange={e => setQ(e.target.value)} />
              <select className="toolbar-select" value={region} onChange={e => setRegion(e.target.value)} aria-label="Region">
                <option>All</option><option>EU</option><option>USA</option>
              </select>
              <select className="toolbar-select" value={tier} onChange={e => setTier(e.target.value)} aria-label="Fit tier">
                <option>All</option><option>Perfect Fit</option><option>Good Fit</option><option>Worth a Look</option>
              </select>
              <select className="toolbar-select" value={sort} onChange={e => setSort(e.target.value)} aria-label="Sort">
                <option value="chance">Sort: chance</option><option value="salary">Sort: salary</option><option value="company">Sort: company</option>
              </select>
              <span className="toolbar-count">{filtered.length} cards</span>
            </section>

            <section className="board">
              {LANES.map(lane => (
                <div className="column" key={lane}>
                  <div className="col-header">
                    <span className="col-title"><i style={{ background: LANE_COLOR[lane] }} />{lane}</span>
                    <span className="col-count">{filtered.filter(j => j.lane === lane).length}</span>
                  </div>
                  <div className="cards">
                    {filtered.filter(j => j.lane === lane).map(j => (
                      <article key={j.id} className={'card' + (sel?.id === j.id ? ' sel' : '')} onClick={() => setSel(j)}>
                        <div className="card-top">
                          <span className={'card-tier ' + tierClass(j.tier)}>{j.tier === 'Perfect Fit' ? '★' : j.tier === 'Good Fit' ? '◆' : '○'} {j.tier}</span>
                          <span className={'resume-badge' + (resumeFiles[j.id] ? '' : ' missing')}>
                            {resumeFiles[j.id] ? 'CV attached' : 'CV missing'}
                          </span>
                        </div>
                        <div className="card-title">{j.title}</div>
                        <div className="card-company">{j.company}</div>
                        <div className="card-meta">
                          <span className="meta-pill salary-pill">{j.salary}</span>
                          <span className="meta-pill">{j.location}</span>
                          <span className="meta-pill">{j.engagement}</span>
                          <span className="meta-pill chance-pill">{j.chance}% chance</span>
                        </div>
                        <div className="tags">{j.skills.map(s => <span key={s}>{s}</span>)}</div>
                        <div className="card-foot"><span>{j.source} · {j.date}</span><span>{j.next}</span></div>
                      </article>
                    ))}
                    {filtered.filter(j => j.lane === lane).length === 0 && (
                      <div className="empty-state">No cards here yet.<br />Hourly runs move cards into this lane.</div>
                    )}
                  </div>
                </div>
              ))}
            </section>

            <section className="panel">
              <h3>Salary leaderboard</h3>
              <div className="leader">
                {[...jobs].filter(j => j.lane !== 'Closed').sort((a, b) => b.salaryNum - a.salaryNum).slice(0, 6).map((j, i) => (
                  <div key={j.id} onClick={() => setSel(j)}><b>#{i + 1} {j.company}</b><span>{j.title}</span><strong>{j.salary}</strong></div>
                ))}
              </div>
            </section>
          </>
        )}

        {tab === 'Analytics' && (
          <>
            <section className="panel">
              <h3>Conversion funnel</h3>
              <div className="funnel">
                {[['Applied', applied.length], ['Shortlisted', jobs.filter(j => j.lane === 'Shortlisted').length],
                  ['Interview', jobs.filter(j => j.lane === 'Interview Scheduled').length], ['Offer', 0]].map(([l, v]) => (
                  <div key={l as string}><b>{v}</b><span>{l}</span></div>
                ))}
              </div>
              <p className="muted">Cards only move to Shortlisted, Interview Scheduled or Rejected with the original recruiter
                 email attached as evidence in the card panel. No evidence, no move.</p>
            </section>
            <section className="panel">
              <h3>Source health — discovery performance</h3>
              {sources.map(([s, v]) => (
                <div className="src" key={s as string}><span>{s}</span><div className="bar"><i style={{ width: v + '%' }} /></div><b>{v}%</b></div>
              ))}
              <p className="muted">ATS-direct first (Ashby / Greenhouse / Lever), employer boards, YC, qualitycontracts,
                 justjoin.it, EU remote boards, werkzoeken.nl. Aggregator listings are verified on the employer board
                 before submitting — stale postings are closed, not chased.</p>
            </section>
            <section className="panel">
              <h3>Operating rules</h3>
              <ul className="rules">
                <li><b>Eligibility:</b> B2B contractor across EU / US / worldwide; Netherlands HSM only.</li>
                <li><b>Floor:</b> €90k+ / $100k+, higher is better. IC and leadership, all testing types, AI QA preferred.</li>
                <li><b>Resume:</b> master template customised to every job description; exact applied CV attached to the card. No exceptions.</li>
                <li><b>Honesty:</b> JD keywords mirrored only where genuinely held; gaps flagged, nothing invented.</li>
                <li><b>Excluded:</b> Cognizant, Lely, ABN AMRO (already applied), Identity Digital.</li>
              </ul>
            </section>
          </>
        )}

        {tab === 'Skipped' && (
          <section className="panel">
            <h3>Skipped / closed — plain-English reasons</h3>
            {jobs.filter(j => j.lane === 'Closed' || j.lane === 'Rejected').map(j => (
              <p key={j.id} className="skip-row" onClick={() => setSel(j)}><b>{j.company}</b> — {j.title}: {j.next}</p>
            ))}
            <p className="muted">Below-floor, login-gated, stale aggregator and permit-blocked roles are skipped, not chased.</p>
          </section>
        )}

        {tab === '30-Day Plan' && (
          <section className="panel">
            <h3>30-day plan</h3>
            <ol className="plan">
              <li><b>Week 1 — Volume:</b> 100 EU + 100 USA, hourly global runs, master-template CV tailored per JD.</li>
              <li><b>Week 2 — Conversion:</b> follow-ups, recruiter email routes, referral pushes.</li>
              <li><b>Week 3 — Interviews:</b> prep pack per card, mock eval-architecture deep dives.</li>
              <li><b>Week 4 — Offer:</b> B2B / HSM terms, rate negotiation, close by 13 Jan 2027.</li>
            </ol>
          </section>
        )}

        <footer className="footer">
          <span>Job Command Center · updated hourly by autopilot</span>
          <a href="/Suresh_Parimi_AI_QA.pdf" target="_blank" rel="noreferrer">Master CV template</a>
        </footer>
      </main>

      {sel && (
        <>
          <div className="overlay" onClick={() => setSel(null)} />
          <aside className="detail" role="dialog" aria-label={`${sel.company} ${sel.title}`}>
            <button className="x" onClick={() => setSel(null)} aria-label="Close">×</button>
            <span className={'card-tier ' + tierClass(sel.tier)}>{sel.tier}</span>
            <p className="detail-eyebrow">{sel.lane} · {sel.source} · {sel.date}</p>
            <h3>{sel.title}</h3>
            <h4>{sel.company}</h4>
            <p className="muted">{sel.location} · {sel.region} · {sel.engagement}</p>
            <div className="grid">
              <div><span>Salary</span><b>{sel.salary}</b></div>
              <div><span>Chance</span><b>{sel.chance}%</b></div>
              <div><span>Tier</span><b>{sel.tier}</b></div>
              <div><span>Next step</span><b>{sel.next}</b></div>
            </div>
            <h5>Key skills</h5>
            <div className="tags">{sel.skills.map(s => <span key={s}>{s}</span>)}</div>

            {sel.evidence && (
              <>
                <h5>Recruiter email — evidence ({sel.evidence.kind})</h5>
                <div className="evidence">
                  <p><b>From:</b> {sel.evidence.from}<br /><b>Date:</b> {sel.evidence.date}<br /><b>Subject:</b> {sel.evidence.subject}</p>
                  <pre>{sel.evidence.body}</pre>
                </div>
              </>
            )}
            {(sel.lane === 'Rejected' || sel.lane === 'Shortlisted' || sel.lane === 'Interview Scheduled') && !sel.evidence && (
              <>
                <h5>Recruiter email — evidence</h5>
                <p className="resume-note">No email attached yet — the hourly inbox sync attaches the original sender, date,
                   subject and body here when a card moves to this lane.</p>
              </>
            )}

            <h5>Tailored resume — exact file applied with</h5>
            {selResume ? (
              <div className="resume-box">
                <div className="resume-head">
                  <div>
                    <div className="resume-name">{selResume.name}</div>
                    <div className="resume-sub">Customised from the master template to this job description</div>
                  </div>
                  <div className="resume-actions">
                    <a className="btn-primary small" href={selResume.file} target="_blank" rel="noreferrer">Open PDF</a>
                    <a className="btn-ghost small" href={selResume.file} download={selResume.name}>Download</a>
                  </div>
                </div>
                <iframe className="resume-frame" src={selResume.file} title={`Tailored resume for ${sel.company}`} />
                <p className="resume-note">{sel.resume}</p>
              </div>
            ) : (
              <div className="resume-box missing-box">
                <div className="resume-name">Original resume not on file</div>
                <p className="resume-note">This application predates the dashboard (8 Dec 2026), so the exact file submitted
                   is not in our records. It is flagged here rather than replaced with a reconstruction. Every application
                   since carries its exact tailored CV on the card — no exceptions.</p>
              </div>
            )}

            <h5>Interview prep</h5>
            <ul className="prep">{sel.prep.map(p => <li key={p}>{p}</li>)}</ul>
          </aside>
        </>
      )}
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
