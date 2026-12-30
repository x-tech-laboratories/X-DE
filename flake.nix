{
  description = "X-DE — a desktop where every app and the shell are web code in one shared runtime";

  # WPE-Node's package set, so X-DE's builds share its nixpkgs and its caches.
  inputs.wpe-node.url = "github:WPE-Node/wpe-node";

  # What no public cache has: WPE-Node's builds, and X-DE's own armv7l and aarch64 builds (.github/workflows/cross.yml).
  nixConfig = {
    extra-substituters = [
      "https://github.com/WPE-Node/wpe-node/releases/download/nix-cache"
      "https://github.com/WPE-Node/wpe-node/releases/download/nix-cache-armv7l"
      "https://github.com/x-tech-laboratories/X-DE/releases/download/nix-cache-armv7l"
      "https://github.com/x-tech-laboratories/X-DE/releases/download/nix-cache-aarch64"
    ];
    extra-trusted-public-keys = [
      "wpe-node-1:pF0NnI4/p/bLlYNRqxS3brafH5XasCEh8PA/WUTjO7c="
      # The organisation's key, which signs X-DE's builds.
      "x-apps-2:kUrwnRenKvETykNXzrH0nsKULkydJltliI8Nv7AeK7U="
      # X-DE's own key, which signed builds its caches still hold.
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
      # services.x-de, X-DE's session on the first virtual terminal (Glass so far).
      nixosModules.default = import ./nix/module.nix self;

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
          # X-DE's JavaScript, built here and the same on every machine.
          x-de-js = pkgs.callPackage ./nix/package.nix { };
          # X-DE for Glass: that JavaScript on armv7l Node, with WPE-Node's armv7l window host.
          x-de-armv7l = import ./nix/wrapped.nix {
            pkgs = wpe-node.legacyPackages.${system}.armv7l;
            js = self.packages.${system}.x-de-js;
            host = wpe-node.packages.${system}.host-armv7l;
            # WPE-Node's armv7l Node, which its cache holds.
            node = wpe-node.packages.${system}.nodejs-armv7l;
          };
        } // pkgs.lib.optionalAttrs (system == "aarch64-linux") {
          # X-DE for the PinePhone: the same JavaScript on aarch64 Node, with the window host and the shell module, under
          # river. CI builds it on an Arm runner and publishes it to X-DE's aarch64 cache.
          x-de-aarch64 = import ./nix/wrapped.nix {
            inherit pkgs host;
            js = self.packages.${system}.x-de-js;
            shell_module = self.packages.${system}.shell-module;
          };
          # The river X-DE's window manager is checked on, from WPE-Node's nixpkgs.
          river = pkgs.river;
        });
    };
}
