import React,{useEffect,useMemo,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {jobs,sources,Job,Lane} from './data'
import './styles.css'
const LANES:Lane[]=['In Progress','Applied','Shortlisted','Interview Scheduled','Rejected','Closed']
const ACCENT:Record<string,string>={'In Progress':'var(--accent)','Applied':'var(--good)','Shortlisted':'var(--applied)','Interview Scheduled':'var(--interview)','Rejected':'var(--danger)','Closed':'var(--skipped)'}
const TARGET=new Date('2027-01-13T23:59:59+01:00').getTime()
function useCountdown(){const[n,setN]=useState(Date.now());useEffect(()=>{const i=setInterval(()=>setN(Date.now()),1000);return()=>clearInterval(i)},[]);let d=Math.max(0,TARGET-n);return{days:Math.floor(d/864e5),h:Math.floor(d/36e5)%24,m:Math.floor(d/6e4)%60,s:Math.floor(d/1e3)%60}}
function App(){
 const c=useCountdown();const[sel,setSel]=useState<Job|null>(null);const[region,setRegion]=useState('All');const[tier,setTier]=useState('All');const[q,setQ]=useState('');const[tab,setTab]=useState('Board')
 const filtered=useMemo(()=>jobs.filter(j=>(region==='All'||j.region===region)&&(tier==='All'||j.tier===tier)&&(j.company+j.title+j.location).toLowerCase().includes(q.toLowerCase())),[region,tier,q])
 const applied=jobs.filter(j=>j.lane==='Applied');const eu=applied.filter(j=>j.region==='EU').length;const us=applied.filter(j=>j.region==='USA').length
 const interviewing=jobs.filter(j=>j.lane==='Shortlisted'||j.lane==='Interview Scheduled').length
 return <div>
  <header>
   <div className="logo">Job Command <span>Center</span></div>
   <div className="header-stats">
    <span className="stat-chip"><i className="stat-dot" style={{background:'var(--good)'}}/><strong>{applied.length}</strong> Applied</span>
    <span className="stat-chip"><i className="stat-dot" style={{background:'var(--accent)'}}/><strong>{jobs.filter(j=>j.lane==='In Progress').length}</strong> In Progress</span>
    <span className="stat-chip"><i className="stat-dot" style={{background:'var(--interview)'}}/><strong>{interviewing}</strong> Interviewing</span>
    <span className="stat-chip"><i className="stat-dot" style={{background:'var(--danger)'}}/><strong>{jobs.filter(j=>j.lane==='Rejected').length}</strong> Rejected</span>
   </div>
   <nav className="tab-nav">{['Board','Health','Skipped','30-Day Plan'].map(t=><button key={t} className={'tab-btn'+(tab===t?' active':'')+(t==='Skipped'?' tab-skipped':'')} onClick={()=>setTab(t)}>{t}{t==='Skipped'&&<span className="badge">{jobs.filter(j=>j.lane==='Closed'||j.lane==='Rejected').length}</span>}</button>)}</nav>
   <div className="last-updated">Hourly autopilot · updated 14 Dec 2026 · <a href="/Suresh_Parimi_AI_QA.pdf" target="_blank" rel="noreferrer">Master CV template</a></div>
  </header>
  <div className="dashboard-shell">
   <section className="hero">
    <div className="hero-top">
     <div className="hero-copy">
      <span className="eyebrow">● 30-day mission · 14 Dec 2026 → 13 Jan 2027</span>
      <div className="hero-title">Find the job.<br/>Every second counts.</div>
      <p className="hero-subtitle">Autonomous global search &amp; apply, hourly. Ground rule: outside the Netherlands B2B contractor; Netherlands HSM only. Floor €90k+ / $100k+, higher is better. Every CV tailored to the JD, PostNL title aligned to the target role.</p>
     </div>
     <div className="count">{[['DAYS',c.days],['HRS',c.h],['MIN',c.m],['SEC',c.s]].map(([l,v])=><div key={l}><b>{String(v).padStart(2,'0')}</b><span>{l}</span></div>)}</div>
    </div>
    <div className="kpi-grid">
     {[['Pipeline',jobs.filter(j=>j.lane!=='Closed').length,'active cards on the board','var(--accent)'],['Applied',applied.length,'confirmed submissions','var(--good)'],['Top salary','$350k','Clera AI Evals ceiling','var(--perfect)'],['Velocity','Hourly','global search + apply + Gmail','var(--look)']].map(([l,v,s,a])=><div className="kpi-card" key={l} style={{'--kpi-accent':a} as React.CSSProperties}><span className="kpi-label">{l}</span><span className="kpi-value">{v}</span><span className="kpi-foot">{s}</span></div>)}
    </div>
    <div className="mission">
     <div><div className="mission-row"><span>Today’s mission — EU</span><b>{eu} / 100</b></div><div className="bar"><i style={{width:Math.min(100,eu)+'%'}}/></div></div>
     <div><div className="mission-row"><span>Today’s mission — USA</span><b>{us} / 100</b></div><div className="bar us"><i style={{width:Math.min(100,us)+'%'}}/></div></div>
    </div>
    {tab==='Board'&&<div className="board-toolbar">
     <input className="toolbar-field" placeholder="Search company, title, location…" value={q} onChange={e=>setQ(e.target.value)}/>
     <select className="toolbar-select" value={region} onChange={e=>setRegion(e.target.value)}><option>All</option><option>EU</option><option>USA</option></select>
     <select className="toolbar-select" value={tier} onChange={e=>setTier(e.target.value)}><option>All</option><option>Perfect Fit</option><option>Good Fit</option><option>Worth a Look</option></select>
    </div>}
   </section>

   {tab==='Health'&&<section className="panel"><h3>Source health — discovery performance</h3>{sources.map(([s,v])=><div className="src" key={s}><span>{s}</span><div className="bar"><i style={{width:v+'%'}}/></div><b>{v}%</b></div>)}<p className="muted">ATS-direct first (Ashby / Greenhouse / Lever), buried employer boards, YC, qualitycontracts, justjoin.it, EU remote boards, werkzoeken.nl. Aggregator listings verified on the employer board before submitting — stale postings are closed, not chased.</p></section>}
   {tab==='Skipped'&&<section className="panel"><h3>Skipped / closed — plain-English reasons</h3>{jobs.filter(j=>j.lane==='Closed'||j.lane==='Rejected').map(j=><p key={j.id} className="skip-row"><b>{j.company}</b> — {j.title}: {j.next}</p>)}<p className="muted">Excluded by instruction: Cognizant, Lely, ABN AMRO (already applied), Identity Digital. Below-floor, login-gated, stale aggregator and permit-blocked roles are skipped, not chased.</p></section>}
   {tab==='30-Day Plan'&&<section className="panel"><h3>30-day plan</h3><ol className="plan"><li><b>Week 1 — Volume:</b> 100 EU + 100 USA today, hourly global runs, tailored CV per JD.</li><li><b>Week 2 — Conversion:</b> follow-ups, recruiter email routes, referral pushes.</li><li><b>Week 3 — Interviews:</b> prep packs per card, mock eval-architecture deep dives.</li><li><b>Week 4 — Offer:</b> B2B / HSM terms, rate negotiation, close by 13 Jan 2027.</li></ol>
    <h3>Conversion funnel</h3><div className="funnel">{[['Applied',applied.length],['Shortlisted',jobs.filter(j=>j.lane==='Shortlisted').length],['Interview',jobs.filter(j=>j.lane==='Interview Scheduled').length],['Offer',0]].map(([l,v])=><div key={l}><b>{v}</b><span>{l}</span></div>)}</div></section>}

   {tab==='Board'&&<>
   <section className="board">{LANES.map(lane=><div className="column" key={lane}>
    <div className="col-header"><span className="col-title"><i className="col-accent" style={{background:ACCENT[lane]}}/>{lane}</span><span className="col-count">{filtered.filter(j=>j.lane===lane).length}</span></div>
    <div className="cards">
    {filtered.filter(j=>j.lane===lane).map(j=><article key={j.id} className={'card'+(sel?.id===j.id?' sel':'')} onClick={()=>setSel(j)}>
     <span className={'card-tier '+(j.tier==='Perfect Fit'?'tier-perfect':j.tier==='Good Fit'?'tier-good':'tier-look')}>{j.tier==='Perfect Fit'?'★':j.tier==='Good Fit'?'◆':'○'} {j.tier}</span>
     <div className="card-title">{j.title}</div>
     <div className="card-company">{j.company}</div>
     <div className="card-meta"><span className="meta-pill salary-pill">{j.salary}</span><span className="meta-pill">📍 {j.location}</span><span className="meta-pill">{j.engagement}</span><span className="meta-pill chance-pill">{j.chance}% chance</span></div>
     <div className="tags">{j.skills.map(s=><span key={s}>{s}</span>)}</div>
     <div className="card-foot"><span>{j.source} · {j.date}</span><span>{j.next}</span></div>
    </article>)}
    {filtered.filter(j=>j.lane===lane).length===0&&<div className="empty-state">No cards yet —<br/>hourly runs move cards here.</div>}
    </div>
   </div>)}</section>
   <section className="panel"><h3>Salary leaderboard</h3><div className="leader">{[...jobs].filter(j=>j.lane!=='Closed').sort((a,b)=>b.salaryNum-a.salaryNum).slice(0,6).map((j,i)=><div key={j.id} onClick={()=>setSel(j)}><b>#{i+1} {j.company}</b><span>{j.title}</span><strong>{j.salary}</strong></div>)}</div></section>
   </>}
  </div>

  {sel&&<><div className="overlay" onClick={()=>setSel(null)}/><aside className="detail">
   <button className="x" onClick={()=>setSel(null)}>×</button>
   <span className={'card-tier '+(sel.tier==='Perfect Fit'?'tier-perfect':sel.tier==='Good Fit'?'tier-good':'tier-look')}>{sel.tier}</span>
   <p className="detail-eyebrow">{sel.lane} · {sel.source} · {sel.date}</p>
   <h3>{sel.title}</h3><h4>{sel.company}</h4>
   <p className="muted">📍 {sel.location} · {sel.region} · {sel.engagement}</p>
   <div className="grid"><div><span>Salary</span><b>{sel.salary}</b></div><div><span>Chance</span><b>{sel.chance}%</b></div><div><span>Tier</span><b>{sel.tier}</b></div><div><span>Next step</span><b>{sel.next}</b></div></div>
   <h5>Key skills</h5><div className="tags">{sel.skills.map(s=><span key={s}>{s}</span>)}</div>
   {sel.evidence&&<><h5>📩 Recruiter email — evidence ({sel.evidence.kind})</h5><div className="evidence"><p><b>From:</b> {sel.evidence.from}<br/><b>Date:</b> {sel.evidence.date}<br/><b>Subject:</b> {sel.evidence.subject}</p><pre>{sel.evidence.body}</pre></div></>}
   {(sel.lane==='Rejected'||sel.lane==='Shortlisted'||sel.lane==='Interview Scheduled')&&!sel.evidence&&<><h5>📩 Recruiter email — evidence</h5><p className="resume">No email attached yet — hourly Gmail sync attaches the original sender / date / subject / body here when a card moves to this lane.</p></>}
   <h5>Tailored resume</h5><p className="resume">{sel.resume}</p><p className="resume">Format standard: <a href="/Suresh_Parimi_AI_QA.pdf" target="_blank" rel="noreferrer">master CV template</a> — every tailored CV maintains this exact format and quality.</p>
   <h5>Interview prep</h5><ul className="prep">{sel.prep.map(p=><li key={p}>{p}</li>)}</ul>
  </aside></>}
 </div>}
createRoot(document.getElementById('root')!).render(<App/>)
