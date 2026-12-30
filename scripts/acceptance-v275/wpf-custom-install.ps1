param(
    [Parameter(Mandatory = $true)][string]$Installer,
    [Parameter(Mandatory = $true)][string]$InstallDir,
    [Parameter(Mandatory = $true)][string]$InvalidPath
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

function Find-ById {
    param($Root, [string]$Id)
    if ($null -eq $Root) { return $null }
    $condition = [System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::AutomationIdProperty,
        $Id
    )
    return $Root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $condition)
}

function Wait-ById {
    param($Root, [string]$Id, [int]$Attempts = 80)
    for ($index = 0; $index -lt $Attempts; $index++) {
        $element = Find-ById $Root $Id
        if ($null -ne $element) { return $element }
        Start-Sleep -Milliseconds 250
    }
    return $null
}

$result = @{
    launched = $false
    windowFound = $false
    customSelected = $false
    invalidDisabled = $false
    invalidErrorVisible = $false
    validEnabled = $false
    validErrorCleared = $false
    completed = $false
    finished = $false
    error = $null
}
$process = $null
try {
    $process = Start-Process -FilePath $Installer -PassThru
    $result.launched = $true
    $window = $null
    for ($index = 0; $index -lt 120; $index++) {
        $condition = [System.Windows.Automation.PropertyCondition]::new(
            [System.Windows.Automation.AutomationElement]::ProcessIdProperty,
            $process.Id
        )
        $window = [System.Windows.Automation.AutomationElement]::RootElement.FindFirst(
            [System.Windows.Automation.TreeScope]::Children,
            $condition
        )
        if ($null -ne $window) { break }
        Start-Sleep -Milliseconds 250
    }
    if ($null -eq $window) { throw 'Installer window was not found.' }
    $result.windowFound = $true

    $custom = Wait-ById $window 'location-custom'
    if ($null -eq $custom) { throw 'Custom location radio was not found.' }
    $custom.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Select()
    Start-Sleep -Milliseconds 300
    $result.customSelected = $true

    $input = Wait-ById $window 'install-location-input'
    if ($null -eq $input) { throw 'Install location input was not found.' }
    $input.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($InvalidPath)
    Start-Sleep -Milliseconds 500
    $install = Find-ById $window 'install-button'
    $errorText = Find-ById $window 'install-location-error'
    $result.invalidDisabled = ($null -ne $install) -and (-not $install.Current.IsEnabled)
    $result.invalidErrorVisible = ($null -ne $errorText) -and (-not $errorText.Current.IsOffscreen)

    $input.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($InstallDir)
    Start-Sleep -Milliseconds 500
    $install = Find-ById $window 'install-button'
    $errorText = Find-ById $window 'install-location-error'
    $result.validEnabled = ($null -ne $install) -and $install.Current.IsEnabled
    $result.validErrorCleared = ($null -eq $errorText) -or $errorText.Current.IsOffscreen
    if (-not $result.validEnabled) { throw 'Install button was not enabled for a valid custom directory.' }

    $install.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
    $finish = Wait-ById $window 'finish-button' 960
    if ($null -eq $finish) {
        $retry = Find-ById $window 'retry-button'
        if ($null -ne $retry) { throw 'Installer reached the failed state.' }
        throw 'Installer did not reach the complete state.'
    }
    $result.completed = $true
    $launch = Find-ById $window 'launch-checkbox'
    if ($null -ne $launch) {
        $toggle = $launch.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern)
        if ($toggle.Current.ToggleState -eq [System.Windows.Automation.ToggleState]::On) {
            $toggle.Toggle()
        }
    }
    $finish.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
    if (-not $process.WaitForExit(30000)) { throw 'Installer did not exit after completion.' }
    $result.finished = $true
} catch {
    $result.error = $_.Exception.Message
} finally {
    if ($null -ne $process -and -not $process.HasExited) {
        try { $process.Kill() } catch {}
    }
}
$result | ConvertTo-Json -Compress
if ($null -ne $result.error) { exit 1 }
exit 0
