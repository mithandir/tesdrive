#!/usr/bin/env bash
set -euo pipefail
OUT="${1:-$(dirname "$0")/../server/test/fixtures/media}"
mkdir -p "$OUT"
ffmpeg -y -loglevel error -f lavfi -i testsrc2=size=640x360:rate=30 -t 10 \
  -c:v libx264 -profile:v main -pix_fmt yuv420p -g 30 -an -movflags +faststart "$OUT/demo-video.mp4"
ffmpeg -y -loglevel error -f lavfi -i sine=frequency=440:sample_rate=44100 -t 10 \
  -c:a aac -b:a 128k -movflags +faststart "$OUT/demo-audio.m4a"
echo "fixtures written to $OUT"
