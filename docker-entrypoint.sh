#!/bin/sh
# The server runs as an ordinary user, not as root. But the folder it saves to is often one handed
# in from the machine outside (a share on a NAS, say), and belongs to whoever made it. So this
# starts as root, makes sure the saving folder can be written to by the user the server will run
# as, and then becomes that user.
#
# PUID and PGID choose the user, as on many NAS images; otherwise it is "node" (1000:1000).
set -e

# Started as somebody in particular (compose's "user:"): nothing to arrange.
if [ "$(id -u)" != 0 ]; then exec "$@"; fi

data="${DATA_DIR:-/data}"
uid="${PUID:-1000}"
who="$uid:${PGID:-1000}"
can_save() {
  su-exec "$who" sh -c 'touch "$1/.can-save" && rm -f "$1/.can-save"' sh "$data" 2>/dev/null
}

mkdir -p "$data"
# (Anything in it that is somebody else's counts too: a file saved under another user, earlier.)
if [ -n "$(find "$data" ! -user "$uid" 2>/dev/null | head -n 1)" ] || ! can_save; then
  echo "The data folder $data belongs to somebody else: handing it to user $who."
  chown -R "$who" "$data" 2>/dev/null || true
fi
if can_save; then exec su-exec "$who" "$@"; fi

# Some shares will not change hands. Better to run as root than to lose every scan.
echo "The data folder $data cannot be written to as user $who, so running as root. Set PUID and PGID to the folder's owner to avoid this."
exec "$@"
