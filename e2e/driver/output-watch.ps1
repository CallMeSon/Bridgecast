# Prints, many times a second, which of one program's output windows exist and are visible:
# "<ms since epoch> <title>,<title>". Ends when its input closes. Used by e2e/tauri-crash.mjs.
param([Parameter(Mandatory)][string]$Exe)

Add-Type @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
public static class OutputWatch {
  delegate bool Visit(IntPtr hwnd, IntPtr arg);
  [DllImport("user32.dll")] static extern bool EnumWindows(Visit visit, IntPtr arg);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  static extern int GetWindowTextW(IntPtr hwnd, StringBuilder text, int max);

  public static void Run(string exe) {
    var done = new ManualResetEvent(false);
    var input = new Thread(() => { Console.In.ReadToEnd(); done.Set(); });
    input.IsBackground = true;
    input.Start();
    var mine = new Dictionary<uint, bool>();
    var epoch = new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc);
    do {
      var seen = new List<string>();
      EnumWindows((hwnd, arg) => {
        if (!IsWindowVisible(hwnd)) return true;
        var text = new StringBuilder(64);
        GetWindowTextW(hwnd, text, 64);
        var title = text.ToString();
        if (title != "Bridgecast HDMI" && title != "Bridgecast recovery") return true;
        uint pid;
        GetWindowThreadProcessId(hwnd, out pid);
        bool ours;
        if (!mine.TryGetValue(pid, out ours)) {
          try { ours = string.Equals(Process.GetProcessById((int)pid).MainModule.FileName, exe, StringComparison.OrdinalIgnoreCase); }
          catch (Exception) { ours = false; }
          mine[pid] = ours;
        }
        if (ours) seen.Add(title);
        return true;
      }, IntPtr.Zero);
      Console.WriteLine("{0} {1}", (long)(DateTime.UtcNow - epoch).TotalMilliseconds, string.Join(",", seen));
      Console.Out.Flush();
    } while (!done.WaitOne(30));
  }
}
'@

[OutputWatch]::Run($Exe)
