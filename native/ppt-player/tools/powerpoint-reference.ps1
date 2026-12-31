# Writes PowerPoint's own video and slide pictures of a deck, for compare.py.
#   powershell -ExecutionPolicy Bypass -File powerpoint-reference.ps1 -Deck <file.pptx> -Out <folder>
# Works on a copy, opened read-only and without a window. Sends no keys, moves no mouse.
# Refuses to start when PowerPoint is already running, so it only ever ends its own.
param(
  [Parameter(Mandatory)][string]$Deck,
  [Parameter(Mandatory)][string]$Out,
  [int]$DefaultSlideSeconds = 5,
  [int]$TimeoutMinutes = 20
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'own-powerpoint.ps1')

$watch = [Diagnostics.Stopwatch]::StartNew()
Invoke-OwnPowerPoint {
  param($app)
  $script:Out = (New-Item -ItemType Directory -Force $Out).FullName
  $copy = Join-Path $script:Out 'deck-copy.pptx'
  Copy-Item -LiteralPath $Deck -Destination $copy -Force
  $video = Join-Path $script:Out 'reference.mp4'
  if (Test-Path -LiteralPath $video) { Remove-Item -LiteralPath $video }

  $pres = $null
  try {
    $pres = $app.Presentations.Open($copy, -1, 0, 0) # read-only, titled, no window

    $height = 1080
    $width = [int][Math]::Round($height * $pres.PageSetup.SlideWidth / $pres.PageSetup.SlideHeight)
    foreach ($slide in $pres.Slides) {
      $slide.Export((Join-Path $script:Out ('slide-{0:D2}.png' -f $slide.SlideIndex)), 'PNG', $width, $height)
    }

    # UseTimingsAndNarrations, seconds for a slide without a timing, lines, pictures per second, quality.
    $pres.CreateVideo($video, -1, $DefaultSlideSeconds, $height, 60, 90)
    do {
      Start-Sleep -Seconds 2
      $status = $pres.CreateVideoStatus # 1 working, 2 queued, 3 done, 4 failed
      if ($watch.Elapsed.TotalMinutes -gt $TimeoutMinutes) { throw "No video after $TimeoutMinutes minutes." }
    } while ($status -eq 1 -or $status -eq 2)
    if ($status -ne 3) { throw "PowerPoint could not write the video (status $status)." }
  }
  finally {
    if ($pres) { $pres.Close() }
  }
}
'{0} written in {1:N1} minutes.' -f (Join-Path $Out 'reference.mp4'), $watch.Elapsed.TotalMinutes
