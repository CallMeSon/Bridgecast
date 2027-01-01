using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Web.WebView2.Core;
using PptBridge;

namespace WebBridge
{
    /// <summary>
    /// Protocol (one JSON object per line, UTF-8, stderr diagnostics):
    ///   request {"id":N,"cmd":"open|openLogin|closeLogin|navigate|reload|back|forward|setZoom|resize|input|setMuted|signOut|close|ping", ...}
    ///   reply   {"id":N,"ok":true,...} | {"id":N,"ok":false,"code":"...","message":"..."}
    ///   event   {"event":"nav"|"status"|"crashed"|"app"|"loginFocus"|"loginFinished"|"loginName"|"loginClosed"|"exited", ...}
    /// Threads: the reader thread answers `ping` by itself (a busy UI thread reads as a hang),
    /// every other command runs in order on the UI thread that hosts the WebView2 windows, except
    /// `snapshot`, which runs beside them.
    /// Stdin closing is the shutdown signal.
    /// </summary>
    class Bridge
    {
        internal class Req { public int Id; public string Cmd; public Dictionary<string, object> Args; }

        static readonly Stopwatch Clock = Stopwatch.StartNew();
        readonly string userData;
        readonly Dictionary<string, PageWindow> pages = new Dictionary<string, PageWindow>();
        readonly Dictionary<string, string> pageProfile = new Dictionary<string, string>();
        readonly Dictionary<string, CoreWebView2Environment> envs = new Dictionary<string, CoreWebView2Environment>();
        /// <summary>Process loopback capture per WebView2 browser process (one per profile folder).</summary>
        readonly Dictionary<uint, Audio> audio = new Dictionary<uint, Audio>();
        /// <summary>At most one interactive login window at a time.</summary>
        LoginWindow loginWindow;
        readonly Queue<Req> queue = new Queue<Req>();
        bool draining;
        /// <summary>busyState: (startMs &lt;&lt; 1) | isLong; 0 when idle. The reader thread reads it for ping.</summary>
        long busyState;
        /// <summary>The command that runs, for the log line of a hang; null when idle.</summary>
        volatile string running;
        bool hangLogged;
        /// <summary>
        /// A cold WebView2 can need more than the shared 20 s for `open`. The app waits 60 s for it, so
        /// a stuck one is still found (50 s, then 3 s for a ping) before the app gives up on the page.
        /// </summary>
        const long OpenExtraMs = 30000;

        /// <summary>Browser processes of the pages and the login window: a pop-up is a window of one of them.</summary>
        readonly HashSet<uint> browsers = new HashSet<uint>();
        readonly System.Windows.Forms.Timer focusTimer = new System.Windows.Forms.Timer { Interval = 100 };
        static readonly uint Self = (uint)Process.GetCurrentProcess().Id;
        bool? focused;

        internal Bridge(string userData)
        {
            this.userData = userData;
            focusTimer.Tick += (_, __) => ReportFocus();
            focusTimer.Start();
        }

        /// <summary>
        /// The app's background clicker pauses while the operator types in any window of this helper. Asked for
        /// again and again, as Windows has no event for the focus that leaves a closed window for nothing.
        /// </summary>
        void ReportFocus()
        {
            uint pid;
            var front = Native.GetForegroundWindow();
            Native.GetWindowThreadProcessId(front, out pid);
            // A hidden login window, still reading the name, has nobody typing in it.
            bool now = Native.IsWindowVisible(front) && (pid == Self || browsers.Contains(pid));
            if (now == focused) return;
            focused = now;
            Io.Event("loginFocus", new Dictionary<string, object> { { "focused", now } });
        }

        // ---- reader thread ----

        internal void StartReader(SynchronizationContext ctx)
        {
            var reader = new Thread(() =>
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
                        var req = new Req { Id = id, Cmd = cmd, Args = m };
                        ctx.Post(_ => Enqueue(req), null);
                    }
                }
                catch (Exception e) { Io.Log("stdin: " + e.Message); }
                ctx.Post(_ => System.Windows.Forms.Application.ExitThread(), null);
            }) { IsBackground = true, Name = "stdin" };
            reader.Start();
        }

        void Ping(int id)
        {
            long st = Interlocked.Read(ref busyState);
            long since = st >> 1;
            bool longCmd = (st & 1) != 0;
            if (!PingPolicy.ShouldAnswer(Clock.ElapsedMilliseconds, since, longCmd, WindowsAlive()))
            {
                LogHang();
                return;
            }
            Io.Reply(id, new Dictionary<string, object> { { "busy", since != 0 } });
        }

        /// <summary>
        /// The app replaces a helper that does not answer, and cannot know why: its own wait for the command may be
        /// over. One line in the app's web.log, with the name of the command only, never an address.
        /// </summary>
        void LogHang()
        {
            if (hangLogged) return;
            hangLogged = true;
            try
            {
                File.AppendAllText(
                    Path.Combine(Path.GetDirectoryName(userData), "web.log"),
                    DateTime.UtcNow.ToString("o") + " web helper does not answer; running: " + (running ?? "nothing") + "\n");
            }
            catch (Exception e) { Io.Log("web.log: " + e.Message); }
        }

        /// <summary>Liveness without the UI thread: no page window is hung (SendMessageTimeout, no WebView2 call).</summary>
        bool WindowsAlive()
        {
            // A page can be added on the UI thread while this reader thread iterates: an
            // exception here must not leave the ping unanswered (the app would call it hung).
            try
            {
                foreach (var p in Snapshot()) if (!p.IsAlive()) return false;
            }
            catch (Exception e) { Io.Log("ping: " + e.Message); }
            return true;
        }

        List<PageWindow> Snapshot()
        {
            lock (pages) return new List<PageWindow>(pages.Values);
        }

        // ---- UI thread: one command at a time, in order ----

        void Enqueue(Req r)
        {
            lock (queue) queue.Enqueue(r);
            Drain();
        }

        void Drain()
        {
            if (draining) return;
            draining = true;
            Run();
        }

        async void Run()
        {
            try
            {
                while (true)
                {
                    Req r;
                    lock (queue)
                    {
                        if (queue.Count == 0) { draining = false; return; }
                        r = queue.Dequeue();
                    }
                    // A snapshot can take seconds. It runs beside the queue: the commands after it do not
                    // wait for it, and `ping` does not take it for a hang.
                    if (r.Cmd == "snapshot") { var _ = Answer(r); }
                    else await Execute(r);
                }
            }
            catch (Exception e)
            {
                Io.Log("run: " + e);
                draining = false;
            }
        }

        async Task Execute(Req r)
        {
            // setLevel waits for the browser to take a script: seconds on a cold start, not a hang.
            bool isLong = r.Cmd == "open" || r.Cmd == "openLogin" || r.Cmd == "signOut" || r.Cmd == "setLevel";
            bool needsCold = r.Cmd == "open" || r.Cmd == "openLogin" || r.Cmd == "signOut";
            long start = Clock.ElapsedMilliseconds + 1 + (needsCold ? OpenExtraMs : 0);
            running = r.Cmd + " since " + DateTime.UtcNow.ToString("o");
            Interlocked.Exchange(ref busyState, (start << 1) | (isLong ? 1L : 0L));
            try { await Answer(r); }
            finally
            {
                Interlocked.Exchange(ref busyState, 0);
                running = null;
            }
        }

        /// <summary>Runs the command and sends its reply; a failure is a reply too.</summary>
        async Task Answer(Req r)
        {
            try
            {
                Io.Reply(r.Id, await Dispatch(r));
            }
            catch (BridgeException e) { Io.Fail(r.Id, e.Code, e.Message); }
            catch (Exception e)
            {
                Io.Log(r.Cmd + ": " + e.Message);
                Io.Fail(r.Id, "error", Clean(e));
            }
        }

        async Task<Dictionary<string, object>> Dispatch(Req r)
        {
            var a = r.Args;
            switch (r.Cmd)
            {
                case "ping": return null;
                case "open": return await Open(a);
                case "openLogin": return await OpenLogin(a);
                case "closeLogin":
                    if (loginWindow != null && !loginWindow.IsDisposed && !loginWindow.Finished
                        && loginWindow.Profile == Io.Str(a, "profile", "default"))
                        loginWindow.CloseWindow(emitClosed: true);
                    return null;
                case "navigate":
                    Need(a).NavigateTo(Io.Str(a, "url", ""));
                    return null;
                case "reload": Need(a).Reload(); return null;
                case "stop": Need(a).StopLoad(); return null;
                case "setLive": Need(a).SetLive(Io.Bool(a, "live", false)); return null;
                case "back": Need(a).Back(); return null;
                case "forward": Need(a).Forward(); return null;
                case "setZoom": Need(a).SetZoom(Io.Num(a, "zoom", 1)); return null;
                case "resize": Need(a).SetSize((int)Io.Num(a, "width", 0), (int)Io.Num(a, "height", 0)); return null;
                case "input":
                    Need(a).Input(Io.Obj(a, "ev") ?? throw new BridgeException("args", "input needs ev."));
                    return null;
                case "setMuted": Need(a).SetMuted(Io.Bool(a, "muted", false)); return null;
                case "setLevel": await Need(a).SetLevel(Io.Num(a, "level", -1)); return null;
                case "snapshot":
                    return new Dictionary<string, object> { { "png", await Need(a).SnapshotPng() } };
                case "signOut": await SignOut(Io.Str(a, "profile", "default")); return null;
                case "close": CloseSession(Io.Str(a, "deckId", "")); return null;
                default: throw new BridgeException("unknown", "Unknown command " + r.Cmd);
            }
        }

        PageWindow Need(Dictionary<string, object> a)
        {
            string id = Io.Str(a, "deckId", "");
            PageWindow p;
            if (!pages.TryGetValue(id, out p)) throw new BridgeException("nosession", "The web page is not open. Reload the deck, then try again.");
            return p;
        }

        // ---- commands ----

        async Task<Dictionary<string, object>> Open(Dictionary<string, object> a)
        {
            string deckId = Io.Str(a, "deckId", "");
            string url = Io.Str(a, "url", "");
            string profile = Io.Str(a, "profile", "default");
            if (deckId == "" || url == "") throw new BridgeException("args", "open needs deckId and url.");
            if (!PageWindow.NavigationAllowed(url)) throw new BridgeException("url", "This address cannot be opened.");
            double w = Io.Num(a, "width", 1920), h = Io.Num(a, "height", 1080);
            double x = Io.Num(a, "x", 0), y = Io.Num(a, "y", 0);
            double zoom = Io.Num(a, "zoom", 1);
            bool live = Io.Bool(a, "live", false);
            if (w < 1 || h < 1) throw new BridgeException("args", "open needs a size.");

            if (pages.ContainsKey(deckId)) CloseSession(deckId);
            var env = await Environment(profile);
            bool muted = Io.Bool(a, "muted", false);
            double? level = a.ContainsKey("level") ? Io.Num(a, "level", -1) : (double?)null;
            var page = await PageWindow.OpenAsync(
                deckId, url, (int)x, (int)y, (int)w, (int)h, zoom, live, muted, level, env);
            pages[deckId] = page;
            pageProfile[deckId] = profile;

            uint pid = page.BrowserPid;
            if (pid != 0) browsers.Add(pid);
            var res = new Dictionary<string, object>
            {
                { "windowId", page.WindowId },
                { "browserPid", (long)pid }
            };
            string pipe = StartAudio(pid);
            if (pipe != null) res["audioPipe"] = pipe;
            Io.Event("app", new Dictionary<string, object> { { "pid", (long)pid }, { "profile", profile } });
            return res;
        }

        /// <summary>One WebView2 environment (one browser process) per profile folder.</summary>
        async Task<CoreWebView2Environment> Environment(string profile)
        {
            string folder = Profiles.Folder(userData, profile);
            CoreWebView2Environment env;
            if (envs.TryGetValue(folder, out env)) return env;
            Directory.CreateDirectory(folder);
            var options = new CoreWebView2EnvironmentOptions(
                "--autoplay-policy=no-user-gesture-required " +
                // A page may ask for full screen without the keyboard focus: its window never has it.
                "--disable-features=CalculateNativeWinOcclusion,SuppressFullscreenFromUnfocusedView " +
                "--disable-background-timer-throttling " +
                "--disable-renderer-backgrounding " +
                "--disable-backgrounding-occluded-windows");
            env = await CoreWebView2Environment.CreateAsync(null, folder, options);
            env.BrowserProcessExited += (_, e) => browsers.Remove(e.BrowserProcessId); // Windows gives the number to another program
            envs[folder] = env;
            return env;
        }

        /// <summary>Starts (once) the process loopback capture of a WebView2 browser process; returns its pipe.</summary>
        string StartAudio(uint pid)
        {
            if (pid == 0) return null;
            Audio cap;
            if (!audio.TryGetValue(pid, out cap))
            {
                cap = new Audio(pid, "web-audio-" + Process.GetCurrentProcess().Id + "-" + pid);
                audio[pid] = cap;
            }
            try
            {
                cap.EnsureStarted();
                if (cap.Active) return cap.PipePath;
                Io.Log("audio capture unavailable: " + cap.Failure);
            }
            catch (Exception e) { Io.Log("audio: " + e.Message); }
            return null;
        }

        async Task<Dictionary<string, object>> OpenLogin(Dictionary<string, object> a)
        {
            string profile = Io.Str(a, "profile", "default");
            string name = Io.Str(a, "name", "Account");
            string url = Io.Str(a, "url", "https://accounts.google.com");
            if (string.IsNullOrEmpty(url)) url = "https://accounts.google.com";
            // No finished host: the window stays until the operator closes it.
            string finishedHost = Io.Str(a, "finishedHost");
            Profiles.Folder(userData, profile);
            if (!PageWindow.NavigationAllowed(url))
                throw new BridgeException("url", "This address cannot be opened.");

            int x = (int)Io.Num(a, "x", 100);
            int y = (int)Io.Num(a, "y", 100);
            int w = (int)Io.Num(a, "width", 960);
            int h = (int)Io.Num(a, "height", 720);

            if (loginWindow != null && !loginWindow.IsDisposed)
            {
                if (loginWindow.Profile == profile && !loginWindow.Finished)
                {
                    loginWindow.SetAccountName(name);
                    loginWindow.BringToFrontWindow();
                    return new Dictionary<string, object>
                    {
                        { "windowId", loginWindow.WindowId },
                        { "reused", true }
                    };
                }
                loginWindow.CloseWindow(emitClosed: !loginWindow.Finished);
                loginWindow = null;
            }

            var env = await Environment(profile);
            var win = await LoginWindow.OpenAsync(profile, name, url, x, y, w, h, env, finishedHost, (p, emit) =>
            {
                if (loginWindow != null && loginWindow.Profile == p) loginWindow = null;
                if (!AnyWindowUsingProfile(p))
                {
                    try { envs.Remove(Profiles.Folder(userData, p)); } catch { }
                }
                if (emit) Io.Event("loginClosed", new Dictionary<string, object> { { "profile", p } });
            },
            () => Io.Event("loginFinished", new Dictionary<string, object> { { "profile", profile } }),
            found => Io.Event("loginName", new Dictionary<string, object> { { "profile", profile }, { "name", found } }));
            loginWindow = win;
            browsers.Add(win.BrowserPid);
            return new Dictionary<string, object>
            {
                { "windowId", win.WindowId },
                { "reused", false }
            };
        }

        async Task SignOut(string profile)
        {
            string folder = Profiles.Folder(userData, profile);
            if (loginWindow != null && !loginWindow.IsDisposed && loginWindow.Profile == profile)
            {
                loginWindow.CloseWindow(emitClosed: false);
                loginWindow = null;
            }
            var openPages = new List<PageWindow>();
            foreach (var kv in new List<KeyValuePair<string, PageWindow>>(pages))
            {
                if (pageProfile.TryGetValue(kv.Key, out var p) && p == profile)
                    openPages.Add(kv.Value);
            }
            if (openPages.Count > 0)
            {
                try
                {
                    await openPages[0].ClearBrowsingData();
                }
                catch (Exception e)
                {
                    throw new BridgeException("signout", "Could not log out of this account. " + Clean(e));
                }
                foreach (var page in openPages) page.ReloadAfterSignOut();
                return;
            }
            if (!Directory.Exists(folder)) return;
            // No page of this profile is open: clear cookies, storage and cache through WebView2
            // itself so a cached environment or file lock never causes a silent failure.
            HiddenSignOutHost host = null;
            CoreWebView2Controller controller = null;
            try
            {
                var env = await Environment(profile);
                host = new HiddenSignOutHost();
                host.Show();
                controller = await env.CreateCoreWebView2ControllerAsync(host.Handle);
                await controller.CoreWebView2.Profile.ClearBrowsingDataAsync();
            }
            catch (Exception e)
            {
                throw new BridgeException("signout", "Could not log out of this account. " + Clean(e));
            }
            finally
            {
                try { controller?.Close(); } catch { }
                try { host?.Close(); } catch { }
                try { host?.Dispose(); } catch { }
                envs.Remove(folder);
            }
        }

        sealed class HiddenSignOutHost : System.Windows.Forms.Form
        {
            public HiddenSignOutHost()
            {
                FormBorderStyle = System.Windows.Forms.FormBorderStyle.None;
                ShowInTaskbar = false;
                StartPosition = System.Windows.Forms.FormStartPosition.Manual;
                Bounds = new System.Drawing.Rectangle(-10000, -10000, 1, 1);
            }

            protected override bool ShowWithoutActivation { get { return true; } }

            protected override System.Windows.Forms.CreateParams CreateParams
            {
                get
                {
                    var cp = base.CreateParams;
                    cp.ExStyle |= Native.WS_EX_NOACTIVATE | Native.WS_EX_TOOLWINDOW;
                    return cp;
                }
            }
        }

        void CloseSession(string deckId)
        {
            PageWindow p;
            if (!pages.TryGetValue(deckId, out p)) return;
            pages.Remove(deckId);
            string prof;
            pageProfile.TryGetValue(deckId, out prof);
            pageProfile.Remove(deckId);
            p.ClosePage();
            if (!string.IsNullOrEmpty(prof) && !AnyWindowUsingProfile(prof))
            {
                try { envs.Remove(Profiles.Folder(userData, prof)); } catch { }
            }
            // No page of this browser process is left: stop capturing it.
            uint pid = p.BrowserPid;
            if (pid != 0 && !AnyPageUsing(pid))
            {
                Audio cap;
                if (audio.TryGetValue(pid, out cap))
                {
                    audio.Remove(pid);
                    try { cap.Dispose(); } catch { }
                }
            }
        }

        bool AnyWindowUsingProfile(string profile)
        {
            if (loginWindow != null && !loginWindow.IsDisposed && loginWindow.Profile == profile)
                return true;
            foreach (var p in pageProfile.Values) if (p == profile) return true;
            return false;
        }

        bool AnyPageUsing(uint pid)
        {
            foreach (var p in pages.Values) if (p.BrowserPid == pid) return true;
            return false;
        }

        internal void Shutdown()
        {
            if (loginWindow != null && !loginWindow.IsDisposed)
            {
                loginWindow.CloseWindow(emitClosed: false);
                loginWindow = null;
            }
            foreach (var id in new List<string>(pages.Keys)) CloseSession(id);
            lock (pages) pages.Clear();
            foreach (var a in audio.Values) { try { a.Dispose(); } catch { } }
            audio.Clear();
        }

        internal static string Clean(Exception e)
        {
            return (e.Message ?? e.GetType().Name).Replace('\r', ' ').Replace('\n', ' ');
        }
    }
}
