#!/usr/bin/env bash
# Jibri post-recording finalize hook -> notifies JitsiDeck when a recording completes
set -euo pipefail

RECORDINGS_DIR="${1:-}"
if [[ -z "$RECORDINGS_DIR" || ! -d "$RECORDINGS_DIR" ]]; then
  echo "[JitsiDeck finalize] Recording directory not provided or missing"
  exit 0
fi

VIDEO_FILE="$(find "$RECORDINGS_DIR" -maxdepth 1 -type f \( -name '*.mp4' -o -name '*.webm' \) | head -n 1 || true)"
if [[ -z "$VIDEO_FILE" ]]; then
  echo "[JitsiDeck finalize] No video file found in $RECORDINGS_DIR"
  exit 0
fi

FILENAME="$(basename "$VIDEO_FILE")"
JIBRI_SESSION_ID="$(basename "$RECORDINGS_DIR")"
FILE_SIZE="$(stat -c%s "$VIDEO_FILE" 2>/dev/null || echo 0)"
META_FILE="$RECORDINGS_DIR/metadata.json"

ROOM_SLUG=""
if [[ -f "$META_FILE" ]]; then
  ROOM_SLUG="$(sed -n 's/.*"meeting_url"[[:space:]]*:[[:space:]]*"[^"]*\/\([^"?/]*\).*/\1/p' "$META_FILE" | head -n 1 || true)"
fi
if [[ -z "$ROOM_SLUG" ]]; then
  ROOM_SLUG="${FILENAME%%_*}"
fi

WEBHOOK_URL="${JITSIDECK_WEBHOOK_URL:-http://jitsideck:4000/api/webhooks/jibri}"
SECRET="${WEBHOOK_SECRET:-}"

echo "[JitsiDeck finalize] Reporting recording $FILENAME (room=$ROOM_SLUG, size=$FILE_SIZE) -> $WEBHOOK_URL"

curl -fsS -X POST "$WEBHOOK_URL" \
  -H "Content-Type: application/json" \
  -H "X-JitsiDeck-Secret: ${SECRET}" \
  -d "{
    \"eventType\": \"recording.completed\",
    \"roomSlug\": \"${ROOM_SLUG}\",
    \"filename\": \"${FILENAME}\",
    \"fileSizeBytes\": ${FILE_SIZE},
    \"jibriSessionId\": \"${JIBRI_SESSION_ID}\"
  }" || echo "[JitsiDeck finalize] Warning: failed to notify JitsiDeck webhook"
