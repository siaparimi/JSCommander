import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
// Master CV template: supplied to deployments in two binary parts because the
// deployment tools cannot carry the whole file at once. Reassemble into
// public/ so Vite copies it to /Suresh_Parimi_AI_QA.pdf.
const parts = ['template-parts/part1.bin', 'template-parts/part2.bin']
mkdirSync('public', { recursive: true })
if (parts.every((p) => existsSync(p))) {
  writeFileSync('public/Suresh_Parimi_AI_QA.pdf', Buffer.concat(parts.map((p) => readFileSync(p))))
  console.log('Master CV template assembled')
} else if (!existsSync('public/Suresh_Parimi_AI_QA.pdf')) {
  console.warn('Master CV template parts not found; template link will not resolve in this build')
}
// Exact tailored resume applied with, per job card: resume-bundle/part*.txt
// holds one "filename|base64" line per PDF. Materialise into public/resumes/.
if (existsSync('resume-bundle')) {
  mkdirSync('public/resumes', { recursive: true })
  let count = 0
  for (const f of readdirSync('resume-bundle').filter((x) => x.endsWith('.txt')).sort()) {
    for (const line of readFileSync(`resume-bundle/${f}`, 'utf8').split('\n')) {
      if (!line.trim()) continue
      const i = line.indexOf('|')
      writeFileSync(`public/resumes/${line.slice(0, i)}`, Buffer.from(line.slice(i + 1), 'base64'))
      count++
    }
  }
  console.log(`Tailored resumes assembled: ${count}`)
}
