# Prints every web page window of the web helper as "<handle> <left>,<top>,<right>,<bottom>", with
# " in front" after the one the keyboard goes to. Used by e2e/web-canvas.mjs.
Add-Type @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class PageWindows {
  delegate bool Visit(IntPtr hwnd, IntPtr arg);
  [StructLayout(LayoutKind.Sequential)] struct Rect { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] static extern bool EnumWindows(Visit visit, IntPtr arg);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  static extern int GetWindowTextW(IntPtr hwnd, StringBuilder text, int max);

  public static void Print() {
    EnumWindows((hwnd, arg) => {
      var title = new StringBuilder(64);
      GetWindowTextW(hwnd, title, 64);
      if (title.ToString() != "Bridgecast web page") return true;
      Rect r;
      GetWindowRect(hwnd, out r);
      Console.WriteLine("{0} {1},{2},{3},{4}{5}", hwnd, r.Left, r.Top, r.Right, r.Bottom,
        hwnd == GetForegroundWindow() ? " in front" : "");
      return true;
    }, IntPtr.Zero);
  }
}
'@
[PageWindows]::Print()
