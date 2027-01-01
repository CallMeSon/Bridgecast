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
    }
}
