#!/usr/bin/env bash
# Independent memory guard for the harness: MemAvailable + SwapFree under 400 MB stops it.
# usage: memguard.sh <pid-of-harness> <spike-dir>
pid="$1"; dir="$2"
while kill -0 "$pid" 2>/dev/null; do
  free_mb="$(awk '/^MemAvailable:/{a=$2}/^SwapFree:/{s=$2}END{print int((a+s)/1024)}' /proc/meminfo)"
  if [ "$free_mb" -lt 400 ]; then
    echo "$(date -Is) MEMGUARD (memguard.sh): $free_mb MB < 400 MB, stopping harness" >>"$dir/out/spike.log"
    touch "$dir/out/MEMGUARD-TRIPPED"
    kill "$pid" 2>/dev/null || true
    break
  fi
  sleep 3
done
