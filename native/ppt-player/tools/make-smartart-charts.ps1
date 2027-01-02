# Makes one deck with every SmartArt layout and every chart type this PowerPoint has, one a slide.
#   powershell -ExecutionPolicy Bypass -File make-smartart-charts.ps1 [-Deck <file.pptx>] [-Overwrite]
# No keys, no clicks. PowerPoint runs with a window, minimised. Charts open their example data in an
# Excel of their own, which may show a window for a moment. Refuses to start when PowerPoint or Excel
# is running, or when the deck is already there and -Overwrite is not given.
# First one SmartArt and one chart as a probe: a kind whose probe fails is not tried further, and
# when both fail nothing is written. Saves every 25 slides.
param([string]$Deck = 'C:/bridgecast-test-media/SmartArt and charts.pptx', [switch]$Overwrite)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'own-powerpoint.ps1')
. (Join-Path $PSScriptRoot 'read-enum.ps1')

$chartTypes = Read-Enum '{2DF8D04C-5BFA-101B-BDE5-00AA0044DE52}' 'XlChartType' 'xl'
# Types that need example data of their own, so their own Excel: scatter, bubble, the four stock
# forms, and waterfall, treemap, sunburst, histogram, Pareto, box and whisker and funnel.
$ownData = -4169, 15, 88, 89, 90, 91, 117, 118, 119, 120, 121, 122, 123
$scatter = 72, 73, 74, 75, 138
$bubble = 87, 139
$notMade = -2, 140 # "suggested chart" is not a type; the map needs the internet
$words = 'Lantern', 'Meadow', 'Harbour' # invented texts for the SmartArt boxes

$notes = [Collections.Generic.List[string]]::new()
$excels = [Collections.Generic.List[object]]::new()

# Quits the Excel a chart opened its data in, unless it holds another workbook (the owner's, opened
# meanwhile).
function Close-OwnExcel {
  foreach ($excel in $excels) {
    try { if ($excel.Workbooks.Count -eq 0) { $excel.Quit() } }
    catch { } # already gone
  }
  $excels.Clear()
  [GC]::Collect(); [GC]::WaitForPendingFinalizers()
}

function Set-Title($OnSlide, $Text) {
  $title = $OnSlide.Shapes.Item(1)
  $title.TextFrame.TextRange.Text = $Text
  $title.TextFrame.TextRange.Font.Size = 20
}

function New-Slide($Text) {
  $new = $pres.Slides.Add($pres.Slides.Count + 1, 11) # title only
  $title = $new.Shapes.Item(1)
  $title.Left = 30; $title.Top = 10; $title.Width = 900; $title.Height = 50
  Set-Title $new $Text
  $new
}

# A copy of a slide, at the end. Copies open no Excel.
function Copy-Slide($From, $Text) {
  $range = $From.Duplicate()
  $range.MoveTo($pres.Slides.Count)
  $new = $range.Item(1)
  Set-Title $new $Text
  $new
}

# Runs one item. A variant PowerPoint refuses is noted and leaves no half made slide.
function Add-Item($ItemLabel, [scriptblock]$ItemBlock) {
  $slidesBefore = $pres.Slides.Count
  try { $null = & $ItemBlock }
  catch {
    $notes.Add("$ItemLabel : $($_.Exception.Message.Trim())")
    while ($pres.Slides.Count -gt $slidesBefore) { $pres.Slides.Item($pres.Slides.Count).Delete() }
  }
  Close-OwnExcel
  if ($script:saved -and $pres.Slides.Count - $script:saved -ge 25) { $pres.Save(); $script:saved = $pres.Slides.Count }
}

function Add-SmartArtSlide([int]$Number) {
  $layout = $app.SmartArtLayouts.Item($Number)
  if (-not $layout) { throw "SmartArtLayouts.Item($Number) gave nothing" }
  $new = New-Slide "$($layout.Name) - $($layout.Id)"
  $art = $new.Shapes.AddSmartArt($layout, 130, 80, 700, 440).SmartArt
  for ($k = $art.AllNodes.Count; $k -lt 3; $k++) {
    try { [void]$art.Nodes.Add() } catch { break } # some layouts hold fewer
  }
  $nodes = $art.AllNodes
  $without = 0
  for ($k = 1; $k -le $nodes.Count; $k++) {
    try { $nodes.Item($k).TextFrame2.TextRange.Text = $words[($k - 1) % 3] } catch { $without++ }
  }
  if ($without) { $notes.Add("SmartArt $($layout.Name) : $without boxes took no text") }
  foreach ($name in 'process1', 'hierarchy1') { if ($layout.Id -like "*/$name") { $script:toAnimate[$name] = $new } }
  $new
}

# A chart with PowerPoint's own example numbers. This is the step that opens Excel.
function Add-NewChartSlide([int]$Type) {
  Start-Sleep -Seconds 2 # the Excel of the chart before may still be closing
  $new = New-Slide "Chart: $($chartTypes["$Type"]) ($Type)"
  $chart = $new.Shapes.AddChart2(-1, $Type, 80, 80, 800, 440).Chart
  # Only to close the data again. Never ChartData.Activate: it brings Excel to the front.
  try {
    $book = $chart.ChartData.Workbook
    if ($book) { $excels.Add($book.Application); [void]$book.Close() }
  }
  catch { $notes.Add("Chart $($chartTypes["$Type"]) : its data could not be closed: $($_.Exception.Message.Trim())") }
  $new
}

function Get-Chart($OnSlide) { ($OnSlide.Shapes | Where-Object HasChart | Select-Object -First 1) }

function Add-ConvertedSlide($From, [int]$Type) {
  if (-not $From) { throw 'the chart to copy it from was not made' }
  $new = Copy-Slide $From "Chart: $($chartTypes["$Type"]) ($Type)"
  $chart = (Get-Chart $new).Chart
  $chart.ChartType = $Type
  if ($chart.ChartType -ne $Type) { $notes.Add("Chart $($chartTypes["$Type"]) ($Type) : PowerPoint made type $($chart.ChartType) instead") }
  $new
}

# A copy of a slide whose SmartArt or chart is built in steps. Level is an MsoAnimateByLevel value.
function Add-AnimatedSlide($From, $Text, [int]$Level, $Type) {
  if (-not $From) { throw 'the slide to copy was not made' }
  $new = Copy-Slide $From $Text
  $shape = $new.Shapes.Item($new.Shapes.Count)
  if ($Type) { $shape.Chart.ChartType = $Type }
  [void]$new.TimeLine.MainSequence.AddEffect($shape, 10, $Level, 1) # fade, on click
  $new
}

# One SmartArt and one chart first: minimised, then with a normal window.
function Test-Probe($What, [scriptblock]$Make) {
  foreach ($state in 2, 1) {
    $window = if ($state -eq 2) { 'minimised' } else { 'normal' }
    $slidesBefore = $pres.Slides.Count
    try {
      $app.WindowState = $state
      $null = & $Make
      $script:works[$What] = $state
      "Probe $What : works, window $window."
      return
    }
    catch {
      "Probe $What : failed, window $window."
      $_ | Out-String
      $_.Exception | Format-List * -Force | Out-String
      while ($pres.Slides.Count -gt $slidesBefore) { $pres.Slides.Item($pres.Slides.Count).Delete() }
    }
    finally { Close-OwnExcel }
  }
}

function Add-SmartArtPart {
  $app.WindowState = $script:works['SmartArt']
  $count = $app.SmartArtLayouts.Count
  "SmartArt layouts: $count"
  for ($i = 2; $i -le $count; $i++) { Add-Item "SmartArt layout $i" { Add-SmartArtSlide $i } }
  Add-Item 'SmartArt One by One' { Add-AnimatedSlide $script:toAnimate['process1'] 'SmartArt: One by One' 15 }
  Add-Item 'SmartArt Level at Once' { Add-AnimatedSlide $script:toAnimate['hierarchy1'] 'SmartArt: Level at Once' 16 }
}

function Add-ChartPart {
  $app.WindowState = $script:works['chart']
  foreach ($key in $chartTypes.Keys) {
    $type = [int]$key
    if ($type -eq 51 -or $notMade -contains $type) { continue } # 51 is the probe's
    Add-Item "Chart $($chartTypes[$key]) ($type)" {
      if ($ownData -contains $type) { $new = Add-NewChartSlide $type }
      else {
        $from = if ($scatter -contains $type) { -4169 } elseif ($bubble -contains $type) { 15 } else { 51 }
        $new = Add-ConvertedSlide $script:base[$from] $type
      }
      if ($type -eq -4169 -or $type -eq 15) { $script:base[$type] = $new }
    }
  }
  Add-Item 'Chart By Series' { Add-AnimatedSlide $script:base[51] 'Chart: column, By Series' 10 }
  Add-Item 'Chart By Category' { Add-AnimatedSlide $script:base[51] 'Chart: column, By Category' 8 }
  Add-Item 'Pie By Category' { Add-AnimatedSlide $script:base[51] 'Chart: pie, By Category' 8 5 }
}

# Only through the ribbon command, which needs the window: no keys, no dialog.
function Add-EquationSlide {
  Add-Item 'Equation' {
    $new = New-Slide 'Equation'
    $box = $new.Shapes.AddTextbox(1, 280, 220, 400, 80)
    $box.TextFrame.TextRange.Text = 'a+b=c'
    $box.TextFrame.TextRange.Font.Size = 40
    $app.ActiveWindow.View.GotoSlide($new.SlideIndex)
    $box.TextFrame.TextRange.Select()
    if (-not $app.CommandBars.GetEnabledMso('EquationInsertNew')) { throw 'the ribbon command is not enabled' }
    $app.CommandBars.ExecuteMso('EquationInsertNew')
    Start-Sleep -Seconds 2 # the ribbon command returns before PowerPoint is done
  }
}

if (Get-Process EXCEL -ErrorAction SilentlyContinue) { throw 'Excel is running. Close it first: charts open their data in it.' }
$Deck = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Deck)
if (-not $Overwrite -and (Test-Path -LiteralPath $Deck)) { throw "$Deck is already there. Give -Overwrite to write over it." }
$watch = [Diagnostics.Stopwatch]::StartNew()
try {
  Invoke-OwnPowerPoint -Window {
    param($app)
    $pres = $null
    $script:works = @{}
    $script:toAnimate = @{}
    $script:base = @{}
    $script:saved = 0
    try {
      $pres = $app.Presentations.Add(-1) # with a window
      $app.WindowState = 2               # minimised
      $pres.PageSetup.SlideWidth = 960; $pres.PageSetup.SlideHeight = 540
      $fonts = $pres.SlideMaster.Theme.ThemeFontScheme
      $fonts.MajorFont.Item(1).Name = 'Arial'; $fonts.MinorFont.Item(1).Name = 'Arial'

      Test-Probe 'SmartArt' {
        if (-not $app.SmartArtLayouts -or -not $app.SmartArtLayouts.Count) { throw 'SmartArtLayouts is empty' }
        Add-SmartArtSlide 1
      }
      Test-Probe 'chart' { $script:base[51] = Add-NewChartSlide 51 }
      if (-not $works.Count) { throw 'Neither SmartArt nor a chart could be made; nothing is written.' }
      $pres.SaveAs($Deck, 24, 0) # pptx, fonts not embedded
      $script:saved = $pres.Slides.Count

      try {
        if ($works['SmartArt']) { Add-SmartArtPart }
        if ($works['chart']) { Add-ChartPart }
        Add-EquationSlide
      }
      finally {
        $pres.Save()
        "`nNot made or changed ($($notes.Count)):"
        $notes
      }
      $slides = $pres.Slides.Count
      $pres.Close(); $pres = $null

      $pres = $app.Presentations.Open($Deck, -1, 0, 0)
      "`n$Deck : $slides slides made, $($pres.Slides.Count) when opened again."
      if ($pres.Slides.Count -ne $slides) { throw 'The file opened again does not have what was made.' }
      $pres.Close(); $pres = $null
      Add-Type -AssemblyName System.IO.Compression.FileSystem
      $zip = [IO.Compression.ZipFile]::OpenRead($Deck)
      try {
        $math = @($zip.Entries | Where-Object FullName -like 'ppt/slides/slide*.xml' | Where-Object {
            $reader = [IO.StreamReader]::new($_.Open()); try { $reader.ReadToEnd() -match '<m:oMath' } finally { $reader.Dispose() } })
        "Slides with an equation in the file: $($math.Count)"
      }
      finally { $zip.Dispose() }
    }
    finally {
      if ($pres) { $pres.Close() }
      Close-OwnExcel
    }
  }
}
finally {
  # None ran at the start, so any Excel now was started meanwhile. It is named, never ended by force.
  $left = @(Get-Process EXCEL -ErrorAction SilentlyContinue | ForEach-Object Id)
  if ($left) {
    Wait-Process -Id $left -Timeout 30 -ErrorAction SilentlyContinue
    $left = @(Get-Process -Id $left -ErrorAction SilentlyContinue | ForEach-Object Id)
    if ($left) { Write-Warning "Excel (process $left) is still running." }
  }
  'Done in {0:N1} minutes.' -f $watch.Elapsed.TotalMinutes
}
