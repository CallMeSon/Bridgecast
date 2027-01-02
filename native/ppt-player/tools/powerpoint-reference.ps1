# Writes PowerPoint's own video and slide pictures of a deck, for compare.py.
#   powershell -ExecutionPolicy Bypass -File powerpoint-reference.ps1 -Deck <file.pptx> -Out <folder>
# Slide pictures only, no video. Without -Deck: both test decks, each in a folder of its own.
#   powershell -ExecutionPolicy Bypass -File powerpoint-reference.ps1 -SlidesOnly -Out <folder> [-Deck <file.pptx>]
# Works on a copy, opened read-only and without a window. Sends no keys, moves no mouse.
# Refuses to start when PowerPoint is already running, so it only ever ends its own.
param(
  [string]$Deck,
  [Parameter(Mandatory)][string]$Out,
  [switch]$SlidesOnly,
  [int]$DefaultSlideSeconds = 5,
  [int]$TimeoutMinutes = 20
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'own-powerpoint.ps1')

if (-not $Deck -and -not $SlidesOnly) { throw 'Give -Deck <file.pptx>.' }
# Each deck and the folder its files go in.
$jobs = @(
  if ($Deck) { , @($Deck, $Out) }
  else {
    $fixtures = Join-Path $PSScriptRoot '../../../fixtures'
    'all-effects', 'smartart-charts' | ForEach-Object { , @((Join-Path $fixtures "$_.pptx"), (Join-Path $Out $_)) }
  }
)

$watch = [Diagnostics.Stopwatch]::StartNew()
Invoke-OwnPowerPoint {
  param($app)
  foreach ($job in $jobs) {
    $folder = (New-Item -ItemType Directory -Force $job[1]).FullName
    $copy = Join-Path $folder 'deck-copy.pptx'
    Copy-Item -LiteralPath $job[0] -Destination $copy -Force
    $video = Join-Path $folder 'reference.mp4'
    if (-not $SlidesOnly -and (Test-Path -LiteralPath $video)) { Remove-Item -LiteralPath $video }

    $pres = $null
    try {
      $pres = $app.Presentations.Open($copy, -1, 0, 0) # read-only, titled, no window

      $height = 1080
      $width = [int][Math]::Round($height * $pres.PageSetup.SlideWidth / $pres.PageSetup.SlideHeight)
      foreach ($slide in $pres.Slides) {
        $slide.Export((Join-Path $folder ('slide-{0:D2}.png' -f $slide.SlideIndex)), 'PNG', $width, $height)
      }
      if ($SlidesOnly) { continue } # finally still closes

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
}
$what = if ($SlidesOnly) { 'Slide pictures in ' + $Out } else { Join-Path $Out 'reference.mp4' }
'{0} written in {1:N1} minutes.' -f $what, $watch.Elapsed.TotalMinutes
