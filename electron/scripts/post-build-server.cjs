// Electron 内嵌后端编译后处理脚本
//
// 作用：tsc 使用 rootDirs 编译后，产物保留了从 FlowTask 根目录开始的相对路径：
//   - out/server/electron/src/main/server/ 下为 Electron 入口文件
//   - out/server/server/src/ 下为业务模块
//
// 本脚本将嵌套目录中的文件展平到 out/server/ 顶层，使 index.ts 的
//   require('../server/bootstrap') 能正确加载 out/server/bootstrap.js
//
// 执行顺序：先移动业务模块（server/src 内容到顶层），再移动入口文件（覆盖 server/src/app.module.js）

const fs = require('fs')
const path = require('path')

const outDir = path.resolve(__dirname, '..', 'out', 'server')
const electronEntryDir = path.join(outDir, 'electron', 'src', 'main', 'server')
const serverSrcDir = path.join(outDir, 'server', 'src')

function moveDirContents(srcDir, destDir) {
  if (!fs.existsSync(srcDir)) return
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const src = path.join(srcDir, entry.name)
    const dest = path.join(destDir, entry.name)
    if (entry.isDirectory()) {
      if (!fs.existsSync(dest)) fs.mkdirSync(dest, { recursive: true })
      moveDirContents(src, dest)
      fs.rmdirSync(src)
    } else {
      // 入口文件（app.module.js 等）覆盖业务模块的同名文件
      fs.copyFileSync(src, dest)
      fs.unlinkSync(src)
    }
  }
}

// 1. 展平 server/src 内容到 out/server 顶层
moveDirContents(serverSrcDir, outDir)

// 2. 展平 electron/src/main/server 内容到 out/server 顶层
moveDirContents(electronEntryDir, outDir)

// 3. 清理空嵌套目录
fs.rmSync(path.join(outDir, 'electron'), { recursive: true, force: true })
fs.rmSync(path.join(outDir, 'server'), { recursive: true, force: true })

console.log('[post-build-server] Flattened output structure in', outDir)
