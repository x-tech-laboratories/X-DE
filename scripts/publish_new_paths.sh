#!/usr/bin/env bash
# Publishes what a build made that no cache has yet: every store path in the build closure of the given installables
# (their dependencies and the tools that built them) that exists here, is not a fixed-output download, and is on
# none of cache.nixos.org, WPE-Node's release caches and the release cache TAG. Used for cross builds, whose whole dependency tree is missing
# from public caches. Paths left half-built by a failed or stopped build are simply not there yet, so this publishes
# whatever finished and the next build picks up from it.
#
#   scripts/publish_new_paths.sh TAG INSTALLABLE...
#
# Needs NIX_CACHE_KEY_FILE (see publish_nix_cache.sh).
set -euo pipefail

if ! command -v jq >/dev/null; then
    exec nix shell nixpkgs#jq --command "$0" "$@"
fi

tag=${1:?usage: publish_new_paths.sh TAG INSTALLABLE...}
shift
repository=${GH_REPO:-x-tech-laboratories/X-DE}
release_url="https://github.com/$repository/releases/download/$tag"

derivations=$(nix path-info --derivation "$@")
# The outputs of every derivation in the closure that this store has; .drv files themselves are not published.
closure=$(nix-store --query --requisites --include-outputs $derivations)
present=()
while read -r path; do
    [[ $path == *.drv || ! -e $path ]] || present+=("$path")
done <<< "$closure"
[ ${#present[@]} -gt 0 ] || { echo "nothing built"; exit 0; }

# Fixed-output paths (sources, npm tarballs) can always be downloaded again, so they are left out.
built=$(nix path-info --json --json-format 1 "${present[@]}" | jq -r 'to_entries[] | select(.value.ca == null) | .key')

# curl gives up on a stalled cache and tries it again, but takes a 404 as the answer.
missing() {
    local hash
    hash=$(basename "$1" | cut -d- -f1)
    curl $patience -sfI "https://cache.nixos.org/$hash.narinfo" >/dev/null && return
    for cache in "$release_url" $other_caches; do
        curl $patience -sfIL "$cache/$hash.narinfo" >/dev/null && return
    done
    echo "$1"
}
export -f missing
# X-DE's cross builds substitute WPE-Node's, which are not published again here.
other_caches="https://github.com/WPE-Node/wpe-node/releases/download/nix-cache https://github.com/WPE-Node/wpe-node/releases/download/nix-cache-armv7l"
patience="--connect-timeout 15 --max-time 60 --retry 3"
export release_url other_caches patience
# Prints which of the store paths on standard input are in no cache.
in_no_cache() { xargs -r -P 16 -I{} bash -c 'missing {}'; }

new_paths=$(in_no_cache <<< "$built")
new=()
[ -z "$new_paths" ] || mapfile -t new <<< "$new_paths"

echo "${#present[@]} paths in the build closure here, ${#new[@]} in no cache yet"
[ ${#new[@]} -eq 0 ] || "$(dirname "$0")/publish_nix_cache.sh" "$tag" "${new[@]}"

# A target whose build failed is not here, and the workflow reports that build itself.
targets=()
for installable in "$@"; do
    target=$(nix eval --raw "$installable.outPath")
    [ ! -e "$target" ] || targets+=("$target")
done
[ ${#targets[@]} -gt 0 ] || { echo "no target was built here"; exit 0; }

# GitHub may answer 404 for a new file for a while, so the targets are looked up for up to ten minutes.
for attempt in {1..21}; do
    not_served=$(printf '%s\n' "${targets[@]}" | in_no_cache)
    [ -n "$not_served" ] || { echo "the caches serve every target built here"; exit 0; }
    [ "$attempt" -eq 21 ] || sleep 30
done
echo "no cache serves: $not_served" >&2
exit 1
