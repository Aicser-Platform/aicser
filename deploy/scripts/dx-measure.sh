#!/usr/bin/env bash
# Print memory and disk pressure for the local dev loop as one pasteable block.
#
# Read-only: it starts nothing, stops nothing and deletes nothing. It does not wake
# a sleeping Kiri VM unless DX_MEASURE_DISK=1.
#
# Measure under a defined condition so the numbers are comparable:
#   no containers running (Kiri VM asleep), `cd client && npm run dev:turbo:lite` running,
#   /dashboards open, unrelated heavy apps closed.
#
# Note: the Memory column in Activity Monitor is not RSS. It counts compressed
# and swapped pages too, which is why a `next-server` at 123 MB RSS can show as
# 6 GB there. Swap and compressed pages below are the numbers that matter.
# The Next.js block prints both: footprint (what Activity Monitor shows, and what
# the dev:turbo:lite watchdog compares with DEV_WATCHDOG_MAX_MB) and RSS.

set -uo pipefail

line() { printf '\n== %s ==\n' "$1"; }

printf 'dx-measure · %s · %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$(hostname -s)"

line "Swap"
sysctl -n vm.swapusage 2>/dev/null || echo "sysctl vm.swapusage unavailable (macOS only)"

line "Physical memory"
if command -v sysctl >/dev/null 2>&1; then
  total_bytes=$(sysctl -n hw.memsize 2>/dev/null || echo 0)
  awk -v t="$total_bytes" 'BEGIN { if (t > 0) printf "Total: %.2f GB\n", t / 1073741824 }'
fi

if command -v vm_stat >/dev/null 2>&1; then
  vm_stat | awk '
    /page size of/ { gsub(/[^0-9]/, "", $8); ps = $8 }
    /Pages occupied by compressor/ { gsub(/\./, "", $5); comp = $5 }
    /Pages free/ { gsub(/\./, "", $3); free = $3 }
    /Pages wired down/ { gsub(/\./, "", $4); wired = $4 }
    END {
      if (ps == "") ps = 16384
      printf "Compressed: %.2f GB\n", comp * ps / 1073741824
      printf "Wired:      %.2f GB\n", wired * ps / 1073741824
      printf "Free:       %.2f GB\n", free * ps / 1073741824
    }'
else
  echo "vm_stat unavailable (macOS only)"
fi

line "Top 10 processes by RSS"
ps -eo pid,rss,comm | sort -k2 -rn | head -11 | awk '
  NR == 1 { printf "%8s %10s  %s\n", "PID", "RSS (MB)", "COMMAND"; next }
  { cmd = $3; for (i = 4; i <= NF; i++) cmd = cmd " " $i
    printf "%8s %10.1f  %s\n", $1, $2 / 1024, substr(cmd, 1, 70) }'

line "Next.js dev server (footprint = Activity Monitor Memory column)"
# next-server's process title is "next-server (vX)"; the parent `next dev` is a node process.
next_pids=$(ps -eo pid=,command= | awk '$2 ~ /^next-server/ || ($2 ~ /(^|\/)node$/ && /next\/dist\/bin\/next|\.bin\/next /) { print $1 }')
if [ -z "$next_pids" ]; then
  echo "no next dev / next-server process running"
else
  printf "%8s %12s %10s  %s\n" "PID" "FOOTPRINT" "RSS (MB)" "COMMAND"
  for pid in $next_pids; do
    rss_kb=$(ps -o rss= -p "$pid" 2>/dev/null | tr -d ' ')
    [ -z "$rss_kb" ] && continue
    fp="n/a"
    if command -v footprint >/dev/null 2>&1; then
      fp=$(footprint -p "$pid" 2>/dev/null | sed -n 's/.*Footprint: \([0-9.]* [KMGT]*B\).*/\1/p' | head -1)
      [ -z "$fp" ] && fp="n/a"
    fi
    cmd=$(ps -o command= -p "$pid" 2>/dev/null | cut -c1-60)
    printf "%8s %12s %10.1f  %s\n" "$pid" "$fp" "$(echo "$rss_kb" | awk '{ print $1 / 1024 }')" "$cmd"
  done
fi

line "Container VM (Kiri)"
# Kiri runs its VM in Apple's Virtualization framework and sleeps it after 60 s idle.
vm_pid=""
for p in $(pgrep -f com.apple.Virtualization.VirtualMachine 2>/dev/null); do
  # Capture first: with pipefail, `grep -q` closing the pipe early makes lsof's SIGPIPE fail the test.
  files=$(lsof -p "$p" 2>/dev/null || true)
  case "$files" in *Kiri/vm/data.img*) vm_pid=$p; break ;; esac
done
[ -f "$HOME/.kiri/vm.json" ] && echo "Config: $(cat "$HOME/.kiri/vm.json")"
if [ -n "$vm_pid" ]; then
  vm_fp=$(footprint -p "$vm_pid" 2>/dev/null | sed -n 's/.*Footprint: \([0-9.]* [KMGT]*B\).*/\1/p' | head -1)
  vm_rss=$(ps -o rss= -p "$vm_pid" | awk '{ printf "%.1f", $1 / 1024 }')
  echo "Running: pid $vm_pid, footprint ${vm_fp:-n/a}, RSS ${vm_rss} MB"
  echo "Containers running: $(docker ps -q 2>/dev/null | wc -l | tr -d ' ')"
else
  echo "Asleep or stopped"
fi

line "Container disk"
# `docker system df` wakes a sleeping Kiri VM, which would skew the memory numbers above.
if [ -n "$vm_pid" ] || [ "${DX_MEASURE_DISK:-0}" = "1" ]; then
  docker system df 2>/dev/null || echo "docker system df failed"
  du -sh "$HOME/Library/Application Support/Kiri" 2>/dev/null | awk '{ print "Kiri data on disk: " $1 }'
else
  echo "skipped: VM asleep (DX_MEASURE_DISK=1 wakes it and measures anyway)"
fi

printf '\n'
