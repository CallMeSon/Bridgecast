using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Automation;
using System.Windows.Forms;

namespace ClickerSpike
{
    /// Injected input only: proves pass-through, latency and event ordering. Never device correlation.
    static class SelfTest
    {
        static int failures;
        static IntPtr notepad;

        static void Check(string what, bool ok, string detail = "")
        {
            if (!ok) failures++;
            Console.WriteLine($"{(ok ? "PASS" : "FAIL")} {what}{(detail == "" ? "" : " (" + detail + ")")}");
        }

        public static int Run()
        {
            Logic();
            var listener = new Listener { Quiet = true };
            // No Learned device and no BlockAll: the selftest never swallows a real key.
            listener.Keys.Add((uint)Keys.Right);
            listener.Keys.Add((uint)Keys.PageDown);
            var ready = new ManualResetEventSlim();
            var thread = new Thread(() => listener.Run(ready));
            thread.SetApartmentState(ApartmentState.STA);
            thread.Start();
            if (!ready.Wait(5000)) { Check("hook installed", false); return 1; }
            try
            {
                const int n = 50;
                Probe(listener, n, false);
                Probe(listener, n, true);
                if (listener.HotKeyRegistered) Probe(listener, n, false, Keys.F23);
                else Console.WriteLine("RegisterHotKey(F23) refused; hotkey probe skipped");
                Notepad();
            }
            catch (Exception e)
            {
                Check("selftest", false, e.Message);
            }
            finally
            {
                listener.Stop();
                thread.Join();
            }
            Console.WriteLine("hook decision latency, injected pass (no wait for raw input): " + Listener.Stats(listener.InjectedUs));
            Console.WriteLine($"real keys pressed during selftest: raw input found inside hook={listener.PhysicalFound}, not found={listener.PhysicalFallback}");
            Console.WriteLine(failures == 0 ? "selftest OK" : $"selftest FAILED: {failures}");
            return failures == 0 ? 0 : 1;
        }

        static void Logic()
        {
            Device.ParseIds(@"\\?\HID#VID_046D&PID_C52D&MI_00#7&1#{884b96c3}", out var v, out var p);
            Check("VID/PID from a USB path", v == "046D" && p == "C52D", v + " " + p);
            Device.ParseIds(@"\\?\HID#{00001812-0000-1000-8000-00805f9b34fb}_Dev_VID&02046d_PID&b342_REV&0001_c1#9&1", out v, out p);
            Check("VID/PID from a Bluetooth LE path", v == "046D" && p == "B342", v + " " + p);
            Device.ParseIds(@"\\?\HID#{00001124-0000-1000-8000-00805f9b34fb}_VID&0002046d_PID&b00d&Col01#8&1", out v, out p);
            Check("VID/PID from a Bluetooth classic path", v == "046D" && p == "B00D", v + " " + p);
            Device.ParseIds(@"\\?\ACPI#PNP0303#4&1#{884b96c3}", out v, out p);
            Check("no VID/PID on a PS/2 path", v == "" && p == "");
            var a = new Device { Vid = "046D", Pid = "C52D", Path = "a" };
            Check("match survives a new path", a.Matches(new Device { Vid = "046D", Pid = "C52D", Path = "b" }));
            Check("other PID does not match", !a.Matches(new Device { Vid = "046D", Pid = "0001", Path = "a" }));
            Check("heartbeat: silent hook is dead", Listener.HookLooksDead(500, 5000));
            Check("heartbeat: idle is not dead", !Listener.HookLooksDead(5000, 5000));
        }

        static void Notepad()
        {
            var name = "clicker-spike-selftest-" + Guid.NewGuid().ToString("N").Substring(0, 8) + ".txt";
            var path = Path.Combine(Path.GetTempPath(), name);
            File.WriteAllText(path, "abc\r\n" + string.Join("\r\n", Enumerable.Range(1, 200).Select(i => "line " + i)));
            Process.Start("notepad.exe", "\"" + path + "\"");
            for (var i = 0; i < 100 && notepad == IntPtr.Zero; i++)
            {
                Thread.Sleep(100);
                notepad = FindWindow(name);
            }
            if (notepad == IntPtr.Zero) throw new InvalidOperationException("Notepad window not found");
            Native.SetForegroundWindow(notepad);
            Thread.Sleep(1000);
            try
            {
                Tap(Keys.Home, ctrl: true);
                Tap(Keys.Right);
                Type('x');
                var text = Text();
                Check("injected Right passes: cursor moved", text.StartsWith("axbc"), "line 1 = " + text.Split('\r', '\n')[0]);

                Tap(Keys.Home, ctrl: true);
                Tap(Keys.PageDown);
                Type('y');
                var lines = Text().Split(new[] { '\r', '\n' });
                var at = Array.FindIndex(lines, l => l.Contains("y"));
                Check("injected PageDown passes: cursor moved down", at > 0, "typed on line index " + at);

                Tap(Keys.S, ctrl: true);
                Tap(Keys.W, ctrl: true);
            }
            finally
            {
                Thread.Sleep(500);
                try { File.Delete(path); } catch (IOException) { }
            }
        }

        // Does WM_INPUT reach us while the hook is still deciding? F24 is a key nothing reacts to.
        static void Probe(Listener listener, int n, bool block, Keys key = Keys.F24)
        {
            Thread.Sleep(300);
            listener.ProbeBlock = block;
            listener.ProbeBeforeHookReturned = listener.ProbeNotInHook = listener.ProbeRawTotal = listener.ProbeRawDown = listener.ProbeHotKeys = 0;
            listener.ProbeUs.Clear();
            for (var i = 0; i < n; i++)
            {
                // No foreground guard: F24 is harmless wherever it lands.
                Input(new Native.KEYBDINPUT { wVk = (ushort)key, dwExtraInfo = Listener.TestTag });
                Input(new Native.KEYBDINPUT { wVk = (ushort)key, dwExtraInfo = Listener.TestTag, dwFlags = Native.KEYEVENTF_KEYUP });
                Thread.Sleep(30);
            }
            Thread.Sleep(500);
            listener.ProbeBlock = false;
            Console.WriteLine($"probe {(block ? "SWALLOWED" : key == Keys.F23 ? "RegisterHotKey" : "passed")} (injected {key}, {n * 2} events): raw input seen before the hook returned={listener.ProbeBeforeHookReturned}," +
                              $" not seen within {Listener.WaitBudgetMs}ms={listener.ProbeNotInHook}, WM_INPUT received in total={listener.ProbeRawTotal} (key-down: {listener.ProbeRawDown})" +
                              (key == Keys.F23 ? $", WM_HOTKEY={listener.ProbeHotKeys}" : ""));
            Console.WriteLine("    time spent in hook: " + Listener.Stats(listener.ProbeUs));
        }

        static IntPtr FindWindow(string titlePart)
        {
            var found = IntPtr.Zero;
            Native.EnumWindows((h, l) =>
            {
                var title = new StringBuilder(512);
                Native.GetWindowText(h, title, title.Capacity);
                if (Native.IsWindowVisible(h) && title.ToString().Contains(titlePart)) found = h;
                return found == IntPtr.Zero;
            }, IntPtr.Zero);
            return found;
        }

        static string Text()
        {
            Thread.Sleep(300);
            var root = AutomationElement.FromHandle(notepad);
            var kinds = new OrCondition(
                new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Document),
                new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Edit));
            var doc = root.FindFirst(TreeScope.Descendants, kinds) ?? throw new InvalidOperationException("Notepad text area not found");
            return ((TextPattern)doc.GetCurrentPattern(TextPattern.Pattern)).DocumentRange.GetText(-1);
        }

        // Injected keys land wherever the focus is, so refuse to type anywhere but our own Notepad.
        static void Guard()
        {
            if (Native.GetForegroundWindow() != notepad)
                throw new InvalidOperationException("Notepad lost the foreground; stopped injecting (do not touch the PC during selftest)");
        }

        static void Tap(Keys key, bool ctrl = false)
        {
            Guard();
            if (ctrl) Send(Keys.ControlKey, false);
            Send(key, false);
            Send(key, true);
            if (ctrl) Send(Keys.ControlKey, true);
            Thread.Sleep(150);
        }

        static void Type(char c)
        {
            Guard();
            Input(new Native.KEYBDINPUT { wScan = c, dwFlags = Native.KEYEVENTF_UNICODE });
            Input(new Native.KEYBDINPUT { wScan = c, dwFlags = Native.KEYEVENTF_UNICODE | Native.KEYEVENTF_KEYUP });
            Thread.Sleep(150);
        }

        static void Send(Keys key, bool up)
        {
            Guard();
            var extended = key >= Keys.PageUp && key <= Keys.Down;
            Input(new Native.KEYBDINPUT
            {
                wVk = (ushort)key,
                dwFlags = (extended ? Native.KEYEVENTF_EXTENDEDKEY : 0) | (up ? Native.KEYEVENTF_KEYUP : 0)
            });
        }

        static void Input(Native.KEYBDINPUT ki)
        {
            var input = new[] { new Native.INPUT { type = 1, u = new Native.INPUTUNION { ki = ki } } };
            if (Native.SendInput(1, input, Marshal.SizeOf(typeof(Native.INPUT))) != 1)
                throw new InvalidOperationException("SendInput failed: " + Marshal.GetLastWin32Error());
        }
    }
}
