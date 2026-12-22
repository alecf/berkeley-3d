#!/bin/bash
# usage: sheet.sh dir out.jpg name...   -> 2-column contact sheet for quick review
d=$1; o=$2; shift 2; a=(); f=""; n=0; for s in "$@"; do a+=(-i "$d/$s.jpg"); f+="[$n]scale=1000:-1[v$n];"; n=$((n+1)); done
l=""; for ((i=0;i<n;i++)); do f+="[v$i]"; l+="$([ $i -gt 0 ] && echo '|')$([ $((i%2)) = 1 ] && echo w0 || echo 0)_$([ $((i/2)) = 0 ] && echo 0 || for ((r=0;r<i/2;r++)); do printf "%sh0" "$([ $r -gt 0 ] && echo +)"; done)"; done
ffmpeg -y -loglevel error "${a[@]}" -filter_complex "${f}xstack=inputs=$n:layout=$l" -frames:v 1 -q:v 3 "$o"
