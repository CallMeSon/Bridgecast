# The short test puts this over scripts/export-pptx.ps1 for point 1 (the real script is beside it as
# export-pptx.app.ps1). The app shows one sentence for a PowerPoint error and drops the error itself;
# this writes what the script said to SHORT_TEST_PPT_LOG and passes it on unchanged.
param([string]$Path, [string]$OutDir, [int]$Width)

function Write-Log([string]$text) {
  if (-not $env:SHORT_TEST_PPT_LOG) { return }
  $line = "$(Get-Date -Format 'HH:mm:ss.fff') $([IO.Path]::GetFileName($Path)): $text"
  try { Add-Content -Encoding utf8 -LiteralPath $env:SHORT_TEST_PPT_LOG -Value $line } catch {}
}

Write-Log 'start'
$stderr = [Console]::Error
$said = New-Object IO.StringWriter
[Console]::SetError($said)
$global:LASTEXITCODE = 0
try {
  & "$PSScriptRoot\export-pptx.app.ps1" -Path $Path -OutDir $OutDir -Width $Width
  $code = $LASTEXITCODE
} catch {
  # An error the script has no word for: PowerPoint's own text and the line that met it.
  $said.WriteLine("$($_.Exception.Message) $($_.InvocationInfo.PositionMessage)")
  $code = 1
}
[Console]::SetError($stderr)
$stderr.Write($said.ToString())
Write-Log "exit $code $($said.ToString() -replace '\s+', ' ')"
exit $code
