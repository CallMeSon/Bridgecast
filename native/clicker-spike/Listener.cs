using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

namespace ClickerSpike
{
    class RawKey
    {
        public IntPtr Device;
        public uint Vk;
        public bool Up, Extended;
        public long At;
    }

    /// Raw Input (who pressed) + WH_KEYBOARD_LL (may block), both on one thread with its own message loop.
    class Listener : NativeWindow
    {
        // How long the hook waits for the matching WM_INPUT. Far below the 1000 ms hook timeout cap.
        public const int WaitBudgetMs = 15;
        public static readonly IntPtr TestTag = new IntPtr(0x0C11C4E5);

        public Device Learned;                 // null: nothing is swallowed
        public HashSet<uint> Keys = new HashSet<uint>();
        public bool BlockAll;                  // diagnostic: swallow every --keys press from any device
        public bool Quiet;                     // selftest: nothing is printed or written, so real typing is never recorded
        public int PhysicalFound, PhysicalFallback;
        public Action<Device> OnLearn;

        // Selftest probe: injected events carrying TestTag are correlated like physical ones.
        public volatile bool ProbeBlock;
        public int ProbeBeforeHookReturned, ProbeNotInHook, ProbeRawTotal, ProbeRawDown, ProbeHotKeys;
        public bool HotKeyRegistered;          // selftest only: F23 claimed the way Electron globalShortcut does it
        public readonly List<double> HookUs = new List<double>(), InjectedUs = new List<double>();
        public readonly List<double> ProbeUs = new List<double>();

        readonly List<RawKey> pending = new List<RawKey>();
        readonly List<RawKey> unmatched = new List<RawKey>(); // hook decided without raw input
        readonly Dictionary<IntPtr, Device> devices = new Dictionary<IntPtr, Device>();
        readonly HashSet<uint> down = new HashSet<uint>(), swallowed = new HashSet<uint>();
        readonly BlockingCollection<string> lines = new BlockingCollection<string>();
        Native.HookProc proc; // kept alive: the hook holds only the native pointer
        IntPtr hook;
        long lastHookAt, lastRawAt;
        uint threadId;
        Thread writer;

        static long Now => Stopwatch.GetTimestamp();
        static double Us(long from, long to) => (to - from) * 1e6 / Stopwatch.Frequency;

        public static bool HookLooksDead(double msSinceRaw, double msSinceHook) =>
            msSinceHook - msSinceRaw > 1000 && msSinceRaw > 200;

        public void Log(string line)
        {
            if (!Quiet) lines.Add(DateTime.Now.ToString("HH:mm:ss.fff") + " " + line);
        }

        /// Blocks the calling thread until Stop().
        public void Run(ManualResetEventSlim ready = null)
        {
            threadId = Native.GetCurrentThreadId();
            var logFile = new StreamWriter(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "clicker-spike.log"), true) { AutoFlush = true };
            // Console and file writes never run inside the hook.
            writer = new Thread(() =>
            {
                foreach (var l in lines.GetConsumingEnumerable())
                {
                    logFile.WriteLine(l);
                    Console.WriteLine(l);
                }
                logFile.Dispose();
            });
            writer.Start();

            CreateHandle(new CreateParams { Parent = new IntPtr(-3) }); // HWND_MESSAGE
            Register(Native.RIDEV_INPUTSINK | Native.RIDEV_DEVNOTIFY, Handle);
            Install();
            if (Quiet) HotKeyRegistered = Native.RegisterHotKey(Handle, 1, 0, (uint)System.Windows.Forms.Keys.F23); // freed with the window
            var timer = new System.Windows.Forms.Timer { Interval = 500 };
            timer.Tick += (s, e) => Heartbeat();
            timer.Start();
            ready?.Set();
            try
            {
                while (Native.GetMessage(out var msg, IntPtr.Zero, 0, 0) > 0)
                {
                    Native.TranslateMessage(ref msg);
                    Native.DispatchMessage(ref msg);
                }
            }
            finally
            {
                timer.Dispose();
                Native.UnhookWindowsHookEx(hook);
                Register(Native.RIDEV_REMOVE, IntPtr.Zero);
                DestroyHandle();
                Log("unhooked. hook decision latency: " + Stats(HookUs));
                lines.CompleteAdding();
                writer.Join();
            }
        }

        public void Stop() => Native.PostThreadMessage(threadId, Native.WM_QUIT, IntPtr.Zero, IntPtr.Zero);

        public static string Stats(List<double> values)
        {
            if (values.Count == 0) return "n=0";
            var s = values.OrderBy(x => x).ToList();
            return $"n={s.Count} min={s[0]:F0}us median={s[s.Count / 2]:F0}us p95={s[(int)((s.Count - 1) * 0.95)]:F0}us max={s[s.Count - 1]:F0}us";
        }

        void Register(uint flags, IntPtr target)
        {
            var rid = new[] { new Native.RAWINPUTDEVICE { UsagePage = 1, Usage = 6, Flags = flags, Target = target } };
            if (!Native.RegisterRawInputDevices(rid, 1, (uint)Marshal.SizeOf(typeof(Native.RAWINPUTDEVICE))))
                Log("RegisterRawInputDevices failed: " + Marshal.GetLastWin32Error());
        }

        void Install()
        {
            proc = Hook;
            hook = Native.SetWindowsHookEx(Native.WH_KEYBOARD_LL, proc, Native.GetModuleHandle(null), 0);
            if (hook == IntPtr.Zero) throw new InvalidOperationException("SetWindowsHookEx failed: " + Marshal.GetLastWin32Error());
            lastHookAt = lastRawAt = Now;
        }

        // Windows removes a slow hook silently. Passive check (an injected ping would reset the idle timer):
        // physical raw input keeps arriving while the hook stays silent.
        void Heartbeat()
        {
            var now = Now;
            if (!HookLooksDead(Us(lastRawAt, now) / 1000, Us(lastHookAt, now) / 1000)) return;
            Log("heartbeat: raw input arrives but the hook is silent (removed by timeout, or an elevated window); reinstalling");
            Native.UnhookWindowsHookEx(hook);
            Install();
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == Native.WM_HOTKEY) ProbeHotKeys++;
            else if (m.Msg == Native.WM_INPUT) OnRaw(m.LParam);
            else if (m.Msg == Native.WM_INPUT_DEVICE_CHANGE)
            {
                if ((int)m.WParam == 1) Log("device arrived: " + Lookup(m.LParam));
                else
                {
                    Log("device removed: " + (devices.TryGetValue(m.LParam, out var gone) ? gone.ToString() : "handle " + m.LParam));
                    devices.Remove(m.LParam);
                }
            }
            base.WndProc(ref m); // DefWindowProc frees the raw input
        }

        Device Lookup(IntPtr handle)
        {
            if (!devices.TryGetValue(handle, out var d)) devices[handle] = d = Device.FromHandle(handle);
            return d;
        }

        void OnRaw(IntPtr lParam)
        {
            uint size = (uint)Marshal.SizeOf(typeof(Native.RAWINPUTKB));
            var header = (uint)Marshal.SizeOf(typeof(Native.RAWINPUTHEADER));
            if ((int)Native.GetRawInputData(lParam, Native.RID_INPUT, out var data, ref size, header) <= 0) return;
            if (data.Header.Type != Native.RIM_TYPEKEYBOARD) return;
            var k = data.Keyboard;
            var key = new RawKey
            {
                Device = data.Header.Device, Vk = k.VKey, At = Now,
                Up = (k.Flags & Native.RI_KEY_BREAK) != 0, Extended = (k.Flags & Native.RI_KEY_E0) != 0
            };
            var probe = k.ExtraInformation == (uint)TestTag.ToInt64();
            if (probe)
            {
                ProbeRawTotal++;
                if (!key.Up) ProbeRawDown++;
            }
            if (key.Device != IntPtr.Zero)
            {
                lastRawAt = key.At;
                if (!key.Up) OnLearn?.Invoke(Lookup(key.Device));
            }
            else if (!probe) return; // injected: never correlated with a physical key

            var late = unmatched.FindIndex(u => Same(u, key) && Us(u.At, key.At) < 500_000);
            if (late >= 0)
            {
                if (!probe) Log($"late raw input: vk={(Keys)key.Vk} {(key.Up ? "up" : "down")} {Lookup(key.Device)} arrived {Us(unmatched[late].At, key.At):F0}us AFTER the hook decided");
                unmatched.RemoveAt(late);
                return;
            }
            pending.Add(key);
        }

        static bool Same(RawKey a, RawKey b) => a.Vk == b.Vk && a.Up == b.Up && a.Extended == b.Extended;

        RawKey Take(RawKey want)
        {
            pending.RemoveAll(p => Us(p.At, Now) > 200_000);
            var i = pending.FindIndex(p => Same(p, want));
            if (i < 0) return null;
            var found = pending[i];
            pending.RemoveAt(i);
            return found;
        }

        // The WM_INPUT for this key may be queued already, or still on its way: pump it for up to the budget.
        RawKey Correlate(RawKey want)
        {
            var start = Now;
            while (true)
            {
                while (Native.PeekMessage(out var msg, Handle, Native.WM_INPUT, Native.WM_INPUT, Native.PM_REMOVE))
                    Native.DispatchMessage(ref msg);
                var found = Take(want);
                var left = WaitBudgetMs - Us(start, Now) / 1000;
                if (found != null || left <= 0) return found;
                Native.MsgWaitForMultipleObjects(0, IntPtr.Zero, false, (uint)Math.Ceiling(left), Native.QS_RAWINPUT);
            }
        }

        IntPtr Hook(int code, IntPtr wParam, IntPtr lParam)
        {
            if (code < 0) return Native.CallNextHookEx(hook, code, wParam, lParam);
            var start = Now;
            lastHookAt = start;
            var swallow = false;
            try { swallow = Decide((uint)wParam, (Native.KBDLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(Native.KBDLLHOOKSTRUCT)), start); }
            catch (Exception e) { Log("hook error, key passed: " + e.Message); }
            return swallow ? new IntPtr(1) : Native.CallNextHookEx(hook, code, wParam, lParam);
        }

        bool Decide(uint message, Native.KBDLLHOOKSTRUCT k, long start)
        {
            var up = message == Native.WM_KEYUP || message == Native.WM_SYSKEYUP;
            // Raw input reports the generic modifier (Control), the hook the sided one (LControlKey).
            var vk = k.vkCode >= 0xA0 && k.vkCode <= 0xA5 ? 0x10 + (k.vkCode - 0xA0) / 2 : k.vkCode;
            var want = new RawKey { Vk = vk, Up = up, Extended = (k.flags & Native.LLKHF_EXTENDED) != 0, At = start };
            var injected = (k.flags & Native.LLKHF_INJECTED) != 0;

            if (injected && k.dwExtraInfo == TestTag)
            {
                var probe = Correlate(want);
                ProbeUs.Add(Us(start, Now));
                if (probe != null) ProbeBeforeHookReturned++;
                else
                {
                    ProbeNotInHook++;
                    unmatched.Add(want);
                }
                return ProbeBlock; // only ever our own tagged selftest events
            }

            var repeat = !up && down.Contains(k.vkCode);
            if (up) down.Remove(k.vkCode);
            else down.Add(k.vkCode);

            RawKey raw = null;
            Device device = null;
            if (!injected)
            {
                raw = Correlate(want);
                if (raw != null) device = Lookup(raw.Device);
                else
                {
                    unmatched.RemoveAll(u => Us(u.At, start) > 500_000);
                    unmatched.Add(want);
                }
            }

            var mine = device != null && Learned != null && Learned.Matches(device);
            var wanted = !injected && Keys.Contains(k.vkCode) && (mine || BlockAll);
            // A release (and an auto-repeat) follows what its press got, so no app sees half a key.
            var swallow = !injected && (up ? swallowed.Remove(k.vkCode) : repeat ? swallowed.Contains(k.vkCode) : wanted);
            if (swallow && !up) swallowed.Add(k.vkCode);

            var us = Us(start, Now);
            HookUs.Add(us);
            if (injected) InjectedUs.Add(us);
            else if (raw != null) PhysicalFound++;
            else PhysicalFallback++;
            var name = (Keys)k.vkCode;
            var action = swallow && !up && !repeat ? (IsPrevious(k.vkCode) ? " PREV" : " NEXT") : "";
            Log($"vk={name}(0x{k.vkCode:X2}) {(up ? "up" : repeat ? "repeat" : "down")} device={(injected ? "injected" : device?.ToString() ?? "unknown")}" +
                $" learned={(mine ? "yes" : "no")} decision={(swallow ? "swallow" : "pass")} latency={us:F0}us" +
                $" correlation={(injected ? "n/a" : raw != null ? "found" : "FALLBACK")}{action}");
            return swallow;
        }

        static bool IsPrevious(uint vk) => vk == (uint)System.Windows.Forms.Keys.PageUp || vk == (uint)System.Windows.Forms.Keys.Left || vk == (uint)System.Windows.Forms.Keys.Up;
    }
}
