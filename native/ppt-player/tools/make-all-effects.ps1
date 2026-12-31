# Makes one deck with every effect and kind of content PowerPoint has, with PowerPoint itself.
#   powershell -ExecutionPolicy Bypass -File make-all-effects.ps1 [-Deck <file.pptx>] [-Overwrite]
# No keys, no mouse, PowerPoint without a window. Charts open their data in an Excel of their own,
# which may show a window for a moment. Refuses to start when PowerPoint or Excel is running, or
# when the deck is already there and -Overwrite is not given.
# Prints what PowerPoint refused, then opens the file again and counts its slides and effects.
# Needs ffmpeg. Everything in the deck is made here or is fixtures/journey/clip.mp4.
param([string]$Deck = 'C:/bridgecast-test-media/All effects.pptx', [switch]$Overwrite)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'own-powerpoint.ps1')

# The effect lists come from PowerPoint's own type library; the installed .NET assembly is older.
Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Runtime.InteropServices.ComTypes;
public static class TypeLibEnum {
  [DllImport("oleaut32.dll", CharSet=CharSet.Unicode, PreserveSig=false)] static extern void LoadTypeLibEx(string f, int regkind, out ITypeLib lib);
  public static SortedDictionary<int,string> Read(string file, string want) {
    ITypeLib lib; LoadTypeLibEx(file, 2, out lib); var found = new SortedDictionary<int,string>();
    for (int i = 0; i < lib.GetTypeInfoCount(); i++) {
      string name, doc, help; int context; lib.GetDocumentation(i, out name, out doc, out context, out help);
      if (name != want) continue;
      ITypeInfo type; lib.GetTypeInfo(i, out type); IntPtr pa; type.GetTypeAttr(out pa);
      var attr = (System.Runtime.InteropServices.ComTypes.TYPEATTR)Marshal.PtrToStructure(pa, typeof(System.Runtime.InteropServices.ComTypes.TYPEATTR));
      for (int v = 0; v < attr.cVars; v++) {
        IntPtr pv; type.GetVarDesc(v, out pv);
        var variable = (System.Runtime.InteropServices.ComTypes.VARDESC)Marshal.PtrToStructure(pv, typeof(System.Runtime.InteropServices.ComTypes.VARDESC));
        var names = new string[1]; int got; type.GetNames(variable.memid, names, 1, out got);
        found[Convert.ToInt32(Marshal.GetObjectForNativeVariant(variable.desc.lpvarValue))] = names[0];
        type.ReleaseVarDesc(pv);
      }
      type.ReleaseTypeAttr(pa);
    }
    if (found.Count == 0) throw new Exception("no " + want + " in " + file);
    return found;
  }
}
'@
function Read-Enum($Library, $Name, $Prefix) {
  $file = (Get-ChildItem "Registry::HKEY_CLASSES_ROOT\TypeLib\$Library" -Recurse | Where-Object PSChildName -eq 'win64' | Select-Object -Last 1).GetValue('')
  $out = [ordered]@{}
  foreach ($e in [TypeLibEnum]::Read($file, $Name).GetEnumerator()) {
    # "msoAnimEffectPathSCurve1" -> "Path S Curve 1"
    $out["$($e.Key)"] = ($e.Value -creplace "^$Prefix", '' -creplace '(?<=[a-z])(?=[A-Z0-9])|(?<=[A-Z0-9])(?=[A-Z][a-z])', ' ')
  }
  $out
}
$powerPointLib = '{91493440-5A91-11CF-8700-00AA0060263B}'
$officeLib = '{2DF8D04C-5BFA-101B-BDE5-00AA0044DE52}'
$animations = Read-Enum $powerPointLib 'MsoAnimEffect' 'msoAnimEffect'
$transitions = Read-Enum $powerPointLib 'PpEntryEffect' 'ppEffect'
$presetShapes = Read-Enum $officeLib 'MsoAutoShapeType' 'msoShape'
$pictureEffects = Read-Enum $officeLib 'MsoPictureEffectType' 'msoEffect'

$refused = [Collections.Generic.List[string]]::new()
# Runs one item; what PowerPoint cannot do goes in the printed list and leaves nothing half made.
# The block reads its caller's variables, so the parameters here have names no caller uses.
function Add-Item($ItemLabel, [scriptblock]$ItemBlock) {
  $onSlide = $slide
  $shapesBefore = if ($onSlide) { $onSlide.Shapes.Count } else { 0 }
  try { & $ItemBlock }
  catch {
    $refused.Add("$ItemLabel : $($_.Exception.Message.Trim())")
    while ($onSlide -and $onSlide.Shapes.Count -gt $shapesBefore) { $onSlide.Shapes.Item($onSlide.Shapes.Count).Delete() }
  }
}

function Get-Rgb($r, $g, $b) { $r + 256 * $g + 65536 * $b }

function New-Slide($Title, $Layout = 11) { # 11 title only, 12 blank
  $s = $pres.Slides.Add($pres.Slides.Count + 1, $Layout)
  if ($Layout -ne 12) {
    $t = $s.Shapes.Item(1)
    $t.Left = 30; $t.Top = 10; $t.Width = 900; $t.Height = 50
    $t.TextFrame.TextRange.Text = $Title
    $t.TextFrame.TextRange.Font.Size = 28
  }
  if ($script:pendingPart) {
    [void]$pres.SectionProperties.AddBeforeSlide($s.SlideIndex, $script:pendingPart)
    $script:parts += , @($script:pendingPart, $s)
    $script:pendingPart = $null
  }
  $script:slide = $s
  $s
}

function Add-Text($Text, $X, $Y, $W, $H, $Size = 14) {
  $t = $slide.Shapes.AddTextbox(1, $X, $Y, $W, $H)
  $t.TextFrame.TextRange.Text = $Text
  $t.TextFrame.TextRange.Font.Size = $Size
  $t
}

function Add-Box($Text, $X, $Y, $W, $H, $Type = 1) {
  $b = $slide.Shapes.AddShape($Type, $X, $Y, $W, $H)
  $b.TextFrame.TextRange.Text = $Text
  $b.TextFrame.TextRange.Font.Size = 16
  $b
}

# Cell $i of a grid under the title.
function Get-Cell($i, $Columns, $Rows) {
  $w = 920 / $Columns; $h = 460 / $Rows
  @{ X = 20 + ($i % $Columns) * $w; Y = 70 + [math]::Floor($i / $Columns) * $h; W = $w; H = $h }
}

# At most six effects a slide, each on its own click, in the order of PowerPoint's list.
function Add-EffectSlides($Title, [int[]]$Values, $IsExit, $IsPath) {
  $i = 0
  foreach ($v in $Values) {
    if ($i % 6 -eq 0) { $s = New-Slide "$Title $([math]::Floor($i / 6) + 1)" }
    $name = $animations["$v"]
    $y = 75 + ($i % 6) * 76
    Add-Item "$Title, $name ($v)" {
      [void](Add-Text $name 30 ($y + 12) 280 30)
      $box = if ($IsPath) { Add-Box 'Path' 440 ($y + 10) 70 40 } else { Add-Box 'Sample text' 360 $y 220 56 }
      $e = $s.TimeLine.MainSequence.AddEffect($box, $v, 0, 1)
      if ($IsExit) { $e.Exit = -1; if ($e.Exit -ne -1) { throw 'PowerPoint did not make it an exit' } }
      if ($e.EffectType -ne $v) { $refused.Add("$Title, $name ($v) : PowerPoint made effect $($e.EffectType) instead") }
    }
    $i++
  }
}

function New-Assets($Folder) {
  $null = New-Item -ItemType Directory -Force $Folder
  function Invoke-Ffmpeg { & ffmpeg -v error -y @args; if ($LASTEXITCODE) { throw "ffmpeg failed: $args" } }
  Invoke-Ffmpeg -f lavfi -i 'sine=frequency=440:duration=6' "$Folder\tone.wav"
  Invoke-Ffmpeg -f lavfi -i 'testsrc2=size=640x360' -vframes 1 "$Folder\picture.png"
  Invoke-Ffmpeg -f lavfi -i 'testsrc=size=240x180:rate=10:duration=2' "$Folder\animated.gif"
  Set-Content -Encoding ascii "$Folder\drawing.svg" '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 200 200"><defs><linearGradient id="g"><stop offset="0" stop-color="#e63946"/><stop offset="1" stop-color="#1d3557"/></linearGradient></defs><circle cx="100" cy="100" r="90" fill="url(#g)"/><path d="M50 130 L100 40 L150 130 Z" fill="none" stroke="#fff" stroke-width="8"/></svg>'

  # A cube of our own as GLB: 8 corners, 12 triangles, one colour.
  $bin = [IO.MemoryStream]::new(); $w = [IO.BinaryWriter]::new($bin)
  foreach ($i in 0..7) { foreach ($bit in 1, 2, 4) { $w.Write([single]$(if ($i -band $bit) { 0.5 } else { -0.5 })) } }
  foreach ($i in 0,2,1, 1,2,3, 4,5,6, 5,7,6, 0,1,4, 1,5,4, 2,6,3, 3,6,7, 0,4,2, 2,4,6, 1,3,5, 3,7,5) { $w.Write([uint16]$i) }
  $json = '{"asset":{"version":"2.0"},"scene":0,"scenes":[{"nodes":[0]}],"nodes":[{"mesh":0}],"meshes":[{"primitives":[{"attributes":{"POSITION":0},"indices":1,"material":0}]}],"materials":[{"pbrMetallicRoughness":{"baseColorFactor":[0.9,0.4,0.1,1],"metallicFactor":0,"roughnessFactor":0.6}}],"buffers":[{"byteLength":168}],"bufferViews":[{"buffer":0,"byteOffset":0,"byteLength":96},{"buffer":0,"byteOffset":96,"byteLength":72}],"accessors":[{"bufferView":0,"componentType":5126,"count":8,"type":"VEC3","min":[-0.5,-0.5,-0.5],"max":[0.5,0.5,0.5]},{"bufferView":1,"componentType":5123,"count":36,"type":"SCALAR"}]}'
  $json = $json.PadRight([math]::Ceiling($json.Length / 4) * 4)
  $glb = [IO.MemoryStream]::new(); $g = [IO.BinaryWriter]::new($glb)
  foreach ($n in 0x46546C67, 2, (28 + $json.Length + $bin.Length), $json.Length, 0x4E4F534A) { $g.Write([uint32]$n) }
  $g.Write([Text.Encoding]::ASCII.GetBytes($json))
  foreach ($n in $bin.Length, 0x004E4942) { $g.Write([uint32]$n) }
  $g.Write($bin.ToArray())
  [IO.File]::WriteAllBytes("$Folder\cube.glb", $glb.ToArray())
}

function Add-TimingPart {
  $script:pendingPart = 'Timing'
  $s = New-Slide 'Timing: start and repeat'
  $seq = $s.TimeLine.MainSequence
  $cases = @(
    @('On click (the one the next two follow)', 1, {}),
    @('With previous', 2, {}),
    @('After previous', 3, {}),
    @('Delay 1.5 seconds', 1, { param($t) $t.TriggerDelayTime = 1.5 }),
    @('Repeat 3 times', 1, { param($t) $t.RepeatCount = 3 }),
    @('Auto-reverse', 1, { param($t) $t.AutoReverse = -1 })
  )
  $i = 0
  foreach ($c in $cases) {
    $y = 75 + $i++ * 76
    Add-Item "Timing, $($c[0])" {
      [void](Add-Text $c[0] 30 ($y + 12) 320 30)
      $e = $seq.AddEffect((Add-Box 'Grow and shrink' 380 $y 200 56), 59, 0, $c[1])
      & $c[2] $e.Timing
    }
  }

  $s = New-Slide 'Timing: text builds'
  $n = 0
  foreach ($c in @(@('By paragraph', 2, 0), @('By word', 0, 2), @('By letter', 0, 1))) {
    $x = 30 + $n++ * 310
    Add-Item "Timing, $($c[0])" {
      [void](Add-Text $c[0] $x 75 280 30)
      $box = Add-Text "First paragraph of text`rSecond paragraph of text`rThird paragraph of text" $x 130 280 200 20
      $e = $s.TimeLine.MainSequence.AddEffect($box, 10, $c[1], 1)
      if ($c[2]) { [void]$s.TimeLine.MainSequence.ConvertToTextUnitEffect($e, $c[2]) }
    }
  }

  $s = New-Slide 'Timing: trigger'
  Add-Item 'Timing, start on click of another shape' {
    $button = Add-Box 'Click me (trigger)' 60 200 220 70 5
    $target = Add-Box 'Starts on click of the other shape' 420 200 320 70
    [void]$s.TimeLine.InteractiveSequences.Add().AddTriggerEffect($target, 2, 4, $button)
  }
}

function Add-TransitionSlide($Name, $Value) {
  $dark = $pres.Slides.Count % 2 -eq 0
  $s = New-Slide "Transition: $Name"
  $s.FollowMasterBackground = 0
  $s.Background.Fill.Solid()
  $s.Background.Fill.ForeColor.RGB = if ($dark) { Get-Rgb 20 40 90 } else { Get-Rgb 250 180 60 }
  $ink = if ($dark) { Get-Rgb 255 255 255 } else { 0 }
  $s.Shapes.Item(1).TextFrame.TextRange.Font.Color.RGB = $ink
  $big = Add-Text $Name 60 200 840 120 60
  $big.TextFrame.TextRange.Font.Color.RGB = $ink
  if ($null -ne $Value) {
    $s.SlideShowTransition.EntryEffect = $Value
    if ($s.SlideShowTransition.EntryEffect -ne $Value) {
      $refused.Add("Transition, $Name ($Value) : PowerPoint made transition $($s.SlideShowTransition.EntryEffect) instead")
    }
  }
}

function Add-TransitionPart {
  $script:pendingPart = 'Transitions'
  foreach ($key in $transitions.Keys) {
    $v = [int]$key
    if ($v -lt 0 -or ($v -ge 3954 -and $v -le 3956)) { continue } # "mixed" is not one; Morph has its own part
    $count = $pres.Slides.Count
    try { Add-TransitionSlide $transitions[$key] $v }
    catch {
      $refused.Add("Transition, $($transitions[$key]) ($v) : $($_.Exception.Message.Trim())")
      if ($pres.Slides.Count -gt $count) { $pres.Slides.Item($pres.Slides.Count).Delete() }
    }
  }

  $script:pendingPart = 'Morph'
  $s = New-Slide 'Morph objects: before'
  (Add-Box 'A' 60 100 120 120).Name = '!!square'
  (Add-Box 'B' 700 320 160 100 9).Name = '!!oval'
  Add-Item 'Morph, objects' {
    $s = New-Slide 'Morph objects: after'
    $a = Add-Box 'A' 640 90 240 160; $a.Name = '!!square'; $a.Rotation = 45; $a.Fill.ForeColor.RGB = Get-Rgb 200 40 40
    (Add-Box 'B' 80 360 100 100 9).Name = '!!oval'
    $s.SlideShowTransition.EntryEffect = 3954
  }
  foreach ($c in @(@('words', 3955, 'one two three four five', 'five three one four two'), @('letters', 3956, 'LISTEN TO PARTS', 'SILENT OT STRAP'))) {
    Add-Item "Morph, $($c[0])" {
      [void](New-Slide "Morph $($c[0]): before")
      (Add-Text $c[2] 60 150 840 80 48).Name = '!!text'
      $s = New-Slide "Morph $($c[0]): after"
      (Add-Text $c[3] 60 320 840 80 48).Name = '!!text'
      $s.SlideShowTransition.EntryEffect = $c[1]
    }
  }
}

function Add-MediaPart($Assets) {
  $script:pendingPart = 'Video and sound'
  $clip = (Resolve-Path (Join-Path $PSScriptRoot '../../../fixtures/journey/clip.mp4')).Path
  foreach ($kind in @(@('Video', $clip, 320, 180), @('Sound', "$Assets\tone.wav", 64, 64))) {
    # name, start (1 click, 3 by itself), media effects in order (83 play, 84 pause, 85 stop, 150 from bookmark), setting
    $cases = @(
      @('started by a click', 1, @(83), {}),
      @('started by itself', 3, @(83), {}),
      @('trimmed (1 s to 3 s)', 3, @(83), { param($m) $m.MediaFormat.StartPoint = 1000; $m.MediaFormat.EndPoint = 3000 }),
      @('fade in and out', 3, @(83), { param($m) $m.MediaFormat.FadeInDuration = 1000; $m.MediaFormat.FadeOutDuration = 1000 }),
      @('looping', 3, @(83), { param($m) $m.AnimationSettings.PlaySettings.LoopUntilStopped = -1 }),
      @('play, pause, stop, each on a click', 1, @(83, 84, 85), {}),
      @('played from a bookmark', 1, @(150), { param($m) [void]$m.MediaFormat.MediaBookmarks.Add(2000, 'two seconds') })
    )
    foreach ($c in $cases) {
      $name = "$($kind[0]) $($c[0])"
      $s = New-Slide $name
      Add-Item $name {
        $m = $s.Shapes.AddMediaObject2($kind[1], 0, -1, 320, 180, $kind[2], $kind[3])
        & $c[3] $m
        foreach ($effect in $c[2]) { [void]$s.TimeLine.MainSequence.AddEffect($m, $effect, 0, $c[1]) }
      }
    }
  }
}

# The Excel behind each chart. Closing its workbook does not always end it, so the run quits it,
# unless it holds another workbook (the owner's, opened meanwhile).
$excels = [Collections.Generic.List[object]]::new()
function Close-OwnExcel {
  foreach ($excel in $excels) {
    try { if ($excel.Workbooks.Count -eq 0) { $excel.Quit() } }
    catch { } # an earlier chart already quit this one
  }
  $excels.Clear()
  [GC]::Collect(); [GC]::WaitForPendingFinalizers()
}

# The charts keep PowerPoint's own sample data. Never ChartData.Activate or ActivateChartDataWindow:
# they bring Excel to the front. They come last, so an Excel window can only flash in one short
# stretch. When one fails or an Excel window stays visible, the rest are not tried. An Excel without
# a window does not stop them: it is expected to end with PowerPoint.
function Add-ChartPart {
  $script:pendingPart = 'Charts'
  $charts = @(
    @('column', 51),
    @('line', 4),
    @('pie', 5),
    @('scatter', -4169),
    @('combined column and line', 51, { param($chart) $line = $chart.SeriesCollection(2); $line.ChartType = 4; $line.AxisGroup = 2 })
  )
  $stop = $null
  for ($n = 0; $n -lt $charts.Count; $n++) {
    $name, $type, $then = $charts[$n]
    if ($stop) { $refused.Add("Chart, $name : not tried, $stop"); continue }
    $s = New-Slide "Chart: $name"
    $refusedBefore = $refused.Count
    Add-Item "Chart, $name" {
      $chart = $s.Shapes.AddChart2(-1, $type, 80, 80, 800, 440).Chart
      # Only to close the data again. The chart does not need it, so PowerPoint may say no.
      try {
        $book = $chart.ChartData.Workbook
        if ($book) { $excels.Add($book.Application); $book.Close() }
      }
      catch { }
      if ($then) { & $then $chart }
    }
    Close-OwnExcel
    Start-Sleep -Seconds 3 # a window that is closing needs a moment
    if ($refused.Count -gt $refusedBefore) { $stop = "the $name chart failed" }
    elseif (Get-Process EXCEL -ErrorAction SilentlyContinue | Where-Object MainWindowHandle -ne 0) {
      $stop = "an Excel window stayed visible after the $name chart"
    }
  }
}

function Add-ObjectPart($Assets) {
  $script:pendingPart = 'Objects'
  $s = New-Slide 'Table'
  Add-Item 'Table' {
    $table = $s.Shapes.AddTable(4, 4, 80, 100, 800, 240).Table
    foreach ($r in 1..4) { foreach ($c in 1..4) { $table.Cell($r, $c).Shape.TextFrame.TextRange.Text = "Row $r, column $c" } }
    $table.Cell(4, 1).Merge($table.Cell(4, 2))
  }

  foreach ($art in @(@('basic process', 'process1'), @('cycle', 'cycle2'), @('hierarchy', 'hierarchy1'))) {
    $s = New-Slide "SmartArt: $($art[0])"
    Add-Item "SmartArt, $($art[0])" {
      $layout = $app.SmartArtLayouts.Item("urn:microsoft.com/office/officeart/2005/8/layout/$($art[1])")
      $nodes = $s.Shapes.AddSmartArt($layout, 130, 80, 700, 440).SmartArt.AllNodes
      for ($i = 1; $i -le $nodes.Count; $i++) { $nodes.Item($i).TextFrame2.TextRange.Text = "Step $i" }
    }
  }

  [void](New-Slide 'Equation')
  [void](Add-Text 'Equation: PowerPoint has no way to make one without its window, so there is none here.' 60 200 840 60 20)
  $refused.Add('Equation : no call in PowerPoint''s object model makes one; the ribbon command needs a window')

  $s = New-Slide 'WordArt'
  foreach ($i in 0..11) {
    $c = Get-Cell $i 3 4
    Add-Item "WordArt, style $($i + 1)" { [void]$s.Shapes.AddTextEffect($i, "WordArt $($i + 1)", 'Arial', 36, 0, 0, $c.X + 20, $c.Y + 20) }
  }

  $i = 0
  foreach ($key in $presetShapes.Keys) {
    $v = [int]$key
    if ($v -lt 0 -or $v -eq 138) { continue } # "mixed" and "not primitive" are not shapes
    if ($i % 24 -eq 0) { $s = New-Slide "Preset shapes $([math]::Floor($i / 24) + 1)" }
    $c = Get-Cell ($i % 24) 6 4
    Add-Item "Shape, $($presetShapes[$key]) ($v)" {
      [void]$s.Shapes.AddShape($v, $c.X + 40, $c.Y + 5, 70, 60)
      [void](Add-Text $presetShapes[$key] $c.X ($c.Y + 70) $c.W 40 10)
    }
    $i++
  }

  $s = New-Slide 'Groups and connectors'
  Add-Item 'Group' {
    $names = foreach ($n in 0..2) { $b = Add-Box "$($n + 1)" (60 + $n * 70) (100 + $n * 40) 90 70; $b.Name = "g$n"; $b.Name }
    $group = $s.Shapes.Range([object[]]$names).Group(); $group.Rotation = 10
    [void](Add-Text 'Group, turned 10 degrees' 60 300 300 30)
  }
  foreach ($c in @(@('Straight connector', 1, 90), @('Elbow connector', 2, 230), @('Curved connector', 3, 370))) {
    Add-Item $c[0] {
      $from = Add-Box 'From' 480 $c[2] 100 50; $to = Add-Box 'To' 760 ($c[2] + 70) 100 50
      $line = $s.Shapes.AddConnector($c[1], 0, 0, 10, 10)
      $line.ConnectorFormat.BeginConnect($from, 4); $line.ConnectorFormat.EndConnect($to, 2)
      $line.Line.EndArrowheadStyle = 2
      [void](Add-Text $c[0] 600 ($c[2] - 10) 200 30)
    }
  }

  $blur = [int]($pictureEffects.Keys | Where-Object { $pictureEffects[$_] -eq 'Blur' })
  $sketch = [int]($pictureEffects.Keys | Where-Object { $pictureEffects[$_] -eq 'Pencil Sketch' })
  $pictures = @(
    @('Picture as it is', { param($p) }),
    @('Picture cropped', { param($p) $p.PictureFormat.CropLeft = 100; $p.PictureFormat.CropTop = 50 }),
    @('Picture rotated', { param($p) $p.Rotation = 20 }),
    @('Picture grey', { param($p) $p.PictureFormat.ColorType = 2 }),
    @('Picture brighter, more contrast', { param($p) $p.PictureFormat.Brightness = 0.7; $p.PictureFormat.Contrast = 0.8 }),
    @('Picture blur effect', { param($p) [void]$p.Fill.PictureEffects.Insert($blur) }),
    @('Picture pencil sketch effect', { param($p) [void]$p.Fill.PictureEffects.Insert($sketch) }),
    @('SVG drawing', { param($p) }, 'drawing.svg'),
    @('Animated GIF', { param($p) }, 'animated.gif')
  )
  $s = New-Slide 'Pictures'
  $i = 0
  foreach ($case in $pictures) {
    $c = Get-Cell $i 3 3; $i++
    $file = if ($case.Count -gt 2) { $case[2] } else { 'picture.png' }
    Add-Item $case[0] {
      $p = $s.Shapes.AddPicture("$Assets\$file", 0, -1, $c.X + 60, $c.Y + 5)
      $p.LockAspectRatio = -1; $p.Height = $c.H - 45
      & $case[1] $p
      [void](Add-Text $case[0] $c.X ($c.Y + $c.H - 32) $c.W 30 12)
    }
  }

  $styles = @(
    @('Shadow', { param($b) $b.Shadow.Visible = -1; $b.Shadow.OffsetX = 12; $b.Shadow.OffsetY = 12; $b.Shadow.Blur = 8 }),
    @('Glow', { param($b) $b.Glow.Color.RGB = Get-Rgb 255 200 0; $b.Glow.Radius = 15 }),
    @('Soft edge', { param($b) $b.SoftEdge.Radius = 12 }),
    @('Reflection', { param($b) $b.Reflection.Type = 5 }),
    @('Bevel', { param($b) $b.ThreeD.BevelTopType = 3; $b.ThreeD.BevelTopInset = 12; $b.ThreeD.BevelTopDepth = 8 }),
    @('Gradient fill', { param($b) $b.Fill.TwoColorGradient(1, 1); $b.Fill.ForeColor.RGB = Get-Rgb 230 60 70; $b.Fill.BackColor.RGB = Get-Rgb 30 50 90 }),
    @('Pattern fill', { param($b) $b.Fill.Patterned(22) }),
    @('Picture fill', { param($b) $b.Fill.UserPicture("$Assets\picture.png") }),
    @('Transparency 50 %', { param($b) $b.Fill.Transparency = 0.5 })
  )
  $s = New-Slide 'Shape styles'
  [void](Add-Box 'Behind' 620 390 300 60)
  $i = 0
  foreach ($case in $styles) {
    $c = Get-Cell $i 3 3; $i++
    Add-Item $case[0] {
      $b = Add-Box $case[0] ($c.X + 50) ($c.Y + 20) 200 90 5
      & $case[1] $b
    }
  }

  foreach ($c in @(@('still', 0), @('3D Arrive', 151), @('3D Turntable', 152), @('3D Swing', 153), @('3D Jump And Turn', 154))) {
    $s = New-Slide "3D model: $($c[0])"
    Add-Item "3D model, $($c[0])" {
      $m = $s.Shapes.Add3DModel("$Assets\cube.glb", 0, -1, 330, 150, 300, 300)
      if ($c[1]) { [void]$s.TimeLine.MainSequence.AddEffect($m, $c[1], 0, 1) }
    }
  }
}

function Add-SlidePart($Assets) {
  $script:pendingPart = 'Slides and links'
  $s = New-Slide 'Hidden slide (the show skips it)'
  $s.SlideShowTransition.Hidden = -1

  $s = New-Slide 'Speaker notes'
  [void](Add-Text 'This slide has speaker notes.' 60 200 600 40 20)
  Add-Item 'Notes' { $s.NotesPage.Shapes.Placeholders.Item(2).TextFrame.TextRange.Text = 'These are the notes. The audience must not see them.' }

  $s = New-Slide 'Slide number and footer'
  Add-Item 'Slide number' { $s.HeadersFooters.SlideNumber.Visible = -1 }
  Add-Item 'Footer' { $s.HeadersFooters.Footer.Visible = -1; $s.HeadersFooters.Footer.Text = 'Footer: all effects' }

  $s = New-Slide 'Another layout: two text columns' 3
  $s.Shapes.Item(2).TextFrame.TextRange.Text = "Left column`rSecond line"
  $s.Shapes.Item(3).TextFrame.TextRange.Text = "Right column`rSecond line"

  $s = New-Slide 'Picture background'
  Add-Item 'Picture background' { $s.FollowMasterBackground = 0; $s.Background.Fill.UserPicture("$Assets\picture.png") }

  $s = New-Slide 'Links and action buttons'
  Add-Item 'Link to a web page' {
    $b = Add-Box 'Link to a page' 60 120 260 60 5
    $b.ActionSettings.Item(1).Hyperlink.Address = 'https://example.com/'
  }
  Add-Item 'Link to a slide' {
    $b = Add-Box 'Link to slide 1' 360 120 260 60 5
    $first = $pres.Slides.Item(1)
    $b.ActionSettings.Item(1).Hyperlink.SubAddress = "$($first.SlideID),1,"
  }
  foreach ($c in @(@('Action button: back', 129, 2, 60), @('Action button: next', 130, 1, 360), @('Action button: end', 132, 4, 660))) {
    Add-Item $c[0] {
      [void](Add-Text $c[0] $c[3] 240 260 30)
      $b = $s.Shapes.AddShape($c[1], $c[3], 280, 120, 80)
      $b.ActionSettings.Item(1).Action = $c[2]
    }
  }

  [void](New-Slide 'Zoom to a slide')
  [void](Add-Text 'Zoom: PowerPoint has no way to make one without its window, so there is none here.' 60 200 840 60 20)
  $refused.Add('Zoom to a slide : no call in PowerPoint''s object model makes one; the ribbon command needs a window')
}

function Add-TextPart {
  $script:pendingPart = 'Text'
  $s = New-Slide 'Lists and columns'
  $t = (Add-Text "Bulleted item`rBulleted item, level 2`rBulleted item" 40 90 260 160 18).TextFrame.TextRange
  $t.ParagraphFormat.Bullet.Visible = -1; $t.Paragraphs(2).IndentLevel = 2
  $t = (Add-Text "Numbered item`rNumbered item`rNumbered item" 340 90 260 160 18).TextFrame.TextRange
  $t.ParagraphFormat.Bullet.Visible = -1; $t.ParagraphFormat.Bullet.Type = 2
  Add-Item 'Text in columns' {
    $box = Add-Text ('Text in three columns. ' * 30) 40 290 860 200 16
    $box.TextFrame2.AutoSize = 0; $box.TextFrame2.Column.Number = 3; $box.Height = 200
  }

  $s = New-Slide 'Direction, superscript and fonts'
  Add-Item 'Turned text' { (Add-Text 'Text turned 90 degrees' 40 90 60 320 24).TextFrame.Orientation = 3 }
  Add-Item 'Vertical text' { (Add-Text 'VERTICAL' 140 90 60 320 24).TextFrame.Orientation = 5 }
  Add-Item 'Right-to-left text' {
    $hebrew = -join [char[]](0x05E9, 0x05DC, 0x05D5, 0x05DD, 0x20, 0x05E2, 0x05D5, 0x05DC, 0x05DD)
    [void](Add-Text 'Right-to-left (Hebrew):' 260 90 300 30)
    $r = (Add-Text "$hebrew (123)." 260 130 600 60 32).TextFrame2.TextRange
    $r.ParagraphFormat.TextDirection = 2
  }
  Add-Item 'Superscript' {
    $r = (Add-Text 'Superscript: E = mc2, 21st' 260 230 600 60 32).TextFrame.TextRange
    $r.Characters(20, 1).Font.Superscript = -1; $r.Characters(25, 2).Font.Superscript = -1
  }
  Add-Item 'Font that is not installed' {
    (Add-Text 'Font that is not installed: Bridgecast Nowhere Sans' 260 330 680 60 26).TextFrame.TextRange.Font.Name = 'Bridgecast Nowhere Sans'
  }
}

# The first slide links to the first slide of each part.
function Set-Contents($Contents) {
  $i = 0
  foreach ($part in $script:parts) {
    $name, $target = $part
    $t = $Contents.Shapes.AddTextbox(1, 60, 75 + $i++ * 38, 500, 32)
    $t.TextFrame.TextRange.Text = "$name (slide $($target.SlideIndex))"
    $t.TextFrame.TextRange.Font.Size = 20
    $t.ActionSettings.Item(1).Hyperlink.SubAddress = "$($target.SlideID),$($target.SlideIndex),$name"
  }
}

function Get-EffectCount($Presentation) {
  $n = 0
  foreach ($s in $Presentation.Slides) {
    $n += $s.TimeLine.MainSequence.Count
    foreach ($q in $s.TimeLine.InteractiveSequences) { $n += $q.Count }
  }
  $n
}

if (Get-Process EXCEL -ErrorAction SilentlyContinue) { throw 'Excel is running. Close it first: charts open their data in it.' }
$Deck = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Deck)
if (-not $Overwrite -and (Test-Path -LiteralPath $Deck)) { throw "$Deck is already there. Give -Overwrite to write over it." }
$assets = Join-Path ([IO.Path]::GetTempPath()) "all-effects-$PID"
$watch = [Diagnostics.Stopwatch]::StartNew()
try {
  New-Assets $assets
  Invoke-OwnPowerPoint {
    param($app)
    $pres = $null
    $script:slide = $null
    $script:parts = @()
    $script:pendingPart = $null
    try {
      $pres = $app.Presentations.Add(0) # no window
      $pres.PageSetup.SlideWidth = 960; $pres.PageSetup.SlideHeight = 540
      $contents = New-Slide 'All effects: contents'
      # One after the other; a part that stops is listed and the file is still saved.
      $steps = @(
        # Arial is on this PC; no font goes into the file.
        { $fonts = $pres.SlideMaster.Theme.ThemeFontScheme; $fonts.MajorFont.Item(1).Name = 'Arial'; $fonts.MinorFont.Item(1).Name = 'Arial' },
        { $script:pendingPart = 'Entrance animations'; Add-EffectSlides 'Entrance' (1..53) $false $false },
        { $script:pendingPart = 'Emphasis animations'; Add-EffectSlides 'Emphasis' (54..82) $false $false },
        { $script:pendingPart = 'Exit animations'; Add-EffectSlides 'Exit' (1..53) $true $false },
        { $script:pendingPart = 'Motion paths'; Add-EffectSlides 'Motion path' (86..149) $false $true },
        { Add-TimingPart },
        { Add-TransitionPart },
        { Add-MediaPart $assets },
        { Add-ObjectPart $assets },
        { Add-SlidePart $assets },
        { Add-TextPart },
        { Add-ChartPart },
        { Set-Contents $contents }
      )
      foreach ($step in $steps) {
        try { . $step }
        catch { $refused.Add("STOPPED at line $($_.InvocationInfo.ScriptLineNumber), '$($step.ToString().Trim())' : $($_.Exception.Message.Trim())") }
      }

      $slides = $pres.Slides.Count
      $effects = Get-EffectCount $pres
      $pres.SaveAs($Deck, 24, 0) # pptx, fonts not embedded
      $pres.Close(); $pres = $null

      $pres = $app.Presentations.Open($Deck, -1, 0, 0)
      $again = $pres.Slides.Count, (Get-EffectCount $pres)
      "`nPowerPoint refused or changed ($($refused.Count)):"
      $refused
      "`n$Deck : $slides slides and $effects effects made, $($again[0]) slides and $($again[1]) effects when opened again."
      if ($again[0] -ne $slides -or $again[1] -ne $effects) { throw 'The file opened again does not have what was made.' }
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
  Remove-Item -LiteralPath $assets -Recurse -Force -ErrorAction SilentlyContinue
}
'Done in {0:N1} minutes.' -f $watch.Elapsed.TotalMinutes
