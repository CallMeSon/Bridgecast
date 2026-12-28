# Windows: which processes under -Root are audible on the default playback device right now.
# Samples each audio session's peak meter for -Ms milliseconds and prints JSON:
#   [{ "pid": 1, "name": "msedgewebview2", "peak": 0.04, "muted": false, "volume": 1.0, "helper": true }]
# `helper`: the process was started by web-bridge (it is a web page, not the app's own window).
# The app's own Mute cannot be checked from inside the app: a helper page plays by itself.
param([Parameter(Mandatory = $true)][int]$Root, [int]$Ms = 1500)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;
public static class Sessions {
  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class Enumerator {}
  [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceEnumerator {
    int EnumAudioEndpoints(int flow, int mask, out IntPtr devices);
    [PreserveSig] int GetDefaultAudioEndpoint(int flow, int role, out IMMDevice device);
  }
  [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDevice {
    [PreserveSig] int Activate(ref Guid iid, int ctx, IntPtr prm, [MarshalAs(UnmanagedType.IUnknown)] out object o);
  }
  [Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionManager2 {
    int GetAudioSessionControl(IntPtr g, int f, out IntPtr s);
    int GetSimpleAudioVolume(IntPtr g, int f, out IntPtr v);
    [PreserveSig] int GetSessionEnumerator(out IAudioSessionEnumerator e);
  }
  [Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionEnumerator {
    [PreserveSig] int GetCount(out int n);
    [PreserveSig] int GetSession(int i, [MarshalAs(UnmanagedType.IUnknown)] out object s);
  }
  [Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionControl2 {
    int GetState(out int s);
    int GetDisplayName(out IntPtr s);
    int SetDisplayName(IntPtr a, IntPtr b);
    int GetIconPath(out IntPtr s);
    int SetIconPath(IntPtr a, IntPtr b);
    int GetGroupingParam(out Guid g);
    int SetGroupingParam(IntPtr a, IntPtr b);
    int RegisterAudioSessionNotification(IntPtr n);
    int UnregisterAudioSessionNotification(IntPtr n);
    int GetSessionIdentifier(out IntPtr s);
    int GetSessionInstanceIdentifier(out IntPtr s);
    [PreserveSig] int GetProcessId(out uint pid);
  }
  [Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioMeterInformation { [PreserveSig] int GetPeakValue(out float peak); }
  [Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ISimpleAudioVolume {
    int SetMasterVolume(float v, ref Guid g);
    [PreserveSig] int GetMasterVolume(out float v);
    int SetMute(bool m, ref Guid g);
    [PreserveSig] int GetMute(out bool m);
  }
  public class Row { public uint Pid; public float Peak; public bool Muted; public float Volume; }
  public static List<Row> Sample(int ms) {
    var devices = (IMMDeviceEnumerator)new Enumerator();
    var rows = new Dictionary<uint, Row>();
    var end = DateTime.UtcNow.AddMilliseconds(ms);
    while (DateTime.UtcNow < end) {
      IMMDevice dev; Marshal.ThrowExceptionForHR(devices.GetDefaultAudioEndpoint(0, 1, out dev));
      var iid = typeof(IAudioSessionManager2).GUID; object o;
      Marshal.ThrowExceptionForHR(dev.Activate(ref iid, 23, IntPtr.Zero, out o));
      IAudioSessionEnumerator list; ((IAudioSessionManager2)o).GetSessionEnumerator(out list);
      int n; list.GetCount(out n);
      for (int i = 0; i < n; i++) {
        object s; if (list.GetSession(i, out s) != 0) continue;
        uint pid; ((IAudioSessionControl2)s).GetProcessId(out pid);
        float peak; ((IAudioMeterInformation)s).GetPeakValue(out peak);
        float vol; ((ISimpleAudioVolume)s).GetMasterVolume(out vol);
        bool muted; ((ISimpleAudioVolume)s).GetMute(out muted);
        Row r; if (!rows.TryGetValue(pid, out r)) rows[pid] = r = new Row { Pid = pid };
        r.Peak = Math.Max(r.Peak, peak); r.Muted = muted; r.Volume = vol;
      }
      Thread.Sleep(50);
    }
    return new List<Row>(rows.Values);
  }
}
'@
$parent = @{}; $names = @{}
Get-CimInstance Win32_Process | ForEach-Object {
  $parent[[uint32]$_.ProcessId] = [uint32]$_.ParentProcessId
  $names[[uint32]$_.ProcessId] = $_.Name -replace '\.exe$', ''
}
# PowerPoint is started by COM, not as a child of the app, so it counts by name.
function Test-Helper($p) {
  for ($i = 0; $i -lt 12 -and $p; $i++) { $p = $parent[$p]; if ($p -and $names[$p] -eq 'web-bridge') { return $true } }
  $false
}
$out = [Sessions]::Sample($Ms) | Where-Object {
  $p = $_.Pid
  if ($names[$p] -eq 'POWERPNT') { return $true }
  for ($i = 0; $i -lt 12 -and $p; $i++) { if ($p -eq $Root) { return $true }; $p = $parent[$p] }
  $false
} | ForEach-Object { @{ pid = $_.Pid; name = $names[$_.Pid]; peak = $_.Peak; muted = $_.Muted; volume = $_.Volume; helper = (Test-Helper $_.Pid) } }
ConvertTo-Json -Compress -InputObject @($out)
