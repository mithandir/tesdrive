#!/usr/bin/env bash
set -euo pipefail
OUT="${1:-$(dirname "$0")/../server/test/fixtures/media}"
mkdir -p "$OUT"
ffmpeg -y -loglevel error -f lavfi -i testsrc2=size=640x360:rate=30 -t 10 \
  -c:v libx264 -profile:v main -pix_fmt yuv420p -g 30 -an -movflags +faststart "$OUT/demo-video.mp4"
ffmpeg -y -loglevel error -f lavfi -i sine=frequency=440:sample_rate=44100 -t 10 \
  -c:a aac -b:a 128k -movflags +faststart "$OUT/demo-audio.m4a"
ffmpeg -y -loglevel error -f lavfi -i testsrc2=size=640x360:rate=30 \
  -f lavfi -i sine=frequency=440:sample_rate=44100 \
  -f lavfi -i sine=frequency=880:sample_rate=44100 -t 12 \
  -map 0:v -map 1:a -map 2:a -c:v libx264 -profile:v main -pix_fmt yuv420p -g 30 \
  -c:a aac -b:a 128k -metadata:s:a:0 language=eng -metadata:s:a:0 title=English \
  -metadata:s:a:1 language=ger -metadata:s:a:1 title=Deutsch "$OUT/demo-multi.mkv"
cat > "$OUT/demo.vtt" <<'VTT'
WEBVTT

00:00.500 --> 00:03.000
Hello subtitle

00:03.500 --> 00:06.000
Second line

00:06.500 --> 00:11.000
Third line
VTT
echo "fixtures written to $OUT"
