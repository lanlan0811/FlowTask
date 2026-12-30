param(
    [string]$OutputDirectory = ''
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

function Fail {
    param([string]$Message)
    throw $Message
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

function Invoke-Csc {
    param([string]$Csc, [string[]]$CscArguments, [string]$Label)
    & $Csc @CscArguments
    if ($LASTEXITCODE -ne 0) {
        Fail "$Label failed with exit code $LASTEXITCODE."
    }
}

$testsDir = [IO.Path]::GetFullPath($PSScriptRoot)
$shellDir = [IO.Path]::GetFullPath((Join-Path $testsDir '..'))
$desktopDir = [IO.Path]::GetFullPath((Join-Path $shellDir '..'))
$repoRoot = [IO.Path]::GetFullPath((Join-Path $shellDir '..\..\..'))
if ([string]::IsNullOrWhiteSpace($OutputDirectory)) {
    $OutputDirectory = Join-Path $repoRoot 'scripts\acceptance-v266\screens'
}
if ([IO.Path]::IsPathRooted($OutputDirectory)) {
    $outputPath = [IO.Path]::GetFullPath($OutputDirectory)
}
else {
    $outputPath = [IO.Path]::GetFullPath((Join-Path $repoRoot $OutputDirectory))
}

$frameworkDir = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$wpfDir = Join-Path $frameworkDir 'WPF'
$csc = Join-Path $frameworkDir 'csc.exe'
$workDir = Join-Path ([IO.Path]::GetTempPath()) ('flowtask-installer-screens-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $workDir | Out-Null

try {
    $utf8 = New-Object Text.UTF8Encoding($false)
    $package = Get-Content -LiteralPath (Join-Path $desktopDir 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    $version = [string]$package.version
    $productName = [string]$package.build.productName

    $fakeSource = Join-Path $testsDir 'RenderInner.cs'
    $fakeExe = Join-Path $workDir 'RenderInner.exe'
    $fakeArgs = @(
        '/nologo', '/target:exe', '/optimize+', '/codepage:65001', '/warn:4', '/warnaserror+',
        "/out:$fakeExe",
        "/reference:$(Join-Path $frameworkDir 'System.dll')",
        "/reference:$(Join-Path $frameworkDir 'System.Core.dll')",
        $fakeSource
    )
    Invoke-Csc $csc $fakeArgs 'Render inner compile'

    $hashPath = Join-Path $workDir 'inner.sha256'
    [IO.File]::WriteAllText($hashPath, (Get-Sha256Lower $fakeExe), [Text.Encoding]::ASCII)

    $buildInfo = @"
namespace FlowTaskInstaller
{
    internal static class BuildInfo
    {
        public const string ProductName = "$($productName.Replace('\', '\\').Replace('"', '\"'))";
        public const string ProductGuid = "00000000-0000-4000-8000-000000000001";
        public const string Version = "$($version.Replace('\', '\\').Replace('"', '\"'))";
        public const string ExecutableName = "FlowTask.exe";
        public const string InstallerResourceName = "FlowTask.InnerInstaller.exe";
        public const string Sha256ResourceName = "FlowTask.InnerInstaller.sha256";
        public const string UninstallerEngineResourceName = "FlowTask.UninstallerEngine.exe";
        public const string UninstallerEngineSha256ResourceName = "FlowTask.UninstallerEngine.sha256";
    }
}
"@
    $buildInfoPath = Join-Path $workDir 'BuildInfo.g.cs'
    [IO.File]::WriteAllText($buildInfoPath, $buildInfo, $utf8)

    $sources = @(
        (Join-Path $shellDir 'InstallerArguments.cs'),
        (Join-Path $shellDir 'InstallerTilt.cs'),
        (Join-Path $shellDir 'InstallerLog.cs'),
        (Join-Path $shellDir 'ProgressChannel.cs'),
        (Join-Path $shellDir 'ProgressText.cs'),
        (Join-Path $shellDir 'InstallerEngine.cs'),
        (Join-Path $shellDir 'UninstallArguments.cs'),
        (Join-Path $shellDir 'UninstallEngine.cs'),
        (Join-Path $shellDir 'UninstallWindow.cs'),
        (Join-Path $shellDir 'Ui.cs'),
        (Join-Path $shellDir 'MainWindow.cs'),
        (Join-Path $testsDir 'RenderScreens.cs'),
        $buildInfoPath
    )
    $renderExe = Join-Path $workDir 'RenderScreens.exe'
    $cscArgs = @(
        '/nologo', '/target:exe', '/platform:x64', '/optimize+', '/debug-', '/codepage:65001',
        '/warn:4', '/warnaserror+',
        "/out:$renderExe",
        "/win32icon:$(Join-Path $desktopDir 'resources\icon.ico')",
        "/win32manifest:$(Join-Path $shellDir 'app.manifest')",
        "/resource:$fakeExe,FlowTask.InnerInstaller.exe",
        "/resource:$hashPath,FlowTask.InnerInstaller.sha256"
    )
    $references = @(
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
    foreach ($reference in $references) { $cscArgs += "/reference:$reference" }
    foreach ($source in $sources) { $cscArgs += $source }
    Invoke-Csc $csc $cscArgs 'Screenshot harness compile'

    Write-Host '[installer-screens] Rendering and verifying installer/uninstaller layouts...'
    & $renderExe $outputPath
    if ($LASTEXITCODE -ne 0) { Fail 'screen rendering/boundary assertions failed.' }
    $logsDir = Join-Path $outputPath '.logs'
    if (Test-Path -LiteralPath $logsDir) {
        Remove-Item -LiteralPath $logsDir -Recurse -Force -ErrorAction SilentlyContinue
    }
    Write-Host "[installer-screens] Screenshots written to $outputPath"
}
catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
}
finally {
    if (Test-Path -LiteralPath $workDir) {
        Remove-Item -LiteralPath $workDir -Recurse -Force -ErrorAction SilentlyContinue
    }
}
