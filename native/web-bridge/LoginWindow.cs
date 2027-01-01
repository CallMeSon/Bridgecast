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
    /// Privacy rule: never changes the user agent, and never logs or sends a full URL, title, cookie,
    /// password or e-mail address. It sends the host of each page, and on the finished host only it
    /// runs one read-only script that gives back the account name.
    /// </summary>
    sealed class LoginWindow : Form
    {
        private readonly string profile;
        private readonly Action<string, bool> onClosed;
        private readonly Action<bool> onFocus;
        private readonly string finishedHost;
        private readonly Action<string, bool> onPage;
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
        private bool hasFocus;
        private bool closed;
        private bool suppressClosedEvent;
        private bool closedNotified;

        public string Profile { get { return profile; } }
        public string WindowId { get { return ((long)Handle).ToString(); } }

        private LoginWindow(string profile, string accountName, Action<string, bool> onClosed, Action<bool> onFocus,
            string finishedHost, Action<string, bool> onPage, Action<string> onName)
        {
            this.finishedHost = finishedHost;
            this.onPage = onPage;
            this.onName = onName;
            this.profile = profile;
            this.onClosed = onClosed;
            this.onFocus = onFocus;
            SetAccountName(accountName);
            FormBorderStyle = FormBorderStyle.Sizable;
            ShowInTaskbar = true;
            MinimizeBox = true;
            MaximizeBox = true;
            StartPosition = FormStartPosition.Manual;
            MinimumSize = new Size(480, 400);
            Activated += (_, __) => ReportFocus(true);
            Deactivate += (_, __) => ReportFocus(false);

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
            string label = string.IsNullOrWhiteSpace(accountName) ? "Main account" : accountName.Trim();
            Text = "Log in: " + label;
        }

        public static async Task<LoginWindow> OpenAsync(
            string profile, string accountName, string url,
            int x, int y, int width, int height,
            CoreWebView2Environment env, Action<string, bool> onClosed, Action<bool> onFocus,
            string finishedHost, Action<string, bool> onPage, Action<string> onName)
        {
            if (!PageWindow.NavigationAllowed(url))
                throw new BridgeException("url", "This address cannot be opened.");
            var w = new LoginWindow(profile, accountName, onClosed, onFocus, finishedHost, onPage, onName);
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
  if (location.protocol !== 'https:' || location.hostname !== host) return { name: null };
  for (const el of document.querySelectorAll('[aria-label]')) {
    const m = /^[^:\uFF1A]*[:\uFF1A]\s*(\S[\s\S]*?)\s*\([^\s()]+@[^\s()]+\)\s*$/.exec(el.getAttribute('aria-label'));
    if (m) return { name: m[1].replace(/\s+/g, ' ') };
  }
  return { name: null };
})";

        /// <summary>Login finished: the main frame arrived, without an error, at https on the finished host.</summary>
        private async void ReportArrival(bool success)
        {
            Uri at;
            if (core == null || !Uri.TryCreate(core.Source, UriKind.Absolute, out at)) return;
            bool arrived = success && !finished && at.Scheme == Uri.UriSchemeHttps
                && string.Equals(at.Host, finishedHost, StringComparison.OrdinalIgnoreCase);
            if (arrived) finished = true;
            onPage(at.Host, arrived);
            if (!arrived) return;
            string name = null;
            try
            {
                string call = NameScript + "(" + new JavaScriptSerializer().Serialize(finishedHost.ToLowerInvariant()) + ")";
                // The account button can arrive after the page: ten tries, half a second apart.
                for (int i = 0; i < 10 && name == null && !closed; i++)
                {
                    if (i > 0) await Task.Delay(500);
                    if (closed) break;
                    name = Io.Str(Io.Parse(await core.ExecuteScriptAsync(call)), "name");
                }
            }
            // The type only: a message could carry page content.
            catch (Exception ex) { Io.Log("account name: " + ex.GetType().Name); }
            if (!closed) onName(name);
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
            ReportFocus(false);
            try { controller?.Close(); } catch { }
            controller = null;
            core = null;
            try { if (!IsDisposed) Close(); } catch { }
            NotifyClosed();
        }

        protected override void OnFormClosed(FormClosedEventArgs e)
        {
            closed = true;
            ReportFocus(false);
            try { controller?.Close(); } catch { }
            controller = null;
            core = null;
            NotifyClosed();
            base.OnFormClosed(e);
        }

        private void ReportFocus(bool on)
        {
            if (hasFocus == on) return;
            hasFocus = on;
            onFocus?.Invoke(on);
        }

        private void NotifyClosed()
        {
            if (closedNotified) return;
            closedNotified = true;
            onClosed?.Invoke(profile, !suppressClosedEvent);
        }
    }
}
