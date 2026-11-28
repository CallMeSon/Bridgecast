using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Windows.Forms;

namespace ClickerSpike
{
    static class Program
    {
        const string DefaultKeys = "PageDown,PageUp,Left,Right,Up,Down,Space";

        [STAThread]
        static int Main(string[] args)
        {
            switch (args.Length > 0 ? args[0] : "")
            {
                case "list":
                    foreach (var d in Device.Keyboards())
                        Console.WriteLine($"handle=0x{d.Key.ToInt64():X} {d.Value}\n    path={d.Value.Path}");
                    return 0;
                case "learn": return Learn();
                case "run": return Run(args);
                case "selftest": return SelfTest.Run();
                default:
                    Console.WriteLine("usage: clicker-spike list | learn | run [--keys " + DefaultKeys + "] [--block-all] | selftest");
                    return 2;
            }
        }

        public static uint ParseKey(string name) => (uint)(Keys)Enum.Parse(typeof(Keys), name.Trim(), true);

        static void OnCtrlC(Listener listener)
        {
            Console.CancelKeyPress += (s, e) =>
            {
                e.Cancel = true;
                listener.Stop();
            };
        }

        static int Learn()
        {
            var listener = new Listener();
            var learned = false;
            listener.OnLearn = d =>
            {
                if (learned) return;
                learned = true;
                d.Save();
                listener.Log($"learned {d} path={d.Path} -> {Device.ConfigPath}");
                listener.Stop();
            };
            OnCtrlC(listener);
            Console.WriteLine("Press one button on the clicker (Ctrl+C cancels)...");
            listener.Run();
            return learned ? 0 : 1;
        }

        static int Run(string[] args)
        {
            var keys = DefaultKeys;
            var i = Array.IndexOf(args, "--keys");
            if (i >= 0 && i + 1 < args.Length) keys = args[i + 1];
            var listener = new Listener { Learned = Device.Load(), BlockAll = args.Contains("--block-all") };
            try { listener.Keys = new HashSet<uint>(keys.Split(',').Select(ParseKey)); }
            catch (ArgumentException e)
            {
                Console.Error.WriteLine("bad --keys: " + e.Message);
                return 2;
            }
            if (listener.Learned == null && !listener.BlockAll)
                Console.WriteLine("No learned device (run `learn` first): every key will pass.");
            OnCtrlC(listener);
            listener.Log($"run: learned={listener.Learned?.ToString() ?? "none"} keys={keys}" +
                         (listener.BlockAll ? " BLOCK-ALL (these keys are swallowed from EVERY keyboard)" : ""));
            listener.Run();
            return 0;
        }
    }
}
