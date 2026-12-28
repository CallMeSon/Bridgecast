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
  [switch]$OnScreen
)
$ErrorActionPreference = 'Continue'
foreach ($way in $Ways) {
  $list = @('--helper', $Helper, '--way', $way, '--size', $Size, '--seconds', $Seconds, '--clicks', $Clicks)
  if ($OnScreen) { $list += '--on-screen' }
  $line = & $Exe @list
  if (-not $line) { $line = "{`"way`":`"$way`",`"size`":`"$Size`",`"failed`":`"the trial stopped, exit $LASTEXITCODE`"}" }
  $line | Out-File -Append -Encoding utf8 $Out
  $line
}
exit 0
