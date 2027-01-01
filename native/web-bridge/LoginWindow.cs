using System;
using System.Drawing;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using PptBridge;

namespace WebBridge
{
    /// <summary>
    /// Normal resizable window for signing in to a website account in one WebView2 profile.
    /// Placed on the operator display (never on the output display). Shows the full address in an
    /// editable bar so the operator can verify where they enter credentials or visit another site.
    /// Privacy rule: never changes the user agent, and never logs or sends any address, title, cookie,
    /// password or e-mail address. No script runs on a page until the login is finished; then one
    /// read-only script on the finished host gives back the account name.
    /// </summary>
    sealed class LoginWindow : Form
    {
        private readonly string profile;
        private readonly Action<string, bool> onClosed;
        private readonly string finishedHost;
        private readonly Action onFinished;
        private readonly Action<string> onName;
        private bool finished;
        private readonly Panel toolbar;
        private readonly Button backButton;
        private readonly Button forwardButton;
        private readonly Button reloadButton;
        private readonly TextBox addressBox;
        private readonly Panel webHost;
        private CoreWebView2Controller controller;
        private CoreWebView2 core;
        private bool editing;
        private bool closed;
        private bool suppressClosedEvent;
        private bool closedNotified;

        public string Profile { get { return profile; } }
        /// <summary>The login arrived: the window is hidden and only reads the name before it closes.</summary>
        public bool Finished { get { return finished; } }
        public string WindowId { get { return ((long)Handle).ToString(); } }
        public uint BrowserPid { get { return core.BrowserProcessId; } }

        private LoginWindow(string profile, string accountName, string finishedHost,
            Action<string, bool> onClosed, Action onFinished, Action<string> onName)
        {
            this.finishedHost = finishedHost;
            this.onFinished = onFinished;
            this.onName = onName;
            this.profile = profile;
            this.onClosed = onClosed;
            SetAccountName(accountName);
            FormBorderStyle = FormBorderStyle.Sizable;
            ShowInTaskbar = true;
            MinimizeBox = true;
            MaximizeBox = true;
            StartPosition = FormStartPosition.Manual;
            MinimumSize = new Size(480, 400);

            backButton = MakeNavButton("\u2190", "Back");
            backButton.Enabled = false;
            backButton.Click += (_, __) => { if (core != null && core.CanGoBack) core.GoBack(); };

            forwardButton = MakeNavButton("\u2192", "Forward");
            forwardButton.Enabled = false;
            forwardButton.Click += (_, __) => { if (core != null && core.CanGoForward) core.GoForward(); };

            reloadButton = MakeNavButton("\u21BB", "Reload");
            reloadButton.Click += (_, __) => { if (core != null) core.Reload(); };

            addressBox = new TextBox
            {
                Dock = DockStyle.Fill,
                BorderStyle = BorderStyle.FixedSingle,
                Font = new Font("Segoe UI", 9.5f),
                Margin = new Padding(4, 2, 0, 0),
                AccessibleName = "Web address"
            };
            addressBox.Enter += (_, __) =>
            {
                editing = true;
                addressBox.SelectAll();
            };
            addressBox.Leave += (_, __) =>
            {
                editing = false;
                SyncAddress();
            };
            addressBox.KeyDown += OnAddressKeyDown;

            var layout = new TableLayoutPanel
            {
                Dock = DockStyle.Fill,
                ColumnCount = 4,
                RowCount = 1,
                Padding = new Padding(6, 6, 6, 6),
                Margin = Padding.Empty
            };
            layout.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
            layout.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
            layout.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
            layout.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100f));
            layout.RowStyles.Add(new RowStyle(SizeType.Percent, 100f));
            layout.Controls.Add(backButton, 0, 0);
            layout.Controls.Add(forwardButton, 1, 0);
            layout.Controls.Add(reloadButton, 2, 0);
            layout.Controls.Add(addressBox, 3, 0);

            toolbar = new Panel
            {
                Dock = DockStyle.Top,
                Height = 40,
                BackColor = SystemColors.Control
            };
            toolbar.Controls.Add(layout);

            webHost = new Panel
            {
                Dock = DockStyle.Fill,
                BackColor = SystemColors.Window
            };
            webHost.Resize += (_, __) => ResizeWebView();

            Controls.Add(webHost);
            Controls.Add(toolbar);
        }

        private static Button MakeNavButton(string text, string accessibleName)
        {
            return new Button
            {
                Text = text,
                AccessibleName = accessibleName,
                FlatStyle = FlatStyle.Flat,
                Size = new Size(30, 26),
                Margin = new Padding(0, 1, 4, 0),
                TabStop = true
            };
        }

        public void SetAccountName(string accountName)
        {
            string label = string.IsNullOrWhiteSpace(accountName) ? "Account" : accountName.Trim();
            Text = "Log in: " + label;
        }

        public static async Task<LoginWindow> OpenAsync(
            string profile, string accountName, string url,
            int x, int y, int width, int height,
            CoreWebView2Environment env, string finishedHost,
            Action<string, bool> onClosed, Action onFinished, Action<string> onName)
        {
            if (!PageWindow.NavigationAllowed(url))
                throw new BridgeException("url", "This address cannot be opened.");
            var w = new LoginWindow(profile, accountName, finishedHost, onClosed, onFinished, onName);
            w.Bounds = new Rectangle(x, y, Math.Max(480, width), Math.Max(400, height));
            w.Show();
            Native.SetWindowPos(
                w.Handle, IntPtr.Zero, x, y, Math.Max(480, width), Math.Max(400, height),
                Native.SWP_NOZORDER);
            w.BringToFrontWindow();
            try
            {
                w.controller = await env.CreateCoreWebView2ControllerAsync(w.webHost.Handle);
            }
            catch
            {
                w.CloseWindow(emitClosed: false);
                throw;
            }
            if (w.closed || w.IsDisposed)
            {
                try { w.controller.Close(); } catch { }
                throw new BridgeException("closed", "The login window closed while it was opening.");
            }
            w.core = w.controller.CoreWebView2;
            w.Setup();
            w.ResizeWebView();
            w.addressBox.Text = url;
            w.core.Navigate(url);
            return w;
        }

        private void Setup()
        {
            controller.IsVisible = true;
            // Off-air window: stay silent so media never leaks into the room or network sound.
            core.IsMuted = true;
            // Leave UserAgent, context menus and browser shortcuts untouched so sites see a normal
            // browser and copy/paste/autofill work as expected.
            core.Settings.AreDevToolsEnabled = false;

            // Pop-ups work just like an off-air page (window.opener stays intact for sign-in flows).
            core.NewWindowRequested += (_, e) => { e.Handled = false; };
            core.PermissionRequested += (_, e) => { e.State = CoreWebView2PermissionState.Deny; };
            core.DownloadStarting += (_, e) => { e.Cancel = true; };
            core.NavigationStarting += (_, e) =>
            {
                if (!PageWindow.NavigationAllowed(e.Uri))
                {
                    e.Cancel = true;
                    return;
                }
                if (!editing && !IsDisposed) addressBox.Text = e.Uri ?? "";
            };
            core.FrameNavigationStarting += (_, e) =>
            {
                if (!PageWindow.FrameAllowed(e.Uri)) e.Cancel = true;
            };
            core.SourceChanged += (_, __) => SyncAddress();
            core.HistoryChanged += (_, __) => SyncNavButtons();
            core.NavigationCompleted += (_, e) =>
            {
                SyncAddress();
                SyncNavButtons();
                ReportArrival(e.IsSuccess);
            };
        }

        /// <summary>The account button is the element labelled "Google Account: Name (e-mail)", in any language.</summary>
        private const string NameScript = @"(function (host) {
  if ((location.protocol !== 'https:' && host !== '127.0.0.1') || location.hostname !== host) return { name: null };
  for (const el of document.querySelectorAll('[aria-label]')) {
    const m = /^[^:\uFF1A]*[:\uFF1A]\s*(\S[\s\S]*?)\s*\([^\s()]+@[^\s()]+\)\s*$/.exec(el.getAttribute('aria-label'));
    if (m) return { name: m[1].replace(/\s+/g, ' ') };
  }
  return { name: null };
})";

        /// <summary>
        /// Login finished: the main frame arrived, without an error, at https on the finished host. The
        /// window hides, looks for the account name and closes.
        /// </summary>
        private async void ReportArrival(bool success)
        {
            Uri at;
            if (finishedHost == null || finished || !success || core == null
                || !Uri.TryCreate(core.Source, UriKind.Absolute, out at)) return;
            // A loopback finished host comes only from the app's test build, whose pages have no certificate.
            if ((at.Scheme != Uri.UriSchemeHttps && !at.IsLoopback)
                || !string.Equals(at.Host, finishedHost, StringComparison.OrdinalIgnoreCase)) return;
            finished = true;
            onFinished();
            Hide();

            string call = NameScript + "(" + new JavaScriptSerializer().Serialize(finishedHost.ToLowerInvariant()) + ")";
            string name = null;
            // The account button can arrive late, also on a further page: up to 20 seconds.
            for (var end = DateTime.UtcNow.AddSeconds(20); name == null && !closed && DateTime.UtcNow < end; await Task.Delay(500))
            {
                try { name = Io.Str(Io.Parse(await core.ExecuteScriptAsync(call)), "name"); }
                // The type only: a message could carry page content.
                catch (Exception ex) { Io.Log("account name: " + ex.GetType().Name); }
            }
            if (closed) return;
            if (name != null) onName(name);
            CloseWindow(emitClosed: false);
        }

        private void ResizeWebView()
        {
            if (controller == null || closed || IsDisposed) return;
            controller.Bounds = new Rectangle(0, 0, Math.Max(1, webHost.ClientSize.Width), Math.Max(1, webHost.ClientSize.Height));
        }

        private void SyncAddress()
        {
            if (closed || IsDisposed || core == null || editing) return;
            string current = core.Source ?? "";
            if (addressBox.Text != current) addressBox.Text = current;
        }

        private void SyncNavButtons()
        {
            if (closed || IsDisposed || core == null) return;
            try
            {
                backButton.Enabled = core.CanGoBack;
                forwardButton.Enabled = core.CanGoForward;
            }
            catch { }
        }

        private void OnAddressKeyDown(object sender, KeyEventArgs e)
        {
            if (e.KeyCode == Keys.Escape)
            {
                e.SuppressKeyPress = true;
                editing = false;
                SyncAddress();
                try { controller?.MoveFocus(CoreWebView2MoveFocusReason.Programmatic); } catch { }
                return;
            }
            if (e.KeyCode != Keys.Enter) return;
            e.SuppressKeyPress = true;
            string raw = (addressBox.Text ?? "").Trim();
            if (raw.Length == 0)
            {
                editing = false;
                SyncAddress();
                return;
            }
            string target = raw.Contains("://") ? raw : "https://" + raw;
            if (!PageWindow.NavigationAllowed(target) || core == null) return;
            editing = false;
            addressBox.Text = target;
            core.Navigate(target);
            try { controller?.MoveFocus(CoreWebView2MoveFocusReason.Programmatic); } catch { }
        }

        public void BringToFrontWindow()
        {
            if (closed || IsDisposed) return;
            if (WindowState == FormWindowState.Minimized) Native.ShowWindow(Handle, Native.SW_RESTORE);
            Show();
            BringToFront();
            Activate();
            Native.SetForegroundWindow(Handle);
        }

        public void CloseWindow(bool emitClosed)
        {
            suppressClosedEvent = !emitClosed;
            if (closed) return;
            closed = true;
            try { controller?.Close(); } catch { }
            controller = null;
            core = null;
            try { if (!IsDisposed) Close(); } catch { }
            NotifyClosed();
        }

        protected override void OnFormClosed(FormClosedEventArgs e)
        {
            closed = true;
            try { controller?.Close(); } catch { }
            controller = null;
            core = null;
            NotifyClosed();
            base.OnFormClosed(e);
        }

        private void NotifyClosed()
        {
            if (closedNotified) return;
            closedNotified = true;
            onClosed?.Invoke(profile, !suppressClosedEvent);
        }
    }
}
