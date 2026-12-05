using System;
using System.Collections.Generic;
using System.Drawing;
using System.Threading;
using System.Windows.Forms;

namespace PptBridge
{
    /// <summary>
    /// Owns a dedicated STA message-loop thread that hosts cursor-free DWM thumbnail mirror windows.
    /// Separate from the PowerPoint COM thread so mirrors stay alive and responsive even if PowerPoint hangs.
    /// </summary>
    sealed class MirrorHost : IDisposable
    {
        sealed class MirrorWindow : Form
        {
            int px, py, pw, ph;

            public MirrorWindow(int x, int y, int w, int h)
            {
                Text = "Bridgecast Mirror";
                px = x; py = y; pw = w; ph = h;
                FormBorderStyle = FormBorderStyle.None;
                StartPosition = FormStartPosition.Manual;
                AutoScaleMode = AutoScaleMode.None;
                BackColor = Color.Black;
                Bounds = new Rectangle(x, y, w, h);
                SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.Opaque, true);
            }

            protected override bool ShowWithoutActivation => true;

            protected override CreateParams CreateParams
            {
                get
                {
                    var c = base.CreateParams;
                    c.ExStyle |= Native.WS_EX_NOACTIVATE | Native.WS_EX_TOOLWINDOW;
                    c.ExStyle &= ~Native.WS_EX_APPWINDOW;
                    return c;
                }
            }

            protected override void OnPaintBackground(PaintEventArgs e) { }

            protected override void WndProc(ref Message m)
            {
                if (m.Msg == Native.WM_MOUSEACTIVATE) { m.Result = (IntPtr)Native.MA_NOACTIVATE; return; }
                base.WndProc(ref m);
            }

            protected override void OnShown(EventArgs e)
            {
                base.OnShown(e);
                int v = Native.DWMWCP_DONOTROUND;
                Native.DwmSetWindowAttribute(Handle, Native.DWMWA_WINDOW_CORNER_PREFERENCE, ref v, 4);
                v = Native.DWMWA_COLOR_NONE;
                Native.DwmSetWindowAttribute(Handle, Native.DWMWA_BORDER_COLOR, ref v, 4);
                Place(px, py, pw, ph);
            }

            public void Place(int x, int y, int w, int h)
            {
                px = x; py = y; pw = w; ph = h;
                Native.SetWindowPos(Handle, Native.HWND_BOTTOM, x, y, w, h, Native.SWP_NOACTIVATE);
            }
        }

        sealed class MirrorEntry
        {
            public MirrorWindow Window;
            public IntPtr ThumbId;
            public WgcMirror Wgc;
            public IntPtr Hook;
            public Native.WinEventProc Callback;
            public int W, H;
        }

        readonly object gate = new object();
        readonly Dictionary<IntPtr, MirrorEntry> entries = new Dictionary<IntPtr, MirrorEntry>();
        Thread thread;
        Control marshal;
        ApplicationContext context;
        bool disposed;

        void EnsureStarted()
        {
            lock (gate)
            {
                if (disposed || thread != null) return;
                using (var ready = new ManualResetEventSlim(false))
                {
                    thread = new Thread(() =>
                    {
                        Native.SetThreadDpiAwarenessContext(Native.PER_MONITOR_AWARE_V2);
                        marshal = new Control();
                        var _ = marshal.Handle;
                        context = new ApplicationContext();
                        ready.Set();
                        Application.Run(context);
                    }) { IsBackground = true, Name = "mirror-ui" };
                    thread.SetApartmentState(ApartmentState.STA);
                    thread.Start();
                    ready.Wait();
                }
            }
        }

        const int InvokeTimeoutMs = 2000;

        T OnThread<T>(Func<T> f)
        {
            EnsureStarted();
            if (disposed || marshal == null || marshal.IsDisposed) return default(T);
            try
            {
                IAsyncResult ar = marshal.BeginInvoke(f);
                if (!ar.AsyncWaitHandle.WaitOne(InvokeTimeoutMs))
                {
                    Io.Log("mirror UI thread timed out");
                    return default(T);
                }
                return (T)marshal.EndInvoke(ar);
            }
            catch (ObjectDisposedException) { return default(T); }
            catch (InvalidOperationException) { return default(T); }
        }

        void OnThread(Action a)
        {
            EnsureStarted();
            if (disposed || marshal == null || marshal.IsDisposed) return;
            try
            {
                IAsyncResult ar = marshal.BeginInvoke(a);
                if (!ar.AsyncWaitHandle.WaitOne(InvokeTimeoutMs))
                {
                    Io.Log("mirror UI thread timed out");
                    return;
                }
                marshal.EndInvoke(ar);
            }
            catch (ObjectDisposedException) { }
            catch (InvalidOperationException) { }
        }

        public IntPtr Create(IntPtr showHwnd, int w, int h, int x, int y)
        {
            if (showHwnd == IntPtr.Zero || w <= 0 || h <= 0) return IntPtr.Zero;
            return OnThread(() => CreateOnThread(showHwnd, w, h, x, y));
        }

        IntPtr CreateOnThread(IntPtr showHwnd, int w, int h, int x, int y)
        {
            if (disposed) return IntPtr.Zero;
            MirrorWindow win;
            IntPtr mirrorHwnd;
            try
            {
                win = new MirrorWindow(x, y, w, h);
                win.Show();
                mirrorHwnd = win.Handle;
            }
            catch (Exception e)
            {
                Io.Log("mirror window creation failed: " + e.Message);
                Io.Log("mirror: none");
                return IntPtr.Zero;
            }

            IntPtr thumbId = IntPtr.Zero;
            WgcMirror wgc = null;
            bool forceWgc = Environment.GetEnvironmentVariable("PPT_BRIDGE_FORCE_WGC") == "1";

            if (!forceWgc)
            {
                int hr = Native.DwmRegisterThumbnail(mirrorHwnd, showHwnd, out thumbId);
                if (hr == 0)
                {
                    int hr2 = UpdateThumbnail(thumbId, w, h);
                    if (hr2 != 0)
                    {
                        Io.Log("mirror DwmUpdateThumbnailProperties failed: 0x" + hr2.ToString("X"));
                        Native.DwmUnregisterThumbnail(thumbId);
                        thumbId = IntPtr.Zero;
                    }
                }
                else
                {
                    Io.Log("mirror DwmRegisterThumbnail failed: 0x" + hr.ToString("X"));
                    thumbId = IntPtr.Zero;
                }
            }

            if (thumbId == IntPtr.Zero)
            {
                try
                {
                    wgc = WgcMirror.Start(showHwnd, mirrorHwnd, w, h, () => DestroyAsync(mirrorHwnd));
                    Io.Log("mirror: wgc");
                }
                catch (Exception e)
                {
                    Io.Log("mirror WGC fallback failed: " + e.Message);
                    Io.Log("mirror: none");
                    try { win.Close(); } catch { }
                    try { win.Dispose(); } catch { }
                    return IntPtr.Zero;
                }
            }
            else
            {
                Io.Log("mirror: dwm");
            }

            uint pid, tid = Native.GetWindowThreadProcessId(showHwnd, out pid);
            Native.WinEventProc cb = (hook, ev, hwnd, idObject, idChild, evThread, evTime) =>
            {
                if ((ev == Native.EVENT_OBJECT_DESTROY || ev == Native.EVENT_OBJECT_HIDE)
                    && hwnd == showHwnd && idObject == Native.OBJID_WINDOW)
                {
                    DestroyOnThread(mirrorHwnd);
                }
            };
            IntPtr hookHandle = Native.SetWinEventHook(
                Native.EVENT_OBJECT_DESTROY, Native.EVENT_OBJECT_HIDE,
                IntPtr.Zero, cb, pid, tid, 0);

            entries[mirrorHwnd] = new MirrorEntry
            {
                Window = win,
                ThumbId = thumbId,
                Wgc = wgc,
                Hook = hookHandle,
                Callback = cb,
                W = w,
                H = h
            };
            return mirrorHwnd;
        }

        static int UpdateThumbnail(IntPtr thumbId, int w, int h)
        {
            var props = new Native.THUMBNAIL_PROPERTIES
            {
                dwFlags = Native.DWM_TNP_RECTDESTINATION | Native.DWM_TNP_OPACITY | Native.DWM_TNP_VISIBLE | Native.DWM_TNP_SOURCECLIENTAREAONLY,
                rcDestination = new Native.RECT { Left = 0, Top = 0, Right = w, Bottom = h },
                opacity = 255,
                fVisible = 1,
                fSourceClientAreaOnly = 0
            };
            return Native.DwmUpdateThumbnailProperties(thumbId, ref props);
        }

        public void Move(IntPtr mirrorHwnd, int x, int y, int w, int h)
        {
            if (mirrorHwnd == IntPtr.Zero || w <= 0 || h <= 0) return;
            OnThread(() =>
            {
                MirrorEntry entry;
                if (!entries.TryGetValue(mirrorHwnd, out entry)) return;
                entry.Window.Place(x, y, w, h);
                if (entry.W != w || entry.H != h)
                {
                    entry.W = w;
                    entry.H = h;
                    if (entry.ThumbId != IntPtr.Zero) UpdateThumbnail(entry.ThumbId, w, h);
                }
            });
        }

        public void Destroy(IntPtr mirrorHwnd)
        {
            if (mirrorHwnd == IntPtr.Zero) return;
            OnThread(() => DestroyOnThread(mirrorHwnd));
        }

        void DestroyAsync(IntPtr mirrorHwnd)
        {
            if (mirrorHwnd == IntPtr.Zero || disposed || marshal == null || marshal.IsDisposed) return;
            try { marshal.BeginInvoke((Action)(() => DestroyOnThread(mirrorHwnd))); }
            catch (ObjectDisposedException) { }
            catch (InvalidOperationException) { }
        }

        void DestroyOnThread(IntPtr mirrorHwnd)
        {
            MirrorEntry entry;
            if (!entries.TryGetValue(mirrorHwnd, out entry)) return;
            entries.Remove(mirrorHwnd);
            Io.Log("teardown: DestroyOnThread " + mirrorHwnd);
            if (entry.Hook != IntPtr.Zero) Native.UnhookWinEvent(entry.Hook);
            try { entry.Wgc?.Dispose(); } catch { }
            if (entry.ThumbId != IntPtr.Zero) Native.DwmUnregisterThumbnail(entry.ThumbId);
            try { entry.Window.Close(); } catch { }
            try { entry.Window.Dispose(); } catch { }
            Io.Log("teardown: DestroyOnThread done " + mirrorHwnd);
        }

        public void Dispose()
        {
            Thread t;
            lock (gate)
            {
                if (disposed) return;
                disposed = true;
                t = thread;
            }
            if (t == null) return;
            Io.Log("teardown: MirrorHost.Dispose start");
            try
            {
                if (marshal != null && !marshal.IsDisposed)
                {
                    IAsyncResult ar = marshal.BeginInvoke((Action)(() =>
                    {
                        foreach (var hwnd in new List<IntPtr>(entries.Keys)) DestroyOnThread(hwnd);
                        marshal.Dispose();
                        context?.ExitThread();
                    }));
                    if (ar.AsyncWaitHandle.WaitOne(InvokeTimeoutMs)) marshal.EndInvoke(ar);
                    else Io.Log("mirror UI thread timed out during dispose");
                }
            }
            catch { }
            if (t.IsAlive && !t.Join(2000)) Io.Log("teardown: MirrorHost thread join timed out");
            Io.Log("teardown: MirrorHost.Dispose done");
        }
    }
}
