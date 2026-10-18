#!/bin/sh
# Monthly refresh of the local geo database for the checkout rules (R0.4, К1 criterion 11): DB-IP «IP to Country
# Lite» (CC BY 4.0, free, no sign-up; https://db-ip.com/db/download/ip-to-country-lite). The site reads it from
# GEO_DB_PATH=/geo/dbip-country-lite.mmdb (docker-compose.yml mounts $GARGONA_DIR/geo there, read-only) and picks a
# new file up within a minute — no restart. Run by deploy/systemd/gargona-geo.timer (monthly) or by hand:
#   sh deploy/geo/geo-update.sh
# Licence: the site credits «IP geolocation by DB-IP» (see deploy/README.md §18).
set -eu
GARGONA_DIR="${GARGONA_DIR:-/opt/gargona/site}"
DEST_DIR="$GARGONA_DIR/geo"
DEST="$DEST_DIR/dbip-country-lite.mmdb"
mkdir -p "$DEST_DIR"
TMP=$(mktemp "$DEST_DIR/.dbip.XXXXXX")
trap 'rm -f "$TMP" "$TMP.gz"' EXIT
# this month's file; in the first days of a month it may not be out yet — then last month's
for month in "$(date -u +%Y-%m)" "$(date -u -d "$(date -u +%Y-%m-01) -1 day" +%Y-%m)"; do
  if curl -fsSL --max-time 300 -o "$TMP.gz" "https://download.db-ip.com/free/dbip-country-lite-$month.mmdb.gz"; then
    gunzip -c "$TMP.gz" > "$TMP"
    # a MaxMind DB file ends with its metadata marker; refuse anything else (an HTML error page, a cut download)
    if [ "$(wc -c < "$TMP")" -gt 1000000 ] && tail -c 131072 "$TMP" | grep -q "MaxMind.com"; then
      chmod 0644 "$TMP"
      mv -f "$TMP" "$DEST"
      logger -t gargona-geo "geo database updated: dbip-country-lite-$month" 2>/dev/null || true
      exit 0
    fi
  fi
done
logger -t gargona-geo "geo database NOT updated: download failed; the previous file stays" 2>/dev/null || true
echo "geo database not updated; the previous file stays" >&2
exit 1
