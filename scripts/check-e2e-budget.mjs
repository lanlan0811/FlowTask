import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const e2eDir = path.join(root, 'e2e')
const expected = 5
const specFiles = fs
  .readdirSync(e2eDir)
  .filter((name) => name.endsWith('.spec.ts'))
  .sort()

const forbidden = /(?:^|[^\w.])(?:test|it)\s*\.\s*(?:only|skip|fixme)\s*\(|(?:^|[^\w.])(?:test|it)\s*\.\s*describe\s*\.\s*(?:only|skip|fixme)\s*\(/gm
const violations = []
for (const name of specFiles) {
  const text = fs.readFileSync(path.join(e2eDir, name), 'utf8')
  for (const match of text.matchAll(forbidden)) {
    violations.push(`${name}: forbidden skipped/only test marker near ${JSON.stringify(match[0])}`)
  }
}

const cli = path.join(root, 'node_modules', '@playwright', 'test', 'cli.js')
const listed = spawnSync(process.execPath, [cli, 'test', '--list', '--reporter=json'], {
  cwd: root,
  encoding: 'utf8',
  env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' }
})
if (listed.status !== 0) {
  process.stderr.write(listed.stderr || listed.stdout || 'Playwright --list failed\n')
  process.exit(1)
}

let report
try {
  report = JSON.parse(listed.stdout)
} catch {
  process.stderr.write(`Playwright --list did not return JSON:\n${listed.stdout.slice(0, 1000)}\n`)
  process.exit(1)
}

function collectTests(suites, out = []) {
  for (const suite of suites ?? []) {
    for (const spec of suite.specs ?? []) {
      for (const entry of spec.tests ?? []) out.push({ file: spec.file, title: spec.title, entry })
    }
    collectTests(suite.suites, out)
  }
  return out
}

const tests = collectTests(report.suites)
const errors = report.errors ?? []
if (errors.length > 0) {
  process.stderr.write(`Playwright listing reported errors: ${JSON.stringify(errors)}\n`)
  process.exit(1)
}
if (violations.length > 0) {
  process.stderr.write(`${violations.join('\n')}\n`)
  process.exit(1)
}
if (specFiles.length !== expected || tests.length !== expected) {
  process.stderr.write(
    `E2E budget must be exactly ${expected} tests in ${expected} files; found ${tests.length} tests in ${specFiles.length} files.\n`
  )
  process.exit(1)
}
for (const entry of tests) {
  if (!entry.file || !entry.title) {
    process.stderr.write('E2E listing contains an unidentifiable test.\n')
    process.exit(1)
  }
}

process.stdout.write(`E2E budget OK: ${tests.length} real Electron tests in ${specFiles.length} files.\n`)
for (const entry of tests) process.stdout.write(`- ${entry.file}: ${entry.title}\n`)
