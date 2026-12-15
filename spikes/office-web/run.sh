#!/usr/bin/env bash
# Virtual display + remote view + sound for the spike. Everything listens on 127.0.0.1 only.
#
#   ./run.sh start        Xvnc :90 (VNC auth password, 127.0.0.1:5990), openbox, PulseAudio
#                         (null sink, own socket), noVNC on 127.0.0.1:6080
#   ./run.sh app [url]    start the Electron harness on that display (default: Microsoft sign-in page)
#   ./run.sh status
#   ./run.sh stop-app     stop only the harness
#   ./run.sh stop         stop the harness and everything `start` made
#
# It never touches other services. It does not open a firewall port or add a tunnel route.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
STATE="${SPIKE_STATE:-$HOME/.cache/bridgecast-office-spike}"
D=90
VNC_PORT=5990
WEB_PORT=6080
GEOMETRY="${SPIKE_GEOMETRY:-1920x1200}"
export DISPLAY=":$D"
mkdir -p "$STATE" "$HERE/out"
chmod 700 "$STATE"

alive() { [ -f "$STATE/$1.pid" ] && kill -0 "$(cat "$STATE/$1.pid")" 2>/dev/null; }
stopone() {
  if alive "$1"; then kill "$(cat "$STATE/$1.pid")" 2>/dev/null || true; fi
  rm -f "$STATE/$1.pid"
}

start() {
  if [ ! -f "$STATE/vnc.passwd" ]; then
    # VNC passwords are 8 characters at most: random, kept in a file only the owner can read.
    pw="$(LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c 8)"
    printf '%s' "$pw" >"$STATE/vnc-password.txt"
    printf '%s\n' "$pw" | vncpasswd -f >"$STATE/vnc.passwd"
    chmod 600 "$STATE/vnc.passwd" "$STATE/vnc-password.txt"
  fi
  if ! alive xvnc; then
    rm -f "/tmp/.X11-unix/X$D" "/tmp/.X$D-lock"
    Xvnc ":$D" -geometry "$GEOMETRY" -depth 24 -rfbport "$VNC_PORT" -localhost yes \
      -rfbauth "$STATE/vnc.passwd" -SecurityTypes VncAuth -nolisten tcp \
      >"$STATE/xvnc.log" 2>&1 &
    echo $! >"$STATE/xvnc.pid"
    for _ in $(seq 1 50); do [ -S "/tmp/.X11-unix/X$D" ] && break; sleep 0.1; done
  fi
  if ! alive openbox; then
    openbox >"$STATE/openbox.log" 2>&1 &
    echo $! >"$STATE/openbox.pid"
  fi
  if ! alive pulse; then
    rm -f "$STATE/pulse.sock"
    PULSE_RUNTIME_PATH="$STATE/pulse" pulseaudio -n --daemonize=no --exit-idle-time=-1 --log-target="file:$STATE/pulse.log" \
      -L "module-null-sink sink_name=spike sink_properties=device.description=Spike" \
      -L "module-native-protocol-unix auth-anonymous=1 socket=$STATE/pulse.sock" &
    echo $! >"$STATE/pulse.pid"
    sleep 1
  fi
  if ! alive novnc; then
    websockify --web /usr/share/novnc "127.0.0.1:$WEB_PORT" "127.0.0.1:$VNC_PORT" >"$STATE/novnc.log" 2>&1 &
    echo $! >"$STATE/novnc.pid"
  fi
  sleep 1
  status
}

app_start() {
  alive app && { echo "harness already running"; return; }
  [ -d "$HERE/node_modules/electron/dist" ] || { echo "run ./setup.sh first"; exit 1; }
  start >/dev/null
  rm -f "$HERE/out/MEMGUARD-TRIPPED"
  cd "$HERE"
  SPIKE_URL="${1:-${SPIKE_URL:-https://login.live.com/}}" PULSE_SERVER="unix:$STATE/pulse.sock" \
    nohup node_modules/electron/dist/electron . --ozone-platform=x11 --disable-gpu --disable-dev-shm-usage \
    >"$STATE/app.log" 2>&1 &
  echo $! >"$STATE/app.pid"
  # Second memory guard, independent of the harness: free memory + swap under 400 MB stops it.
  (
    pid="$(cat "$STATE/app.pid")"
    while kill -0 "$pid" 2>/dev/null; do
      free_mb="$(awk '/^MemAvailable:/{a=$2}/^SwapFree:/{s=$2}END{print int((a+s)/1024)}' /proc/meminfo)"
      if [ "$free_mb" -lt 400 ]; then
        echo "$(date -Is) MEMGUARD (run.sh): $free_mb MB < 400 MB, stopping harness" >>"$HERE/out/spike.log"
        touch "$HERE/out/MEMGUARD-TRIPPED"
        kill "$pid" 2>/dev/null || true
        break
      fi
      sleep 3
    done
  ) >/dev/null 2>&1 &
  echo "harness started (pid $(cat "$STATE/app.pid")), log: $STATE/app.log and out/spike.log"
}

status() {
  for n in xvnc openbox pulse novnc app; do
    if alive "$n"; then echo "$n: running (pid $(cat "$STATE/$n.pid"))"; else echo "$n: stopped"; fi
  done
  echo "listening (this display stack only):"
  ss -ltn 2>/dev/null | awk -v a="127.0.0.1:$VNC_PORT" -v b="127.0.0.1:$WEB_PORT" -v c="127.0.0.1:9333" '$4==a||$4==b||$4==c{print "  "$4}'
  echo "remote view: http://127.0.0.1:$WEB_PORT/vnc.html?autoconnect=1&resize=scale  (password: $STATE/vnc-password.txt)"
}

case "${1:-}" in
  start) start ;;
  app) shift; app_start "$@" ;;
  status) status ;;
  stop-app) stopone app ;;
  stop) stopone app; stopone novnc; stopone pulse; stopone openbox; stopone xvnc; echo stopped ;;
  *) sed -n '2,12p' "$0"; exit 2 ;;
esac
