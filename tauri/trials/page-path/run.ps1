# Runs the ways one after the other and writes one line of JSON per run to results.jsonl.
# Quiet: every window is off all displays, without focus and without sound.
param(
  [Parameter(Mandatory)][string]$Exe,
  [Parameter(Mandatory)][string]$Helper,
  [string[]]$Ways = @('mjpeg', 'shared-2d', 'shared-gl', 'dwm', 'track'),
  [string]$Size = '1920x1080',
  [int]$Seconds = 20,
  [int]$Clicks = 30,
  [string]$Out = 'results.jsonl',
  [switch]$OnScreen,
  [switch]$PageOnScreen
)
$ErrorActionPreference = 'Continue'
foreach ($way in $Ways) {
  $list = @('--helper', $Helper, '--way', $way, '--size', $Size, '--seconds', $Seconds, '--clicks', $Clicks)
  if ($OnScreen) { $list += '--on-screen' }
  if ($PageOnScreen) { $list += '--page-on-screen' }
  # A run that stops answering must not hold up the others.
  $run = Start-Process $Exe $list -NoNewWindow -PassThru -RedirectStandardOutput run.out -RedirectStandardError run.err
  $null = $run.Handle
  if (-not $run.WaitForExit(1000 * (120 + 4 * $Seconds + $Clicks))) { taskkill /T /F /PID $run.Id | Out-Null }
  $line = Get-Content run.out | Select-Object -First 1
  Get-Content run.err | Select-Object -Last 5
  if (-not $line) { $line = "{`"way`":`"$way`",`"size`":`"$Size`",`"failed`":`"the trial stopped, exit $($run.ExitCode)`"}" }
  $line | Out-File -Append -Encoding utf8 $Out
  $line
}
exit 0
