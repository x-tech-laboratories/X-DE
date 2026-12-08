# river for Glass (32-bit Arm), built with only what X-DE uses there: wlroots draws with OpenGL ES 2 (or pixman) straight
# to the display, with libinput for input. Xwayland, X11 and Vulkan in wlroots, libinput's tablet database and Lua
# plugins, and river's man pages are left out. river 0.5.2 does not build for 32-bit Arm as released; the patches below
# make it.
#   pkgs: a nixpkgs cross package set for armv7l, such as WPE-Node's legacyPackages.<system>.armv7l
{ pkgs }:
let
  inherit (pkgs) lib;
  unused = with pkgs; [ libx11 libxcb-errors libxcb-image libxcb-render-util libxcb-wm vulkan-loader lcms2 ];
  # Glass's touchpad needs no tablet database (libwacom brings GLib, cairo and Python) and no Lua plugins.
  libinput = pkgs.libinput.override { wacomSupport = false; luaSupport = false; };
  wlroots = (pkgs.wlroots_0_20.override { enableXWayland = false; inherit libinput; }).overrideAttrs (old: {
    buildInputs = lib.filter (input: !(lib.elem input unused)) old.buildInputs;
    nativeBuildInputs = lib.filter (input: input != pkgs.buildPackages.glslang) old.nativeBuildInputs;
    mesonFlags = old.mesonFlags ++ [
      (lib.mesonOption "backends" "drm,libinput")
      (lib.mesonOption "renderers" "gles2")
      (lib.mesonEnable "xcb-errors" false)
      (lib.mesonEnable "color-management" false)
    ];
  });
in
(pkgs.river.override { wlroots_0_20 = wlroots; inherit libinput; xwaylandSupport = false; withManpages = false; }).overrideAttrs (old: {
  nativeBuildInputs = lib.filter (input: input != pkgs.buildPackages.xwayland) old.nativeBuildInputs;
  # nixpkgs' Zig hook builds for the machine it runs on, so name Glass's (an OMAP4430; the hook already asks for the baseline CPU).
  zigBuildFlags = old.zigBuildFlags ++ [
    # Zig links against its own glibc stubs, so ask for the glibc the libraries were built with.
    "-Dtarget=arm-linux-gnueabihf.${lib.versions.majorMinor pkgs.stdenv.cc.libc.version}"
    # bintools names the loader with a glob (ld-linux*.so.3), which Zig would write as it is.
    "-Ddynamic-linker=${pkgs.stdenv.cc.libc}/lib/ld-linux-armhf.so.3"
  ];
  # On 32-bit Arm a wl.Listener field is only 2-aligned (function pointers there are), so Zig refuses
  # @fieldParentPtr from a listener to its 4-aligned parent; assert the parent's alignment, as Zig suggests.
  postPatch = (old.postPatch or "") + ''
    find river -name '*.zig' -exec sed -i -E 's/@fieldParentPtr\(("[a-z_0-9]+"), ([a-z_0-9.]+)\)/@alignCast(@fieldParentPtr(\1, \2))/g' {} +
    # timespec's fields are 32-bit there, too small for 2^32-1 ms; do the sum in 64 bits.
    substituteInPlace river/util.zig --replace-fail \
      'now.sec *% std.time.ms_per_s +% @divTrunc(now.nsec, std.time.ns_per_ms)' \
      '@as(i64, now.sec) *% std.time.ms_per_s +% @divTrunc(@as(i64, now.nsec), std.time.ns_per_ms)'
  '';
  # Zig sets no run path when it links for another machine, so give river its libraries' folders.
  postFixup = (old.postFixup or "") + ''
    ${pkgs.buildPackages.patchelf}/bin/patchelf --add-rpath ${lib.makeLibraryPath (with pkgs; [ libevdev libinput libxkbcommon pixman udev wayland wlroots libGL ])} $out/bin/river
  '';
})
