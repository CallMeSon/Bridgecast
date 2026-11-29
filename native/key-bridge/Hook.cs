using System;
using System.Collections.Concurrent;
using System.Diagnostics;
using System.Runtime.InteropServices;

namespace KeyBridge
{
    /// <summary>
    /// WH_KEYBOARD_LL on one thread with its own message loop. The callback only decides and queues:
    /// no I/O, nothing that can block (Windows silently removes a slow hook).
    /// </summary>
    class Hook
    {
        /// <summary>"BCK1": dwExtraInfo of keys Bridgecast itself injects. Only these injected keys pass.</summary>
        public const int OwnTag = 0x42434B31;

        const int WH_KEYBOARD_LL = 13;
        const uint WM_QUIT = 0x0012, WM_TIMER = 0x0113, WM_APP = 0x8000;
        const uint WM_KEYUP = 0x0101, WM_SYSKEYUP = 0x0105, LLKHF_INJECTED = 0x10;
        const uint ReinstallMs = 5000;
        static readonly int[] Modifiers = { 0x10, 0x11, 0x12, 0x5B, 0x5C }; // Shift, Ctrl, Alt, LWin, RWin

        delegate IntPtr HookProc(int code, IntPtr wParam, IntPtr lParam);

        [StructLayout(LayoutKind.Sequential)]
        struct KBDLLHOOKSTRUCT { public uint vkCode, scanCode, flags, time; public IntPtr dwExtraInfo; }

        [StructLayout(LayoutKind.Sequential)]
        struct MSG { public IntPtr hwnd; public uint message; public IntPtr wParam, lParam; public uint time; public int x, y; }

        [DllImport("user32.dll", SetLastError = true)] static extern IntPtr SetWindowsHookEx(int id, HookProc proc, IntPtr module, uint thread);
        [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(IntPtr hook);
        [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr hook, int code, IntPtr w, IntPtr l);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr GetModuleHandle(string name);
        [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetMessage(out MSG msg, IntPtr hwnd, uint min, uint max);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool PeekMessage(out MSG msg, IntPtr hwnd, uint min, uint max, uint remove);
        [DllImport("user32.dll")] static extern bool PostThreadMessage(uint thread, uint msg, IntPtr w, IntPtr l);
        [DllImport("user32.dll")] static extern UIntPtr SetTimer(IntPtr hwnd, UIntPtr id, uint ms, IntPtr proc);
        [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vk);
        [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);

        public readonly Policy Policy = new Policy();
        public bool Installed => hook != IntPtr.Zero;

        readonly uint parentPid;
        readonly Action<uint> onKey;
        readonly ConcurrentQueue<Action> posted = new ConcurrentQueue<Action>();
        readonly Stopwatch clock = Stopwatch.StartNew();
        HookProc proc; // kept alive: Windows holds only the native pointer
        IntPtr hook;
        uint threadId;

        public Hook(uint parentPid, Action<uint> onKey)
        {
            this.parentPid = parentPid;
            this.onKey = onKey;
        }

        public static bool IsOwnInjection(uint flags, IntPtr extra) =>
            (flags & LLKHF_INJECTED) != 0 && extra == new IntPtr(OwnTag);

        /// <summary>Installs the hook and pumps messages until Quit. `ready` runs once Post works.</summary>
        public void Run(Action ready)
        {
            threadId = GetCurrentThreadId();
            PeekMessage(out _, IntPtr.Zero, 0, 0, 0); // creates this thread's message queue
            proc = Callback;
            Install();
            SetTimer(IntPtr.Zero, UIntPtr.Zero, ReinstallMs, IntPtr.Zero);
            ready();
            while (GetMessage(out var msg, IntPtr.Zero, 0, 0) > 0)
            {
                if (msg.message == WM_TIMER) Install();
                while (posted.TryDequeue(out var work)) work();
            }
            if (hook != IntPtr.Zero) UnhookWindowsHookEx(hook);
        }

        /// <summary>Runs on the hook thread (any thread may call).</summary>
        public void Post(Action work)
        {
            posted.Enqueue(work);
            PostThreadMessage(threadId, WM_APP, IntPtr.Zero, IntPtr.Zero);
        }

        public void Quit() => PostThreadMessage(threadId, WM_QUIT, IntPtr.Zero, IntPtr.Zero);

        // The heartbeat: Windows removes a hook it found too slow without telling anyone, so it is
        // simply installed again every few seconds. New first, then old: no gap, since callbacks
        // only run while this thread pumps messages.
        void Install()
        {
            var old = hook;
            hook = SetWindowsHookEx(WH_KEYBOARD_LL, proc, GetModuleHandle(null), 0);
            if (old != IntPtr.Zero) UnhookWindowsHookEx(old);
        }

        IntPtr Callback(int code, IntPtr wParam, IntPtr lParam)
        {
            var swallow = false;
            if (code >= 0)
            {
                try
                {
                    var k = (KBDLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(KBDLLHOOKSTRUCT));
                    var up = (uint)wParam == WM_KEYUP || (uint)wParam == WM_SYSKEYUP;
                    // The system is asked only for a listed key going down.
                    var ask = !up && Policy.Listed(k.vkCode);
                    var v = Policy.Decide(k.vkCode, up, IsOwnInjection(k.flags, k.dwExtraInfo),
                        ask && ModifierHeld(), ask && ParentInFront(), clock.ElapsedMilliseconds);
                    swallow = v.Swallow;
                    if (v.Send) onKey(k.vkCode);
                }
                catch (Exception)
                {
                    swallow = false; // never hold a key because of our own fault
                }
            }
            return swallow ? new IntPtr(1) : CallNextHookEx(hook, code, wParam, lParam);
        }

        static bool ModifierHeld()
        {
            foreach (var vk in Modifiers)
                if ((GetAsyncKeyState(vk) & 0x8000) != 0) return true;
            return false;
        }

        // A second gate besides the app's own focus check: never take a key while Bridgecast is in front.
        bool ParentInFront()
        {
            GetWindowThreadProcessId(GetForegroundWindow(), out var pid);
            return parentPid != 0 && pid == parentPid;
        }
    }
}
