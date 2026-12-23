#!/usr/bin/env bash
# Watches local traffic to the Lighthouse validator API and reports whether the browser
# sends the same bearer token as api-token.txt. Tokens are compared, never printed.
#
# Usage: bash check-browser-token.sh
#   LIGHTHOUSE_TOKEN_FILE=/path/api-token.txt  token file (default: mainnet)
#   LIGHTHOUSE_VC_PORT=5062                     validator API port
set -u

TOKEN_FILE=${LIGHTHOUSE_TOKEN_FILE:-"$HOME/.lighthouse/mainnet/validators/api-token.txt"}
PORT=${LIGHTHOUSE_VC_PORT:-5062}

die() {
  printf 'Error: %s\n' "$*" >&2
  exit 1
}

case $PORT in '' | *[!0-9]*) die "LIGHTHOUSE_VC_PORT must be a number" ;; esac
[ -r "$TOKEN_FILE" ] || die "cannot read $TOKEN_FILE"
token=$(tr -d '[:space:]' < "$TOKEN_FILE")
[ -n "$token" ] || die "$TOKEN_FILE is empty"
command -v tcpdump > /dev/null 2>&1 || die "tcpdump is not installed"

if ifconfig lo0 > /dev/null 2>&1; then iface=lo0; else iface=lo; fi

run=
if [ "$(id -u)" -ne 0 ]; then
  echo "Enter your computer login password if asked. It is needed to watch local port $PORT; nothing is sent anywhere."
  sudo -v || die "sudo failed"
  run=sudo
fi

trap 'echo; echo "Stopped. No request with a token reached Lighthouse on port $PORT, so the page did not send it to http://127.0.0.1:$PORT."; exit 130' INT

echo
echo "Watching port $PORT. Now click 'Load validators from Lighthouse' in your browser."
echo "If no 'Seen:' line appears within 15 seconds of clicking, press Ctrl+C."

# Prints the page origin and the Authorization header of the first request that has one.
# tcpdump -A prints each HTTP header on its own line; a blank line ends the headers.
captured=$($run tcpdump -i "$iface" -l -n -A -s 0 "tcp dst port $PORT" 2> /dev/null | LC_ALL=C awk '
  { sub(/\r$/, "") }
  match($0, /(GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD) \/[^ ]* HTTP\/1\.[01]$/) {
    req = substr($0, RSTART)
    sub(/ HTTP\/1\.[01]$/, "", req)
    origin = "(no Origin header)"; auth = ""; hasauth = 0; inreq = 1
    next
  }
  !inreq { next }
  tolower(substr($0, 1, 8)) == "origin: " { origin = substr($0, 9); next }
  tolower(substr($0, 1, 15)) == "authorization: " { auth = substr($0, 16); hasauth = 1; next }
  $0 == "" {
    inreq = 0
    print "Seen: " req " from " origin (hasauth ? " (with token)" : " (no token)") | "cat 1>&2"
    close("cat 1>&2")
    if (hasauth) { print origin; print auth; exit }
  }
')
trap - INT

[ -n "$captured" ] || die "no request with a token was captured"
origin=${captured%%$'\n'*}
sent=${captured#*$'\n'}

echo
echo "Page origin: $origin"
if [ "$sent" = "Bearer $token" ]; then
  echo "RESULT: MATCH. The browser sends the correct token from $TOKEN_FILE."
  echo "Lighthouse accepts it; reload the page and click Load again."
  exit 0
fi

echo "RESULT: MISMATCH. The browser does NOT send the token in $TOKEN_FILE."
for f in "$TOKEN_FILE".revoked.* "$HOME"/.lighthouse/*/validators/api-token.txt*; do
  [ -f "$f" ] || continue
  [ "$f" = "$TOKEN_FILE" ] && continue
  if [ "$sent" = "Bearer $(tr -d '[:space:]' < "$f")" ]; then
    echo "It sends the OLD token from $f."
    break
  fi
done
case $sent in
  "Bearer "*) value=${sent#Bearer } ;;
  *) value=$sent; echo "The header does not start with 'Bearer '." ;;
esac
echo "Browser token: ${#value} characters. Correct token: ${#token} characters."
case $value in *[[:space:]]*) echo "The browser token contains spaces, so pasted text (not the token) is in the token box." ;; esac
case $value in [Bb]earer*) echo "The token box contains the word 'Bearer'; paste only the token." ;; esac
echo "Fix: in Terminal run"
echo "  tr -d '[:space:]' < $TOKEN_FILE | pbcopy"
echo "then click the 'Keymanager API Bearer Token' box, press Cmd+A, Cmd+V, and click Load."
exit 2
