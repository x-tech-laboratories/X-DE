# X-DE for a machine other than the one that builds it, such as Glass (armv7l): the JavaScript built by the building
# machine, run by the target's Node, with WPE-Node's window host built for the target. X-DE's shell module is left
# out: it serves layer surfaces, which Glass, with no compositor, has none of.
#   pkgs: the target's cross package set; js: X-DE's JavaScript (package.nix); host: wpe-node-host for the target
{ pkgs, js, host }:

pkgs.runCommand "x-de-${pkgs.stdenv.hostPlatform.system}-${js.version}" {
  nativeBuildInputs = [ pkgs.buildPackages.makeWrapper ];
  meta = js.meta // { platforms = [ pkgs.stdenv.hostPlatform.system ]; };
} ''
  mkdir -p $out/bin
  makeWrapper ${pkgs.nodejs_24}/bin/node $out/bin/x-de \
    --add-flags ${js}/lib/node_modules/@x-tech-laboratories/x-de/dist/cli.js \
    --set-default WPE_NODE_HOST ${host}/bin/wpe-node-host
''
