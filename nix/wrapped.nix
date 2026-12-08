# X-DE for a device: the JavaScript built once, run by the device's Node, with WPE-Node's window host built for the
# device. Glass (armv7l) is cross-built and leaves out X-DE's shell module, which serves layer surfaces, and Glass, with
# no compositor, has none; the phone (aarch64) runs under river and takes it.
#   pkgs: the device's package set; js: X-DE's JavaScript (package.nix); host: wpe-node-host for the device;
#   shell_module: X-DE's shell module (module/package.nix), or null
{ pkgs, js, host, shell_module ? null }:

pkgs.runCommand "x-de-${pkgs.stdenv.hostPlatform.system}-${js.version}" {
  nativeBuildInputs = [ pkgs.buildPackages.makeWrapper ];
  meta = js.meta // { platforms = [ pkgs.stdenv.hostPlatform.system ]; };
} ''
  mkdir -p $out/bin
  makeWrapper ${pkgs.nodejs_24}/bin/node $out/bin/x-de \
    --add-flags ${js}/lib/node_modules/@x-tech-laboratories/x-de/dist/cli.js \
    --set-default WPE_NODE_HOST ${host}/bin/wpe-node-host ${pkgs.lib.optionalString (shell_module != null) "--set-default X_DE_SHELL_MODULE ${shell_module}/lib/wpe-node-host/libwpe-node-shell.so"}
''
