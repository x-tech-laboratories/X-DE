# Builds X-DE's shell module against the WPE-Node checkout beside X-DE, with the same nixpkgs as its host:
#   nix build --impure -f module/build.nix
{ wpe-node ? builtins.getFlake "git+file://${toString ../../X-WebView}", system ? builtins.currentSystem }:
let
  pkgs = import wpe-node.inputs.nixpkgs { inherit system; };
in
pkgs.callPackage ./package.nix { wpe-node-host = wpe-node.packages.${system}.host; }
