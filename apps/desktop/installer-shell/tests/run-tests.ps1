$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

function Get-CSharpString {
    param([string]$Value)
    return '"' + $Value.Replace('\', '\\').Replace('"', '\"') + '"'
}

function Invoke-Csc {
    param([string]$Csc, [string[]]$CscArguments, [string]$Label)
    & $Csc @CscArguments
    if ($LASTEXITCODE -ne 0) {
        throw "$Label failed with exit code $LASTEXITCODE."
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

$savedEnvironment = @{}
function Set-TestEnvironment {
    param([string]$Name, [string]$Value)
    if (-not $savedEnvironment.ContainsKey($Name)) {
        $savedEnvironment[$Name] = [Environment]::GetEnvironmentVariable($Name, 'Process')
    }
    [Environment]::SetEnvironmentVariable($Name, $Value, 'Process')
}
function Restore-TestEnvironment {
    foreach ($entry in $savedEnvironment.GetEnumerator()) {
        [Environment]::SetEnvironmentVariable($entry.Key, $entry.Value, 'Process')
    }
}

$testsDir = [IO.Path]::GetFullPath($PSScriptRoot)
$shellDir = [IO.Path]::GetFullPath((Join-Path $testsDir '..'))
$desktopDir = [IO.Path]::GetFullPath((Join-Path $shellDir '..'))
$frameworkDir = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$wpfDir = Join-Path $frameworkDir 'WPF'
$csc = Join-Path $frameworkDir 'csc.exe'
$workDir = Join-Path ([IO.Path]::GetTempPath()) ('flowtask-installer-tests-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $workDir | Out-Null

try {
    if (-not (Test-Path -LiteralPath $csc)) { throw "csc.exe not found at $csc" }
    $utf8 = New-Object Text.UTF8Encoding($false)
    $commonReferences = @(
        (Join-Path $frameworkDir 'System.dll'),
        (Join-Path $frameworkDir 'System.Core.dll'),
        (Join-Path $frameworkDir 'System.Windows.Forms.dll')
    )

    $fakeSource = Join-Path $testsDir 'FakeInner.cs'
    $fakeExe = Join-Path $workDir 'FakeInner.exe'
    $fakeCompileArgs = @('/nologo', '/target:exe', '/optimize+', '/codepage:65001', '/warn:4', '/warnaserror+', "/out:$fakeExe", "/reference:$($commonReferences[0])", "/reference:$($commonReferences[1])", $fakeSource)
    Invoke-Csc $csc $fakeCompileArgs 'Fake inner engine compile'
    $fakeHash = Get-Sha256Lower $fakeExe

    $harnessSources = @(
        (Join-Path $shellDir 'InstallerArguments.cs'),
        (Join-Path $shellDir 'InstallerTilt.cs'),
        (Join-Path $shellDir 'InstallerLog.cs'),
        (Join-Path $shellDir 'InstallerEngine.cs'),
        (Join-Path $shellDir 'UninstallArguments.cs'),
        (Join-Path $shellDir 'ProgressChannel.cs'),
        (Join-Path $shellDir 'ProgressText.cs'),
        (Join-Path $testsDir 'InstallerShellTests.cs')
    )

    function New-Harness {
        param([string]$Name, [string]$ExpectedHash)
        $dir = Join-Path $workDir $Name
        New-Item -ItemType Directory -Path $dir | Out-Null
        $buildInfo = @"
namespace FlowTaskInstaller
{
    internal static class BuildInfo
    {
        public const string ProductName = "FlowTask Test";
        public const string ProductGuid = "00000000-0000-4000-8000-000000000001";
        public const string Version = "0.0.0-test";
        public const string ExecutableName = "FlowTask Test.exe";
        public const string InstallerResourceName = "FlowTask.InnerInstaller.exe";
        public const string Sha256ResourceName = "FlowTask.InnerInstaller.sha256";
        public const string UninstallerEngineResourceName = "FlowTask.UninstallerEngine.exe";
        public const string UninstallerEngineSha256ResourceName = "FlowTask.UninstallerEngine.sha256";
    }
}
"@
        $buildInfoPath = Join-Path $dir 'BuildInfo.g.cs'
        [IO.File]::WriteAllText($buildInfoPath, $buildInfo, $utf8)
        $hashPath = Join-Path $dir 'FlowTask.InnerInstaller.sha256'
        [IO.File]::WriteAllText($hashPath, $ExpectedHash, [Text.Encoding]::ASCII)
        $outputExe = Join-Path $dir 'FlowTaskInstallerTests.exe'
        $cscArgs = @(
            '/nologo',
            '/target:exe',
            '/optimize+',
            '/codepage:65001',
            '/warn:4',
            '/warnaserror+',
            "/out:$outputExe",
            "/resource:$fakeExe,FlowTask.InnerInstaller.exe",
            "/resource:$hashPath,FlowTask.InnerInstaller.sha256"
        )
        foreach ($reference in $commonReferences) { $cscArgs += "/reference:$reference" }
        foreach ($source in $harnessSources) { $cscArgs += $source }
        $cscArgs += $buildInfoPath
        Invoke-Csc $csc $cscArgs "Harness compile ($Name)"
        return $outputExe
    }

    $goodHarness = New-Harness 'good' $fakeHash
    $badHarness = New-Harness 'bad' ('0' * 64)

    function Invoke-Harness {
        param([string]$Exe, [string]$Mode, [string]$Label, [int]$InnerExit, [bool]$ExpectLog)
        $caseDir = Join-Path $workDir ('case-' + $Label)
        New-Item -ItemType Directory -Path $caseDir | Out-Null
        $fakeLog = Join-Path $caseDir 'fake-inner.log'
        if (Test-Path -LiteralPath $fakeLog) { Remove-Item -LiteralPath $fakeLog -Force }
        Set-TestEnvironment 'FLOWTASK_FAKE_INNER_LOG' $fakeLog
        Set-TestEnvironment 'FLOWTASK_FAKE_INNER_EXIT' ([string]$InnerExit)
        Set-TestEnvironment 'FLOWTASK_FAKE_INNER_SLEEP_MS' '0'
        & $Exe $Mode $caseDir
        if ($LASTEXITCODE -ne 0) {
            throw "Installer shell test '$Label' failed with exit code $LASTEXITCODE."
        }
        if ($ExpectLog -and -not (Test-Path -LiteralPath $fakeLog)) {
            throw "Installer shell test '$Label' did not execute the fake inner engine."
        }
        if (-not $ExpectLog -and (Test-Path -LiteralPath $fakeLog)) {
            throw "Installer shell test '$Label' executed the fake inner engine when it must not."
        }
        $logs = @(Get-ChildItem -LiteralPath (Join-Path $caseDir 'FlowTaskInstaller\logs') -Filter '*.log' -ErrorAction SilentlyContinue)
        if ($logs.Count -lt 1) {
            throw "Installer shell test '$Label' did not create a public log file."
        }
    }

    Write-Host '[installer-tests] Argument forwarding and engine tests...'
    & $goodHarness logic $workDir
    if ($LASTEXITCODE -ne 0) { throw 'Argument logic tests failed.' }
    Invoke-Harness $goodHarness 'engine-ok' 'engine-ok' 0 $true
    Invoke-Harness $goodHarness 'engine-exit' 'engine-exit' 23 $true
    Invoke-Harness $badHarness 'engine-badhash' 'engine-badhash' 0 $false
    Invoke-Harness $goodHarness 'engine-invalid-location' 'engine-invalid-location' 0 $false

    Write-Host '[installer-tests] Compiling full WPF shell source for smoke verification...'
    $sharedSources = @(
        (Join-Path $shellDir 'InstallerLog.cs'),
        (Join-Path $shellDir 'Ui.cs'),
        (Join-Path $shellDir 'ProgressChannel.cs'),
        (Join-Path $shellDir 'ProgressText.cs')
    )
    $shellSources = $sharedSources + @(
        (Join-Path $shellDir 'InstallerTilt.cs'),
        (Join-Path $shellDir 'InstallerArguments.cs'),
        (Join-Path $shellDir 'InstallerEngine.cs'),
        (Join-Path $shellDir 'MainWindow.cs'),
        (Join-Path $shellDir 'Program.cs')
    )
    $smokeBuildInfo = @"
namespace FlowTaskInstaller
{
    internal static class BuildInfo
    {
        public const string ProductName = "FlowTask Smoke Test";
        public const string ProductGuid = "00000000-0000-4000-8000-000000000001";
        public const string Version = "0.0.0";
        public const string ExecutableName = "FlowTask Smoke Test.exe";
        public const string InstallerResourceName = "FlowTask.InnerInstaller.exe";
        public const string Sha256ResourceName = "FlowTask.InnerInstaller.sha256";
        public const string UninstallerEngineResourceName = "FlowTask.UninstallerEngine.exe";
        public const string UninstallerEngineSha256ResourceName = "FlowTask.UninstallerEngine.sha256";
    }
}
"@
    $smokeBuildInfoPath = Join-Path $workDir 'SmokeBuildInfo.g.cs'
    [IO.File]::WriteAllText($smokeBuildInfoPath, $smokeBuildInfo, $utf8)
    $smokeHashPath = Join-Path $workDir 'smoke.sha256'
    [IO.File]::WriteAllText($smokeHashPath, ('0' * 64), [Text.Encoding]::ASCII)
    $smokeExe = Join-Path $workDir 'FlowTaskSetupShellSmoke.exe'
    $wpfRefs = @(
        (Join-Path $wpfDir 'PresentationFramework.dll'),
        (Join-Path $wpfDir 'PresentationCore.dll'),
        (Join-Path $wpfDir 'WindowsBase.dll'),
        (Join-Path $wpfDir 'UIAutomationProvider.dll'),
        (Join-Path $wpfDir 'UIAutomationTypes.dll'),
        (Join-Path $frameworkDir 'System.Xaml.dll')
    )
    $smokeArgs = @(
        '/nologo',
        '/target:winexe',
        '/platform:x64',
        '/main:FlowTaskInstaller.Program',
        '/optimize+',
        '/debug-',
        '/codepage:65001',
        '/warn:4',
        '/warnaserror+',
        "/out:$smokeExe",
        "/win32icon:$(Join-Path $desktopDir 'resources\icon.ico')",
        "/win32manifest:$(Join-Path $shellDir 'app.manifest')",
        "/resource:$fakeExe,FlowTask.InnerInstaller.exe",
        "/resource:$smokeHashPath,FlowTask.InnerInstaller.sha256"
    )
    foreach ($reference in $commonReferences) { $smokeArgs += "/reference:$reference" }
    foreach ($reference in $wpfRefs) { $smokeArgs += "/reference:$reference" }
    foreach ($source in $shellSources) { $smokeArgs += $source }
    $smokeArgs += $smokeBuildInfoPath
    Invoke-Csc $csc $smokeArgs 'Full WPF shell compile smoke'

    Write-Host '[installer-tests] Compiling full WPF uninstaller front end...'
    $uninstallerSources = $sharedSources + @(
        (Join-Path $shellDir 'InstallerArguments.cs'),
        (Join-Path $shellDir 'UninstallArguments.cs'),
        (Join-Path $shellDir 'UninstallEngine.cs'),
        (Join-Path $shellDir 'UninstallWindow.cs'),
        (Join-Path $shellDir 'UninstallProgram.cs')
    )
    $uninstallerExe = Join-Path $workDir 'FlowTaskUninstallSmoke.exe'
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
        "/out:$uninstallerExe",
        "/win32icon:$(Join-Path $desktopDir 'resources\icon.ico')",
        "/win32manifest:$(Join-Path $shellDir 'app.manifest')"
    )
    foreach ($reference in $commonReferences) { $uninstallerArgs += "/reference:$reference" }
    foreach ($reference in $wpfRefs) { $uninstallerArgs += "/reference:$reference" }
    foreach ($source in $uninstallerSources) { $uninstallerArgs += $source }
    $uninstallerArgs += $smokeBuildInfoPath
    Invoke-Csc $csc $uninstallerArgs 'Full WPF uninstaller compile smoke'

    Write-Host '[installer-tests] Compiling self-migrating uninstall engine launcher...'
    $launcherExe = Join-Path $workDir 'FlowTaskUninstallEngineLauncherSmoke.exe'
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
        "/out:$launcherExe",
        "/win32icon:$(Join-Path $desktopDir 'resources\icon.ico')",
        "/win32manifest:$(Join-Path $shellDir 'app.manifest')",
        "/resource:$fakeExe,FlowTask.UninstallerEngine.exe",
        "/resource:$smokeHashPath,FlowTask.UninstallerEngine.sha256"
    )
    foreach ($reference in $commonReferences) { $launcherArgs += "/reference:$reference" }
    foreach ($reference in $wpfRefs) { $launcherArgs += "/reference:$reference" }
    $launcherArgs += (Join-Path $shellDir 'UninstallEngineLauncher.cs')
    $launcherArgs += $smokeBuildInfoPath
    Invoke-Csc $csc $launcherArgs 'Uninstall engine launcher compile smoke'

    Write-Host '[installer-tests] All installer shell tests passed.'
}
catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
}
finally {
    Restore-TestEnvironment
    if (Test-Path -LiteralPath $workDir) {
        Remove-Item -LiteralPath $workDir -Recurse -Force -ErrorAction SilentlyContinue
    }
}
