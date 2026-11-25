#!/usr/bin/env bash
# Print memory and disk pressure for the local dev loop as one pasteable block.
#
# Read-only: it starts nothing, stops nothing and deletes nothing.
#
# Measure under a defined condition so the numbers are comparable:
#   Podman VM stopped, `cd client && npm run dev:turbo:lite` running,
#   /dashboards open, unrelated heavy apps closed.
#
# Note: the Memory column in Activity Monitor is not RSS. It counts compressed
# and swapped pages too, which is why a `next-server` at 123 MB RSS can show as
# 6 GB there. Swap and compressed pages below are the numbers that matter.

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

line "Podman VM"
if command -v podman >/dev/null 2>&1; then
  podman machine list
else
  echo "podman not installed"
fi

line "Podman disk"
if command -v podman >/dev/null 2>&1; then
  podman system df || echo "podman system df failed (is the VM running?)"
fi

printf '\n'
