# Builds native/key-bridge on Windows (no bash needed). Same output as the .sh script.
$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot '..\native\key-bridge')
try {
  dotnet build KeyBridge.csproj -c Release --nologo
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  Write-Output "built: $((Get-Location).Path)\bin\Release\net48\key-bridge.exe"
} finally {
  Pop-Location
}
