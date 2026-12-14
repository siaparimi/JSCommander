import React, { useEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { jobs as rawJobs, sources, resumeFiles, Job, Lane } from './data'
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
const Pill = ({ lane }: { lane: string }) => (
  <span className="pill" style={{ background: STATUS_COLOR[lane] }}>{lane}</span>
)

const NAV = [
  ['Dashboard', '▦'], ['My Jobs', '▤'], ['Board', '▥'], ['Activities', '◷'], ['Analytics', '◔'],
] as const
type Page = typeof NAV[number][0] | 'Settings'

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
  const all = useMemo(() => [...extra, ...jobs], [extra])

  const applied = all.filter(j => j.lane === 'Applied')
  const interviewing = all.filter(j => j.lane === 'Shortlisted' || j.lane === 'Interview Scheduled')
  const rejected = all.filter(j => j.lane === 'Rejected')
  const withResume = all.filter(j => resumeFiles[j.id]).length
  const coverage = Math.round((withResume / all.length) * 100)
  const eu = applied.filter(j => j.region === 'EU').length
  const us = applied.filter(j => j.region === 'USA').length

  const filtered = useMemo(() => {
    const list = all.filter(j =>
      (statusFilter === 'All' || j.lane === statusFilter) &&
      (region === 'All' || j.region === region) &&
      (j.company + j.title + j.location + j.skills.join(' ')).toLowerCase().includes(q.toLowerCase()))
    const key = (j: Job) => sortKey === 'salary' ? j.salaryNum : sortKey === 'chance' ? j.chance :
      sortKey === 'company' ? j.company : sortKey === 'title' ? j.title : j.date
    return [...list].sort((a, b) => {
      const ka = key(a), kb = key(b)
      return (typeof ka === 'number' ? ka - (kb as number) : String(ka).localeCompare(String(kb))) * sortDir
    })
  }, [all, statusFilter, region, q, sortKey, sortDir])

  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const safePage = Math.min(pageNum, pages)
  const rows = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE)
  const selResume = sel ? resumeFiles[sel.id] : undefined

  const exportCsv = () => {
    const head = 'Date Applied,Title,Company,Location,Region,Salary,Status,Source,Chance,Engagement,Resume PDF\n'
    const body = filtered.map(j => [j.date, j.title, j.company, j.location, j.region, j.salary, j.lane, j.source,
      j.chance + '%', j.engagement, resumeFiles[j.id]?.name ?? ''].map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n')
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

  // Applications over time (cumulative by listed date)
  const byDate = useMemo(() => {
    const m = new Map<string, number>()
    applied.forEach(j => m.set(j.date, (m.get(j.date) ?? 0) + 1))
    let run = 0
    return [...m.entries()].map(([d, v]) => ({ d, v: (run += v) }))
  }, [applied])
  const maxY = Math.max(10, ...byDate.map(p => p.v))
  const points = byDate.map((p, i) => `${(i / Math.max(1, byDate.length - 1)) * 560 + 20},${170 - (p.v / maxY) * 140}`).join(' ')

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
                  ['Total Jobs', all.length, `${all.filter(j => j.lane !== 'Closed').length} active in pipeline`, '▤'],
                  ['Jobs Applied', applied.length, `EU ${eu} · USA ${us}`, '➤'],
                  ['Interview', interviewing.length, 'shortlisted + scheduled', '◉'],
                  ['Jobs Rejected', rejected.length, 'with recruiter email evidence', '⊘'],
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

              <div className="dash-grid">
                <section className="card">
                  <h3>Jobs Applied</h3>
                  <svg viewBox="0 0 600 200" className="chart" role="img" aria-label="Cumulative applications">
                    <polygon points={`20,180 ${points} 580,180`} fill="rgba(37,99,235,.12)" />
                    <polyline points={points} fill="none" stroke="#2563eb" strokeWidth="2.5" />
                    {byDate.map((p, i) => (
                      <g key={p.d}>
                        <circle cx={(i / Math.max(1, byDate.length - 1)) * 560 + 20} cy={170 - (p.v / maxY) * 140} r="4" fill="#2563eb" />
                        <text x={(i / Math.max(1, byDate.length - 1)) * 560 + 20} y="196" textAnchor="middle" className="chart-label">{p.d.replace(' 2026', '')}</text>
                      </g>
                    ))}
                  </svg>
                  <p className="muted">Cumulative confirmed submissions. Resume coverage: <b>{withResume}/{all.length} ({coverage}%)</b> exact PDFs attached.</p>
                </section>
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
              </div>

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
                  <input className="search" placeholder="Search title, company, location, skill…" value={q}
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
              <div className="table-wrap">
                <table>
                  <thead><tr>
                    <th aria-label="Company logo" /><SortTh label="Date Applied" k="date" /><SortTh label="Title" k="title" />
                    <SortTh label="Company" k="company" /><th>Location</th><SortTh label="Salary" k="salary" />
                    <th>Status</th><th>Resume</th><th>Source</th><th aria-label="Actions" />
                  </tr></thead>
                  <tbody>
                    {rows.map(j => (
                      <tr key={j.id} onClick={() => setSel(j)}>
                        <td><Logo company={j.company} /></td>
                        <td className="nowrap">{j.date}</td>
                        <td className="title-cell">{j.title}<span className="title-sub">{j.tier} · {j.chance}% chance · {j.next}</span></td>
                        <td>{j.company}</td>
                        <td>{j.location}</td>
                        <td className="salary-cell">{j.salary}</td>
                        <td><Pill lane={j.lane} /></td>
                        <td onClick={e => e.stopPropagation()}>
                          {resumeFiles[j.id]
                            ? <a className="pdf-link" href={resumeFiles[j.id].file} target="_blank" rel="noreferrer" title={resumeFiles[j.id].name}>PDF</a>
                            : <span className="pdf-missing" title="Original resume not on file">Missing</span>}
                        </td>
                        <td>{j.source}</td>
                        <td className="menu-cell" onClick={e => e.stopPropagation()}>
                          <button className="dots" aria-label="Actions" onClick={() => setMenu(menu === j.id ? null : j.id)}>•••</button>
                          {menu === j.id && (
                            <div className="dropdown">
                              <button onClick={() => { setSel(j); setMenu(null) }}>View Details</button>
                              {resumeFiles[j.id] && <a href={resumeFiles[j.id].file} target="_blank" rel="noreferrer">Open Resume PDF</a>}
                              {resumeFiles[j.id] && <a href={resumeFiles[j.id].file} download={resumeFiles[j.id].name}>Download Resume</a>}
                              <a href="/Suresh_Parimi_AI_QA.pdf" target="_blank" rel="noreferrer">Master CV Template</a>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                    {rows.length === 0 && (
                      <tr><td colSpan={10} className="empty">No jobs match this filter. Clear the search or choose “All statuses”.</td></tr>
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
                      <span className="job-meta">{j.chance}% chance · {j.next}</span>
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
                    <div key={l as string}><b>{v}</b><span>{l}</span></div>
                  ))}
                </div>
                <p className="muted">Cards move to Shortlisted, Interview Scheduled or Rejected only with the original recruiter email attached as evidence.</p>
              </section>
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
              <div><span>Fit</span><b>{sel.tier} · {sel.chance}% chance</b></div>
              <div><span>Next step</span><b>{sel.next}</b></div>
            </div>
            <h4>Key skills</h4>
            <div className="tags">{sel.skills.map(s => <span key={s}>{s}</span>)}</div>

            {sel.evidence && (
              <>
                <h4>Recruiter email — evidence ({sel.evidence.kind})</h4>
                <div className="evidence">
                  <p><b>From:</b> {sel.evidence.from}<br /><b>Date:</b> {sel.evidence.date}<br /><b>Subject:</b> {sel.evidence.subject}</p>
                  <pre>{sel.evidence.body}</pre>
                </div>
              </>
            )}

            <h4>Tailored resume — exact PDF applied with</h4>
            {selResume ? (
              <div className="resume-box">
                <div className="resume-head">
                  <div><div className="resume-name">{selResume.name}</div>
                    <div className="resume-sub">Customised from the master template to this job description</div></div>
                  <div className="resume-actions">
                    <a className="btn-primary small" href={selResume.file} target="_blank" rel="noreferrer">Open PDF</a>
                    <a className="btn-outline small" href={selResume.file} download={selResume.name}>Download</a>
                  </div>
                </div>
                <iframe className="resume-frame" src={selResume.file} title={`Tailored resume for ${sel.company}`} />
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

            <h4>Interview prep</h4>
            <ul className="prep">{sel.prep.map(p => <li key={p}>{p}</li>)}</ul>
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
