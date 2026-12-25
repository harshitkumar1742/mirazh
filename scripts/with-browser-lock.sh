#!/bin/sh
# Serialises headless-Chrome runs across all agents on this machine.
# Usage: scripts/with-browser-lock.sh node scripts/shots.mjs ...
LOCK=/private/tmp/claude-501/mirazh-browser.lock
while ! mkdir "$LOCK" 2>/dev/null; do
  # break a stale lock older than 6 minutes
  if [ -n "$(find "$LOCK" -maxdepth 0 -mmin +6 2>/dev/null)" ]; then rmdir "$LOCK" 2>/dev/null; fi
  sleep 3
done
trap 'rmdir "$LOCK" 2>/dev/null' EXIT INT TERM
"$@"
