using System;
using System.Threading;

namespace PptBridge
{
    /// <summary>`ppt-bridge.exe --selftest`: the rules that need no PowerPoint. Exit code = failures.</summary>
    static class SelfTest
    {
        static int failed;

        static void Check(string name, bool ok)
        {
            Console.WriteLine((ok ? "PASS " : "FAIL ") + name);
            if (!ok) failed++;
        }

        public static int Run()
        {
            long open = Bridge.BusySince("open", 0);
            Check("an open of 59 s is no hang", PingPolicy.ShouldAnswer(59000, open, true, true));
            Check("an open past the app's own limit is one", !PingPolicy.ShouldAnswer(61000, open, true, true));
            Check("a move stuck for more than a second is one", !PingPolicy.ShouldAnswer(1100, 1, false, true));

            PicturesWhileDrawing();
            SecurityOfAnOpen();
            return failed;
        }

        /// <summary>Two pictures arrive while the one before them is drawn, and nothing after them.</summary>
        static void PicturesWhileDrawing()
        {
            var arrivals = new Arrivals();
            int newest = 1, shown = 0, draws = 0;
            using (var drawing = new ManualResetEventSlim())
            using (var goOn = new ManualResetEventSlim())
            {
                Action draw = () =>
                {
                    shown = Volatile.Read(ref newest);
                    draws++;
                    if (draws > 1) return;
                    drawing.Set();
                    goOn.Wait();
                };
                var first = new Thread(() => arrivals.Add(draw));
                first.Start();
                drawing.Wait();
                for (int i = 2; i <= 3; i++)
                {
                    Volatile.Write(ref newest, i);
                    arrivals.Add(draw); // returns at once: another thread is drawing
                }
                Check("one thread draws at a time", draws == 1);
                goOn.Set();
                first.Join();
            }
            Check("the mirror ends on the newest picture", shown == 3);
            arrivals.Add(() => draws = -1);
            Check("a later picture is drawn again", draws == -1);
        }

        static void SecurityOfAnOpen()
        {
            foreach (int wanted in new[] { Bridge.SecurityForceDisable, Bridge.SecurityByUI })
            {
                var app = new FakePowerPoint();
                int during = 0;
                object got = Bridge.OpenSecured(app, wanted, () => { during = app.AutomationSecurity; return "deck"; });
                Check("security " + wanted + " holds during the open", during == wanted && (string)got == "deck");
                Check("security " + wanted + ": the old value is back", app.AutomationSecurity == 1);
            }

            var failing = new FakePowerPoint();
            bool passedOn = false;
            try { Bridge.OpenSecured(failing, Bridge.SecurityForceDisable, () => { throw new InvalidOperationException(); }); }
            catch (InvalidOperationException) { passedOn = true; }
            Check("a failed open is passed on, with the old value back", passedOn && failing.AutomationSecurity == 1);

            var refusing = new FakePowerPoint { Refuses = true };
            bool opened = false;
            string code = null;
            try { Bridge.OpenSecured(refusing, Bridge.SecurityForceDisable, () => { opened = true; return null; }); }
            catch (BridgeException e) { code = e.Code; }
            Check("a PowerPoint that refuses the setting opens nothing", !opened && code == "open");
        }
    }

    /// <summary>The one property of PowerPoint.Application that an open changes; it starts as PowerPoint does.</summary>
    internal sealed class FakePowerPoint
    {
        int security = 1;
        public bool Refuses;
        public int AutomationSecurity
        {
            get { return security; }
            set { if (!Refuses) security = value; }
        }
    }
}
