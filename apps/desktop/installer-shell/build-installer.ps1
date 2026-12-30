[CmdletBinding()]
param(
    [switch]$KeepIntermediates,
    [string]$OutputDirectory = ''
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

function Fail {
    param([string]$Message)
    throw $Message
}

function ConvertTo-CSharpLiteral {
    param([string]$Value)
    if ($null -eq $Value) { $Value = '' }
    return '"' + $Value.Replace('\', '\\').Replace('"', '\"').Replace("`r", '\r').Replace("`n", '\n') + '"'
}

function ConvertTo-NsisLiteral {
    param([string]$Value)
    if ($null -eq $Value) { $Value = '' }
    return '"' + $Value.Replace('$', '$$').Replace('"', '$\"') + '"'
}

function Remove-DirectoryIfPresent {
    param([string]$Path)
    if (Test-Path -LiteralPath $Path) {
        Remove-Item -LiteralPath $Path -Recurse -Force
    }
}

function Get-Sha256Lower {
    param([string]$Path)
    $sha = [Security.Cryptography.SHA256]::Create()
    $stream = [IO.File]::OpenRead($Path)
    try {
        $bytes = $sha.ComputeHash($stream)
    }
    finally {
        $stream.Dispose()
        $sha.Dispose()
    }
    return ([BitConverter]::ToString($bytes)).Replace('-', '').ToLowerInvariant()
}

try {
    if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) {
        Fail 'The WPF installer shell can only be built on Windows.'
    }

    $shellDir = [IO.Path]::GetFullPath($PSScriptRoot)
    $desktopDir = [IO.Path]::GetFullPath((Join-Path $shellDir '..'))
    $repoRoot = [IO.Path]::GetFullPath((Join-Path $shellDir '..\..\..'))
    if ([string]::IsNullOrWhiteSpace($OutputDirectory)) {
        $releaseDir = Join-Path $desktopDir 'release'
    }
    elseif ([IO.Path]::IsPathRooted($OutputDirectory)) {
        $releaseDir = [IO.Path]::GetFullPath($OutputDirectory)
    }
    else {
        $releaseDir = [IO.Path]::GetFullPath((Join-Path $desktopDir $OutputDirectory))
    }
    $innerDir = Join-Path $releaseDir '.installer-inner'

    $packageJsonPath = Join-Path $desktopDir 'package.json'
    $package = Get-Content -LiteralPath $packageJsonPath -Raw -Encoding UTF8 | ConvertFrom-Json
    $version = [string]$package.version
    $productName = [string]$package.build.productName
    $appId = [string]$package.build.appId
    if ([string]::IsNullOrWhiteSpace($version)) { Fail 'package.json version is missing.' }
    if ([string]::IsNullOrWhiteSpace($productName)) { Fail 'package.json build.productName is missing.' }
    if ([string]::IsNullOrWhiteSpace($appId)) { Fail 'package.json build.appId is missing.' }

    $versionMatch = [regex]::Match($version, '^(\d+)\.(\d+)\.(\d+)(?:\.(\d+))?$')
    if (-not $versionMatch.Success) {
        Fail "Installer shell requires a numeric version (found '$version')."
    }
    $fourth = 0
    if ($versionMatch.Groups[4].Success) { $fourth = [int]$versionMatch.Groups[4].Value }
    $fileVersion = '{0}.{1}.{2}.{3}' -f [int]$versionMatch.Groups[1].Value, [int]$versionMatch.Groups[2].Value, [int]$versionMatch.Groups[3].Value, $fourth
    $fileName = 'FlowTask-{0}-x64.exe' -f $version
    $finalPath = Join-Path $releaseDir $fileName
    $innerPath = Join-Path $innerDir $fileName

    $frameworkDir = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
    $wpfDir = Join-Path $frameworkDir 'WPF'
    $cscPath = Join-Path $frameworkDir 'csc.exe'
    if (-not (Test-Path -LiteralPath $cscPath)) {
        Fail "System .NET Framework 4.8 csc.exe was not found at $cscPath."
    }
    $referencePaths = @(
        (Join-Path $frameworkDir 'System.dll'),
        (Join-Path $frameworkDir 'System.Core.dll'),
        (Join-Path $frameworkDir 'System.Windows.Forms.dll'),
        (Join-Path $wpfDir 'PresentationFramework.dll'),
        (Join-Path $wpfDir 'PresentationCore.dll'),
        (Join-Path $wpfDir 'WindowsBase.dll'),
        (Join-Path $wpfDir 'UIAutomationProvider.dll'),
        (Join-Path $wpfDir 'UIAutomationTypes.dll'),
        (Join-Path $frameworkDir 'System.Xaml.dll')
    )
    foreach ($referencePath in $referencePaths) {
        if (-not (Test-Path -LiteralPath $referencePath)) {
            Fail "Required .NET Framework 4.8 assembly was not found: $referencePath"
        }
    }

    $windowsPowerShell = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
    if (-not [Environment]::Is64BitProcess) {
        $sysnativePowerShell = Join-Path $env:WINDIR 'Sysnative\WindowsPowerShell\v1.0\powershell.exe'
        if (Test-Path -LiteralPath $sysnativePowerShell) {
            $windowsPowerShell = $sysnativePowerShell
        }
    }
    if (-not (Test-Path -LiteralPath $windowsPowerShell)) {
        Fail "Windows PowerShell was not found at $windowsPowerShell."
    }

    Push-Location $repoRoot
    try {
        $guidScript = "const {UUID}=require('builder-util-runtime');process.stdout.write(UUID.v5(process.argv[1],UUID.parse('50e065bc-3134-11e6-9bab-38c9862bdaf3')));"
        $productGuid = ([string](& node -e $guidScript $appId)).Trim()
        if ($LASTEXITCODE -ne 0 -or $productGuid -notmatch '^[0-9a-f-]{36}$') {
            Fail "Could not compute the NSIS product GUID for appId '$appId'."
        }
    }
    finally {
        Pop-Location
    }

    if (-not (Test-Path -LiteralPath $releaseDir)) {
        New-Item -ItemType Directory -Path $releaseDir | Out-Null
    }
    Remove-DirectoryIfPresent $innerDir

    $buildDir = Join-Path ([IO.Path]::GetTempPath()) ('flowtask-installer-shell-' + [Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $buildDir | Out-Null
    $stagingPath = $finalPath + '.staging-' + [Guid]::NewGuid().ToString('N')
    $shellBuildDir = Join-Path $shellDir 'build'
    $nsisDir = Join-Path $shellDir 'nsis'
    $nsisGeneratedDir = Join-Path $nsisDir 'generated'
    $uninstallerFrontendPath = Join-Path $shellBuildDir 'FlowTaskUninstall.exe'
    $uninstallerEnginePath = Join-Path $shellBuildDir 'FlowTaskUninstallerEngine.exe'
    $uninstallerLauncherPath = Join-Path $shellBuildDir 'FlowTaskUninstallEngine.exe'
    $iconSource = Join-Path $desktopDir 'resources\icon.ico'
    $manifestSource = Join-Path $shellDir 'app.manifest'
    if (-not (Test-Path -LiteralPath $iconSource)) { Fail "Application icon was not found at $iconSource." }
    if (-not (Test-Path -LiteralPath $manifestSource)) { Fail "Application manifest was not found at $manifestSource." }

    try {
        # Resolve the pinned NSIS toolchain and compile the uninstaller engine
        # before the WPF front end: the engine is embedded into the front end
        # as a hash-verified resource and is also the payload's installed
        # engine, so both must be ready before electron-builder packages the app.
        Remove-DirectoryIfPresent $shellBuildDir
        Remove-DirectoryIfPresent $nsisGeneratedDir
        New-Item -ItemType Directory -Path $shellBuildDir | Out-Null
        New-Item -ItemType Directory -Path $nsisGeneratedDir | Out-Null

        $buildInfoPath = Join-Path $buildDir 'BuildInfo.g.cs'
        $buildInfo = @"
namespace FlowTaskInstaller
{
    internal static class BuildInfo
    {
        public const string ProductName = $(ConvertTo-CSharpLiteral $productName);
        public const string ProductGuid = $(ConvertTo-CSharpLiteral $productGuid);
        public const string Version = $(ConvertTo-CSharpLiteral $version);
        public const string ExecutableName = $(ConvertTo-CSharpLiteral ($productName + '.exe'));
        public const string InstallerResourceName = "FlowTask.InnerInstaller.exe";
        public const string Sha256ResourceName = "FlowTask.InnerInstaller.sha256";
        public const string UninstallerEngineResourceName = "FlowTask.UninstallerEngine.exe";
        public const string UninstallerEngineSha256ResourceName = "FlowTask.UninstallerEngine.sha256";
    }
}
"@
        [IO.File]::WriteAllText($buildInfoPath, $buildInfo, (New-Object Text.UTF8Encoding($false)))

        $uninstallerAssemblyInfoPath = Join-Path $buildDir 'AssemblyInfo.Uninstaller.g.cs'
        $uninstallerAssemblyInfo = @"
using System.Reflection;
using System.Runtime.InteropServices;

[assembly: AssemblyTitle($(ConvertTo-CSharpLiteral ($productName + ' Uninstaller')))]
[assembly: AssemblyDescription("FlowTask Windows uninstaller front end")]
[assembly: AssemblyCompany("FlowTask")]
[assembly: AssemblyProduct($(ConvertTo-CSharpLiteral $productName))]
[assembly: AssemblyCopyright("Copyright (c) FlowTask")]
[assembly: ComVisible(false)]
[assembly: AssemblyVersion("$fileVersion")]
[assembly: AssemblyFileVersion("$fileVersion")]
"@
        [IO.File]::WriteAllText($uninstallerAssemblyInfoPath, $uninstallerAssemblyInfo, (New-Object Text.UTF8Encoding($false)))

        $sharedSources = @(
            (Join-Path $shellDir 'InstallerLog.cs'),
            (Join-Path $shellDir 'Ui.cs'),
            (Join-Path $shellDir 'ProgressChannel.cs'),
            (Join-Path $shellDir 'ProgressText.cs')
        )
        # electron-builder downloads its pinned NSIS toolchain lazily when it
        # first compiles NSIS.  A clean CI runner has an empty cache, but the
        # uninstaller engine must be compiled before electron-builder runs, so
        # resolve (and download) the same pinned tools through its own helper
        # first.  This keeps CI and local builds on the identical toolchain.
        $ensureNsisPath = Join-Path $buildDir 'ensure-nsis.cjs'
        $ensureNsisResultPath = Join-Path $buildDir 'nsis-tools.json'
        $ensureNsisSource = @"
const fs = require('node:fs')
const path = require('node:path')
const toolsets = require(path.join(process.argv[2], 'node_modules', 'app-builder-lib', 'out', 'toolsets', 'windows.js'))
Promise.all([toolsets.getMakeNsisPath(null, null), toolsets.getNsisPluginsPath(null, null)])
  .then(([nsis, plugins]) => {
    fs.writeFileSync(process.argv[3], JSON.stringify({ makensis: nsis.path, plugins }))
  })
  .catch((error) => {
    console.error(error && error.stack ? error.stack : String(error))
    process.exit(1)
  })
"@
        [IO.File]::WriteAllText($ensureNsisPath, $ensureNsisSource, (New-Object Text.UTF8Encoding($false)))
        $ensureOutput = & node $ensureNsisPath $repoRoot $ensureNsisResultPath 2>&1
        if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $ensureNsisResultPath)) {
            Fail ("Failed to prepare the pinned NSIS toolchain: " + ($ensureOutput -join ' '))
        }
        $nsisTools = Get-Content -LiteralPath $ensureNsisResultPath -Raw -Encoding UTF8 | ConvertFrom-Json
        $makensis = [string]$nsisTools.makensis
        $nsisPluginsDir = Join-Path ([string]$nsisTools.plugins) 'x86-unicode'
        if (-not (Test-Path -LiteralPath $makensis)) {
            Fail "The pinned NSIS compiler makensis.exe was not found at $makensis."
        }
        if (-not (Test-Path -LiteralPath $nsisPluginsDir)) {
            Fail "The pinned NSIS plugin directory was not found at $nsisPluginsDir."
        }

        $nsisTemplatesDir = Join-Path $repoRoot 'node_modules\app-builder-lib\templates\nsis'
        $nsisIncludeDir = Join-Path $nsisTemplatesDir 'include'
        $nsisDefinesPath = Join-Path $nsisGeneratedDir 'flowtask-build.nsh'
        $nsisDefines = @"
!define FLOWTASK_NSIS_DIR $(ConvertTo-NsisLiteral $nsisDir)
!define FLOWTASK_NSIS_TEMPLATES $(ConvertTo-NsisLiteral $nsisTemplatesDir)
!define FLOWTASK_NSIS_INCLUDE $(ConvertTo-NsisLiteral $nsisIncludeDir)
!define FLOWTASK_NSIS_PLUGINS $(ConvertTo-NsisLiteral $nsisPluginsDir)
!ifdef UNINSTALLER_OUT_FILE
  !undef UNINSTALLER_OUT_FILE
!endif
!define UNINSTALLER_OUT_FILE $(ConvertTo-NsisLiteral $uninstallerLauncherPath)
!define FLOWTASK_UNINSTALLER_ENGINE_OUT $(ConvertTo-NsisLiteral $uninstallerEnginePath)
!define FLOWTASK_FILE_VERSION $(ConvertTo-NsisLiteral $fileVersion)
!define FLOWTASK_UNINSTALL_PRODUCT_NAME $(ConvertTo-NsisLiteral $productName)
!define FLOWTASK_UNINSTALL_PRODUCT_FILENAME $(ConvertTo-NsisLiteral $productName)
!define FLOWTASK_UNINSTALL_EXECUTABLE_FILENAME $(ConvertTo-NsisLiteral ($productName + '.exe'))
!define FLOWTASK_UNINSTALL_APP_GUID $(ConvertTo-NsisLiteral $productGuid)
!define FLOWTASK_UNINSTALL_APP_KEY $(ConvertTo-NsisLiteral $productGuid)
!define FLOWTASK_UNINSTALL_VERSION $(ConvertTo-NsisLiteral $version)
"@
        [IO.File]::WriteAllText($nsisDefinesPath, $nsisDefines, (New-Object Text.UTF8Encoding($false)))

        Write-Host '[installer] Compiling NSIS uninstaller engine...'
        $uninstallerScript = Join-Path $nsisDir 'uninstaller-engine.nsi'
        & $makensis /INPUTCHARSET UTF8 /WX /V2 $uninstallerScript
        if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $uninstallerEnginePath)) {
            Fail "NSIS uninstaller engine compilation failed with exit code $LASTEXITCODE."
        }
        $uninstallerEngineHash = Get-Sha256Lower $uninstallerEnginePath
        $uninstallerEngineHashPath = Join-Path $buildDir 'FlowTask.UninstallerEngine.sha256'
        [IO.File]::WriteAllText($uninstallerEngineHashPath, $uninstallerEngineHash, [Text.Encoding]::ASCII)

        $launcherArgs = @(
            '/nologo',
            '/target:winexe',
            '/platform:x64',
            '/main:FlowTaskInstaller.UninstallEngineLauncher',
            '/optimize+',
            '/debug-',
            '/codepage:65001',
            '/warn:4',
            '/warnaserror+',
            "/out:$uninstallerLauncherPath",
            "/win32icon:$iconSource",
            "/win32manifest:$manifestSource",
            "/resource:$uninstallerEnginePath,FlowTask.UninstallerEngine.exe",
            "/resource:$uninstallerEngineHashPath,FlowTask.UninstallerEngine.sha256"
        )
        foreach ($referencePath in $referencePaths) { $launcherArgs += "/reference:$referencePath" }
        $launcherArgs += (Join-Path $shellDir 'UninstallEngineLauncher.cs')
        $launcherArgs += $buildInfoPath
        Write-Host '[installer] Compiling self-migrating uninstall engine launcher...'
        & $cscPath @launcherArgs
        if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $uninstallerLauncherPath)) {
            Fail "Uninstall engine launcher compilation failed with exit code $LASTEXITCODE."
        }

        $uninstallerSources = $sharedSources + @(
            (Join-Path $shellDir 'InstallerArguments.cs'),
            (Join-Path $shellDir 'UninstallArguments.cs'),
            (Join-Path $shellDir 'UninstallEngine.cs'),
            (Join-Path $shellDir 'UninstallWindow.cs'),
            (Join-Path $shellDir 'UninstallProgram.cs')
        )
        $uninstallerArgs = @(
            '/nologo',
            '/target:winexe',
            '/platform:x64',
            '/main:FlowTaskInstaller.UninstallProgram',
            '/optimize+',
            '/debug-',
            '/codepage:65001',
            '/warn:4',
            '/warnaserror+',
            "/out:$uninstallerFrontendPath",
            "/win32icon:$iconSource",
            "/win32manifest:$manifestSource",
            "/resource:$uninstallerEnginePath,FlowTask.UninstallerEngine.exe",
            "/resource:$uninstallerEngineHashPath,FlowTask.UninstallerEngine.sha256"
        )
        foreach ($referencePath in $referencePaths) { $uninstallerArgs += "/reference:$referencePath" }
        foreach ($sourceFile in $uninstallerSources) { $uninstallerArgs += $sourceFile }
        $uninstallerArgs += $buildInfoPath
        $uninstallerArgs += $uninstallerAssemblyInfoPath
        Write-Host '[installer] Compiling WPF uninstaller front end with embedded engine...'
        & $cscPath @uninstallerArgs
        if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $uninstallerFrontendPath)) {
            Fail "WPF uninstaller compilation failed with exit code $LASTEXITCODE."
        }

        Write-Host '[installer] Building embedded NSIS installer...'
        $builderCli = Join-Path $repoRoot 'node_modules\electron-builder\cli.js'
        if (-not (Test-Path -LiteralPath $builderCli)) {
            Fail "electron-builder CLI was not found at $builderCli."
        }
        $artifactPattern = 'FlowTask-${version}-${arch}.${ext}'
        Push-Location $desktopDir
        try {
            & node $builderCli --win --x64 --publish never "--config.directories.output=$innerDir" "--config.artifactName=$artifactPattern"
            if ($LASTEXITCODE -ne 0) {
                Fail "electron-builder failed with exit code $LASTEXITCODE."
            }
        }
        finally {
            Pop-Location
        }
        if (-not (Test-Path -LiteralPath $innerPath)) {
            Fail "Embedded NSIS installer was not produced at $innerPath."
        }

        $innerCopyPath = Join-Path $buildDir 'FlowTask.InnerInstaller.exe'
        Copy-Item -LiteralPath $innerPath -Destination $innerCopyPath -Force
        $innerHash = Get-Sha256Lower $innerCopyPath
        if ($innerHash -notmatch '^[0-9a-f]{64}$') {
            Fail 'Embedded installer SHA-256 calculation failed.'
        }
        $hashFile = Join-Path $buildDir 'FlowTask.InnerInstaller.sha256'
        [IO.File]::WriteAllText($hashFile, $innerHash, [Text.Encoding]::ASCII)
        Write-Host "[installer] Embedded NSIS SHA-256: $innerHash"

        $buildInfoPath = Join-Path $buildDir 'BuildInfo.g.cs'
        $buildInfo = @"
namespace FlowTaskInstaller
{
    internal static class BuildInfo
    {
        public const string ProductName = $(ConvertTo-CSharpLiteral $productName);
        public const string ProductGuid = $(ConvertTo-CSharpLiteral $productGuid);
        public const string Version = $(ConvertTo-CSharpLiteral $version);
        public const string ExecutableName = $(ConvertTo-CSharpLiteral ($productName + '.exe'));
        public const string InstallerResourceName = "FlowTask.InnerInstaller.exe";
        public const string Sha256ResourceName = "FlowTask.InnerInstaller.sha256";
        public const string UninstallerEngineResourceName = "FlowTask.UninstallerEngine.exe";
        public const string UninstallerEngineSha256ResourceName = "FlowTask.UninstallerEngine.sha256";
    }
}
"@
        [IO.File]::WriteAllText($buildInfoPath, $buildInfo, (New-Object Text.UTF8Encoding($false)))

        $assemblyInfoPath = Join-Path $buildDir 'AssemblyInfo.g.cs'
        $assemblyInfo = @"
using System.Reflection;
using System.Runtime.InteropServices;

[assembly: AssemblyTitle($(ConvertTo-CSharpLiteral ($productName + ' Installer')))]
[assembly: AssemblyDescription("FlowTask Windows installer shell")]
[assembly: AssemblyCompany("FlowTask")]
[assembly: AssemblyProduct($(ConvertTo-CSharpLiteral $productName))]
[assembly: AssemblyCopyright("Copyright (c) FlowTask")]
[assembly: ComVisible(false)]
[assembly: AssemblyVersion("$fileVersion")]
[assembly: AssemblyFileVersion("$fileVersion")]
"@
        [IO.File]::WriteAllText($assemblyInfoPath, $assemblyInfo, (New-Object Text.UTF8Encoding($false)))

        $iconSource = Join-Path $desktopDir 'resources\icon.ico'
        $manifestSource = Join-Path $shellDir 'app.manifest'
        if (-not (Test-Path -LiteralPath $iconSource)) { Fail "Application icon was not found at $iconSource." }
        if (-not (Test-Path -LiteralPath $manifestSource)) { Fail "Application manifest was not found at $manifestSource." }
        $iconCopy = Join-Path $buildDir 'app.ico'
        $manifestCopy = Join-Path $buildDir 'app.manifest'
        Copy-Item -LiteralPath $iconSource -Destination $iconCopy -Force
        Copy-Item -LiteralPath $manifestSource -Destination $manifestCopy -Force

        $sourceFiles = $sharedSources + @(
            (Join-Path $shellDir 'InstallerTilt.cs'),
            (Join-Path $shellDir 'InstallerArguments.cs'),
            (Join-Path $shellDir 'InstallerEngine.cs'),
            (Join-Path $shellDir 'MainWindow.cs'),
            (Join-Path $shellDir 'Program.cs')
        )
        if ($sourceFiles.Count -lt 5) {
            Fail "Installer shell source files are incomplete in $shellDir."
        }

        $compiledPath = Join-Path $buildDir 'FlowTaskSetupShell.exe'
        $cscArgs = @(
            '/nologo',
            '/target:winexe',
            '/platform:x64',
            '/main:FlowTaskInstaller.Program',
            '/optimize+',
            '/debug-',
            '/codepage:65001',
            '/warn:4',
            '/warnaserror+',
            "/out:$compiledPath",
            "/win32icon:$iconCopy",
            "/win32manifest:$manifestCopy",
            "/resource:$innerCopyPath,FlowTask.InnerInstaller.exe",
            "/resource:$hashFile,FlowTask.InnerInstaller.sha256"
        )
        foreach ($referencePath in $referencePaths) {
            $cscArgs += "/reference:$referencePath"
        }
        foreach ($sourceFile in $sourceFiles) {
            $cscArgs += $sourceFile
        }
        $cscArgs += $buildInfoPath
        $cscArgs += $assemblyInfoPath

        Write-Host '[installer] Compiling WPF shell with system csc.exe...'
        & $cscPath @cscArgs
        if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $compiledPath)) {
            Fail "WPF shell compilation failed with exit code $LASTEXITCODE."
        }

        $versionInfo = [Diagnostics.FileVersionInfo]::GetVersionInfo($compiledPath)
        if ($versionInfo.FileVersion -ne $fileVersion) {
            Fail "Shell FileVersion mismatch: expected $fileVersion, found $($versionInfo.FileVersion)."
        }
        if ($versionInfo.ProductVersion -ne $fileVersion) {
            Fail "Shell ProductVersion mismatch: expected $fileVersion, found $($versionInfo.ProductVersion)."
        }
        if ($versionInfo.ProductName -ne $productName) {
            Fail "Shell ProductName mismatch: expected '$productName', found '$($versionInfo.ProductName)'."
        }

        $verifyScript = @"
`$ErrorActionPreference = 'Stop'
`$assembly = [Reflection.Assembly]::LoadFile('$($compiledPath.Replace("'", "''"))')
`$names = `$assembly.GetManifestResourceNames()
if (`$names -notcontains 'FlowTask.InnerInstaller.exe') { throw 'Missing embedded installer resource.' }
if (`$names -notcontains 'FlowTask.InnerInstaller.sha256') { throw 'Missing embedded SHA-256 resource.' }
`$reader = New-Object IO.StreamReader(`$assembly.GetManifestResourceStream('FlowTask.InnerInstaller.sha256'))
`$embeddedHash = `$reader.ReadToEnd().Trim().ToLowerInvariant()
`$reader.Dispose()
if (`$embeddedHash -ne '$innerHash') { throw 'Embedded SHA-256 resource does not match the inner installer.' }
`$stream = `$assembly.GetManifestResourceStream('FlowTask.InnerInstaller.exe')
`$sha = [Security.Cryptography.SHA256]::Create()
`$bytes = `$sha.ComputeHash(`$stream)
`$stream.Dispose()
`$actualHash = ([BitConverter]::ToString(`$bytes)).Replace('-', '').ToLowerInvariant()
if (`$actualHash -ne '$innerHash') { throw 'Embedded installer bytes do not match the SHA-256 resource.' }
"@
        $verifyPath = Join-Path $buildDir 'verify-embedded.ps1'
        [IO.File]::WriteAllText($verifyPath, $verifyScript, (New-Object Text.UTF8Encoding($false)))
        & $windowsPowerShell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $verifyPath
        if ($LASTEXITCODE -ne 0) {
            Fail 'Embedded installer verification failed.'
        }

        Copy-Item -LiteralPath $compiledPath -Destination $stagingPath -Force
        Move-Item -LiteralPath $stagingPath -Destination $finalPath -Force
        $stagingPath = $null

        $innerUnpacked = Join-Path $innerDir 'win-unpacked'
        $releaseUnpacked = Join-Path $releaseDir 'win-unpacked'
        if (Test-Path -LiteralPath $innerUnpacked) {
            Remove-DirectoryIfPresent $releaseUnpacked
            Move-Item -LiteralPath $innerUnpacked -Destination $releaseUnpacked
        }

        $finalHash = Get-Sha256Lower $finalPath
        $finalInfo = [Diagnostics.FileVersionInfo]::GetVersionInfo($finalPath)
        Write-Host "[installer] Final installer: $finalPath"
        Write-Host "[installer] Size: $((Get-Item -LiteralPath $finalPath).Length) bytes"
        Write-Host "[installer] ProductVersion: $($finalInfo.ProductVersion); FileVersion: $($finalInfo.FileVersion)"
        Write-Host "[installer] SHA-256: $finalHash"
    }
    finally {
        if ($stagingPath -and (Test-Path -LiteralPath $stagingPath)) {
            Remove-Item -LiteralPath $stagingPath -Force -ErrorAction SilentlyContinue
        }
        if (-not $KeepIntermediates) {
            Remove-DirectoryIfPresent $innerDir
            Remove-DirectoryIfPresent $buildDir
            Remove-DirectoryIfPresent $shellBuildDir
            Remove-DirectoryIfPresent $nsisGeneratedDir
        }
        else {
            Write-Host "[installer] Intermediates kept at $buildDir, $innerDir, $shellBuildDir and $nsisGeneratedDir"
        }
    }
}
catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
}
