#!/bin/bash
# Lets the hosted console reach a local Lighthouse validator API on port 5062, then checks it.
# Usage: bash allow-console.sh [console URL]
# NODE_SCRIPT must be the start script whose `lighthouse vc` command contains `--http-port 5062`.
set -euo pipefail

NODE="${NODE_SCRIPT:-$HOME/ethereum-mainnet/node.sh}"
RUN="$(dirname "$NODE")/run"
TOKEN_FILE="${LIGHTHOUSE_TOKEN_FILE:-$HOME/.lighthouse/mainnet/validators/api-token.txt}"
API="http://127.0.0.1:5062"

url="${1:-}"
if [ -z "$url" ]; then
  read -r -p "Paste the console address from your browser's address bar: " url
fi
url=${url//[\"\']/}
origin=$(printf '%s' "$url" | perl -ne 'print lc $1 if m{^\s*(https?://[^/?#\s]+)}i')
if ! printf '%s' "$origin" | grep -Eq '^https?://[a-z0-9.-]+(:[0-9]+)?$'; then
  echo "That is not a website address: $url"
  exit 1
fi
origins="$origin"
[ "$origin" = "http://localhost:8080" ] || origins="$origin,http://localhost:8080"

if [ ! -f "$NODE" ]; then
  echo "Not found: $NODE"
  exit 1
fi
count=$(grep -c -- '--http-port 5062' "$NODE" || true)
if [ "$count" != 1 ]; then
  echo "Expected one '--http-port 5062' in $NODE, found $count. Nothing changed:"
  grep -n -- '5062' "$NODE" || true
  exit 1
fi

[ -e "$NODE.bak" ] || cp "$NODE" "$NODE.bak"
previous=$(mktemp)
cp "$NODE" "$previous"
ORIGINS="$origins" perl -pi -e \
  's{--http-port 5062(?: --http-allow-origin(?: [A-Za-z0-9.:/,*-]+)?)?}{--http-port 5062 --http-allow-origin $ENV{ORIGINS}}' \
  "$NODE"
if ! bash -n "$NODE"; then
  cp "$previous" "$NODE"
  rm -f "$previous"
  echo "The edit broke $NODE, so it was restored. Nothing else changed."
  exit 1
fi
rm -f "$previous"
echo "Allowed browser origins: $origins (original saved as $NODE.bak)"
grep -n -- '--http-allow-origin' "$NODE"

if [ -f "$RUN/vc.pid" ]; then
  pid=$(cat "$RUN/vc.pid")
  if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
    echo "Restarting the validator client (pid $pid); geth and the beacon node keep running..."
    kill -TERM "$pid"
    for _ in $(seq 1 90); do
      kill -0 "$pid" 2>/dev/null || break
      sleep 2
    done
    if kill -0 "$pid" 2>/dev/null; then
      echo "The validator client did not stop within 3 minutes. Run this script again later."
      exit 1
    fi
  fi
fi
bash "$NODE" start

echo "Waiting for the validator API on port 5062..."
for _ in $(seq 1 60); do
  curl -s -o /dev/null "$API/lighthouse/auth" && break
  sleep 2
done

preflight=$(curl -s -o /dev/null -w '%{http_code}' -X OPTIONS \
  -H "Origin: $origin" \
  -H 'Access-Control-Request-Method: POST' \
  -H 'Access-Control-Request-Headers: authorization,content-type' \
  "$API/eth/v1/keystores" || true)
if [ "$preflight" = 200 ]; then
  echo "Browser access from $origin: allowed"
else
  echo "Browser access from $origin: blocked (HTTP $preflight). Check: bash $NODE status"
fi

if [ ! -r "$TOKEN_FILE" ]; then
  echo "Token file not found: $TOKEN_FILE"
  exit 1
fi
response=$(printf 'Authorization: Bearer %s\n' "$(tr -d '[:space:]' < "$TOKEN_FILE")" |
  curl -s -w '\n%{http_code}' -H @- "$API/eth/v1/keystores" || true)
status=$(printf '%s\n' "$response" | tail -n 1)
if [ "$status" = 200 ]; then
  loaded=$(printf '%s' "$response" | perl -ne '$n += () = /"validating_pubkey"/g; END { print $n + 0 }')
  echo "Bearer token: works. Validators loaded in this client: $loaded"
  echo "In the console use $API and paste only the text inside $TOKEN_FILE (no 'Bearer')."
else
  echo "Bearer token check failed (HTTP $status)."
fi
