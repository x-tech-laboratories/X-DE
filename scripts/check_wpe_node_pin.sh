#!/usr/bin/env bash
# Fails when the window host flake.lock pins and the wpe-node package in package-lock.json have different versions.
#
#   scripts/check_wpe_node_pin.sh
#
# WPE_NODE_SOURCE_URL is where WPE-Node's source is read, one folder for each commit (GitHub by default).
set -euo pipefail

cd "$(dirname "$0")/.."
source_url=${WPE_NODE_SOURCE_URL:-https://raw.githubusercontent.com/WPE-Node/wpe-node}

commit=$(node -p 'JSON.parse(fs.readFileSync("flake.lock", "utf8")).nodes["wpe-node"].locked.rev')
package_version=$(node -p 'JSON.parse(fs.readFileSync("package-lock.json", "utf8")).packages["node_modules/wpe-node"].version')
host_source=$(curl -sSfL --connect-timeout 15 --max-time 60 --retry 5 "$source_url/$commit/nix/host.nix")
host_version=$(sed -nE 's/^ *version = "([^"]+)";$/\1/p' <<< "$host_source")

if [ "$host_version" != "$package_version" ]; then
    echo "flake.lock pins WPE-Node ${commit:0:7}, whose window host is ${host_version:-of an unknown version}," \
        "and package-lock.json has wpe-node $package_version." >&2
    echo "Move the pin to the package's commit: nix flake update wpe-node --override-input wpe-node" \
        "github:WPE-Node/wpe-node/v$package_version" >&2
    exit 1
fi
echo "WPE-Node's window host and the wpe-node package are both $package_version."
