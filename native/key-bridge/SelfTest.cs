using System;

namespace KeyBridge
{
    /// <summary>`key-bridge.exe --selftest`: the decision rules, without a hook. Exit code = failures.</summary>
    static class SelfTest
    {
        const uint PageDown = 0x22, Right = 0x27, A = 0x41;
        static int failed;

        static void Check(string name, bool ok)
        {
            Console.WriteLine((ok ? "PASS " : "FAIL ") + name);
            if (!ok) failed++;
        }

        static Policy Armed()
        {
            var p = new Policy();
            p.Set(new[] { PageDown, Right });
            return p;
        }

        // Policy.Decide(vk, up, ownInjected, modifierHeld, parentForeground, nowMs)
        static Verdict Down(Policy p, uint vk, long now = 0) => p.Decide(vk, false, false, false, false, now);
        static Verdict Up(Policy p, uint vk, long now = 0) => p.Decide(vk, true, false, false, false, now);
        static bool Passes(Verdict v) => !v.Swallow && !v.Send;

        public static int Run()
        {
            failed = 0;

            var p = Armed();
            Check("own tagged injection passes", Passes(p.Decide(PageDown, false, true, false, false, 0)));
            Check("and its release passes", Passes(p.Decide(PageDown, true, true, false, false, 1)));

            // Other injected keys reach Decide with ownInjected=false: treated as physical.
            Check("only the Bridgecast tag counts as own",
                Hook.IsOwnInjection(0x10, new IntPtr(Hook.OwnTag)) && !Hook.IsOwnInjection(0x10, IntPtr.Zero) &&
                !Hook.IsOwnInjection(0, new IntPtr(Hook.OwnTag)));

            p = Armed();
            var v = Down(p, PageDown);
            Check("a listed key-down is swallowed and sent", v.Swallow && v.Send);
            v = Down(p, PageDown, 500);
            Check("auto-repeat is swallowed, not sent", v.Swallow && !v.Send);
            v = Down(p, PageDown, 533);
            Check("later repeats too", v.Swallow && !v.Send);
            v = Up(p, PageDown, 600);
            Check("its release is swallowed, not sent", v.Swallow && !v.Send);
            Check("a second release passes", Passes(Up(p, PageDown, 601)));

            p = Armed();
            Down(p, PageDown);
            p.Set(new uint[0]);
            Check("repeat after disarming stays swallowed", Down(p, PageDown, 500).Swallow);
            Check("release after disarming stays swallowed", Up(p, PageDown, 600).Swallow);
            Check("the next press passes", Passes(Down(p, PageDown, 700)));

            p = new Policy();
            Check("press before arming passes", Passes(Down(p, PageDown)));
            p.Set(new[] { PageDown });
            Check("its repeat passes", Passes(Down(p, PageDown, 500)));
            Check("its release passes after arming mid-press", Passes(Up(p, PageDown, 600)));

            p = Armed();
            Check("a held modifier passes", Passes(p.Decide(Right, false, false, true, false, 0)));
            Check("and its release", Passes(Up(p, Right, 1)));
            Check("Bridgecast in front passes", Passes(p.Decide(Right, false, false, false, true, 10)));
            Check("and its release", Passes(Up(p, Right, 11)));
            Check("an unlisted key passes", Passes(Down(p, A)));
            Check("Listed names only the set keys", p.Listed(Right) && !p.Listed(A));

            p = Armed();
            Down(p, PageDown);
            v = Down(p, PageDown, 2001);
            Check("a down 2001 ms after the last one (lost release) is a new press", v.Swallow && v.Send);

            Console.WriteLine(failed == 0 ? "all passed" : failed + " failed");
            return failed;
        }
    }
}
