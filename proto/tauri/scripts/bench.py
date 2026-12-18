#!/usr/bin/env python3
"""
Benchmark harness for the Bridgecast Tauri 2 + Rust prototype.
Follows the exact measurement methodology of the 2026-12-16 Electron baseline report:
  - Full process tree (root + all descendants; PowerPoint tracked separately)
  - 1-second samples for 60 s x 3 runs after settling (median, min-max of per-run means)
  - CPU as % of whole CPU (all logical threads = 100%)
  - Private memory (MB), Working set (MB), Process count
  - Windows GPU Engine (3D %, VideoDecode %) & GPU Process Memory (Dedicated MB) via PDH
  - Smoothness via 16-bit frame-number blocks (3 x 20 s)
  - OMT capture candidates A (CapturePreview), B (WGC), C (Rust render) with real libomt.dll
  - Slide transition latency + black-frame scan via continuous WGC capture (3 x 20 presses)
  - Cold start (process creation to first visible window, 3 runs)
  - C# helper JSON-line verification (ppt-bridge, web-bridge, key-bridge)
"""

import argparse
import ctypes
from ctypes import wintypes
import functools
import http.server
import json
import os
import re
import socketserver
import statistics
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
from pathlib import Path
import psutil

SCRIPT_DIR = Path(__file__).resolve().parent
PROTO_DIR = SCRIPT_DIR.parent
DEFAULT_DATA = Path(
    os.environ.get(
        "BRIDGECAST_PROTO_DATA",
        str(Path(tempfile.gettempdir()) / "bridgecast-tauri-proto-data"),
    )
)
DEFAULT_BIN = Path(
    os.environ.get(
        "BRIDGECAST_PROTO_BIN",
        r"C:\Users\PC\.cache\bridgecast-target\release\bridgecast-tauri-proto.exe",
    )
)


# ---- Windows PDH GPU sampler (same counters as 2026-12-16 report) ----

pdh = ctypes.windll.pdh
pdh.PdhOpenQueryW.restype = wintypes.DWORD
pdh.PdhAddEnglishCounterW.restype = wintypes.DWORD
pdh.PdhCollectQueryData.restype = wintypes.DWORD
pdh.PdhGetFormattedCounterArrayW.restype = wintypes.DWORD
PDH_FMT_DOUBLE = 0x00000200
PDH_MORE_DATA = 0x800007D2


class PDH_FMT_COUNTERVALUE(ctypes.Structure):
    _fields_ = [
        ("CStatus", wintypes.DWORD),
        ("doubleValue", ctypes.c_double),
    ]


class PDH_FMT_COUNTERVALUE_ITEM_W(ctypes.Structure):
    _fields_ = [
        ("szName", wintypes.LPWSTR),
        ("FmtValue", PDH_FMT_COUNTERVALUE),
    ]


PID_RE = re.compile(r"pid_(\d+)_", re.IGNORECASE)


class GpuPdhSampler:
    def __init__(self) -> None:
        self.query = wintypes.HANDLE()
        self.c_eng = wintypes.HANDLE()
        self.c_mem = wintypes.HANDLE()
        self.ok = False
        if pdh.PdhOpenQueryW(None, 0, ctypes.byref(self.query)) != 0:
            return
        r1 = pdh.PdhAddEnglishCounterW(
            self.query,
            r"\GPU Engine(*)\Utilization Percentage",
            0,
            ctypes.byref(self.c_eng),
        )
        r2 = pdh.PdhAddEnglishCounterW(
            self.query,
            r"\GPU Process Memory(*)\Dedicated Usage",
            0,
            ctypes.byref(self.c_mem),
        )
        if r1 == 0 and r2 == 0:
            pdh.PdhCollectQueryData(self.query)
            self.ok = True

    def _read_array(self, counter: wintypes.HANDLE) -> list[tuple[str, float]]:
        buf_size = wintypes.DWORD(0)
        item_count = wintypes.DWORD(0)
        status = pdh.PdhGetFormattedCounterArrayW(
            counter, PDH_FMT_DOUBLE, ctypes.byref(buf_size), ctypes.byref(item_count), None
        )
        if status not in (0, PDH_MORE_DATA) or buf_size.value == 0:
            return []
        buf = ctypes.create_string_buffer(buf_size.value)
        status = pdh.PdhGetFormattedCounterArrayW(
            counter,
            PDH_FMT_DOUBLE,
            ctypes.byref(buf_size),
            ctypes.byref(item_count),
            buf,
        )
        if status != 0:
            return []
        items = ctypes.cast(buf, ctypes.POINTER(PDH_FMT_COUNTERVALUE_ITEM_W))
        out = []
        for i in range(item_count.value):
            it = items[i]
            if it.FmtValue.CStatus == 0 and it.szName:
                out.append((it.szName, float(it.FmtValue.doubleValue)))
        return out

    def sample(self) -> tuple[dict[int, float], dict[int, float], dict[int, float]]:
        """Returns (gpu_3d_pct_by_pid, gpu_decode_pct_by_pid, gpu_ded_mb_by_pid)."""
        if not self.ok:
            return {}, {}, {}
        if pdh.PdhCollectQueryData(self.query) != 0:
            return {}, {}, {}
        g3d: dict[int, float] = {}
        gdec: dict[int, float] = {}
        gmem: dict[int, float] = {}
        for name, val in self._read_array(self.c_eng):
            m = PID_RE.search(name)
            if not m:
                continue
            pid = int(m.group(1))
            low = name.lower()
            if "engtype_3d" in low:
                g3d[pid] = g3d.get(pid, 0.0) + val
            elif "engtype_videodecode" in low:
                gdec[pid] = gdec.get(pid, 0.0) + val
        for name, val in self._read_array(self.c_mem):
            m = PID_RE.search(name)
            if not m:
                continue
            pid = int(m.group(1))
            gmem[pid] = gmem.get(pid, 0.0) + val / (1024.0 * 1024.0)
        return g3d, gdec, gmem

    def close(self) -> None:
        if self.query:
            pdh.PdhCloseQuery(self.query)
            self.query = wintypes.HANDLE()


# ---- Local static HTTP server for anim.html ----

class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format: str, *args) -> None:
        pass


def start_web_server(directory: Path) -> tuple[socketserver.TCPServer, int]:
    handler = functools.partial(QuietHandler, directory=str(directory))
    srv = socketserver.TCPServer(("127.0.0.1", 0), handler)
    port = srv.server_address[1]
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    return srv, port


# ---- Control HTTP helpers ----

def api_call(port: int, method: str, path: str, body: dict | None = None, timeout: float = 120.0) -> dict:
    url = f"http://127.0.0.1:{port}{path}"
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {"Content-Type": "application/json"} if data is not None else {}
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


# ---- Process-tree measurement (same method as report.md) ----

N_CPUS = psutil.cpu_count(logical=True) or 1


def tree_processes(root_pid: int) -> list[psutil.Process]:
    try:
        root = psutil.Process(root_pid)
        return [root] + root.children(recursive=True)
    except psutil.Error:
        return []


def ppt_processes() -> list[psutil.Process]:
    out = []
    for p in psutil.process_iter(["pid", "name"]):
        try:
            if (p.info["name"] or "").lower() == "powerpnt.exe":
                out.append(p)
        except psutil.Error:
            pass
    return out


def sample_run(root_pid: int, seconds: int, gpu: GpuPdhSampler) -> dict:
    # Prime CPU counters for all current processes + whole PC
    psutil.cpu_percent(interval=None)
    seen: dict[int, psutil.Process] = {}
    for p in tree_processes(root_pid) + ppt_processes():
        try:
            p.cpu_percent(interval=None)
            seen[p.pid] = p
        except psutil.Error:
            pass
    gpu.sample()

    app_cpu, app_priv, app_ws, app_g3d, app_gdec, app_gmem, app_procs = [], [], [], [], [], [], []
    ppt_cpu, ppt_priv, ppt_g3d, ppt_gdec = [], [], [], []
    pc_cpu = []

    for _ in range(seconds):
        time.sleep(1.0)
        g3d, gdec, gmem = gpu.sample()
        pc_cpu.append(psutil.cpu_percent(interval=None))

        cur_tree = tree_processes(root_pid)
        tree_pids = set()
        c_sum = 0.0
        priv_sum = 0.0
        ws_sum = 0.0
        for p in cur_tree:
            tree_pids.add(p.pid)
            cached = seen.get(p.pid)
            if cached is None:
                seen[p.pid] = p
                try:
                    p.cpu_percent(interval=None)
                except psutil.Error:
                    pass
                cached = p
            try:
                c_sum += cached.cpu_percent(interval=None) / N_CPUS
                mi = cached.memory_info()
                priv_sum += getattr(mi, "private", mi.rss) / (1024.0 * 1024.0)
                ws_sum += mi.rss / (1024.0 * 1024.0)
            except psutil.Error:
                pass
        app_cpu.append(c_sum)
        app_priv.append(priv_sum)
        app_ws.append(ws_sum)
        app_procs.append(len(tree_pids))
        app_g3d.append(sum(g3d.get(pid, 0.0) for pid in tree_pids))
        app_gdec.append(sum(gdec.get(pid, 0.0) for pid in tree_pids))
        app_gmem.append(sum(gmem.get(pid, 0.0) for pid in tree_pids))

        cur_ppt = ppt_processes()
        ppt_pids = set()
        pc_sum = 0.0
        ppriv_sum = 0.0
        for p in cur_ppt:
            ppt_pids.add(p.pid)
            cached = seen.get(p.pid)
            if cached is None:
                seen[p.pid] = p
                try:
                    p.cpu_percent(interval=None)
                except psutil.Error:
                    pass
                cached = p
            try:
                pc_sum += cached.cpu_percent(interval=None) / N_CPUS
                mi = cached.memory_info()
                ppriv_sum += getattr(mi, "private", mi.rss) / (1024.0 * 1024.0)
            except psutil.Error:
                pass
        ppt_cpu.append(pc_sum)
        ppt_priv.append(ppriv_sum)
        ppt_g3d.append(sum(g3d.get(pid, 0.0) for pid in ppt_pids))
        ppt_gdec.append(sum(gdec.get(pid, 0.0) for pid in ppt_pids))

    return {
        "app_cpu_pct": round(statistics.fmean(app_cpu), 2),
        "app_private_mb": round(statistics.fmean(app_priv), 1),
        "app_ws_mb": round(statistics.fmean(app_ws), 1),
        "app_gpu_3d_pct": round(statistics.fmean(app_g3d), 2),
        "app_gpu_decode_pct": round(statistics.fmean(app_gdec), 2),
        "app_gpu_mem_mb": round(statistics.fmean(app_gmem), 1),
        "app_processes": round(statistics.fmean(app_procs), 1),
        "ppt_cpu_pct": round(statistics.fmean(ppt_cpu), 2),
        "ppt_private_mb": round(statistics.fmean(ppt_priv), 1),
        "ppt_gpu_3d_pct": round(statistics.fmean(ppt_g3d), 2),
        "ppt_gpu_decode_pct": round(statistics.fmean(ppt_gdec), 2),
        "pc_cpu_pct": round(statistics.fmean(pc_cpu), 2),
    }


def agg_runs(runs: list[dict]) -> dict:
    keys = list(runs[0].keys())
    summary = {}
    for k in keys:
        vals = [r[k] for r in runs]
        summary[k] = {
            "median": round(statistics.median(vals), 2),
            "min": round(min(vals), 2),
            "max": round(max(vals), 2),
            "runs": vals,
        }
    return summary


# ---- Cold start measurement (process creation to first visible window) ----

user32 = ctypes.windll.user32


def has_visible_window(pid: int) -> bool:
    found = False
    WNDENUMPROC = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

    def cb(hwnd, _lp):
        nonlocal found
        if not user32.IsWindowVisible(hwnd):
            return True
        wpid = wintypes.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(wpid))
        if wpid.value == pid:
            length = user32.GetWindowTextLengthW(hwnd)
            if length > 0:
                buf = ctypes.create_unicode_buffer(length + 1)
                user32.GetWindowTextW(hwnd, buf, length + 1)
                if "Bridgecast" in buf.value:
                    found = True
                    return False
        return True

    user32.EnumWindows(WNDENUMPROC(cb), 0)
    return found


def measure_cold_start(exe: Path, web_url: str, runs: int = 3) -> dict:
    samples = []
    for i in range(runs):
        port = 19100 + i
        env = os.environ.copy()
        env["BRIDGECAST_PROTO_DATA"] = str(DEFAULT_DATA)
        env["BRIDGECAST_PROTO_WEB_URL"] = web_url
        env["BRIDGECAST_PROTO_CONTROL_PORT"] = str(port)
        t0 = time.perf_counter()
        proc = subprocess.Popen(
            [str(exe)],
            env=env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        ms = None
        while time.perf_counter() - t0 < 15.0:
            if has_visible_window(proc.pid):
                ms = (time.perf_counter() - t0) * 1000.0
                break
            time.sleep(0.005)
        time.sleep(0.8)
        try:
            api_call(port, "POST", "/quit", timeout=3.0)
        except Exception:
            proc.terminate()
        try:
            proc.wait(timeout=5.0)
        except subprocess.TimeoutExpired:
            proc.kill()
        if ms is not None:
            samples.append(round(ms, 1))
        time.sleep(1.0)
    return {
        "median_ms": round(statistics.median(samples), 1) if samples else None,
        "min_ms": min(samples) if samples else None,
        "max_ms": max(samples) if samples else None,
        "runs_ms": samples,
    }


def launch_proto(
    exe: Path,
    web_url: str,
    control_port: int,
    quiet: bool = False,
    lazy_output: bool = False,
) -> subprocess.Popen:
    env = os.environ.copy()
    env["BRIDGECAST_PROTO_DATA"] = str(DEFAULT_DATA)
    env["BRIDGECAST_PROTO_WEB_URL"] = web_url
    env["BRIDGECAST_PROTO_CONTROL_PORT"] = str(control_port)
    if quiet:
        env["BRIDGECAST_PROTO_QUIET"] = "1"
    if lazy_output:
        env["BRIDGECAST_PROTO_LAZY_OUTPUT"] = "1"
    proc = subprocess.Popen(
        [str(exe)],
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    deadline = time.time() + 20.0
    while time.time() < deadline:
        try:
            st = api_call(control_port, "GET", "/status", timeout=1.0)
            if st.get("ok"):
                return proc
        except Exception:
            time.sleep(0.2)
    proc.terminate()
    raise RuntimeError("Prototype failed to start control server within 20 s")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--bin", type=Path, default=DEFAULT_BIN)
    parser.add_argument("--seconds", type=int, default=60, help="Seconds per run (default 60)")
    parser.add_argument("--runs", type=int, default=3, help="Runs per scene (default 3)")
    parser.add_argument("--smooth-seconds", type=int, default=20, help="Seconds per smoothness run (default 20)")
    parser.add_argument("--out", type=Path, default=PROTO_DIR / "bench-results.json")
    args = parser.parse_args()

    if not args.bin.exists():
        raise SystemExit(f"Prototype binary not found: {args.bin}")

    srv, web_port = start_web_server(SCRIPT_DIR)
    web_url = f"http://127.0.0.1:{web_port}/anim.html"
    print(f"Serving anim.html at {web_url}")

    results: dict = {
        "binary": str(args.bin),
        "binary_bytes": args.bin.stat().st_size,
        "logical_cpus": N_CPUS,
        "seconds_per_run": args.seconds,
        "runs_per_scene": args.runs,
        "smooth_seconds": args.smooth_seconds,
    }

    print("[1/9] Measuring cold start (3 runs)...")
    results["cold_start"] = measure_cold_start(args.bin, web_url, runs=3)
    print("  cold_start:", results["cold_start"])

    control_port = 19200
    proc = launch_proto(args.bin, web_url, control_port, quiet=False, lazy_output=True)
    gpu = GpuPdhSampler()
    try:
        time.sleep(12.0)

        print(f"[2/9] Scene 1a: Idle (operator window only, matches Electron baseline, {args.runs} x {args.seconds}s)...")
        idle_runs = [sample_run(proc.pid, args.seconds, gpu) for _ in range(args.runs)]
        results["scene_1_idle"] = agg_runs(idle_runs)
        print(
            "  idle (1 window):",
            results["scene_1_idle"]["app_private_mb"],
            "MB,",
            results["scene_1_idle"]["app_cpu_pct"],
            "% CPU,",
            results["scene_1_idle"]["app_gpu_mem_mb"],
            "MB GPU",
        )

        # Now open the 1920x1080 off-screen output window (same as turning HDMI on in Bridgecast)
        api_call(control_port, "POST", "/output/open")
        for _ in range(50):
            if api_call(control_port, "GET", "/status").get("output_ready"):
                break
            time.sleep(0.2)
        time.sleep(5.0)

        print(f"[3/9] Scene 2a: Static slide live (PDF, {args.runs} x {args.seconds}s)...")
        api_call(control_port, "POST", "/dispatch", {"type": "selectDeck", "deckId": "deck-pdf"})
        time.sleep(6.0)
        static_runs = [sample_run(proc.pid, args.seconds, gpu) for _ in range(args.runs)]
        results["scene_2a_static"] = agg_runs(static_runs)
        print(
            "  static:",
            results["scene_2a_static"]["app_private_mb"],
            "MB,",
            results["scene_2a_static"]["app_cpu_pct"],
            "% CPU,",
            results["scene_2a_static"]["app_gpu_mem_mb"],
            "MB GPU",
        )

        print(f"[4/9] Scene 2b: Slide changes (latency + black frames + CPU, {args.runs} x 20 changes)...")
        api_call(control_port, "POST", "/dispatch", {"type": "selectDeck", "deckId": "deck-img"})
        time.sleep(2.0)
        trans_results = []
        trans_sys = []
        for r in range(args.runs):
            sys_box: list[dict] = []
            t = threading.Thread(
                target=lambda: sys_box.append(sample_run(proc.pid, 10, gpu)),
                daemon=True,
            )
            t.start()
            tr = api_call(control_port, "POST", "/bench/transitions?count=20&interval_ms=450", timeout=60.0)
            t.join()
            trans_results.append(tr)
            if sys_box:
                trans_sys.append(sys_box[0])
        results["scene_2b_transitions"] = {
            "runs": trans_results,
            "median_latency_ms": round(statistics.median([r["median_ms"] for r in trans_results]), 2),
            "total_black_frames": sum(r["black_frames"] for r in trans_results),
            "total_wgc_frames": sum(r["total_wgc_frames"] for r in trans_results),
            "system": agg_runs(trans_sys) if trans_sys else None,
        }
        print("  transitions:", results["scene_2b_transitions"]["median_latency_ms"], "ms median, black_frames=", results["scene_2b_transitions"]["total_black_frames"])

        print(f"[5/9] Scene 4: Video file live ({args.runs} x {args.seconds}s + {args.runs} x {args.smooth_seconds}s smoothness)...")
        api_call(control_port, "POST", "/dispatch", {"type": "selectDeck", "deckId": "deck-video"})
        api_call(control_port, "POST", "/dispatch", {"type": "goto", "index": 1})
        api_call(control_port, "POST", "/dispatch", {"type": "mediaLoop", "on": True})
        time.sleep(5.0)
        vid_sys = [sample_run(proc.pid, args.seconds, gpu) for _ in range(args.runs)]
        # Video Test.mp4 is 1280x720 scaled 1.5x to 1920x1080 -> 32 px blocks become 48 px.
        vid_smooth = [
            api_call(
                control_port,
                "POST",
                f"/bench/capture?mode=wgc&seconds={args.smooth_seconds}&fps=25&block_px=48&omt=0",
                timeout=60.0,
            )["stats"]
            for _ in range(args.runs)
        ]
        results["scene_4_video"] = {
            "system": agg_runs(vid_sys),
            "smoothness": agg_runs(vid_smooth),
        }
        print(
            "  video:",
            results["scene_4_video"]["system"]["app_private_mb"],
            "MB,",
            results["scene_4_video"]["system"]["app_gpu_3d_pct"],
            "% GPU3D,",
            results["scene_4_video"]["system"]["app_gpu_decode_pct"],
            "% Dec,",
            results["scene_4_video"]["smoothness"]["dropped_frames"],
            "dropped",
        )

        print(f"[6/9] Scene 5: Moving web page live ({args.runs} x {args.seconds}s + {args.runs} x {args.smooth_seconds}s smoothness)...")
        api_call(control_port, "POST", "/dispatch", {"type": "selectDeck", "deckId": "deck-web"})
        time.sleep(5.0)
        web_sys = [sample_run(proc.pid, args.seconds, gpu) for _ in range(args.runs)]
        web_smooth = [
            api_call(
                control_port,
                "POST",
                f"/bench/capture?mode=wgc&seconds={args.smooth_seconds}&fps=30&block_px=32&omt=0",
                timeout=60.0,
            )["stats"]
            for _ in range(args.runs)
        ]
        results["scene_5_web"] = {
            "system": agg_runs(web_sys),
            "smoothness": agg_runs(web_smooth),
        }
        print(
            "  web:",
            results["scene_5_web"]["system"]["app_private_mb"],
            "MB,",
            results["scene_5_web"]["system"]["app_gpu_3d_pct"],
            "% GPU3D,",
            results["scene_5_web"]["smoothness"]["dropped_frames"],
            "dropped",
        )

        print(f"[7/9] Question 2: OMT capture candidates A/B/C with real libomt.dll (3 x {args.smooth_seconds}s each)...")
        omt_start = api_call(control_port, "POST", "/omt/start?name=Bridgecast-Proto")
        omt_candidates = {"omt_start": omt_start}
        for mode, fps in [("capture_preview", 30), ("wgc", 30), ("rust_render", 30), ("rust_render", 60)]:
            label = f"{mode}_{fps}fps"
            print(f"  candidate {label}...")
            c_stats = []
            c_sys = []
            for _ in range(args.runs):
                sys_box = []
                t = threading.Thread(
                    target=lambda: sys_box.append(sample_run(proc.pid, max(5, args.smooth_seconds - 2), gpu)),
                    daemon=True,
                )
                t.start()
                r = api_call(
                    control_port,
                    "POST",
                    f"/bench/capture?mode={mode}&seconds={args.smooth_seconds}&fps={fps}&omt=1",
                    timeout=90.0,
                )
                t.join()
                c_stats.append(r["stats"])
                if sys_box:
                    c_sys.append(sys_box[0])
            omt_candidates[label] = {
                "capture": agg_runs(c_stats),
                "system": agg_runs(c_sys) if c_sys else None,
            }
            print(
                f"    {label}: fps_shown={omt_candidates[label]['capture']['fps_shown']['median']}, "
                f"dropped={omt_candidates[label]['capture']['dropped_frames']['median']}, "
                f"cap_ms={omt_candidates[label]['capture']['capture_ms_median']['median']}"
            )
        api_call(control_port, "POST", "/omt/stop")
        results["omt_candidates"] = omt_candidates

        print(f"[8/9] Scene 3: PowerPoint via ppt-bridge.exe unchanged ({args.runs} x {args.seconds}s)...")
        api_call(control_port, "POST", "/dispatch", {"type": "selectDeck", "deckId": "deck-ppt"})
        ppt_open = api_call(control_port, "POST", "/ppt/open", {"deckId": "deck-ppt"}, timeout=90.0)
        time.sleep(2.0)
        # Advance to slide 2 (embedded video slide) and start video with Next
        api_call(control_port, "POST", "/ppt/next", {"deckId": "deck-ppt"})
        time.sleep(1.0)
        api_call(control_port, "POST", "/ppt/next", {"deckId": "deck-ppt"})
        time.sleep(3.0)
        ppt_sys = [sample_run(proc.pid, args.seconds, gpu) for _ in range(args.runs)]
        ppt_cap = api_call(
            control_port,
            "POST",
            f"/bench/capture?mode=wgc&target=ppt&seconds={args.smooth_seconds}&fps=25&omt=0",
            timeout=60.0,
        )
        api_call(control_port, "POST", "/ppt/close")
        results["scene_3_ppt"] = {
            "open": ppt_open,
            "system": agg_runs(ppt_sys),
            "mirror_capture": ppt_cap,
        }
        print("  ppt:", results["scene_3_ppt"]["system"]["app_private_mb"], "MB app,", results["scene_3_ppt"]["system"]["ppt_private_mb"], "MB PowerPoint")

        print("[9/9] Question 3: Verifying ppt-bridge, web-bridge, key-bridge JSON-line protocols...")
        results["helpers_verify"] = api_call(control_port, "GET", "/helpers/verify", timeout=120.0)
        print("  helpers:", {k: v.get("ok") for k, v in results["helpers_verify"]["helpers"].items()})

    finally:
        gpu.close()
        try:
            api_call(control_port, "POST", "/quit", timeout=5.0)
        except Exception:
            proc.terminate()
        try:
            proc.wait(timeout=8.0)
        except subprocess.TimeoutExpired:
            proc.kill()
        srv.shutdown()

    args.out.write_text(json.dumps(results, indent=2), encoding="utf-8")
    print(f"\nSaved benchmark results to {args.out}")


if __name__ == "__main__":
    main()
