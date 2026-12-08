# services.x-de: X-DE's session as the machine's screen, on the first virtual terminal, as one user. Only Glass runs it
# this way so far: with no compositor, WPE-Node draws straight to the display. Desktops and phones run river with X-DE
# as its window manager, which this module does not start yet.
self:
{ config, lib, pkgs, ... }:
let
  cfg = config.services.x-de;
  inherit (lib) mkDefault mkEnableOption mkIf mkOption types;
  # A 32-bit Arm machine takes the aarch64 build machine's packages, which X-DE's and WPE-Node's caches hold.
  default_package =
    if pkgs.stdenv.hostPlatform.isAarch32 then self.packages.aarch64-linux.x-de-armv7l
    else throw "services.x-de: set services.x-de.package; X-DE packages only Glass (armv7l) so far";
in
{
  options.services.x-de = {
    enable = mkEnableOption "X-DE's session on the first virtual terminal";
    device = mkOption {
      type = types.enum [ "glass" ];
      default = "glass";
      description = "The kind of device, which picks the shell's layout.";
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
      # WPE's DRM backend draws on the display itself, as the session's seat lets it.
      environment = lib.optionalAttrs (cfg.device == "glass") { WPE_DISPLAY = "wpe-display-drm"; };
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
        ExecStart = lib.escapeShellArgs ([ (lib.getExe cfg.package) "session" "--device" cfg.device ] ++ cfg.apps);
        Restart = "on-failure";
        RestartSec = 2;
      };
    };
  };
}
