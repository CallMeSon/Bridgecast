# Builds native/ppt-bridge on Windows (no bash needed). Same output as the .sh script.
$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot '..\native\ppt-bridge')
try {
  dotnet build PptBridge.csproj -c Release --nologo
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  Write-Output "built: $((Get-Location).Path)\bin\Release\net48\ppt-bridge.exe"
} finally {
  Pop-Location
}
