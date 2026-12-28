using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using Microsoft.Web.WebView2.Core;

namespace WebBridge
{
    /// <summary>
    /// THROWAWAY (branch measure/page-memory): a JSON line per second about every WebView2 process,
    /// the disk and the captured sound, and one for each level change.
    /// PAGE_MEMORY=low|today|pairs, PAGE_MEMORY_LOG=file.
    /// </summary>
    static class Measure
    {
        static readonly string Mode = System.Environment.GetEnvironmentVariable("PAGE_MEMORY");
        /// <summary>`pairs`: the page's address says it, so both kinds run side by side.</summary>
        public static bool Low(string url) { return Mode == "low" || (Mode == "pairs" && url.Contains("bc=low")); }
        static readonly string LogFile = System.Environment.GetEnvironmentVariable("PAGE_MEMORY_LOG");
        static readonly object Gate = new object();
        static System.Windows.Forms.Timer timer;
        static PerformanceCounter pagesOut, pagesIn, diskWrites;

        public static long Now { get { return DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(); } }

        public static void Line(Dictionary<string, object> o)
        {
            if (string.IsNullOrEmpty(LogFile)) return;
            o["t"] = Now;
            lock (Gate) File.AppendAllText(LogFile, new JavaScriptSerializer().Serialize(o) + "\n");
        }

        public static void Start(Func<List<CoreWebView2Environment>> envs, Func<uint, string> deckOf)
        {
            if (string.IsNullOrEmpty(LogFile)) return;
            try { pagesOut = new PerformanceCounter("Memory", "Pages Output/sec", true); pagesOut.NextSample(); }
            catch (Exception e) { pagesOut = null; Io.Log("counter: " + e.Message); }
            try { pagesIn = new PerformanceCounter("Memory", "Pages Input/sec", true); pagesIn.NextSample(); }
            catch (Exception e) { pagesIn = null; Io.Log("counter: " + e.Message); }
            try { diskWrites = new PerformanceCounter("PhysicalDisk", "Disk Write Bytes/sec", "_Total", true); diskWrites.NextSample(); }
            catch (Exception e) { diskWrites = null; Io.Log("counter: " + e.Message); }
            timer = new System.Windows.Forms.Timer { Interval = 1000 };
            bool busy = false;
            timer.Tick += async (_, __) =>
            {
                if (busy) return;
                busy = true;
                try
                {
                    var rows = new List<Dictionary<string, object>>();
                    foreach (var env in envs())
                        foreach (var p in await env.GetProcessExtendedInfosAsync())
                        {
                            var sources = new List<string>();
                            var decks = new List<string>();
                            foreach (var f in p.AssociatedFrameInfos)
                            {
                                sources.Add(f.Source);
                                string deck = deckOf(f.FrameId);
                                if (deck != null) decks.Add(deck);
                            }
                            rows.Add(new Dictionary<string, object> {
                                { "pid", p.ProcessInfo.ProcessId }, { "kind", p.ProcessInfo.Kind.ToString() }, { "sources", sources }, { "decks", decks } });
                        }
                    await Task.Run(() => Sample(rows));
                }
                catch (Exception e) { Io.Log("measure: " + e.Message); }
                finally { busy = false; }
            };
            timer.Start();
        }

        static void Sample(List<Dictionary<string, object>> rows)
        {
            foreach (var r in rows)
            {
                IntPtr h = OpenProcess(0x1000 | 0x0010, false, (int)r["pid"]);
                if (h == IntPtr.Zero) continue;
                try
                {
                    var m = new Counters { cb = (uint)Marshal.SizeOf(typeof(Counters)) };
                    if (!GetProcessMemoryInfo(h, ref m, m.cb))
                    {
                        // Older Windows does not know the private working set.
                        m.cb = (uint)Marshal.OffsetOf(typeof(Counters), "PrivateWorkingSetSize");
                        GetProcessMemoryInfo(h, ref m, m.cb);
                    }
                    IoCounters io;
                    GetProcessIoCounters(h, out io);
                    r["private"] = (long)m.PrivateUsage;
                    r["ws"] = (long)m.WorkingSetSize;
                    r["privateWs"] = (long)m.PrivateWorkingSetSize;
                    r["faults"] = (long)m.PageFaultCount;
                    r["written"] = (long)io.WriteTransferCount;
                }
                finally { CloseHandle(h); }
            }
            Line(new Dictionary<string, object> {
                { "ev", "sample" }, { "processes", rows },
                { "pagesOut", pagesOut == null ? -1 : pagesOut.NextSample().RawValue },
                { "pagesIn", pagesIn == null ? -1 : pagesIn.NextSample().RawValue },
                { "diskWritten", diskWrites == null ? -1 : diskWrites.NextSample().RawValue },
                { "blocks", Interlocked.Read(ref PptBridge.Audio.Blocks) }, { "quiet", Interlocked.Read(ref PptBridge.Audio.Quiet) } });
        }

        [StructLayout(LayoutKind.Sequential)]
        struct Counters
        {
            public uint cb, PageFaultCount;
            public UIntPtr PeakWorkingSetSize, WorkingSetSize, QuotaPeakPagedPoolUsage, QuotaPagedPoolUsage,
                QuotaPeakNonPagedPoolUsage, QuotaNonPagedPoolUsage, PagefileUsage, PeakPagefileUsage, PrivateUsage,
                PrivateWorkingSetSize;
            public ulong SharedCommitUsage;
        }
        [StructLayout(LayoutKind.Sequential)]
        struct IoCounters { public ulong ReadOps, WriteOps, OtherOps, ReadTransferCount, WriteTransferCount, OtherTransferCount; }
        [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
        [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
        [DllImport("kernel32.dll")] static extern bool GetProcessIoCounters(IntPtr h, out IoCounters c);
        [DllImport("kernel32.dll", EntryPoint = "K32GetProcessMemoryInfo")] static extern bool GetProcessMemoryInfo(IntPtr h, ref Counters c, uint size);
    }
}
