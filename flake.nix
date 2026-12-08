{
  description = "X-DE — a desktop where every app and the shell are web code in one shared runtime";

  # WPE-Node's package set, so X-DE's builds share its nixpkgs and its caches.
  inputs.wpe-node.url = "github:WPE-Node/wpe-node";

  # What no public cache has: WPE-Node's builds, and X-DE's own armv7l builds (.github/workflows/cross.yml).
  nixConfig = {
    extra-substituters = [
      "https://github.com/WPE-Node/wpe-node/releases/download/nix-cache"
      "https://github.com/WPE-Node/wpe-node/releases/download/nix-cache-armv7l"
      "https://github.com/x-tech-laboratories/X-DE/releases/download/nix-cache-armv7l"
    ];
    extra-trusted-public-keys = [
      "wpe-node-1:pF0NnI4/p/bLlYNRqxS3brafH5XasCEh8PA/WUTjO7c="
      "x-de-1:oxDooILAYlomMj4pXLlWIdfgqAiMIY6PsXhJR6bmZao="
    ];
  };

  outputs = { self, wpe-node }:
    let
      # Glass's packages are cross-built, from either kind of 64-bit machine.
      systems = [ "x86_64-linux" "aarch64-linux" ];
      for_each = f: builtins.listToAttrs (map (system: { name = system; value = f system; }) systems);
    in
    {
      packages = for_each (system:
        let
          pkgs = wpe-node.inputs.nixpkgs.legacyPackages.${system};
          host = wpe-node.packages.${system}.host;
        in
        {
          # WPE-Node's window host at the pinned commit, which X-DE's session runs (WPE_NODE_HOST).
          wpe-node-host = host;
          # X-DE's shell module, built against that host's module SDK; it gives the shell's windows their roles.
          shell-module = pkgs.callPackage ./module/package.nix { wpe-node-host = host; };
          river-armv7l = import ./nix/river-glass.nix { pkgs = wpe-node.legacyPackages.${system}.armv7l; };
        });
    };
}
