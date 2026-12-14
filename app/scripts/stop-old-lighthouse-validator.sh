
#!/usr/bin/env bash
set -euo pipefail

echo "Checking Lighthouse services on this machine..."

if ! command -v systemctl >/dev/null 2>&1; then
  echo "ERROR: systemd is not available."
  exit 1
fi

systemctl list-units --type=service --all --no-legend \
  | grep -Ei 'lighthouse.*validator|validator.*lighthouse' || true

SERVICE="${1:-}"

if [[ -z "$SERVICE" ]]; then
  echo
  echo "Specify the exact validator service name."
  echo "Example: sudo bash $0 lighthouse-validator.service"
  exit 1
fi

if [[ "$SERVICE" != *.service ]]; then
  echo "ERROR: Expected a systemd .service name."
  exit 1
fi

if ! systemctl cat "$SERVICE" >/dev/null 2>&1; then
  echo "ERROR: Service not found: $SERVICE"
  exit 1
fi

echo
echo "Selected service: $SERVICE"
echo "This stops only the selected service."
echo "It does not stop the beacon node or delete validator data."

read -r -p "Type STOP to confirm: " CONFIRM

if [[ "$CONFIRM" != "STOP" ]]; then
  echo "Cancelled."
  exit 0
fi

sudo systemctl stop "$SERVICE"

echo "Service status:"
systemctl status "$SERVICE" --no-pager || true
