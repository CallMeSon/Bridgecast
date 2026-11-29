using System.Collections.Generic;

namespace KeyBridge
{
    struct Verdict
    {
        /// <summary>No other app gets this event. Send: tell the app one key was pressed.</summary>
        public bool Swallow, Send;
    }

    /// <summary>
    /// Which key events are taken. Pure (no Win32), single-threaded: the hook thread owns it. It
    /// remembers which keys are down only to keep press and release together; nothing leaves memory.
    /// </summary>
    class Policy
    {
        // A repeat arrives at most about 1 s after the previous down. Later than this, the release
        // was lost (UAC secure desktop, lock screen) and the down is a new press.
        const long RepeatWindowMs = 2000;

        readonly HashSet<uint> keys = new HashSet<uint>();
        readonly HashSet<uint> swallowed = new HashSet<uint>();
        readonly Dictionary<uint, long> down = new Dictionary<uint, long>();

        public void Set(IEnumerable<uint> take)
        {
            keys.Clear();
            foreach (var vk in take) keys.Add(vk);
        }

        public bool Listed(uint vk) => keys.Contains(vk);

        public Verdict Decide(uint vk, bool up, bool ownInjected, bool modifierHeld, bool parentForeground, long nowMs)
        {
            var v = new Verdict();
            if (ownInjected) return v;
            if (up)
            {
                down.Remove(vk);
                v.Swallow = swallowed.Remove(vk); // no app sees half a key
                return v;
            }
            var repeat = down.TryGetValue(vk, out var last) && nowMs - last <= RepeatWindowMs;
            down[vk] = nowMs;
            if (repeat)
            {
                v.Swallow = swallowed.Contains(vk);
                return v;
            }
            if (Listed(vk) && !modifierHeld && !parentForeground)
            {
                swallowed.Add(vk);
                v.Swallow = v.Send = true;
            }
            else swallowed.Remove(vk);
            return v;
        }
    }
}
