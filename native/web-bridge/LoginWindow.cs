using System;
using System.Drawing;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using PptBridge;

namespace WebBridge
{
    /// <summary>
    /// Normal resizable window for signing in to a website account in one WebView2 profile.
    /// Placed on the operator display (never on the output display). Shows the full address in an
    /// editable bar so the operator can verify where they enter credentials or visit another site.
    /// Privacy rule: never injects scripts, never changes the user agent, and never logs or sends
    /// any URL, title, cookie, password or e-mail address.
    /// </summary>
    sealed class LoginWindow : Form
    {
        private readonly string profile;
        private readonly Action<string, bool> onClosed;
        private readonly Action<bool> onFocus;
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

        private LoginWindow(string profile, string accountName, Action<string, bool> onClosed, Action<bool> onFocus)
        {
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
            CoreWebView2Environment env, Action<string, bool> onClosed, Action<bool> onFocus)
        {
            if (!PageWindow.NavigationAllowed(url))
                throw new BridgeException("url", "This address cannot be opened.");
            var w = new LoginWindow(profile, accountName, onClosed, onFocus);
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
            core.NavigationCompleted += (_, __) =>
            {
                SyncAddress();
                SyncNavButtons();
            };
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
