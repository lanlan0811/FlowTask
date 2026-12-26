import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

const root = process.cwd()
const evidence = path.join(root, '.dsh', 'evidence', 'v2.6.3', 'dsh')
const templateHome = path.join(root, '.dsh', 'evidence', 'v2.6.2', 'dsh-040', 'dsh-home')
const executable = 'D:\\dsh\\DeepSeek Harness.exe'
const cliPath =
  'D:\\dsh\\resources\\app.asar\\dsh\\node_modules\\@deepseek-ai\\dsh-desktop-host\\lib\\cli.js'
const pluginDir = path.join(root, 'packages', 'dsh-brainstorm-plugin')

fs.mkdirSync(evidence, { recursive: true })
for (const entry of fs.readdirSync(evidence)) {
  if (entry !== 'README.md') fs.rmSync(path.join(evidence, entry), { recursive: true, force: true })
}

function writeText(name, text) {
  fs.writeFileSync(path.join(evidence, name), text)
}

function prepareHome(name) {
  const home = path.join(evidence, name)
  fs.cpSync(templateHome, home, { recursive: true, verbatimSymlinks: false })
  for (const item of ['cache', 'sessions', 'storages', '.credentials.yaml']) {
    fs.rmSync(path.join(home, item), { recursive: true, force: true })
  }
  const profileDir = path.join(home, 'profiles', 'desktop')
  fs.rmSync(path.join(profileDir, 'node_modules'), { recursive: true, force: true })
  for (const file of ['pnpm-lock.yaml', 'pnpm-workspace.yaml']) {
    fs.rmSync(path.join(profileDir, file), { force: true })
  }
  fs.writeFileSync(
    path.join(profileDir, 'package.json'),
    JSON.stringify(
      {
        name: 'dsh-profile-desktop',
        private: true,
        dsh: {
          profile: {
            bundles: [
              '@deepseek-ai/dsh-base',
              '@deepseek-ai/dsh-web-app',
              '@deepseek-ai/dsh-desktop-host'
            ]
          }
        },
        dependencies: {}
      },
      null,
      2
    ) + '\n'
  )
  return { home, profileDir }
}

function runCli(dshHome, args, label) {
  const result = spawnSync(executable, ['--expose-internals', cliPath, ...args], {
    cwd: 'D:\\dsh',
    env: { ...process.env, DSH_HOME: dshHome, ELECTRON_RUN_AS_NODE: '1' },
    encoding: 'utf8',
    timeout: 180_000,
    windowsHide: true
  })
  const record = {
    label,
    args: [executable, '--expose-internals', cliPath, ...args],
    status: result.status,
    signal: result.signal,
    error: result.error ? String(result.error) : null,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? ''
  }
  writeText(`${label}.json`, JSON.stringify(record, null, 2) + '\n')
  writeText(`${label}.stdout.txt`, record.stdout)
  writeText(`${label}.stderr.txt`, record.stderr)
  return record
}

const controlPackage = path.join(evidence, 'control-package')
fs.cpSync(pluginDir, controlPackage, {
  recursive: true,
  filter: (source) => !source.includes(`${path.sep}node_modules`)
})
const controlManifestPath = path.join(controlPackage, 'package.json')
const controlManifest = JSON.parse(fs.readFileSync(controlManifestPath, 'utf8'))
controlManifest.engines = {
  dsh: '>=0.2.2-rc.5 <0.3.0-0 || >=0.3.0-rc.1 <0.4.0-0'
}
fs.writeFileSync(controlManifestPath, JSON.stringify(controlManifest, null, 2) + '\n')

const control = prepareHome('control-home')
const controlResult = runCli(
  control.home,
  ['plugin', '--profile', 'desktop', 'add', controlPackage],
  'control-install'
)
const controlOutput = `${controlResult.stdout}\n${controlResult.stderr}`
const controlRejected =
  controlResult.status !== 0 && /incompatible-version|incompatible/i.test(controlOutput)

const candidate = prepareHome('candidate-home')
const candidateResult = runCli(
  candidate.home,
  ['plugin', '--profile', 'desktop', 'add', pluginDir],
  'candidate-install'
)
const profilePath = path.join(candidate.profileDir, 'package.json')
const profileAfter = JSON.parse(fs.readFileSync(profilePath, 'utf8'))
const installedManifestPath = path.join(
  candidate.profileDir,
  'node_modules',
  'flowtask-brainstorm-dsh',
  'package.json'
)
const installedManifest = fs.existsSync(installedManifestPath)
  ? JSON.parse(fs.readFileSync(installedManifestPath, 'utf8'))
  : null
const candidateOutput = `${candidateResult.stdout}\n${candidateResult.stderr}`
const bundleEnabled = Array.isArray(profileAfter?.dsh?.profile?.bundles)
  ? profileAfter.dsh.profile.bundles.includes('flowtask-brainstorm-dsh')
  : false
const dependency = profileAfter?.dependencies?.['flowtask-brainstorm-dsh'] ?? null

const dump = runCli(
  candidate.home,
  ['--profile', 'desktop', '--dump-config'],
  'candidate-dump-config'
)
const dumpText = `${dump.stdout}\n${dump.stderr}`
const dumpHasPluginRow = /flowtask-brainstorm-dsh|flowtask-brainstorm/.test(dumpText)

const report = {
  capturedAt: new Date().toISOString(),
  runtime: '0.4.0-alpha.2',
  controlPackageEngines: controlManifest.engines,
  control: {
    status: controlResult.status,
    rejected: controlRejected,
    output: controlOutput.trim()
  },
  candidate: {
    status: candidateResult.status,
    output: candidateOutput.trim(),
    bundleEnabled,
    dependency,
    installedVersion: installedManifest?.version ?? null,
    installedEngines: installedManifest?.engines ?? null,
    installedHasDshPeer: Object.keys(installedManifest?.peerDependencies ?? {}).some(
      (name) => name === '@deepseek-ai/dsh' || name.startsWith('@deepseek-ai/dsh-')
    ),
    dumpConfigStatus: dump.status,
    dumpHasPluginRow
  },
  passed:
    controlRejected &&
    candidateResult.status === 0 &&
    bundleEnabled &&
    Boolean(dependency) &&
    installedManifest?.version === JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version &&
    !installedManifest?.engines &&
    !Object.keys(installedManifest?.peerDependencies ?? {}).some(
      (name) => name === '@deepseek-ai/dsh' || name.startsWith('@deepseek-ai/dsh-')
    )
}
writeText('report.json', JSON.stringify(report, null, 2) + '\n')
process.stdout.write(JSON.stringify(report, null, 2) + '\n')
if (!report.passed) process.exitCode = 1
