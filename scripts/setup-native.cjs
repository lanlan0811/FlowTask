const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { createRequire } = require('node:module')

const root = path.resolve(__dirname, '..')
const rootRequire = createRequire(path.join(root, 'package.json'))

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', ...options })
  if (result.error) throw result.error
  if (result.status !== 0) {
    throw new Error(`${path.basename(command)} ${args.join(' ')} 执行失败（退出码 ${result.status}）`)
  }
}

function ensureElectronBinary() {
  try {
    const electronDir = path.dirname(rootRequire.resolve('electron/package.json'))
    run(process.execPath, [path.join(electronDir, 'install.js')])
  } catch (error) {
    console.warn(`[flowtask] Electron 二进制检查失败：${error.message}`)
  }
}

function verifySqlitePrebuild() {
  let packageJsonPath
  try {
    packageJsonPath = rootRequire.resolve('better-sqlite3/package.json')
  } catch {
    console.warn('[flowtask] 未找到 better-sqlite3，跳过原生模块检查')
    return
  }
  const packageDir = path.dirname(packageJsonPath)
  const binary = path.join(packageDir, 'prebuilds', `${process.platform}-${process.arch}.node`)
  if (fs.existsSync(binary)) {
    console.log(`[flowtask] better-sqlite3 N-API 预构建二进制已就绪：${process.platform}-${process.arch}`)
  } else {
    console.warn(
      `[flowtask] 未找到 better-sqlite3 的 N-API 预构建二进制（${process.platform}-${process.arch}），打包前需要本地编译`
    )
  }
}

ensureElectronBinary()
verifySqlitePrebuild()
