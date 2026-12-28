# Watches every visible top-level window of the processes started under -RootPid. A window that
# overlaps a display gets its process tree killed and is reported as one "VIOLATION <json>" line.
# Exits when stdin closes. -Displays "x,y,w,h;..." replaces the real monitors (its own test).
param([Parameter(Mandatory)][int]$RootPid, [string]$Displays = '')
$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class ScreenGuard {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct PROCESSENTRY32 {
    public uint dwSize, cntUsage, th32ProcessID; public IntPtr th32DefaultHeapID;
    public uint th32ModuleID, cntThreads, th32ParentProcessID; public int pcPriClassBase; public uint dwFlags;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string szExeFile;
  }
  delegate bool EnumWindowsProc(IntPtr h, IntPtr l);
  delegate bool EnumMonitorsProc(IntPtr m, IntPtr dc, ref RECT r, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumWindowsProc cb, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumDisplayMonitors(IntPtr dc, IntPtr clip, EnumMonitorsProc cb, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", EntryPoint = "GetWindowLongW")] static extern int GetWindowLong(IntPtr h, int index);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int v, int size);
  [DllImport("kernel32.dll")] static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint pid);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32FirstW(IntPtr s, ref PROCESSENTRY32 e);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32NextW(IntPtr s, ref PROCESSENTRY32 e);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);

  static DateTime Started(uint pid) {
    try { using (var p = Process.GetProcessById((int)pid)) return p.StartTime; }
    catch { return DateTime.MinValue; }
  }

  // Each descendant of root, mapped to its ancestor that is a direct child of root. A process
  // older than root or than that ancestor is not a descendant: a recorded parent id was reused.
  static Dictionary<uint, uint> Descendants(uint root, uint self) {
    var parents = new Dictionary<uint, uint>();
    IntPtr snap = CreateToolhelp32Snapshot(2, 0);
    var e = new PROCESSENTRY32(); e.dwSize = (uint)Marshal.SizeOf(typeof(PROCESSENTRY32));
    if (Process32FirstW(snap, ref e)) do { parents[e.th32ProcessID] = e.th32ParentProcessID; } while (Process32NextW(snap, ref e));
    CloseHandle(snap);
    var since = Started(root);
    var found = new Dictionary<uint, uint>();
    foreach (var pid in parents.Keys) {
      uint at = pid;
      for (int depth = 0; depth < 32; depth++) {
        uint up;
        if (at == self || !parents.TryGetValue(at, out up)) break;
        if (up == root) { var from = Started(at); if (from >= since && Started(pid) >= from) found[pid] = at; break; }
        if (up == at) break;
        at = up;
      }
    }
    return found;
  }

  static List<RECT> Monitors() {
    var list = new List<RECT>();
    EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, delegate(IntPtr m, IntPtr dc, ref RECT r, IntPtr l) { list.Add(r); return true; }, IntPtr.Zero);
    return list;
  }

  static string Json(string s) {
    var b = new StringBuilder("\"");
    foreach (var c in s) {
      if (c == '"' || c == '\\') b.Append('\\').Append(c);
      else if (c < ' ' || c > '~') b.AppendFormat("\\u{0:x4}", (int)c);
      else b.Append(c);
    }
    return b.Append('"').ToString();
  }

  public static void Run(uint root, string fake) {
    SetProcessDPIAware();
    var fixedDisplays = new List<RECT>();
    foreach (var part in fake.Split(new[] { ';' }, StringSplitOptions.RemoveEmptyEntries)) {
      var n = part.Split(',');
      var r = new RECT { L = int.Parse(n[0]), T = int.Parse(n[1]) };
      r.R = r.L + int.Parse(n[2]); r.B = r.T + int.Parse(n[3]);
      fixedDisplays.Add(r);
    }
    var self = (uint)Process.GetCurrentProcess().Id;
    var stdin = new Thread(() => { while (Console.In.ReadLine() != null) { } Environment.Exit(0); });
    stdin.IsBackground = true; stdin.Start();
    var killed = new HashSet<uint>();
    Console.Out.WriteLine("READY"); Console.Out.Flush();
    while (true) {
      var mine = Descendants(root, self);
      var displays = fixedDisplays.Count > 0 ? fixedDisplays : Monitors();
      EnumWindows(delegate(IntPtr h, IntPtr l) {
        uint pid; GetWindowThreadProcessId(h, out pid);
        uint top;
        if (!mine.TryGetValue(pid, out top) || killed.Contains(top)) return true;
        if (!IsWindowVisible(h) || IsIconic(h)) return true;
        int cloaked;
        if (DwmGetWindowAttribute(h, 14, out cloaked, 4) == 0 && cloaked != 0) return true;
        RECT w;
        if (!GetWindowRect(h, out w) || w.R - w.L <= 1 || w.B - w.T <= 1) return true;
        foreach (var d in displays) {
          if (w.L < d.R && d.L < w.R && w.T < d.B && d.T < w.B) {
            var title = new StringBuilder(256); GetWindowText(h, title, 256);
            var cls = new StringBuilder(128); GetClassName(h, cls, 128);
            var ex = GetWindowLong(h, -20);
            // Gone by now: what was read is partly empty (no class, or no styles).
            if (!IsWindow(h)) continue;
            // tao's message window: layered and click-through, never painted, nothing to see.
            if (cls.ToString() == "Tao Thread Event Target" && (ex & 0x80020) == 0x80020) continue;
            killed.Add(top);
            var kill = Process.Start(new ProcessStartInfo("taskkill", "/T /F /PID " + top) {
              UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true });
            kill.WaitForExit();
            Console.Out.WriteLine("VIOLATION {\"pid\":" + pid + ",\"title\":" + Json(title.ToString()) +
              ",\"class\":" + Json(cls.ToString()) + ",\"exStyle\":" + ex +
              ",\"rect\":[" + w.L + "," + w.T + "," + (w.R - w.L) + "," + (w.B - w.T) + "]}");
            Console.Out.Flush();
            break;
          }
        }
        return true;
      }, IntPtr.Zero);
      Thread.Sleep(150);
    }
  }
}
'@

[ScreenGuard]::Run([uint32]$RootPid, $Displays)
