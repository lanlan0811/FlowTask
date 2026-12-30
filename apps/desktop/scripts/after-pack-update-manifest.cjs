const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

function sha256(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex')
}

function listFiles(root, relative = '') {
  const directory = relative ? path.join(root, relative) : root
  const entries = fs.readdirSync(directory, { withFileTypes: true })
  const files = []
  for (const entry of entries) {
    const child = relative ? path.join(relative, entry.name) : entry.name
    if (entry.isDirectory()) {
      files.push(...listFiles(root, child))
    } else if (entry.isFile()) {
      files.push(child)
    }
  }
  return files
}

/**
 * Writes the single-line update manifest consumed by the NSIS transaction.
 *
 * This runs from electron-builder's `artifactBuildStarted` hook, immediately
 * before the NSIS payload archive is created.  `afterPack` is too early: the
 * Windows executable is rewritten afterwards (asar integrity, fuses, signing),
 * so hashes taken there do not describe the installed executable.  At
 * `artifactBuildStarted` the application directory is final.
 *
 * The manifest counts the payload files plus itself.  NSIS-specific additions
 * (uninstall engine, uninstall icon) and electron-builder's injected
 * resources/elevate.exe are added by the installer and accounted for there.
 * The manifest deliberately has no trailing newline: the NSIS reader treats
 * the whole file as one line.
 */
module.exports = async function artifactBuildStarted(event) {
  const installerPath = event && event.file
  if (!installerPath) {
    throw new Error('FlowTask update manifest: artifactBuildStarted did not provide an output file')
  }
  const appOutDir = path.join(path.dirname(installerPath), 'win-unpacked')
  if (!fs.existsSync(appOutDir)) {
    throw new Error(`FlowTask update manifest: application directory not found: ${appOutDir}`)
  }
  const packageInfo = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'))
  const version = String(packageInfo.version)
  const exeName = `${packageInfo.build.productName}.exe`
  const resourcesDir = path.join(appOutDir, 'resources')
  const manifestPath = path.join(resourcesDir, 'update-manifest.txt')
  const keyFiles = {
    exe: path.join(appOutDir, exeName),
    asar: path.join(resourcesDir, 'app.asar'),
    frontend: path.join(resourcesDir, 'FlowTaskUninstall.exe'),
    bridge: path.join(resourcesDir, 'mcp-stdio', 'index.cjs')
  }
  for (const [name, filePath] of Object.entries(keyFiles)) {
    if (!fs.existsSync(filePath)) {
      throw new Error(`FlowTask update manifest: missing key file ${name}: ${filePath}`)
    }
  }
  const existingFiles = listFiles(appOutDir).filter(
    (file) => path.normalize(file) !== path.normalize(path.join('resources', 'update-manifest.txt'))
  )
  const bytes = existingFiles.reduce((sum, file) => sum + fs.statSync(path.join(appOutDir, file)).size, 0)
  const manifest = [
    version,
    String(existingFiles.length + 1),
    String(bytes),
    sha256(keyFiles.exe),
    sha256(keyFiles.asar),
    sha256(keyFiles.frontend),
    sha256(keyFiles.bridge)
  ].join('|')
  fs.writeFileSync(manifestPath, manifest, 'utf8')
  console.log(
    `[update-manifest] v${version}, files=${existingFiles.length + 1}, bytes=${bytes}, key files hashed`
  )
}
