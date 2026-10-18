#!/bin/sh
# SSH sign-in letter (E22.3; Obsidian «24 Кабинет» §4.11, §4.13): every SSH session that opens on the VPS
# tells the owner in Telegram and by letter, with the journal anchor. Install (once, as root):
#   install -m 0755 deploy/ssh/ssh-login-alert.sh /usr/local/sbin/gargona-ssh-alert
#   echo 'session optional pam_exec.so quiet /usr/local/sbin/gargona-ssh-alert' >> /etc/pam.d/sshd
# "optional": a broken alert never blocks a sign-in. GARGONA_DIR: where docker-compose.yml lives.
[ "$PAM_TYPE" = "open_session" ] || exit 0
GARGONA_DIR="${GARGONA_DIR:-/opt/gargona/site}"
USER_NAME=$(printf '%s' "${PAM_USER:-?}" | tr -cd 'A-Za-z0-9._-' | cut -c1-32)
RHOST=$(printf '%s' "${PAM_RHOST:-}" | tr -cd '0-9A-Fa-f:.' | cut -c1-64)
SERVICE=$(printf '%s' "${PAM_SERVICE:-sshd}" | tr -cd 'A-Za-z0-9._-' | cut -c1-16)
# in the background: the session does not wait for Telegram or SMTP
(
  cd "$GARGONA_DIR" 2>/dev/null &&
    timeout 60 docker compose exec -T site node scripts/ssh-login-alert.ts --user "$USER_NAME" --ip "$RHOST" --service "$SERVICE" >/dev/null 2>&1 ||
    logger -t gargona-ssh-alert "could not send the SSH sign-in alert for $USER_NAME from $RHOST"
) &
exit 0
