# Posts WM_CLOSE to one window of one process, which is what the title bar close button and Alt+F4
# send. No keyboard or pointer input is synthesized. Exits 1 when the process has no such window.
param([Parameter(Mandatory)][int]$ProcessId, [Parameter(Mandatory)][string]$Title)

Add-Type @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class CloseWindow {
  delegate bool Proc(IntPtr hwnd, IntPtr state);
  [DllImport("user32.dll")] static extern bool EnumWindows(Proc proc, IntPtr state);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int max);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr hwnd, uint message, IntPtr w, IntPtr l);
  public static bool Post(int pid, string title) {
    bool posted = false;
    EnumWindows((hwnd, state) => {
      uint owner;
      GetWindowThreadProcessId(hwnd, out owner);
      var text = new StringBuilder(256);
      GetWindowText(hwnd, text, text.Capacity);
      if (owner == pid && text.ToString() == title) posted = PostMessage(hwnd, 0x10, IntPtr.Zero, IntPtr.Zero);
      return !posted;
    }, IntPtr.Zero);
    return posted;
  }
}
'@

if (-not [CloseWindow]::Post($ProcessId, $Title)) { exit 1 }
