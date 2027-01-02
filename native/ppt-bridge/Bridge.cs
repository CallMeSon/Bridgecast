using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;

namespace PptBridge
{
    /// <summary>
    /// Protocol (one JSON object per line):
    ///   request  {"id":N,"cmd":"open|next|prev|goto|close|edit|setVolume|restoreVolume|ping", ...}
    ///   reply    {"id":N,"ok":true,...} or {"id":N,"ok":false,"code":"...","message":"..."}
    ///   event    {"event":"position","deckId","index"(0-based),"step","clicks"} | {"event":"error","deckId?","message"} | {"event":"exited"}
    /// Threads: the reader thread (stdin) answers `ping` by itself, so a slow `open` never looks like a hang;
    /// everything that touches COM runs on the main STA thread, in order.
    /// Stdin closing is the shutdown signal.
    /// </summary>
    class Bridge
    {
        const int PpAlertsNone = 1, PpAlertsAll = 2;
        // MsoAutomationSecurity for the files we open: off for a show, the Trust Center's setting for an edit.
        internal const int SecurityByUI = 2, SecurityForceDisable = 3;
        // PpSlideShowType: ppShowTypeSpeaker = 1 (full screen!), ppShowTypeWindow = 2, ppShowTypeKiosk = 3.
        const int PpShowTypeWindow = 2, PpAdvanceUseSlideTimings = 2, PpPointerAlwaysHidden = 3, PpShowDone = 5;
        class Req { public int Id; public string Cmd; public Dictionary<string, object> Args; }

        class Session
        {
            public string DeckId;
            public dynamic Pres, Win;
            public IntPtr Hwnd;
            public IntPtr MirrorHwnd;
            public int Slides;
            public bool[] Hidden;
            public string Last = "";
            public int Fails;
            public int W, H; // Canvas in px
            public FrameState Saved; // the show window before the strip; only in a PowerPoint that is not ours
        }

        /// <summary>How a PowerPoint window looked before the bridge stripped it (see RestoreFrame).</summary>
        class FrameState
        {
            public int Style, ExStyle, Corner = -1;
            public Native.WINDOWPLACEMENT Place;
            public bool HasPlace;
            public IntPtr Above; // the visible window directly above it in the Z order (0 = it was on top)
        }

        static readonly Stopwatch Clock = Stopwatch.StartNew();
        readonly BlockingCollection<Req> queue = new BlockingCollection<Req>();
        readonly Dictionary<string, Session> sessions = new Dictionary<string, Session>();
        readonly List<dynamic> edits = new List<dynamic>();
        dynamic app;
        /// <summary>True only when the PowerPoint process was started for this bridge's COM object (see EnsureApp).</summary>
        bool ownsApp;
        uint pptPid;
        uint ownedPid; // the process ownsApp is about, 0 when not owned
        /// <summary>
        /// The operator's blank (Home) window before a show took it. PowerPoint destroys that window when its show ends
        /// while another one runs, and the window of the last show becomes the Home window: that one gets this state.
        /// </summary>
        FrameState home;
        bool appReported;
        readonly List<IntPtr> watched = new List<IntPtr>();
        Audio audio;
        /// <summary>
        /// PowerPoint's session level and mute while a deck is on air (setVolume), until restoreVolume. The loopback
        /// capture is taken after the session volume, so this one value sets the PC and every captured copy.
        /// </summary>
        bool soundSet;
        float wantVolume = 1f;
        bool wantMute;
        readonly MirrorHost mirrors = new MirrorHost();

        // Busy tracking for ping (written by the main thread, read by the reader thread).
        // One packed value so the reader thread never sees a stale pair: (startMs << 1) | isLong, 0 when idle.
        long busyState;
        /// <summary>
        /// With the 20 s of `PingPolicy` the 60 s that the app waits for an open: a shorter limit ends a helper that
        /// is still opening a large file, and the next try ends the same way.
        /// </summary>
        const long OpenExtraMs = 40000;

        public int Run()
        {
            var reader = new Thread(ReadLoop) { IsBackground = true, Name = "stdin" };
            reader.Start();
            long lastPoll = 0, lastSound = 0;
            while (true)
            {
                Req r;
                if (queue.TryTake(out r, 50))
                {
                    if (r == null) break; // stdin closed
                    Execute(r);
                }
                if (Clock.ElapsedMilliseconds - lastPoll >= 50)
                {
                    lastPoll = Clock.ElapsedMilliseconds;
                    Poll();
                }
                // A session appears only when PowerPoint starts to play (a video, a sound effect): set it then too.
                if (soundSet && Clock.ElapsedMilliseconds - lastSound >= 100)
                {
                    lastSound = Clock.ElapsedMilliseconds;
                    Guarded(() => Audio.ApplySessionVolume(pptPid, wantVolume, wantMute));
                }
                else if (!soundSet && Audio.HasSaved() && Clock.ElapsedMilliseconds - lastSound >= 500)
                {
                    lastSound = Clock.ElapsedMilliseconds;
                    Guarded(() => Audio.RestoreSessions(pptPid));
                }
            }
            Shutdown();
            return 0;
        }

        // ---- reader thread ----

        void ReadLoop()
        {
            string line;
            try
            {
                while ((line = Io.Stdin.ReadLine()) != null)
                {
                    line = line.Trim();
                    if (line.Length == 0) continue;
                    Dictionary<string, object> m;
                    try { m = Io.Parse(line); }
                    catch (Exception) { Io.Log("bad line: " + line); continue; }
                    if (m == null) continue;
                    int id = (int)Io.Num(m, "id", -1);
                    string cmd = Io.Str(m, "cmd", "");
                    if (id < 0) continue;
                    if (cmd == "ping") { Ping(id); continue; }
                    queue.Add(new Req { Id = id, Cmd = cmd, Args = m });
                }
            }
            catch (Exception e) { Io.Log("stdin: " + e.Message); }
            queue.Add(null);
            // Never wait forever for a stuck COM call: leave PowerPoint alone and go.
            new Thread(() => { Thread.Sleep(8000); Environment.Exit(3); }) { IsBackground = true }.Start();
        }

        void Ping(int id)
        {
            long st = Interlocked.Read(ref busyState);
            long since = st >> 1;
            bool longCmd = (st & 1) != 0;
            // No COM here: this thread must stay answerable while the main thread is stuck in PowerPoint.
            bool alive = WindowsAlive();
            if (!PingPolicy.ShouldAnswer(Clock.ElapsedMilliseconds, since, longCmd, alive)) return; // no reply: hung
            Io.Reply(id, new Dictionary<string, object> { { "busy", since != 0 } });
        }

        // ---- main thread ----

        void Busy(string cmd)
        {
            bool isLong = cmd == "open" || cmd == "edit";
            Interlocked.Exchange(ref busyState, (BusySince(cmd, Clock.ElapsedMilliseconds) << 1) | (isLong ? 1L : 0L));
        }
        internal static long BusySince(string cmd, long now) { return now + 1 + (cmd == "open" ? OpenExtraMs : 0); }
        void Idle() { Interlocked.Exchange(ref busyState, 0); }

        void Execute(Req r)
        {
            Busy(r.Cmd);
            try
            {
                Io.Reply(r.Id, Dispatch(r));
            }
            catch (BridgeException e) { Io.Fail(r.Id, e.Code, e.Message); }
            catch (Exception e)
            {
                if (IsDead(e)) { AppDied(); return; }
                Io.Fail(r.Id, "error", Clean(e));
            }
            finally { Idle(); }
        }

        Dictionary<string, object> Dispatch(Req r)
        {
            var a = r.Args;
            switch (r.Cmd)
            {
                case "open": return Open(a);
                case "next": return Move(Need(a), "next", 0);
                case "prev": return Move(Need(a), "prev", 0);
                case "goto": return Move(Need(a), "goto", (int)Io.Num(a, "index", 0));
                case "close": CloseSession(Io.Str(a, "deckId", ""), true); return null;
                case "edit": return Edit(a);
                case "move": return Move(a);
                case "moveMirror": return MoveMirror(a);
                case "setVolume": return SetVolume(a);
                case "restoreVolume": return RestoreVolume();
                default: throw new BridgeException("unknown", "Unknown command " + r.Cmd);
            }
        }

        /// <summary>
        /// Moves every open show window to x, y (screen pixels) at its Canvas size. Used to put the shows on the
        /// output display while it is on air and back before it goes away. Per-monitor DPI context so x, y are
        /// physical pixels whatever the scale of the display they land on.
        /// The show <c>windowId</c> goes directly below the output window <c>under</c> (that makes it topmost too,
        /// without ever being seen above it; the app then swaps the two by moving its own window only). Every other
        /// show goes to the bottom. Never activates anything.
        /// </summary>
        Dictionary<string, object> Move(Dictionary<string, object> a)
        {
            int x = (int)Io.Num(a, "x", 0), y = (int)Io.Num(a, "y", 0);
            bool hasMirror = a.ContainsKey("mirrorX") && a.ContainsKey("mirrorY");
            int mirrorX = hasMirror ? (int)Math.Round(Io.Num(a, "mirrorX", 0)) : 0;
            int mirrorY = hasMirror ? (int)Math.Round(Io.Num(a, "mirrorY", 0)) : 0;
            IntPtr old = Native.SetThreadDpiAwarenessContext(Native.PER_MONITOR_AWARE_V2);
            try
            {
                string live = Io.Str(a, "windowId", "");
                long under;
                long.TryParse(Io.Str(a, "under", ""), out under);
                // Without NOOWNERZORDER the call succeeds but a show that is at the bottom does not move in the Z order (measured).
                const uint Z = Native.SWP_NOSIZE | Native.SWP_NOMOVE | Native.SWP_NOACTIVATE | Native.SWP_NOOWNERZORDER;
                foreach (var s in sessions.Values)
                {
                    if (s.Hwnd == IntPtr.Zero || s.W <= 0) continue;
                    bool isLive = under != 0 && ((long)s.Hwnd).ToString() == live;
                    if (!isLive)
                    {
                        Native.SetWindowPos(s.Hwnd, Native.HWND_NOTOPMOST, 0, 0, 0, 0, Z);
                        Native.SetWindowPos(s.Hwnd, Native.HWND_BOTTOM, 0, 0, 0, 0, Z);
                    }
                    Native.SetWindowPos(s.Hwnd, IntPtr.Zero, x, y, s.W, s.H, Native.SWP_NOZORDER | Native.SWP_NOACTIVATE);
                    if (isLive) Native.SetWindowPos(s.Hwnd, new IntPtr(under), 0, 0, 0, 0, Z);
                    if (hasMirror && s.MirrorHwnd != IntPtr.Zero) mirrors.Move(s.MirrorHwnd, mirrorX, mirrorY, s.W, s.H);
                }
            }
            finally { if (old != IntPtr.Zero) Native.SetThreadDpiAwarenessContext(old); }
            return null;
        }

        /// <summary>Moves only the parked mirror window(s) without touching any show window's position or Z order.</summary>
        Dictionary<string, object> MoveMirror(Dictionary<string, object> a)
        {
            if (!a.ContainsKey("mirrorX") || !a.ContainsKey("mirrorY")) return null;
            int mirrorX = (int)Math.Round(Io.Num(a, "mirrorX", 0));
            int mirrorY = (int)Math.Round(Io.Num(a, "mirrorY", 0));
            string deckId = Io.Str(a, "deckId", "");
            foreach (var s in sessions.Values)
            {
                if (deckId != "" && s.DeckId != deckId) continue;
                if (s.MirrorHwnd != IntPtr.Zero && s.W > 0) mirrors.Move(s.MirrorHwnd, mirrorX, mirrorY, s.W, s.H);
            }
            return null;
        }

        Session Need(Dictionary<string, object> a)
        {
            Session s;
            string id = Io.Str(a, "deckId", "");
            if (!sessions.TryGetValue(id, out s)) throw new BridgeException("nosession", "This slide show is not open. Take the deck again.");
            return s;
        }

        // ---- PowerPoint ----

        void EnsureApp()
        {
            if (app != null) return;
            Type t = Type.GetTypeFromProgID("PowerPoint.Application");
            if (t == null) throw new BridgeException("noapp", "PowerPoint was not found on this computer. Install Microsoft PowerPoint.");
            // PowerPoint is one process per user. Before: whoever started it is not us, e.g. the importer's PowerPoint
            // that is still shutting down, or the operator's. After: the process that did not exist before the COM object.
            var old = PowerPointPids();
            app = Activator.CreateInstance(t);
            // DisplayAlerts is only switched off around Open/Run/Close (see Alerts), never left off.
            ownsApp = false;
            ownedPid = 0;
            var fresh = new List<uint>();
            foreach (var p in PowerPointPids()) if (!old.Contains(p)) fresh.Add(p);
            uint pid = 0;
            bool known = false; // pid read from PowerPoint's own window
            try
            {
                IntPtr main = new IntPtr((int)app.HWND);
                Native.GetWindowThreadProcessId(main, out pid);
                Watch(main, true);
                known = true;
            }
            catch (Exception e)
            {
                // Application.HWND can fail right after the process starts; the one new process is the one to report.
                Io.Log("app hwnd: " + Clean(e));
                // Starting PowerPoint can also leave a short-lived process of its own that hands over to the running one
                // and exits: such a pid is not alive by now (LaunchedForAutomation finds no command line) and is not reported.
                if (fresh.Count == 1) pid = fresh[0];
            }
            // Owned only when exactly one process is new, it is the one behind the COM object, and Windows started it for
            // automation (-Embedding). An operator who opens PowerPoint at the same moment as us, or before the COM call
            // returns, started it without that switch: it stays theirs. Anything unclear means not ours.
            if (pid != 0 && fresh.Count == 1 && fresh[0] == pid && LaunchedForAutomation(pid))
            {
                ownsApp = true;
                ownedPid = pid;
            }
            if (known || ownsApp) ReportApp(pid); // else the pid of the show window is reported by Open
        }

        /// <summary>
        /// True when the process was started by COM activation (command line has -Embedding). Unknown = false, and so is
        /// no answer in 3 s: a stuck WMI service must not stop the bridge.
        /// </summary>
        static bool LaunchedForAutomation(uint pid)
        {
            var t = Task.Run(() => HasEmbeddingSwitch(pid));
            if (t.Wait(3000)) return t.Result;
            Io.Log("command line: no answer from WMI");
            return false;
        }

        static bool HasEmbeddingSwitch(uint pid)
        {
            try
            {
                using (var q = new System.Management.ManagementObjectSearcher("SELECT CommandLine FROM Win32_Process WHERE ProcessId=" + pid))
                {
                    foreach (System.Management.ManagementBaseObject o in q.Get())
                    {
                        string cl = o["CommandLine"] as string;
                        Io.Log("powerpoint " + pid + " command line: " + cl);
                        return cl != null && cl.IndexOf("-Embedding", StringComparison.OrdinalIgnoreCase) >= 0;
                    }
                }
            }
            catch (Exception e) { Io.Log("command line: " + Clean(e)); }
            return false;
        }

        static HashSet<uint> PowerPointPids()
        {
            var pids = new HashSet<uint>();
            foreach (var p in Process.GetProcessesByName("POWERPNT")) pids.Add((uint)p.Id);
            return pids;
        }

        /// <summary>
        /// SlideShowWindow has no HWND member in current PowerPoint, so the new show is the PPTFrameClass window
        /// that did not exist before Run() (not in <paramref name="before"/>). Only when there is none and PowerPoint was
        /// <paramref name="blank"/> it is the one blank frame that Run() turned into the show. Titles are localised and
        /// the operator's editing window is the same class, so it is never picked by name or as a fallback: no window, or
        /// more than one (the operator opened a file at the same moment), means the open fails (still images, the app
        /// tries again) instead of capturing a wrong window.
        /// </summary>
        IntPtr FindShowWindow(HashSet<IntPtr> before, bool blank)
        {
            var pids = ownsApp ? new HashSet<uint> { ownedPid } : PowerPointPids();
            for (int i = 0; i < 40; i++)
            {
                var all = Native.FrameWindows(pids);
                foreach (var other in sessions.Values) all.Remove(other.Hwnd);
                var found = new List<IntPtr>();
                foreach (var h in all) if (!before.Contains(h)) found.Add(h);
                if (found.Count == 0 && blank) found.AddRange(all);
                if (found.Count == 1) return found[0];
                if (found.Count > 1) break;
                System.Threading.Thread.Sleep(50);
            }
            throw new BridgeException("open", "The slide show window was not found.");
        }

        /// <summary>Tells the app which PowerPoint process this is and whether the bridge launched it (once).</summary>
        void ReportApp(uint pid)
        {
            if (appReported || pid == 0) return;
            appReported = true;
            pptPid = pid;
            Io.Event("app", new Dictionary<string, object> { { "pid", (int)pid }, { "owned", ownsApp } });
        }

        void Watch(IntPtr h, bool add)
        {
            lock (watched)
            {
                if (add) { if (!watched.Contains(h)) watched.Add(h); }
                else watched.Remove(h);
            }
        }

        /// <summary>Windows-only liveness: no PowerPoint window we know of is hung (SendMessageTimeout, no COM).</summary>
        bool WindowsAlive()
        {
            IntPtr[] hs;
            lock (watched) hs = watched.ToArray();
            foreach (var h in hs)
            {
                if (!Native.IsWindow(h)) continue;
                if (Native.IsHungAppWindow(h)) return false;
                IntPtr res;
                if (Native.SendMessageTimeout(h, Native.WM_NULL, IntPtr.Zero, IntPtr.Zero, Native.SMTO_ABORTIFHUNG, 500, out res) == IntPtr.Zero)
                    return false;
            }
            return true;
        }

        /// <summary>
        /// Runs f with PowerPoint's alerts off and puts the previous value back, so the operator's own
        /// PowerPoint is never left in a changed state.
        /// </summary>
        T Alerts<T>(Func<T> f)
        {
            int prev = PpAlertsAll; bool got = false;
            try { prev = (int)app.DisplayAlerts; got = true; } catch { }
            try { app.DisplayAlerts = PpAlertsNone; } catch { }
            try { return f(); }
            finally { if (got) { try { app.DisplayAlerts = prev; } catch { } } }
        }

        /// <summary>PowerPoint has one AutomationSecurity for everybody: export-pptx.ps1 takes the same turn.</summary>
        static readonly Mutex OpenTurn = new Mutex(false, "Local\\bridgecast-powerpoint-open");

        /// <summary>
        /// Opens a file with this AutomationSecurity and puts the previous value back: the PowerPoint can be the
        /// operator's own. A PowerPoint that does not take the value opens nothing.
        /// </summary>
        internal static object OpenSecured(object powerPoint, int security, Func<object> open)
        {
            dynamic ppt = powerPoint;
            int? prev = null;
            try { OpenTurn.WaitOne(); } catch (AbandonedMutexException) { } // ours too: its last owner is gone
            try
            {
                bool set;
                try
                {
                    prev = (int)ppt.AutomationSecurity;
                    ppt.AutomationSecurity = security;
                    set = (int)ppt.AutomationSecurity == security;
                }
                catch (Exception e)
                {
                    if (IsDead(e)) throw;
                    Io.Log("automation security: " + Clean(e));
                    set = false;
                }
                if (!set) throw new BridgeException("open", "PowerPoint did not accept a security setting, so the file was not opened. Close PowerPoint, then try again.");
                return open();
            }
            finally
            {
                if (prev.HasValue)
                {
                    try { ppt.AutomationSecurity = prev.Value; }
                    catch (Exception e) { Io.Log("automation security: " + Clean(e)); }
                }
                OpenTurn.ReleaseMutex();
            }
        }

        static void Unblock(string file)
        {
            Native.DeleteFileW(file + ":Zone.Identifier"); // Mark-of-the-Web; silent when absent
        }

        Dictionary<string, object> Open(Dictionary<string, object> a)
        {
            string deckId = Io.Str(a, "deckId", "");
            string file = Io.Str(a, "file", "");
            if (deckId == "" || file == "") throw new BridgeException("args", "open needs deckId and file.");
            file = Path.GetFullPath(file);
            if (!File.Exists(file)) throw new BridgeException("notfound", "The presentation file was not found. Import the deck again.");
            double wPx = Io.Num(a, "width", 1920), hPx = Io.Num(a, "height", 1080), dpi = Io.Num(a, "dpi", 96);
            if (dpi < 48) dpi = 96;
            double xPx = Io.Num(a, "x", 0), yPx = Io.Num(a, "y", 0);
            bool behind = Io.Bool(a, "behind", true);

            if (sessions.ContainsKey(deckId)) CloseSession(deckId, true);
            EnsureApp();
            Unblock(file);
            IntPtr prevFg = Native.GetForegroundWindow();

            dynamic pres;
            try
            {
                // Open(FileName, ReadOnly: msoTrue, Untitled: msoFalse, WithWindow: msoFalse)
                pres = Alerts<object>(() => OpenSecured((object)app, SecurityForceDisable,
                    () => (object)app.Presentations.Open(file, -1, 0, 0)));
            }
            catch (COMException e)
            {
                if (IsDead(e)) throw;
                if (e.Message.IndexOf("password", StringComparison.OrdinalIgnoreCase) >= 0)
                    throw new BridgeException("password", "This presentation has a password. Remove it in PowerPoint, then import again.");
                throw new BridgeException("open", "PowerPoint could not open this file: " + Clean(e));
            }

            var saved = new Dictionary<IntPtr, FrameState>(); // the operator's blank window before Run() takes it
            var s = new Session { DeckId = deckId, Pres = pres, W = (int)Math.Round(wPx), H = (int)Math.Round(hPx) };
            try
            {
                s.Slides = (int)pres.Slides.Count;
                s.Hidden = new bool[s.Slides + 1];
                for (int i = 1; i <= s.Slides; i++)
                {
                    try { s.Hidden[i] = (int)pres.Slides[i].SlideShowTransition.Hidden != 0; } catch { }
                }

                dynamic st = pres.SlideShowSettings;
                st.ShowType = PpShowTypeWindow;
                // Never let a full-screen (Speaker) show take over the operator's screen.
                if ((int)st.ShowType != PpShowTypeWindow)
                    throw new BridgeException("open", "PowerPoint did not accept the windowed slide show mode. Showing still slides.");
                st.ShowPresenterView = 0;
                try { st.ShowScrollbar = 0; } catch { } // the scroll bar is a child window (NUIScrollbar), not a window style
                st.LoopUntilStopped = 0;
                st.AdvanceMode = PpAdvanceUseSlideTimings; // After Previous and auto-advance exactly like PowerPoint
                try { st.ShowWithAnimation = -1; } catch { }
                // With no document and no show open (Home screen, or after the last session closed) PowerPoint keeps one
                // blank frame and Run() turns that same frame into the show: no new window appears.
                // The process we thought we own may have been a short-lived one that handed over to a running PowerPoint.
                if (ownsApp && !IsOurPowerPoint()) { Io.Log("PowerPoint " + ownedPid + " is gone: not ours"); ownsApp = false; ownedPid = 0; }
                var frames = Native.FrameWindows(PowerPointPids());
                bool blank = IsBlank();
                if (blank && !ownsApp)
                {
                    foreach (var f in frames)
                    {
                        saved[f] = Capture(f);
                        // Run() restores a minimized window and activates it, and the operator window would lose the keyboard for
                        // good: restore it here without activation. First flags 0 while it stays minimized, so that it does not
                        // come back maximized (that activates too).
                        if (!Native.IsIconic(f)) continue;
                        var p = saved[f].Place;
                        p.flags = 0;
                        p.showCmd = Native.SW_SHOWMINNOACTIVE;
                        Native.SetWindowPlacement(f, ref p);
                        Native.ShowWindow(f, Native.SW_SHOWNOACTIVATE);
                    }
                }
                s.Win = Alerts<object>(() => (object)st.Run());
                IntPtr hwnd = FindShowWindow(frames, blank);
                // The operator opened a file between IsBlank and here: either window can be theirs. The next try is not blank.
                if (blank && !NoDocument()) throw new BridgeException("open", "A file was opened in PowerPoint at the same moment.");
                s.Hwnd = hwnd;
                if (!ownsApp)
                {
                    s.Saved = Capture(hwnd);
                    if (blank) saved.TryGetValue(hwnd, out home);
                }
                s.Win.View.PointerType = PpPointerAlwaysHidden;
                // The show opens maximized when the operator's editor is: a maximized window cannot be sized.
                if (Native.IsZoomed(s.Hwnd)) Native.ShowWindow(s.Hwnd, Native.SW_RESTORE);

                // Window size = Canvas, converted from pixels to points with the screen DPI.
                // A show that cannot be sized is useless as a Canvas capture: fail the open.
                try
                {
                    s.Win.Left = (float)(xPx * 72.0 / dpi);
                    s.Win.Top = (float)(yPx * 72.0 / dpi);
                    s.Win.Width = (float)(wPx * 72.0 / dpi);
                    s.Win.Height = (float)(hPx * 72.0 / dpi);
                }
                catch (Exception e)
                {
                    if (IsDead(e)) throw;
                    throw new BridgeException("open", "The slide show window could not be sized to the Canvas: " + Clean(e));
                }

                StripFrame(s.Hwnd, xPx, yPx, wPx, hPx);
                ToolWindow(s.Hwnd, behind);
                int mirrorX = (int)Math.Round(Io.Num(a, "mirrorX", -wPx - 200));
                int mirrorY = (int)Math.Round(Io.Num(a, "mirrorY", 0));
                s.MirrorHwnd = mirrors.Create(s.Hwnd, s.W, s.H, mirrorX, mirrorY);
                Watch(s.Hwnd, true);
                if (prevFg != IntPtr.Zero) Native.SetForegroundWindow(prevFg); // focus back to the operator window
            }
            catch
            {
                if (s.MirrorHwnd != IntPtr.Zero) { mirrors.Destroy(s.MirrorHwnd); s.MirrorHwnd = IntPtr.Zero; }
                if (s.Hwnd != IntPtr.Zero) Watch(s.Hwnd, false);
                try { s.Win?.View.Exit(); } catch { }
                try { Alerts<object>(() => { pres.Close(); return null; }); } catch { }
                RestoreFrame(s);
                // Failed before the show window was known: the blank window is still the operator's, unless a file is in it now.
                if (s.Hwnd == IntPtr.Zero && sessions.Count == 0 && NoDocument()) foreach (var f in saved) RestoreFrame(f.Key, f.Value);
                Release(s.Win); Release(pres);
                throw;
            }
            sessions[deckId] = s;

            string audioMode = "none";
            string pipe = null;
            try
            {
                uint pid; Native.GetWindowThreadProcessId(s.Hwnd, out pid);
                ReportApp(pid);
                if (soundSet) Guarded(() => Audio.ApplySessionVolume(pptPid, wantVolume, wantMute));
                if (!ownsApp)
                {
                    // The operator's PowerPoint: its sound (and their own presentation) is not ours to capture. Its level follows setVolume only while our deck is on air.
                    audioMode = "device";
                }
                else
                {
                    if (audio == null) audio = new Audio(pid, "pptshare-audio-" + Process.GetCurrentProcess().Id);
                    audio.EnsureStarted();
                    audioMode = audio.Active ? "pipe" : "fallback";
                    if (audio.Active) pipe = audio.PipePath;
                    else Io.Log("audio capture unavailable: " + audio.Failure);
                }
            }
            catch (Exception e) { audioMode = ownsApp ? "fallback" : "device"; Io.Log("audio: " + Clean(e)); }

            s.Last = ""; // the poll reports the first position as an event
            var res = new Dictionary<string, object>
            {
                { "windowId", ((long)s.Hwnd).ToString() },
                { "slides", s.Slides },
                { "audio", audioMode }
            };
            if (s.MirrorHwnd != IntPtr.Zero) res["captureId"] = ((long)s.MirrorHwnd).ToString();
            else Io.Event("mirrorFailed", new Dictionary<string, object> { { "deckId", deckId } });
            if (pipe != null) res["audioPipe"] = pipe;
            return res;
        }

        /// <summary>Tool window: no taskbar button, no Alt+Tab, never takes focus. Optionally at the back.</summary>
        /// <summary>
        /// A window-mode show has a title bar, a border and a scroll bar; the capture must see only the slide.
        /// Strips them and sets the client area to exactly the Canvas (pixels).
        /// </summary>
        static void StripFrame(IntPtr h, double xPx, double yPx, double wPx, double hPx)
        {
            int st = Native.GetWindowLong(h, Native.GWL_STYLE);
            Native.SetWindowLong(h, Native.GWL_STYLE, st & ~Native.WS_FRAME_BITS);
            int ex = Native.GetWindowLong(h, Native.GWL_EXSTYLE);
            Native.SetWindowLong(h, Native.GWL_EXSTYLE, ex & ~(Native.WS_EX_WINDOWEDGE | Native.WS_EX_CLIENTEDGE));
            Native.SetWindowPos(h, IntPtr.Zero, (int)Math.Round(xPx), (int)Math.Round(yPx), (int)Math.Round(wPx), (int)Math.Round(hPx),
                Native.SWP_NOZORDER | Native.SWP_NOACTIVATE | Native.SWP_FRAMECHANGED);
            // Windows 11 draws a 1 px accent border around a top-level window, and window capture includes it.
            int none = Native.DWMWA_COLOR_NONE;
            Native.DwmSetWindowAttribute(h, Native.DWMWA_BORDER_COLOR, ref none, 4); // fails harmlessly before Windows 11
            int square = Native.DWMWCP_DONOTROUND; // Windows 11 rounds window corners; the capture would show them dark
            Native.DwmSetWindowAttribute(h, Native.DWMWA_WINDOW_CORNER_PREFERENCE, ref square, 4);
            // PowerPoint lays its inner MDI client out with the frame size it had before the strip (16 px short
            // on the right, 39 px at the bottom, slide off-centre). A second size change makes it re-measure.
            int w = (int)Math.Round(wPx), hh = (int)Math.Round(hPx);
            Native.SetWindowPos(h, IntPtr.Zero, (int)Math.Round(xPx), (int)Math.Round(yPx), w + 1, hh + 1, Native.SWP_NOZORDER | Native.SWP_NOACTIVATE);
            Native.SetWindowPos(h, IntPtr.Zero, (int)Math.Round(xPx), (int)Math.Round(yPx), w, hh, Native.SWP_NOZORDER | Native.SWP_NOACTIVATE);
        }

        static void ToolWindow(IntPtr h, bool behind)
        {
            int ex = Native.GetWindowLong(h, Native.GWL_EXSTYLE);
            Native.SetWindowLong(h, Native.GWL_EXSTYLE, (ex | Native.WS_EX_TOOLWINDOW | Native.WS_EX_NOACTIVATE) & ~Native.WS_EX_APPWINDOW);
            Native.SetWindowPos(h, IntPtr.Zero, 0, 0, 0, 0,
                Native.SWP_NOSIZE | Native.SWP_NOMOVE | Native.SWP_NOZORDER | Native.SWP_NOACTIVATE | Native.SWP_FRAMECHANGED);
            if (behind)
                Native.SetWindowPos(h, Native.HWND_BOTTOM, 0, 0, 0, 0, Native.SWP_NOSIZE | Native.SWP_NOMOVE | Native.SWP_NOACTIVATE);
        }

        /// <summary>Position of the show: 0-based slide index, click index and click count.</summary>
        static void ReadPos(Session s, out int index, out int step, out int clicks)
        {
            dynamic v = s.Win.View;
            if ((int)v.State == PpShowDone) throw new BridgeException("ended", "The slide show has ended.");
            index = (int)v.CurrentShowPosition - 1;
            step = (int)v.GetClickIndex();
            clicks = (int)v.GetClickCount();
        }

        static string Key(int i, int st, int c) { return i + ":" + st + ":" + c; }

        Dictionary<string, object> Move(Session s, string how, int target)
        {
            int i0, st0, c0;
            ReadPos(s, out i0, out st0, out c0);
            string before = Key(i0, st0, c0);
            dynamic v = s.Win.View;
            if (how == "next")
            {
                // The last click of the last shown slide would end the show: stay.
                if (st0 >= c0 && !AnyShownAfter(s, i0 + 1)) return Emit(s);
                v.Next();
            }
            else if (how == "prev") v.Previous();
            else
            {
                if (target < 0 || target >= s.Slides) throw new BridgeException("range", "That slide does not exist in this deck.");
                v.GotoSlide(target + 1);
            }
            // Let the click or transition settle, then report what PowerPoint says. Next and Prev nearly always
            // move; one that stays (it only ended a running animation) is believed after a longer wait.
            for (int waited = 0; waited < (how == "goto" ? 150 : 500); waited += 30)
            {
                Thread.Sleep(30);
                int i, st, c;
                ReadPos(s, out i, out st, out c);
                if (Key(i, st, c) != before) break;
            }
            return Emit(s);
        }

        static bool AnyShownAfter(Session s, int zeroBasedFrom)
        {
            for (int i = zeroBasedFrom + 1; i <= s.Slides; i++) if (!s.Hidden[i]) return true;
            return false;
        }

        /// <summary>Reports the position when it changed, and returns it.</summary>
        Dictionary<string, object> Emit(Session s)
        {
            int i, st, c;
            ReadPos(s, out i, out st, out c);
            string k = Key(i, st, c);
            if (k != s.Last)
            {
                s.Last = k;
                Io.Event("position", new Dictionary<string, object>
                {
                    { "deckId", s.DeckId }, { "index", i }, { "step", st }, { "clicks", c }
                });
            }
            return new Dictionary<string, object> { { "index", i }, { "step", st } };
        }

        void CloseSession(string deckId, bool quiet)
        {
            Session s;
            if (!sessions.TryGetValue(deckId, out s)) return;
            sessions.Remove(deckId);
            Io.Log("teardown: CloseSession " + deckId + " mirror=" + s.MirrorHwnd);
            if (s.MirrorHwnd != IntPtr.Zero) { mirrors.Destroy(s.MirrorHwnd); s.MirrorHwnd = IntPtr.Zero; }
            if (s.Hwnd != IntPtr.Zero) Watch(s.Hwnd, false);
            try { Alerts<object>(() => { s.Win.View.Exit(); return null; }); } catch (Exception e) { if (!quiet) Io.Log("exit: " + Clean(e)); }
            try { Alerts<object>(() => { s.Pres.Close(); return null; }); } catch (Exception e) { if (!quiet) Io.Log("close: " + Clean(e)); }
            RestoreFrame(s);
            Release(s.Win); Release(s.Pres);
            Io.Log("teardown: CloseSession done " + deckId);
        }

        /// <summary>No window, show or Protected View window in PowerPoint (unknown counts as not blank).</summary>
        bool IsBlank()
        {
            try { return NoDocument() && (int)app.SlideShowWindows.Count == 0; }
            catch { return false; }
        }

        /// <summary>No file is open in a window of its own (shows do not count).</summary>
        bool NoDocument()
        {
            try { return (int)app.Windows.Count == 0 && (int)app.ProtectedViewWindows.Count == 0; }
            catch { return false; }
        }

        static FrameState Capture(IntPtr h)
        {
            var f = new FrameState
            {
                Style = Native.GetWindowLong(h, Native.GWL_STYLE),
                ExStyle = Native.GetWindowLong(h, Native.GWL_EXSTYLE),
                Above = Native.GetWindow(h, Native.GW_HWNDPREV)
            };
            // The windows directly above are PowerPoint's own hidden ones (IME), which move along with it.
            while (f.Above != IntPtr.Zero && !Native.IsWindowVisible(f.Above)) f.Above = Native.GetWindow(f.Above, Native.GW_HWNDPREV);
            f.Place.length = Marshal.SizeOf(typeof(Native.WINDOWPLACEMENT));
            f.HasPlace = Native.GetWindowPlacement(h, ref f.Place);
            int corner;
            if (Native.DwmGetWindowAttribute(h, Native.DWMWA_WINDOW_CORNER_PREFERENCE, out corner, 4) == 0) f.Corner = corner;
            return f;
        }

        /// <summary>
        /// When the last show in a PowerPoint that is not ours ends and no file is open, its window stays as the
        /// operator's blank Home window: give it back the way their Home window was (see home), else the way PowerPoint
        /// made it. Style, extended style, placement, corners, and its place in the Z order. The border colour cannot be read, so it goes back to the system default (the only
        /// value PowerPoint itself uses). The keyboard focus is never taken.
        /// </summary>
        void RestoreFrame(Session s)
        {
            var f = s.Saved;
            s.Saved = null;
            // The caller took s out of sessions already (or never put it in). The Home state belongs to the last window
            // only, and is dropped with it even when that window is gone, so that it never lands on a later one.
            bool last = sessions.Count == 0;
            var h = home;
            if (last) home = null;
            if (f == null || !Native.IsWindow(s.Hwnd)) return;
            RestoreFrame(s.Hwnd, last ? (h ?? f) : f);
        }

        static void RestoreFrame(IntPtr h, FrameState f)
        {
            try
            {
                // A handle can be reused by another program once the window is gone.
                uint pid;
                Native.GetWindowThreadProcessId(h, out pid);
                if (!Native.IsWindow(h) || !PowerPointPids().Contains(pid)) return;
                IntPtr fg = Native.GetForegroundWindow();
                // Maximized and minimized are set by SetWindowPlacement: with the bits already there it does not move the window.
                Native.SetWindowLong(h, Native.GWL_STYLE, f.Style & ~(Native.WS_MAXIMIZE | Native.WS_MINIMIZE));
                Native.SetWindowLong(h, Native.GWL_EXSTYLE, f.ExStyle);
                int border = Native.DWMWA_COLOR_DEFAULT;
                Native.DwmSetWindowAttribute(h, Native.DWMWA_BORDER_COLOR, ref border, 4);
                if (f.Corner >= 0) { int corner = f.Corner; Native.DwmSetWindowAttribute(h, Native.DWMWA_WINDOW_CORNER_PREFERENCE, ref corner, 4); }
                if (f.HasPlace)
                {
                    var p = f.Place;
                    // Normal (the common case) and minimized come back without activation; maximized needs SW_MAXIMIZE.
                    p.showCmd = p.showCmd == Native.SW_SHOWMAXIMIZED ? Native.SW_SHOWMAXIMIZED : p.showCmd == Native.SW_SHOWMINIMIZED ? Native.SW_SHOWMINNOACTIVE : Native.SW_SHOWNA;
                    Native.SetWindowPlacement(h, ref p);
                }
                if ((f.Style & Native.WS_VISIBLE) != 0 && !Native.IsWindowVisible(h)) Native.ShowWindow(h, Native.SW_SHOWNA);
                const uint keep = Native.SWP_NOSIZE | Native.SWP_NOMOVE | Native.SWP_NOACTIVATE | Native.SWP_NOOWNERZORDER; // see Move
                Native.SetWindowPos(h, IntPtr.Zero, 0, 0, 0, 0, keep | Native.SWP_NOZORDER | Native.SWP_FRAMECHANGED);
                // A window placed below a topmost one becomes topmost itself, and one placed below a normal one is not:
                // so Above is used only while it exists and sits in the same band, else the window goes to the top of its band.
                bool top = (f.ExStyle & Native.WS_EX_TOPMOST) != 0;
                if (!top) Native.SetWindowPos(h, Native.HWND_NOTOPMOST, 0, 0, 0, 0, keep);
                bool sameBand = f.Above != IntPtr.Zero && Native.IsWindow(f.Above)
                    && ((Native.GetWindowLong(f.Above, Native.GWL_EXSTYLE) & Native.WS_EX_TOPMOST) != 0) == top;
                Native.SetWindowPos(h, sameBand ? f.Above : top ? Native.HWND_TOPMOST : Native.HWND_TOP, 0, 0, 0, 0, keep);
                if (fg != IntPtr.Zero && Native.GetForegroundWindow() != fg) Native.SetForegroundWindow(fg);
            }
            catch (Exception e) { Io.Log("restore window: " + Clean(e)); }
        }

        Dictionary<string, object> Edit(Dictionary<string, object> a)
        {
            string file = Io.Str(a, "file", "");
            if (file == "") throw new BridgeException("args", "edit needs file.");
            file = Path.GetFullPath(file);
            if (!File.Exists(file)) throw new BridgeException("notfound", "The working copy was not found. Import the deck again.");
            EnsureApp();
            Unblock(file);
            // A normal editable window; the slide show uses source.<ext> read-only, so they do not clash.
            dynamic p = OpenSecured((object)app, SecurityByUI, () => (object)app.Presentations.Open(file, 0, 0, -1));
            edits.Add(p); // the operator's file: we never close it
            try { p.Windows.Item(1).Activate(); } catch { }
            return null;
        }

        /// <summary>
        /// Level (0..1) and mute of PowerPoint's audio session while a deck is on air, in an operator's PowerPoint too:
        /// the values found first are saved and put back by restoreVolume, on shutdown, or by --restore-audio.
        /// </summary>
        Dictionary<string, object> SetVolume(Dictionary<string, object> a)
        {
            wantVolume = (float)Math.Max(0, Math.Min(1, Io.Num(a, "volume", 1)));
            wantMute = Io.Bool(a, "muted", false);
            soundSet = true;
            bool ok = Audio.ApplySessionVolume(pptPid, wantVolume, wantMute);
            return new Dictionary<string, object> { { "applied", ok ? "session" : "none" } };
        }

        /// <summary>No deck on air: PowerPoint's sessions go back to the level and mute they had before setVolume.</summary>
        Dictionary<string, object> RestoreVolume()
        {
            soundSet = false;
            Audio.RestoreSessions(pptPid);
            return null;
        }

        // ---- polling and failure handling ----

        void Poll()
        {
            if (sessions.Count == 0) return;
            Busy("poll");
            try
            {
                foreach (var s in new List<Session>(sessions.Values))
                {
                    if (s.MirrorHwnd != IntPtr.Zero && !Native.IsWindow(s.MirrorHwnd))
                    {
                        s.MirrorHwnd = IntPtr.Zero;
                        Io.Event("mirrorClosed", new Dictionary<string, object> { { "deckId", s.DeckId } });
                    }
                    try { Emit(s); s.Fails = 0; }
                    catch (Exception e)
                    {
                        if (IsDead(e)) { AppDied(); return; }
                        if (IsTransient(e)) continue;
                        if (e is BridgeException || ++s.Fails >= 3)
                        {
                            sessions.Remove(s.DeckId);
                            if (s.MirrorHwnd != IntPtr.Zero) { mirrors.Destroy(s.MirrorHwnd); s.MirrorHwnd = IntPtr.Zero; }
                            if (s.Hwnd != IntPtr.Zero) Watch(s.Hwnd, false);
                            Io.Event("error", new Dictionary<string, object>
                            {
                                { "deckId", s.DeckId },
                                { "message", "The slide show closed unexpectedly. Take the deck again." }
                            });
                            try { s.Pres.Close(); } catch { }
                            RestoreFrame(s);
                            Release(s.Win); Release(s.Pres);
                        }
                    }
                }
            }
            finally { Idle(); }
        }

        static bool IsTransient(Exception e)
        {
            var c = e as COMException;
            if (c == null) return false;
            uint hr = (uint)c.ErrorCode;
            return hr == 0x80010001 || hr == 0x8001010A || hr == 0x800AC472;
        }

        static bool IsDead(Exception e)
        {
            if (e is InvalidComObjectException) return true;
            var c = e as COMException;
            if (c == null) return false;
            uint hr = (uint)c.ErrorCode;
            // RPC_E_DISCONNECTED, RPC_E_SERVER_DIED(_DNE), RPC_S_SERVER_UNAVAILABLE, RPC_S_CALL_FAILED(_DNE)
            return hr == 0x80010108 || hr == 0x80010007 || hr == 0x80010012 || hr == 0x800706BA || hr == 0x800706BE || hr == 0x800706BF;
        }

        /// <summary>PowerPoint went away (crashed or was killed). Nothing to clean up in it; report and leave.</summary>
        void AppDied()
        {
            Io.Event("exited", null);
            try { audio?.Dispose(); } catch { }
            Environment.Exit(2);
        }

        void Shutdown()
        {
            Io.Log("teardown: Bridge.Shutdown start");
            // Give the sound settings back first: closing the shows ends the audio sessions.
            soundSet = false;
            Guarded(() => Audio.RestoreSessions(pptPid));
            foreach (var id in new List<string>(sessions.Keys))
            {
                try { CloseSession(id, true); }
                catch (Exception e) { if (IsDead(e)) break; }
            }
            try { mirrors.Dispose(); } catch { }
            try { audio?.Dispose(); } catch { }
            if (app == null) { Io.Log("teardown: Bridge.Shutdown done (no app)"); return; }
            try
            {
                // Quit only the PowerPoint process that was started for this bridge, and only when nothing is open in it
                // (the operator's own files, and the edit windows, keep it alive). Never a presentation we did not open.
                // A file in Protected View is not in Presentations: IsBlank sees it.
                if (ownsApp && IsOurPowerPoint() && (int)app.Presentations.Count == 0 && IsBlank())
                {
                    Io.Log("teardown: calling app.Quit()");
                    app.Quit();
                }
            }
            catch (Exception e) { Io.Log("shutdown: " + Clean(e)); }
            Io.Log("teardown: Bridge.Shutdown done");
        }

        bool IsOurPowerPoint()
        {
            try
            {
                var p = Process.GetProcessById((int)ownedPid);
                return !p.HasExited && string.Equals(p.ProcessName, "POWERPNT", StringComparison.OrdinalIgnoreCase);
            }
            catch { return false; }
        }

        static void Guarded(Action a)
        {
            try { a(); } catch (Exception e) { Io.Log("audio: " + Clean(e)); }
        }

        static void Release(object o)
        {
            try { if (o != null && Marshal.IsComObject(o)) Marshal.FinalReleaseComObject(o); } catch { }
        }

        static string Clean(Exception e)
        {
            return (e.Message ?? e.GetType().Name).Replace('\r', ' ').Replace('\n', ' ');
        }
    }
}
