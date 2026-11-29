using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using PptBridge; // Io: the JSON-lines reader/writer shared with ppt-bridge

namespace KeyBridge
{
    static class Program
    {
        static int Main(string[] args)
        {
            if (Array.IndexOf(args, "--selftest") >= 0) return SelfTest.Run();

            uint parent = 0;
            var i = Array.IndexOf(args, "--parent");
            if (i >= 0 && i + 1 < args.Length) uint.TryParse(args[i + 1], out parent);

            Io.Init();
            // Pipe writes happen on their own thread, never inside the hook.
            var output = new BlockingCollection<Action>();
            var writer = new Thread(() =>
            {
                foreach (var write in output.GetConsumingEnumerable()) write();
            }) { IsBackground = true };
            writer.Start();

            var hook = new Hook(parent, vk =>
                output.Add(() => Io.Event("key", new Dictionary<string, object> { { "vk", vk } })));

            try
            {
                hook.Run(() => new Thread(() => Read(hook, output)) { IsBackground = true }.Start());
                return 0;
            }
            catch (Exception e)
            {
                Io.Log("fatal: " + e.Message);
                return 1;
            }
        }

        // Requests are handled on the hook thread, so a ping answered means the hook loop is alive.
        static void Read(Hook hook, BlockingCollection<Action> output)
        {
            try
            {
                string line;
                while ((line = Io.Stdin.ReadLine()) != null)
                {
                    Dictionary<string, object> a;
                    try { a = Io.Parse(line); }
                    catch (Exception) { continue; }
                    if (a == null) continue;
                    var id = (int)Io.Num(a, "id", 0);
                    var cmd = Io.Str(a, "cmd");
                    hook.Post(() => Handle(hook, output, id, cmd, a));
                }
            }
            catch (Exception e)
            {
                Io.Log("read: " + e.Message);
            }
            hook.Quit(); // stdin closed: the app is gone
        }

        static void Handle(Hook hook, BlockingCollection<Action> output, int id, string cmd, Dictionary<string, object> a)
        {
            if (cmd == "set" && a.TryGetValue("keys", out var raw) && raw is object[] list && list.All(x => x is int n && n > 0 && n < 256))
            {
                hook.Policy.Set(list.Select(x => (uint)(int)x));
                output.Add(() => Io.Reply(id, null));
            }
            else if (cmd == "ping")
            {
                if (hook.Installed) output.Add(() => Io.Reply(id, null));
                else output.Add(() => Io.Fail(id, "hook", "The keyboard hook is not installed."));
            }
            else output.Add(() => Io.Fail(id, "args", "unknown request"));
        }
    }
}
