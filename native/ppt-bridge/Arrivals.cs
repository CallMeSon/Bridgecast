using System;
using System.Threading;

namespace PptBridge
{
    /// <summary>
    /// Draws on one thread at a time. What arrives meanwhile is drawn by that thread too: a slide that stops
    /// changing sends nothing afterwards, so its last picture must not be dropped.
    /// </summary>
    sealed class Arrivals
    {
        int waiting;

        public void Add(Action draw)
        {
            if (Interlocked.Increment(ref waiting) > 1) return;
            int seen;
            do
            {
                seen = Volatile.Read(ref waiting);
                draw();
            }
            while (Interlocked.Add(ref waiting, -seen) > 0);
        }
    }
}
