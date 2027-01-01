# Throwaway measurement: does Google accept a login in our own window, and can we read the name?
param(
    [string]$StartUrl = 'https://accounts.google.com',
    [string]$FinishedHost = 'myaccount.google.com'
)
$ErrorActionPreference = 'Stop'
$resultFile = Join-Path $PSScriptRoot 'result.txt'
# Short on purpose: the browser builds long paths below this folder.
$data = Join-Path $env:TEMP ('bc-login-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
$accepted = $false
$name = $null
$lastHost = 'none'
$problem = $null
$helper = $null

try {
    New-Item -ItemType Directory -Path $data | Out-Null
    $info = New-Object System.Diagnostics.ProcessStartInfo (Join-Path $PSScriptRoot 'web-bridge.exe'), ('--user-data "{0}"' -f $data)
    $info.UseShellExecute = $false
    $info.RedirectStandardInput = $true
    $info.RedirectStandardOutput = $true
    $info.StandardOutputEncoding = [System.Text.Encoding]::UTF8
    $helper = [System.Diagnostics.Process]::Start($info)
    $request = @{ id = 1; cmd = 'openLogin'; name = 'Google login test'; url = $StartUrl; finishedHost = $FinishedHost
        x = 100; y = 60; width = 960; height = 720 }
    $helper.StandardInput.WriteLine(($request | ConvertTo-Json -Compress))
    $helper.StandardInput.Flush()
    Write-Host 'Sign in to Google in the window that opens. To give up, close that window.'

    $done = $false
    while (-not $done) {
        $read = $helper.StandardOutput.ReadLineAsync()
        while (-not $read.Wait(200)) { }
        if ($null -eq $read.Result) { $problem = 'The helper stopped by itself.'; break }
        $msg = $read.Result | ConvertFrom-Json
        if ($msg.id -eq 1 -and -not $msg.ok) { $problem = "The login window did not open: $($msg.message)"; break }
        switch ($msg.event) {
            'loginPage' {
                $lastHost = $msg.host
                if ($msg.finished) { $accepted = $true; Write-Host 'Signed in. Reading the account name...' }
            }
            'loginName' { $name = $msg.name; $done = $true }
            'loginClosed' { $done = $true }
        }
    }
} catch {
    $problem = $_.Exception.Message
} finally {
    if ($helper) {
        # Closing stdin is the helper's shutdown signal.
        try { $helper.StandardInput.Close() } catch { }
        if (-not $helper.WaitForExit(10000)) { $helper.Kill(); $helper.WaitForExit() }
    }
    # The browser processes let go of the folder a moment after the helper exits.
    for ($i = 0; $i -lt 60 -and (Test-Path -LiteralPath $data); $i++) {
        try { Remove-Item -LiteralPath $data -Recurse -Force } catch { Start-Sleep -Milliseconds 500 }
    }

    $yesNo = @{ $true = 'yes'; $false = 'no' }
    # Yes or no and a host name only: never the name, an address or anything typed.
    @(
        "google_accepted_login: $($yesNo[$accepted])"
        "name_read: $($yesNo[[bool]$name])"
        "last_host: $lastHost"
        "test_problem: $($yesNo[[bool]$problem])"
    ) | Set-Content -LiteralPath $resultFile -Encoding ascii

    Write-Host ''
    if ($problem) { Write-Host "THE TEST DID NOT WORK, so this says nothing about Google. $problem" }
    Write-Host "Google accepted the login: $($yesNo[$accepted])"
    Write-Host ('Name: ' + $(if ($name) { $name } else { 'not found' }))
    Write-Host "Result file (no name in it): $resultFile"
    if (Test-Path -LiteralPath $data) { Write-Host "WARNING: delete this folder by hand, it can hold your sign-in: $data" }
}
