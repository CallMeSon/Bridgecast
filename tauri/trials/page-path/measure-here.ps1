# The same trial on a PC with a real graphics card: about 7 minutes.
#   powershell -ExecutionPolicy Bypass -File tauri/trials/page-path/measure-here.ps1
# Quiet: no window on any display, no focus, no sound. It uses only its own temporary folder; the
# installed apps and their data are not touched. Leave the PC alone meanwhile, and close
# Bridgecast, videos and games: they use the same graphics card.
# The program is the one GitHub built (needs `gh`); nothing is compiled here.
param([string]$Run = '')
$ErrorActionPreference = 'Stop'
if (-not $Run) {
  $Run = gh run list --workflow page-path.yml --branch CallMeSon/web-engine-test --status success --limit 1 --json databaseId --jq '.[0].databaseId'
}
$dir = Join-Path $env:TEMP "page-path-$Run"
if (-not (Test-Path "$dir\page-path.exe")) { gh run download $Run -n trial -D $dir }
$out = Join-Path $PSScriptRoot 'results-here.jsonl'
if (Test-Path $out) { Remove-Item $out }
Push-Location $dir
try {
  $both = @{ Exe = "$dir\page-path.exe"; Helper = "$dir\web-bridge\web-bridge.exe"; Out = $out }
  ./run.ps1 @both -Ways mjpeg, shared-2d, shared-gl, dwm | Out-Null
  ./run.ps1 @both -Ways mjpeg, shared-2d -Size 3840x2160 | Out-Null
} finally { Pop-Location }
Get-Content $out -Encoding UTF8 | Where-Object { $_ } | ForEach-Object { $_ | ConvertFrom-Json } | ForEach-Object {
  if ($_.failed) { "$($_.way) $($_.size): $($_.failed)"; return }
  $gpu = $_.gpu_engines_app_dwm
  [pscustomobject]@{
    way = $_.way; size = $_.size
    'cpu %' = $_.cpu_percent; 'cpu+dwm %' = $_.cpu_with_dwm_percent
    'memory MB' = $_.private_mb
    '3D % app/dwm' = "$($gpu.'3D')"; 'copy % app/dwm' = "$($gpu.Copy)"
    'per s' = $_.output.per_second; lost = "$($_.output.lost)/$($_.output.page_drew)"
    'click ms' = $_.click_to_output_ms.median; 'page alone ms' = $_.click_to_page_ms.median
    'text off %' = $_.text_output.pixels_off_percent
  }
} | Format-Table -AutoSize | Out-String -Width 250
"Raw results: $out"
