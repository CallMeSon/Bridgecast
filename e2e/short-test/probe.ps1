# What the short test needs from Windows itself: monitors, visible windows, screen pixels, and
# ending a PowerPoint the test started.
#   probe.ps1                            one JSON command per input line, one JSON answer per line
#   probe.ps1 -Watch <pid> -Since <utc>  after <pid> ends, ends the test's PowerPoint (run.ps1)
param([int]$Watch, [string]$Since)
$ErrorActionPreference = 'Stop'
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;

public static class Probe {
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] struct MonitorInfo { public int Size; public Rect Monitor, Work; public int Flags; }
  delegate bool MonitorProc(IntPtr monitor, IntPtr dc, IntPtr rect, IntPtr data);
  delegate bool WindowProc(IntPtr window, IntPtr data);
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll")] static extern bool EnumDisplayMonitors(IntPtr dc, IntPtr clip, MonitorProc proc, IntPtr data);
  [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr monitor, ref MonitorInfo info);
  [DllImport("shcore.dll")] static extern int GetDpiForMonitor(IntPtr monitor, int type, out uint x, out uint y);
  [DllImport("user32.dll")] static extern bool EnumWindows(WindowProc proc, IntPtr data);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out Rect rect);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out int pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int max);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr window, int command);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
  [StructLayout(LayoutKind.Sequential)] struct Point { public int X, Y; }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder text, int max);
  [DllImport("user32.dll", EntryPoint = "GetWindowLongW")] static extern int GetWindowLong(IntPtr window, int index);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point point);
  [DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(Point point, int flags);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr window, int flags);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr window, int attribute, out int value, int size);

  public static void Init() { SetProcessDpiAwarenessContext(new IntPtr(-4)); } // per monitor v2: real pixels

  public static List<object> Monitors() {
    var found = new List<object>();
    EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, (m, dc, r, d) => {
      var info = new MonitorInfo(); info.Size = Marshal.SizeOf(info);
      GetMonitorInfo(m, ref info);
      uint x, y; GetDpiForMonitor(m, 0, out x, out y);
      found.Add(new Dictionary<string, object> {
        {"x", info.Monitor.L}, {"y", info.Monitor.T}, {"w", info.Monitor.R - info.Monitor.L},
        {"h", info.Monitor.B - info.Monitor.T}, {"primary", (info.Flags & 1) != 0}, {"scale", (int)(x * 100 / 96)} });
      return true;
    }, IntPtr.Zero);
    return found;
  }

  public static List<object> Windows() {
    var found = new List<object>();
    EnumWindows((w, d) => {
      int cloaked; Rect r; int pid;
      if (!IsWindowVisible(w)) return true;
      if (DwmGetWindowAttribute(w, 14, out cloaked, 4) == 0 && cloaked != 0) return true;
      GetWindowRect(w, out r); GetWindowThreadProcessId(w, out pid);
      var title = new StringBuilder(200); GetWindowText(w, title, 200);
      found.Add(new Dictionary<string, object> {
        {"pid", pid}, {"title", title.ToString()}, {"x", r.L}, {"y", r.T}, {"w", r.R - r.L}, {"h", r.B - r.T} });
      return true;
    }, IntPtr.Zero);
    return found;
  }

  public static bool Maximize(string wanted) {
    var done = false;
    EnumWindows((w, d) => {
      var title = new StringBuilder(200); GetWindowText(w, title, 200);
      if (IsWindowVisible(w) && title.ToString() == wanted) { ShowWindow(w, 3); SetForegroundWindow(w); done = true; }
      return true;
    }, IntPtr.Zero);
    return done;
  }

  // Is PowerPoint's show window (the frameless tool window of a window-mode show) hidden behind
  // others at every point of it that is on a monitor?
  public static Dictionary<string, object> Covered() {
    var show = IntPtr.Zero;
    EnumWindows((w, d) => {
      var name = new StringBuilder(64); GetClassName(w, name, 64);
      if (IsWindowVisible(w) && name.ToString() == "PPTFrameClass" && (GetWindowLong(w, -20) & 0x80) != 0) show = w;
      return true;
    }, IntPtr.Zero);
    int points = 0, covered = 0;
    var by = new List<string>();
    Rect r;
    if (show != IntPtr.Zero && GetWindowRect(show, out r)) {
      for (int i = 0; i < 9; i++) for (int j = 0; j < 9; j++) {
        var p = new Point { X = r.L + 2 + (r.R - r.L - 5) * i / 8, Y = r.T + 2 + (r.B - r.T - 5) * j / 8 };
        if (MonitorFromPoint(p, 0) == IntPtr.Zero) continue;
        points++;
        var top = GetAncestor(WindowFromPoint(p), 2);
        if (top == show) continue;
        covered++;
        var title = new StringBuilder(200); GetWindowText(top, title, 200);
        var label = title.Length > 0 ? title.ToString() : "a window with no title";
        if (!by.Contains(label)) by.Add(label);
      }
    }
    return new Dictionary<string, object> { {"found", show != IntPtr.Zero}, {"points", points}, {"covered", covered}, {"by", by} };
  }

  public static void Shot(int x, int y, int w, int h, string file) {
    using (var picture = new Bitmap(w, h, PixelFormat.Format24bppRgb)) {
      using (var g = Graphics.FromImage(picture)) g.CopyFromScreen(x, y, 0, 0, new Size(w, h));
      picture.Save(file, ImageFormat.Png);
    }
  }

}
'@
[Probe]::Init()

# Ends every PowerPoint started after `since` that shows nothing on a monitor. One that shows a
# window may hold the owner's file: it is left alone and named.
function Stop-TestPowerPoint([datetime]$since) {
  $left = @()
  foreach ($p in @(Get-Process POWERPNT -ErrorAction SilentlyContinue)) {
    if ($p.StartTime.ToUniversalTime() -lt $since) { continue }
    $seen = [Probe]::Windows() | Where-Object {
      $w = $_
      $w.pid -eq $p.Id -and ([Probe]::Monitors() | Where-Object {
          $w.x -lt $_.x + $_.w -and $w.x + $w.w -gt $_.x -and $w.y -lt $_.y + $_.h -and $w.y + $w.h -gt $_.y
        })
    }
    if ($seen) { $left += $p.Id } else { Stop-Process -Id $p.Id -Force -Confirm:$false }
  }
  , $left
}

if ($Watch) {
  Wait-Process -Id $Watch -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 5 # the job has ended the app and its helper by now
  Stop-TestPowerPoint ([datetime]::Parse($Since).ToUniversalTime()) | Out-Null
  exit 0
}

while ($null -ne ($line = [Console]::In.ReadLine())) {
  try {
    $c = $line | ConvertFrom-Json
    $value = switch ($c.cmd) {
      'monitors' { , [Probe]::Monitors() }
      'windows' { , [Probe]::Windows() }
      'covered' { [Probe]::Covered() }
      'maximize' { [Probe]::Maximize($c.title) }
      'shot' { [Probe]::Shot($c.x, $c.y, $c.w, $c.h, $c.file); $true }
      'endPowerPoint' { , (Stop-TestPowerPoint ([datetime]::Parse($c.since).ToUniversalTime())) }
    }
    $answer = ConvertTo-Json -InputObject @{ ok = $true; value = $value } -Compress -Depth 4
  } catch {
    $answer = ConvertTo-Json -InputObject @{ ok = $false; error = "$_" } -Compress
  }
  [Console]::Out.WriteLine($answer)
}
