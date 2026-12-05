# The shell module, built against wpe-node-host's module SDK (its dev output).
{ stdenv, meson, ninja, pkg-config, wayland-scanner, wayland, wayland-protocols, libxkbcommon, wpe-node-host }:

stdenv.mkDerivation {
  pname = "wpe-node-shell-module";
  version = "0.1.0";
  src = ./.;
  nativeBuildInputs = [ meson ninja pkg-config wayland-scanner ];
  buildInputs = [ wayland wayland-protocols libxkbcommon wpe-node-host.dev ];
}
