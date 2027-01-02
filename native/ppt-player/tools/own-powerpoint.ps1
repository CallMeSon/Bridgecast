# Dot-source, then: Invoke-OwnPowerPoint { param($app) ... }
# Refuses to start when PowerPoint is already running, so it only ever ends its own. No dialogs,
# macros off. No window, unless -Window: PowerPoint is then shown minimised, and the block may open
# its presentation with a window. The block closes the presentations it opens.
function Invoke-OwnPowerPoint([scriptblock]$Work, [switch]$Window) {
  if (Get-Process POWERPNT -ErrorAction SilentlyContinue) {
    throw 'PowerPoint is already running. Close it first; this script only runs a PowerPoint of its own.'
  }
  $app = New-Object -ComObject PowerPoint.Application
  $own = @(Get-Process POWERPNT -ErrorAction SilentlyContinue | ForEach-Object Id)
  try {
    $app.AutomationSecurity = 3 # macros off
    $app.DisplayAlerts = 1      # no dialogs
    if ($Window) {
      $app.Visible = -1
      try { $app.WindowState = 2 } catch { } # minimised; some builds only allow it once a file is open
    }
    & $Work $app
  }
  finally {
    # A file the owner opened meanwhile lands in this PowerPoint: then it stays.
    if ($app.Presentations.Count -eq 0) { $app.Quit() }
    [void][Runtime.InteropServices.Marshal]::ReleaseComObject($app)
    $app = $null
    [GC]::Collect(); [GC]::WaitForPendingFinalizers()
    if ($own) {
      Wait-Process -Id $own -Timeout 30 -ErrorAction SilentlyContinue
      if (Get-Process -Id $own -ErrorAction SilentlyContinue) { Write-Warning "PowerPoint (process $own) is still running." }
    }
  }
}
