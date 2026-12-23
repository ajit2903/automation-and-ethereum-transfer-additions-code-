#!/bin/bash
# Lets the hosted console reach a local Lighthouse validator API on port 5062, then checks it.
# Usage: bash allow-console.sh [--rotate-token] [console URL]
# Requires the node.sh launcher with run/vc.pid and an idempotent start command.
set -euo pipefail

NODE="${NODE_SCRIPT:-$HOME/ethereum-mainnet/node.sh}"
RUN="$(dirname "$NODE")/run"
TOKEN_FILE="${LIGHTHOUSE_TOKEN_FILE:-$HOME/.lighthouse/mainnet/validators/api-token.txt}"
API="http://127.0.0.1:5062"

die() {
  echo "$1" >&2
  exit 1
}

local_curl() {
  curl -q --noproxy '*' --connect-timeout 2 --max-time 5 -sS "$@"
}

check_client() {
  [ -r "$RUN/vc.pid" ] || die "Missing $RUN/vc.pid. Check the original validator client with: bash \"$NODE\" status"
  pid=$(cat "$RUN/vc.pid")
  [[ "$pid" =~ ^[1-9][0-9]*$ ]] && [ "$pid" -gt 1 ] || die "Invalid validator PID."
  ps -ww -p "$pid" -o command= | grep -Eq '^([^[:space:]]*/)?lighthouse[[:space:]]+(.*[[:space:]])?(vc|validator_client)([[:space:]]|$)' ||
    die "The recorded PID is not a Lighthouse validator client. Check: bash \"$NODE\" status"
  [ "$(lsof -nP -t -iTCP:5062 -sTCP:LISTEN)" = "$pid" ] ||
    die "The recorded validator client is not the sole listener on port 5062. Check: bash \"$NODE\" status"
  local_curl -f "$API/lighthouse/auth" | perl -MJSON::PP -MCwd=abs_path -0777 -e '
    my $path = eval { decode_json(<STDIN>)->{token_path} };
    exit 1 unless $path && -f $ARGV[0] && abs_path($ARGV[0]) eq $path;
  ' "$TOKEN_FILE" || die "Lighthouse did not confirm the configured token file. Check $API/lighthouse/auth."
}

rotate=false
if [ "${1:-}" = "--rotate-token" ]; then
  rotate=true
  shift
fi
url="${1:-}"
if [ -z "$url" ]; then
  read -r -p "Paste the trusted dashboard URL (not a wallet, token or port 5062): " url
fi
origin=$(printf '%s' "$url" | perl -ne '
  if (m{^\s*["\x27]?(https?://[a-z0-9.-]+(?::\d+)?)(?:[/?#]|["\x27]?\s*$)}i) {
    my $origin = lc $1;
    $origin =~ s/:443$// if $origin =~ /^https:/;
    $origin =~ s/:80$// if $origin =~ /^http:/;
    print $origin;
  }')
[[ "$origin" =~ ^https://[a-z0-9.-]+(:[0-9]+)?$ || "$origin" =~ ^http://(localhost|127\.0\.0\.1)(:[0-9]+)?$ ]] &&
  [[ "$origin" != *:5062 && "$origin" != *:5052 && "$origin" != https://github.com ]] ||
  die "Use the HTTPS dashboard URL or http://localhost:8080, not the API or GitHub."
origins="$origin"
[ "$origin" = "http://localhost:8080" ] || origins="$origin,http://localhost:8080"

[ -f "$NODE" ] && [ ! -L "$NODE" ] || die "Expected a regular launcher at $NODE."
check_client
if [ "$rotate" = true ]; then
  [ "$TOKEN_FILE" = "$HOME/.lighthouse/mainnet/validators/api-token.txt" ] &&
    [ -O "$TOKEN_FILE" ] && [ ! -L "$TOKEN_FILE" ] && [ -w "$(dirname "$TOKEN_FILE")" ] ||
    die "Automatic rotation requires your own default mainnet api-token.txt file."
fi

# Edit only the known launcher layout, never the next option or a different service.
candidate=$(mktemp "$NODE.XXXXXX")
trap 'rm -f "$candidate"' EXIT
cp -p "$NODE" "$candidate"
ORIGINS="$origins" perl -0777 -pe '
  my $ports = () = /--http-port\s+5062\b/g;
  my $flags = () = /--http-allow-origin\b/g;
  my $line = qr{^([ \t]*--http --http-port 5062)(?: --http-allow-origin(?: (?:https?://[a-zA-Z0-9.:/,*-]+|\*))?)?(?=[ \t]*(?:\\[ \t]*)?$)}m;
  die "Unsupported node.sh layout. Set --http-allow-origin manually; nothing changed.\n"
    unless $ports == 1 && $flags <= 1 && /$line/;
  my $command = substr($_, 0, $-[0]);
  $command =~ s/\\\n/ /g;
  die "Cannot identify the validator command. Nothing changed.\n"
    unless $command =~ /(?:^|\n)[ \t]*[^#\n]*\b(?:vc|validator_client)\b[^\n]*\z/;
  die "Existing origin flag is on another line. Nothing changed.\n"
    if $flags && !/^[ \t]*--http --http-port 5062 --http-allow-origin\b/m;
  s/$line/$1 --http-allow-origin $ENV{ORIGINS}/;
' "$NODE" > "$candidate"
bash -n "$candidate" || die "Invalid launcher syntax. Nothing changed."

if [ "$rotate" = true ] || ! cmp -s "$NODE" "$candidate"; then
  [ -e "$NODE.bak" ] || cp -p "$NODE" "$NODE.bak"
  check_client
  mv "$candidate" "$NODE"
  echo "Restarting the validator client. Original launcher backup: $NODE.bak"
  kill -TERM "$pid"
  for _ in $(seq 1 90); do
    kill -0 "$pid" 2>/dev/null || break
    sleep 2
  done
  if kill -0 "$pid" 2>/dev/null; then
    die "Validator client did not stop. Do not start another client."
  fi
  if [ "$rotate" = true ]; then
    # Lighthouse generates a new token on startup only if the old file is absent.
    mv "$TOKEN_FILE" "$TOKEN_FILE.revoked.$(date +%s)"
  fi
  bash "$NODE" start
  echo "Waiting for the validator API on port 5062..."
  ready=false
  for _ in $(seq 1 60); do
    if local_curl -f -o /dev/null "$API/lighthouse/auth" 2>/dev/null; then
      ready=true
      break
    fi
    sleep 2
  done
  [ "$ready" = true ] || die "Validator API did not start. Check: bash \"$NODE\" status"
  check_client
fi

echo "Checking the dashboard's GET request from $origin..."
headers=$(local_curl -f -D - -o /dev/null -X OPTIONS -H "Origin: $origin" \
  -H 'Access-Control-Request-Method: GET' -H 'Access-Control-Request-Headers: authorization' \
  "$API/eth/v1/keystores" | tr -d '\r') || die "Lighthouse did not allow the browser preflight for $origin."
printf '%s\n' "$headers" | grep -Fixq "access-control-allow-origin: $origin" &&
  printf '%s\n' "$headers" | grep -Eiq '^access-control-allow-headers:([[:space:]]*[^,]+,)*[[:space:]]*authorization[[:space:]]*(,|$)' &&
  printf '%s\n' "$headers" | grep -Eiq '^access-control-allow-methods:([[:space:]]*[^,]+,)*[[:space:]]*GET[[:space:]]*(,|$)' ||
  die "Lighthouse did not allow the origin, GET method and Authorization header."

[ -s "$TOKEN_FILE" ] && [ -r "$TOKEN_FILE" ] || die "Cannot read the Lighthouse token file."
printf 'Authorization: Bearer %s\n' "$(tr -d '[:space:]' < "$TOKEN_FILE")" |
  local_curl -H @- -H "Origin: $origin" -w '\n%{http_code}' "$API/eth/v1/keystores" |
  perl -MJSON::PP -0777 -e '
    my $body = <STDIN>;
    $body =~ s/\n(\d{3})\z// or die "No HTTP status from Lighthouse.\n";
    die "Lighthouse request failed (HTTP $1). Do not share your token.\n" unless $1 eq "200";
    my $json = eval { decode_json($body) };
    die "Invalid Lighthouse keystore response.\n" unless ref $json eq "HASH" && ref $json->{data} eq "ARRAY";
    print "Token accepted. Local keystores: ", scalar @{$json->{data}}, "\n";
  '
echo "Lighthouse allows $origin. In Chrome, allow Loopback network or Local network access for that site and reload."
echo "Use $API in the console. Keep your token private."
