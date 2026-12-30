#!/usr/bin/env bash
# Runs a Nix command, and runs it again when nothing but a download stopped it.
#
#   scripts/retry_downloads.sh COMMAND...
#
# RETRY_ATTEMPTS (6) is how often it runs, and RETRY_WAIT_IN_SECONDS (60) the first wait, which grows with each attempt.
set -uo pipefail

[ $# -gt 0 ] || { echo "usage: retry_downloads.sh COMMAND..." >&2; exit 2; }
attempts=${RETRY_ATTEMPTS:-6}
wait_in_seconds=${RETRY_WAIT_IN_SECONDS:-60}

attempt_log=$(mktemp)
trap 'rm -f "$attempt_log"' EXIT

# Nix writes "warning:" for a download it tried again itself, and "error:" for one it gave up.
a_download_failed() { grep -qE "error: unable to download|error: cannot download .* from any mirror" "$attempt_log"; }

# A failed builder is a failed download only when it is fetchurl's, which names its own derivation as not downloaded.
a_build_failed() {
    awk '
        /cannot download .* from any mirror/ {
            name = $0; sub(/.*cannot download /, "", name); sub(/ from any mirror.*/, "", name); not_downloaded[name] = 1
        }
        /error: hash mismatch/ { build_failed = 1 }
        /error: Cannot build / {
            derivation = $0; sub(/.*\/nix\/store\/[^-]*-/, "", derivation); sub(/\.drv.*/, "", derivation)
        }
        /^ *Reason: / && !/dependency failed|dependencies failed|local builds are disabled/ { failed[derivation] = 1 }
        END {
            for (derivation in failed) if (!(derivation in not_downloaded)) build_failed = 1
            exit !build_failed
        }' "$attempt_log"
}

for ((attempt = 1; ; attempt++)); do
    status=0
    "$@" 2>&1 | tee "$attempt_log" || status=${PIPESTATUS[0]}
    [ "$status" -ne 0 ] || exit 0
    if [ "$attempt" -ge "$attempts" ] || ! a_download_failed || a_build_failed; then exit "$status"; fi
    echo "a download failed (attempt $attempt of $attempts), waiting"
    sleep $((attempt * wait_in_seconds))
done
