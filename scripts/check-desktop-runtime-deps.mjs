#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'))
}

function packageNameFromDir(packageDir) {
  const manifest = readJson(path.join(packageDir, 'package.json'))
  return {
    name: typeof manifest.name === 'string' ? manifest.name : packageDir,
    version: typeof manifest.version === 'string' ? manifest.version : '0.0.0'
  }
}

function resolveInstalledPackage(name, fromDir) {
  let directory = fs.realpathSync(fromDir)
  while (true) {
    const candidate = path.join(directory, 'node_modules', ...name.split('/'))
    if (fs.existsSync(path.join(candidate, 'package.json'))) {
      return fs.realpathSync(candidate)
    }
    const parent = path.dirname(directory)
    if (parent === directory) return null
    directory = parent
  }
}

/**
 * 校验桌面端生产依赖闭包是否覆盖所有必需 peer 依赖。
 *
 * electron-builder 的 npm 收集器只沿 package.json 的普通 dependencies 打包，
 * 不会把 npm 自动安装的 peer 依赖放入 app.asar。因此这里先构造 electron-builder
 * 会收集的包集合，再确认其中每个包的必需 peer 都已被该集合实际提供。
 */
export function auditDesktopRuntimeDependencies(
  desktopDir = path.join(repoRoot, 'apps', 'desktop'),
  options = {}
) {
  const resolvedDesktopDir = fs.realpathSync(desktopDir)
  const appManifest = readJson(path.join(resolvedDesktopDir, 'package.json'))
  const semver =
    options.semver ?? createRequire(path.join(resolvedDesktopDir, 'package.json'))('semver')
  const violations = []
  const packageableDirs = new Set()
  const packageQueue = []
  const declaredDependencies = appManifest.dependencies ?? {}

  function recordVersionMismatch(requester, name, range, version) {
    if (!semver.satisfies(version, range, { includePrerelease: true })) {
      violations.push(
        `${requester} 需要 ${name}@${range}，实际解析到 ${version}；请同步锁文件并重新安装依赖`
      )
    }
  }

  for (const [name, range] of Object.entries(declaredDependencies)) {
    const installedDir = resolveInstalledPackage(name, resolvedDesktopDir)
    if (!installedDir) {
      violations.push(`桌面端直接依赖 ${name}@${range} 未安装`)
      continue
    }
    const { version } = packageNameFromDir(installedDir)
    recordVersionMismatch('apps/desktop', name, range, version)
    packageQueue.push(installedDir)
  }

  while (packageQueue.length > 0) {
    const packageDir = packageQueue.pop()
    if (packageableDirs.has(packageDir)) continue
    packageableDirs.add(packageDir)
    const manifest = readJson(path.join(packageDir, 'package.json'))
    const optionalDependencies = manifest.optionalDependencies ?? {}
    const requiredDependencies = Object.entries(manifest.dependencies ?? {}).filter(
      ([name]) => !(name in optionalDependencies)
    )
    for (const [name, range] of requiredDependencies) {
      const childDir = resolveInstalledPackage(name, packageDir)
      if (!childDir) {
        violations.push(`${manifest.name}@${manifest.version} 的运行时依赖 ${name}@${range} 未安装`)
        continue
      }
      const child = packageNameFromDir(childDir)
      recordVersionMismatch(`${manifest.name}@${manifest.version}`, name, range, child.version)
      packageQueue.push(childDir)
    }
    for (const [name, range] of Object.entries(optionalDependencies)) {
      const childDir = resolveInstalledPackage(name, packageDir)
      if (!childDir) continue
      const child = packageNameFromDir(childDir)
      recordVersionMismatch(`${manifest.name}@${manifest.version}`, name, range, child.version)
      packageQueue.push(childDir)
    }
  }

  let checkedPeerCount = 0
  for (const packageDir of packageableDirs) {
    const manifest = readJson(path.join(packageDir, 'package.json'))
    for (const [name, range] of Object.entries(manifest.peerDependencies ?? {})) {
      if (manifest.peerDependenciesMeta?.[name]?.optional === true) continue
      checkedPeerCount += 1
      const peerDir = resolveInstalledPackage(name, packageDir)
      if (!peerDir) {
        violations.push(`${manifest.name}@${manifest.version} 的必需 peer ${name}@${range} 未安装`)
        continue
      }
      const peer = packageNameFromDir(peerDir)
      recordVersionMismatch(`${manifest.name}@${manifest.version} 的必需 peer`, name, range, peer.version)
      if (!packageableDirs.has(peerDir)) {
        violations.push(
          `${manifest.name}@${manifest.version} 的必需 peer ${name}@${peer.version} 虽已安装，但不在 electron-builder 生产依赖收集闭包中；请在 apps/desktop/package.json 的 dependencies 显式声明 ${name}`
        )
      }
    }
  }

  return {
    ok: violations.length === 0,
    packageCount: packageableDirs.size,
    checkedPeerCount,
    violations
  }
}

function main() {
  const report = auditDesktopRuntimeDependencies()
  if (!report.ok) {
    process.stderr.write(`桌面端生产依赖闭包检查失败（${report.violations.length} 项）：\n`)
    for (const violation of report.violations) process.stderr.write(`- ${violation}\n`)
    process.exit(1)
  }
  process.stdout.write(
    `桌面端生产依赖闭包检查通过：${report.packageCount} 个可打包包，${report.checkedPeerCount} 项必需 peer 均有生产依赖声明。\n`
  )
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main()
  } catch (error) {
    process.stderr.write(`桌面端生产依赖闭包检查异常：${error instanceof Error ? error.message : String(error)}\n`)
    process.exit(1)
  }
}
