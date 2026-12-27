using System;
using System.Drawing;
using System.Globalization;
using System.Threading;
using System.Windows.Forms;

namespace PptBridge
{
    /// <summary>
    /// `source x y w h`: a window that repaints ten times a second (GDI), in a process of its own as
    /// PowerPoint's show is. stdin: "move x y", "count", "still".
    /// `mirror hwnd x y w h`: the helper's own MirrorHost on that window, until stdin closes.
    /// </summary>
    static class Probe
    {
        sealed class Source : Form
        {
            public int Paints;
            int tick;
            readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer { Interval = 100 };

            public Source()
            {
                Text = "Mirror probe source";
                FormBorderStyle = FormBorderStyle.None;
                StartPosition = FormStartPosition.Manual;
                AutoScaleMode = AutoScaleMode.None;
                SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer, true);
                timer.Tick += (s, e) => { tick++; Invalidate(); };
                timer.Start();
            }

            protected override bool ShowWithoutActivation => true;
            public void Still() { timer.Stop(); }

            protected override void OnPaint(PaintEventArgs e)
            {
                Paints++;
                e.Graphics.Clear(Color.Navy);
                e.Graphics.FillRectangle(Brushes.White, (tick * 23) % Width, 0, 40, Height);
                using (var font = new Font("Segoe UI", 64))
                    e.Graphics.DrawString(tick.ToString(), font, Brushes.Yellow, 20, 20);
            }
        }

        static int Int(string s) => int.Parse(s, CultureInfo.InvariantCulture);

        [STAThread]
        static void Main(string[] args)
        {
            Io.Init();
            Native.SetThreadDpiAwarenessContext(Native.PER_MONITOR_AWARE_V2);
            if (args[0] == "mirror")
            {
                using (var mirrors = new MirrorHost())
                {
                    IntPtr mirror = mirrors.Create(new IntPtr(long.Parse(args[1])), Int(args[4]), Int(args[5]), Int(args[2]), Int(args[3]));
                    Io.Send(new System.Collections.Generic.Dictionary<string, object> { { "hwnd", mirror.ToInt64() } });
                    while (Io.Stdin.ReadLine() != null) { }
                }
                return;
            }
            var form = new Source { Bounds = new Rectangle(Int(args[1]), Int(args[2]), Int(args[3]), Int(args[4])) };
            form.Shown += (s, e) =>
            {
                // At the bottom of the Z order, where the helper keeps a show window.
                Native.SetWindowPos(form.Handle, Native.HWND_BOTTOM, form.Left, form.Top, form.Width, form.Height, Native.SWP_NOACTIVATE);
                Io.Send(new System.Collections.Generic.Dictionary<string, object> { { "hwnd", form.Handle.ToInt64() } });
                new Thread(() =>
                {
                    string line;
                    while ((line = Io.Stdin.ReadLine()) != null)
                    {
                        var p = line.Split(' ');
                        form.Invoke((Action)(() =>
                        {
                            if (p[0] == "move") Native.SetWindowPos(form.Handle, Native.HWND_BOTTOM, Int(p[1]), Int(p[2]), form.Width, form.Height, Native.SWP_NOACTIVATE);
                            if (p[0] == "still") form.Still();
                            Io.Send(new System.Collections.Generic.Dictionary<string, object> { { "paints", form.Paints }, { "left", form.Left }, { "top", form.Top } });
                        }));
                    }
                    Application.Exit();
                }) { IsBackground = true }.Start();
            };
            Application.Run(form);
        }
    }
}
