# services.x-de: X-DE's session as the machine's screen, on the first virtual terminal, as one user. On Glass, with no
# compositor, WPE-Node draws straight to the display. A phone or a desktop runs river on the GPU, with X-DE's window
# manager and session started in it.
self:
{ config, lib, pkgs, ... }:
let
  cfg = config.services.x-de;
  inherit (lib) mkDefault mkEnableOption mkIf mkOption types;
  # A 32-bit Arm machine takes the aarch64 build machine's packages, which X-DE's and WPE-Node's caches hold.
  default_package =
    if pkgs.stdenv.hostPlatform.isAarch32 then self.packages.aarch64-linux.x-de-armv7l
    else if pkgs.stdenv.hostPlatform.isAarch64 then self.packages.aarch64-linux.x-de-aarch64
    else throw "services.x-de: set services.x-de.package; X-DE packages Glass (armv7l) and phones (aarch64) so far";
  glass = cfg.device == "glass";
  # river's start command: the window manager, then the session, whose output river passes to the journal. Apps that
  # D-Bus or systemd start learn the display too.
  # The service's PAM session holds river and everything it starts, outside the service's own cgroup, so systemd does
  # not end them with river. A watcher ends this script's process group, the window manager, the session and its window
  # host among them, once river is gone; otherwise each restart left the last session running without a display.
  river_init = pkgs.writeShellScript "x-de-river-init" ''
    river=$PPID
    group=$(cut -d' ' -f5 /proc/$$/stat)
    (while kill -0 "$river" 2>/dev/null; do sleep 2; done; kill -TERM -- "-$group") &
    ${pkgs.dbus}/bin/dbus-update-activation-environment --systemd WAYLAND_DISPLAY XDG_CURRENT_DESKTOP XDG_SESSION_TYPE
    ${lib.getExe cfg.package} wm --device ${cfg.device} &
    ${cfg.initExtra}
    sleep 0.5
    exec ${lib.escapeShellArgs ([ (lib.getExe cfg.package) "session" "--device" cfg.device ] ++ cfg.apps)}
  '';
in
{
  options.services.x-de = {
    enable = mkEnableOption "X-DE's session on the first virtual terminal";
    device = mkOption {
      type = types.enum [ "glass" "phone" "desktop" ];
      default = "glass";
      description = "The kind of device, which picks the shell's layout; a phone or a desktop runs under river.";
    };
    river = mkOption {
      type = types.package;
      default = self.packages.${pkgs.stdenv.hostPlatform.system}.river or pkgs.river;
      defaultText = lib.literalExpression "the river X-DE's window manager is checked on";
      description = "The compositor a phone or a desktop runs.";
    };
    initExtra = mkOption {
      type = types.lines;
      default = "";
      example = "swayidle -w timeout 300 'wlopm --off \\*' resume 'wlopm --on \\*' &";
      description = "Commands river's start script runs before the session, in the background if they keep running; under river only.";
    };
    package = mkOption {
      type = types.package;
      default = default_package;
      defaultText = lib.literalExpression "x-de's armv7l package, on a 32-bit Arm machine";
      description = "X-DE, run with its own Node and WPE-Node window host.";
    };
    user = mkOption {
      type = types.str;
      description = "The account the session runs as; it joins the video, input and audio groups.";
    };
    apps = mkOption {
      type = types.listOf types.str;
      default = [ ];
      description = "App folders or packaged apps' launchers the session offers and trusts.";
    };
  };

  config = mkIf cfg.enable {
    users.users.${cfg.user}.extraGroups = [ "video" "input" "audio" ];
    hardware.graphics.enable = mkDefault true;
    # The shell asks for Noto Sans first; without fontconfig WebKit falls back to whatever it finds.
    fonts.fontconfig.enable = mkDefault true;
    fonts.packages = [ pkgs.noto-fonts ];

    systemd.services.x-de = {
      description = "X-DE";
      after = [ "systemd-user-sessions.service" "systemd-logind.service" ];
      conflicts = [ "getty@tty1.service" ];
      wantedBy = [ "multi-user.target" ];
      # On Glass WPE's DRM backend draws on the display itself, as the session's seat lets it; elsewhere river does.
      environment = if glass then { WPE_DISPLAY = "wpe-display-drm"; } else { XDG_CURRENT_DESKTOP = "X-DE"; XDG_SESSION_TYPE = "wayland"; };
      serviceConfig = {
        User = cfg.user;
        PAMName = "login";
        TTYPath = "/dev/tty1";
        TTYReset = true;
        TTYVHangup = true;
        StandardInput = "tty";
        StandardOutput = "journal";
        StandardError = "journal";
        UtmpIdentifier = "tty1";
        ExecStart =
          if glass then lib.escapeShellArgs ([ (lib.getExe cfg.package) "session" "--device" cfg.device ] ++ cfg.apps)
          else lib.escapeShellArgs [ (lib.getExe cfg.river) "-no-xwayland" "-log-level" "warning" "-c" river_init ];
        # river ends with success when it cannot take the screen yet, as while the shell before it still lets go of the
        # seat, and when the user logs out; either way the device's only shell comes back.
        Restart = if glass then "on-failure" else "always";
        RestartSec = 2;
      };
    };
  };
}
