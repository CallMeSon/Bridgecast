# CI only: runs the owner's .cmd against our own pages. Needs an elevated shell to trust the certificate.
param([Parameter(Mandatory)][string]$App)
$ErrorActionPreference = 'Stop'

$cert = New-SelfSignedCertificate -CertStoreLocation Cert:\LocalMachine\My -Subject 'CN=localhost' `
    -TextExtension '2.5.29.17={text}DNS=localhost&IPAddress=127.0.0.1'
$pfx = Join-Path $env:RUNNER_TEMP 'pages.pfx'
$cer = Join-Path $env:RUNNER_TEMP 'pages.cer'
Export-PfxCertificate -Cert $cert -FilePath $pfx -Password (ConvertTo-SecureString 'test' -AsPlainText -Force) | Out-Null
Export-Certificate -Cert $cert -FilePath $cer | Out-Null
Import-Certificate -FilePath $cer -CertStoreLocation Cert:\LocalMachine\Root | Out-Null

$server = Start-Process node -ArgumentList "`"$PSScriptRoot\pages.mjs`"", "`"$pfx`"" -PassThru -NoNewWindow
$noInput = Join-Path $env:RUNNER_TEMP 'no-input.txt'
Set-Content -LiteralPath $noInput -Value ''

# path, close the window by hand?, accepted, name on screen, name read, last host
$cases = @(
    @('named', $false, 'yes', 'Test Person', 'yes', '127.0.0.1'),
    @('unnamed', $false, 'yes', 'not found', 'no', '127.0.0.1'),
    @('stay', $true, 'no', 'not found', 'no', 'localhost'),
    @('broken', $true, 'no', 'not found', 'no', '127.0.0.1')
)
$failed = @()
try {
    Start-Sleep -Seconds 2
    foreach ($case in $cases) {
        $path, $close, $accepted, $shown, $read, $hostName = $case
        Write-Host "--- $path"
        $out = Join-Path $env:RUNNER_TEMP "$path.txt"
        $run = Start-Process cmd.exe -PassThru -NoNewWindow -RedirectStandardInput $noInput -RedirectStandardOutput $out `
            -ArgumentList "/c `"`"$App\test-login.cmd`" -StartUrl https://localhost:8443/$path -FinishedHost 127.0.0.1`""
        if ($close) {
            $window = $null
            for ($i = 0; $i -lt 120 -and -not $window; $i++) {
                Start-Sleep -Milliseconds 500
                $window = Get-Process web-bridge -ErrorAction SilentlyContinue | Where-Object MainWindowTitle -like 'Log in:*'
            }
            if (-not $window) { throw "$path : no login window" }
            # Let the page, and the one it sends on to, load before the owner "gives up".
            Start-Sleep -Seconds 10
            $window.CloseMainWindow() | Out-Null
        }
        if (-not $run.WaitForExit(120000)) { taskkill /T /F /PID $run.Id; throw "$path : did not end" }

        $screen = Get-Content -LiteralPath $out
        $result = Get-Content -LiteralPath (Join-Path $App 'result.txt')
        $screen + $result | Write-Host
        $want = "google_accepted_login: $accepted", "name_read: $read", "last_host: $hostName", 'test_problem: no'
        if (($result -join '|') -ne ($want -join '|')) { $failed += "$path : result file" }
        if ($screen -notcontains "Google accepted the login: $accepted") { $failed += "$path : accepted line" }
        if ($screen -notcontains "Name: $shown") { $failed += "$path : name line" }
        if (Get-ChildItem $env:TEMP -Directory -Filter 'bc-login-*') { $failed += "$path : browser folder left" }
        if (Get-Process web-bridge -ErrorAction SilentlyContinue) { $failed += "$path : helper left running" }
    }
} finally {
    $server.Kill()
    Remove-Item -LiteralPath (Join-Path $App 'result.txt') -ErrorAction SilentlyContinue
}
if ($failed) { throw ($failed -join "`n") }
Write-Host 'All cases passed.'
