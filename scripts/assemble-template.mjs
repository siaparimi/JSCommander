import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
// The master CV template PDF is supplied to Vercel deployments in two binary
// parts (template-parts/part1.bin + part2.bin) because the deployment tools
// cannot carry the whole file at once. Reassemble it into public/ so Vite
// copies it to the site root as /Suresh_Parimi_AI_QA.pdf.
const parts = ['template-parts/part1.bin', 'template-parts/part2.bin']
if (parts.every((p) => existsSync(p))) {
  mkdirSync('public', { recursive: true })
  writeFileSync('public/Suresh_Parimi_AI_QA.pdf', Buffer.concat(parts.map((p) => readFileSync(p))))
  console.log('Master CV template assembled into public/Suresh_Parimi_AI_QA.pdf')
} else if (existsSync('public/Suresh_Parimi_AI_QA.pdf')) {
  console.log('Master CV template already present in public/')
} else {
  console.warn('Master CV template parts not found; template link will not resolve in this build')
}
