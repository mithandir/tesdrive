#!/bin/sh
"$YTDLP_BIN" -U >/dev/null 2>&1 || echo "yt-dlp update skipped"
exec "$@"
