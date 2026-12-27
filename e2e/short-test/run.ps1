# The one command of the short test. Everything it starts is in one Windows job: closing this
# terminal, or making the file STOP beside the report, ends all of it.
#   powershell -ExecutionPolicy Bypass -File <app>\e2e\short-test\run.ps1 [-Check] [-NoNormalStart]
# -Check         opens nothing: files, displays, versions.
# -NoNormalStart every app window stays off screen; the second display part is not tested.
# -Dry           test files from the repo and no PowerPoint (GitHub).
# -Only '3,6'    just those points, to repeat what failed.
param([switch]$Check, [switch]$NoNormalStart, [switch]$Dry, [string]$Out, [string]$Only)
$ErrorActionPreference = 'Stop'
$app = (Resolve-Path "$PSScriptRoot\..\..").Path
if (-not $Out) { $Out = Split-Path $app }
New-Item -ItemType Directory -Force $Out | Out-Null
$stop = Join-Path $Out 'STOP'
if (Test-Path $stop) { Remove-Item $stop -Confirm:$false }
$since = (Get-Date).ToUniversalTime().ToString('o')

if (-not $Check) {
  # PowerPoint is started by Windows, not by us, so the job cannot end it. A second process outside
  # the job does, also when this terminal is closed (started through WMI: no tie to the console).
  $line = "powershell -NoProfile -ExecutionPolicy Bypass -File `"$PSScriptRoot\probe.ps1`" -Watch $PID -Since $since"
  $hidden = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]0 }
  Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $line; ProcessStartupInformation = $hidden } | Out-Null
}

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class Job {
  [StructLayout(LayoutKind.Sequential)] struct Basic {
    public long PerProcessTime, PerJobTime; public uint Flags; public UIntPtr MinSet, MaxSet;
    public uint ActiveProcesses; public UIntPtr Affinity; public uint Priority, Scheduling;
  }
  [StructLayout(LayoutKind.Sequential)] struct Io { public ulong A, B, C, D, E, F; }
  [StructLayout(LayoutKind.Sequential)] struct Extended {
    public Basic Basic; public Io Io; public UIntPtr ProcessMemory, JobMemory, PeakProcess, PeakJob;
  }
  [DllImport("kernel32.dll")] static extern IntPtr CreateJobObject(IntPtr attributes, IntPtr name);
  [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr job, int kind, ref Extended info, int size);
  [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
  [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
  // Never closed: Windows closes it when this process ends, and that ends every process in the job.
  public static bool Join() {
    var job = CreateJobObject(IntPtr.Zero, IntPtr.Zero);
    var info = new Extended(); info.Basic.Flags = 0x2000; // KILL_ON_JOB_CLOSE
    return SetInformationJobObject(job, 9, ref info, Marshal.SizeOf(info)) && AssignProcessToJobObject(job, GetCurrentProcess());
  }
}
'@
if (-not [Job]::Join()) { throw 'cannot make the Windows job: nothing was started' }

$env:BRIDGECAST_NATIVE_ROOT = $app
$env:BRIDGECAST_TAURI_BIN = Join-Path $app 'bridgecast-tauri.exe'
$arguments = @("`"$PSScriptRoot\short-test.mjs`"", "`"--out=$Out`"")
if ($Check) { $arguments += '--check' }
if ($NoNormalStart) { $arguments += '--no-normal-start' }
if ($Dry) { $arguments += '--dry' }
if ($Only) { $arguments += "--only=$Only" }
$node = Start-Process node -ArgumentList $arguments -WorkingDirectory $app -NoNewWindow -PassThru
$null = $node.Handle # without this, ExitCode of a -PassThru process stays empty
# 20 minutes for the parts and one to close; then everything ends whatever it was doing.
$end = (Get-Date).AddMinutes(21)
while (-not $node.HasExited) {
  if (Test-Path $stop) { Write-Host 'STOP file: ending everything'; break }
  if ((Get-Date) -gt $end) { Write-Host 'out of time: ending everything'; break }
  Start-Sleep -Milliseconds 300
}
if ($node.HasExited) { exit $node.ExitCode }
exit 3 # leaving this process closes the job
