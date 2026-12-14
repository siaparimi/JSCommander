import React,{useEffect,useMemo,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {jobs,sources,Job,Lane} from './data'
import './styles.css'
const LANES:Lane[]=['In Progress','Applied','Shortlisted','Interview Scheduled','Rejected','Closed']
const TARGET=new Date('2027-01-13T23:59:59+01:00').getTime()
function useCountdown(){const[n,setN]=useState(Date.now());useEffect(()=>{const i=setInterval(()=>setN(Date.now()),1000);return()=>clearInterval(i)},[]);let d=Math.max(0,TARGET-n);return{days:Math.floor(d/864e5),h:Math.floor(d/36e5)%24,m:Math.floor(d/6e4)%60,s:Math.floor(d/1e3)%60}}
function App(){
 const c=useCountdown();const[sel,setSel]=useState<Job|null>(jobs[0]);const[region,setRegion]=useState('All');const[tier,setTier]=useState('All');const[q,setQ]=useState('');const[tab,setTab]=useState('Board')
 const filtered=useMemo(()=>jobs.filter(j=>(region==='All'||j.region===region)&&(tier==='All'||j.tier===tier)&&(j.company+j.title+j.location).toLowerCase().includes(q.toLowerCase())),[region,tier,q])
 const applied=jobs.filter(j=>j.lane==='Applied');const eu=applied.filter(j=>j.region==='EU').length;const us=applied.filter(j=>j.region==='USA').length
 const board=jobs.filter(j=>j.lane!=='Closed').length
 return <div className="app">
  <aside className="side"><div className="logo">◈</div><h1>Job Command<br/>Center</h1><p className="muted">Autopilot · Corporate Grade</p>
   <nav>{['Board','Health','Skipped','30-Day Plan'].map(t=><button key={t} className={tab===t?'on':''} onClick={()=>setTab(t)}>{t}</button>)}</nav>
   <div className="rule"><b>Ground rule</b><span>Outside NL: B2B contractor<br/>Netherlands: HSM only<br/>Floor: €90k+ / $100k+</span></div>
   <div className="rule"><b>Today’s mission</b><span>100 EU + 100 USA applications</span><div className="bar"><i style={{width:Math.min(100,eu)+'%'}}/></div><small>EU applied (seeded): {eu} / 100</small><div className="bar us"><i style={{width:Math.min(100,us)+'%'}}/></div><small>USA applied (seeded): {us} / 100</small></div>
  </aside>
  <main>
   <header><div><p className="eyebrow">30-DAY MISSION · 14 DEC 2026 → 13 JAN 2027</p><h2>Find the job. Every second counts.</h2></div>
    <div className="count">{[['DAYS',c.days],['HRS',c.h],['MIN',c.m],['SEC',c.s]].map(([l,v])=><div key={l}><b>{String(v).padStart(2,'0')}</b><span>{l}</span></div>)}</div></header>
   <section className="kpis">
    {[['Pipeline',board,'active cards'],['Applied',applied.length,'confirmed submissions'],['Shortlisted',jobs.filter(j=>j.lane==='Shortlisted'||j.lane==='Interview Scheduled').length,'interview stage'],['Rejected',jobs.filter(j=>j.lane==='Rejected').length,'closed loop'],['Top salary','$350k','Clera AI Evals ceiling'],['Velocity','Hourly','global search + apply']].map(([l,v,s])=><div className="kpi" key={l}><span>{l}</span><b>{v}</b><small>{s}</small></div>)}
   </section>
   {tab==='Health'&&<section className="panel"><h3>Source health — discovery performance</h3>{sources.map(([s,v])=><div className="src" key={s}><span>{s}</span><div className="bar"><i style={{width:v+'%'}}/></div><b>{v}%</b></div>)}<p className="muted">ATS-direct first (Ashby/Greenhouse/Lever), buried employer boards, YC, qualitycontracts, justjoin.it, EU remote boards. Aggregators verified on employer board before submitting.</p></section>}
   {tab==='Skipped'&&<section className="panel"><h3>Skipped / closed — plain-English reasons</h3>{jobs.filter(j=>j.lane==='Closed'||j.lane==='Rejected').map(j=><p key={j.id}><b>{j.company}</b> — {j.title}: {j.next}</p>)}<p className="muted">Excluded by instruction: Cognizant, Lely, ABN AMRO (already applied), Identity Digital. Below-floor, login-gated, stale aggregator and permit-blocked roles are skipped, not chased.</p></section>}
   {tab==='30-Day Plan'&&<section className="panel"><h3>30-day plan</h3><ol><li><b>Week 1 — Volume:</b> 100 EU + 100 USA today, hourly global runs, tailored CV per JD.</li><li><b>Week 2 — Conversion:</b> follow-ups, recruiter email routes, referral pushes.</li><li><b>Week 3 — Interviews:</b> prep packs per card, mock eval-architecture deep dives.</li><li><b>Week 4 — Offer:</b> B2B/HSM terms, rate negotiation, close by 13 Jan 2027.</li></ol>
    <h3>Conversion funnel</h3><div className="funnel">{[['Applied',applied.length],['Shortlisted',0],['Interview',0],['Offer',0]].map(([l,v])=><div key={l}><b>{v}</b><span>{l}</span></div>)}</div></section>}
   {tab==='Board'&&<>
   <div className="toolbar"><input placeholder="Search company, title, location…" value={q} onChange={e=>setQ(e.target.value)}/>
    <select value={region} onChange={e=>setRegion(e.target.value)}><option>All</option><option>EU</option><option>USA</option></select>
    <select value={tier} onChange={e=>setTier(e.target.value)}><option>All</option><option>Perfect Fit</option><option>Good Fit</option><option>Worth a Look</option></select></div>
   <div className="layout"><section className="board">{LANES.map(lane=><div className="lane" key={lane}><h3>{lane}<span>{filtered.filter(j=>j.lane===lane).length}</span></h3>
    {filtered.filter(j=>j.lane===lane).map(j=><article key={j.id} className={'card '+(sel?.id===j.id?'sel':'')} onClick={()=>setSel(j)}>
     <div className="row"><b>{j.company}</b><em className={j.tier==='Perfect Fit'?'perfect':j.tier==='Good Fit'?'good':'look'}>{j.tier}</em></div>
     <p>{j.title}</p><small>{j.location} · {j.region}</small><div className="row"><strong>{j.salary}</strong><span className="chance">{j.chance}% chance</span></div>
     <div className="tags">{j.skills.map(s=><span key={s}>{s}</span>)}</div></article>)}
    {filtered.filter(j=>j.lane===lane).length===0&&<p className="empty">No cards yet — hourly runs move cards here.</p>}
   </div>)}</section>
   {sel&&<aside className="detail"><button className="x" onClick={()=>setSel(null)}>×</button><p className="eyebrow">{sel.lane} · {sel.source} · {sel.date}</p>
    <h3>{sel.company}</h3><h4>{sel.title}</h4><p>{sel.location} · {sel.engagement}</p>
    <div className="grid"><div><span>Salary</span><b>{sel.salary}</b></div><div><span>Chance</span><b>{sel.chance}%</b></div><div><span>Tier</span><b>{sel.tier}</b></div><div><span>Next step</span><b>{sel.next}</b></div></div>
    <h5>Key skills</h5><div className="tags">{sel.skills.map(s=><span key={s}>{s}</span>)}</div>
    {sel.evidence&&<><h5>📩 Recruiter email — evidence ({sel.evidence.kind})</h5><div className="evidence"><p><b>From:</b> {sel.evidence.from}<br/><b>Date:</b> {sel.evidence.date}<br/><b>Subject:</b> {sel.evidence.subject}</p><pre>{sel.evidence.body}</pre></div></>}
    {(sel.lane==='Rejected'||sel.lane==='Shortlisted'||sel.lane==='Interview Scheduled')&&!sel.evidence&&<><h5>📩 Recruiter email — evidence</h5><p className="resume">No email attached yet — hourly Gmail sync attaches the original sender/date/subject/body here when a card moves to this lane.</p></>}
    <h5>Tailored resume</h5><p className="resume">{sel.resume}</p>
    <h5>Interview prep</h5><ul>{sel.prep.map(p=><li key={p}>{p}</li>)}</ul></aside>}
   </div>
   <section className="panel"><h3>Salary leaderboard</h3><div className="leader">{[...jobs].sort((a,b)=>b.salaryNum-a.salaryNum).slice(0,6).map((j,i)=><div key={j.id} onClick={()=>setSel(j)}><b>#{i+1} {j.company}</b><span>{j.title}</span><strong>{j.salary}</strong></div>)}</div></section>
   </>}
  </main></div>}
createRoot(document.getElementById('root')!).render(<App/>)
