#!/bin/sh
# Runs Lexicon as the user you choose with PUID and PGID, so files in /config end up owned by
# you and not by root. If the container was started with `user:` set, this does nothing.
set -e

PUID="${PUID:-1000}"
PGID="${PGID:-1000}"

if [ "$(id -u)" = "0" ]; then
    if [ "$(id -g lexicon)" != "$PGID" ]; then
        groupmod -o -g "$PGID" lexicon
    fi
    if [ "$(id -u lexicon)" != "$PUID" ] || [ "$(id -g lexicon)" != "$PGID" ]; then
        usermod -o -u "$PUID" -g "$PGID" lexicon
    fi
    mkdir -p "$LEXICON_CONFIG"
    # Only the config folder is ever written to. The library is never touched.
    if [ "$(stat -c %u "$LEXICON_CONFIG")" != "$PUID" ]; then
        chown -R lexicon:lexicon "$LEXICON_CONFIG"
    fi
    exec gosu lexicon "$@"
fi

exec "$@"
