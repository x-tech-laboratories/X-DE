# Roadmap

The milestones, in order. Each one ends with something that runs on a real device and numbers measured on it. The work
itself is in [GitHub issues](https://github.com/x-tech-laboratories/X-DE/issues), and each milestone below links its
own.

## 1. One runtime, two apps

Prove that sharing one runtime works and saves what it should. Done so far: X-WebView split into a target and backends
and became WPE-Node; X-DE runs two apps at once in one window host; the `wpe-node` launcher hands apps to a running
X-DE; trusted apps' daemons run as workers; the first PinePhone measurement saved 114 MB against standalone.

Left: X-DE on WPE-Node's core and driver (#3), one shared X-App desktop side (#4), the app registry and `x-de` command
(#5), the PinePhone under river (#6) and cheaper workers and network processes (#7). Done when two apps run side by side
on the PinePhone and the memory saved is known.

## 2. Shell

The panel, launcher, notifications, window switcher and widgets as layer-shell pages built with X-App and Halon, and
X-DE's window manager for river: the lock screen (#8), widgets (#9), the shell as plugins with mods and safe mode (#10),
the rest of the window manager and session (#11), and the shell on every device (#12).

## 3. Permissions and lifecycle

Manifest permissions checked on every call (#13), untrusted apps sandboxed (#14), and hidden and idle apps managed
(#15).

## 4. Google Glass

An armv7 build (#16), the slideshow (#17), apps' home screens (#18), Glass's hardware (#19), time and location from the
phone (#20), the apps worth having on Glass (#21), and how WPE WebKit renders on its GPU (#22).

## 5. Packaging and the standard

Every X-app's package installs on X-DE (#23), the Application Standard gains its X-DE row (github.io #106), and a NixOS
module boots straight into X-DE (#24).

## 6. Capacitor apps

See [Capacitor apps](apps.md#capacitor-apps): X-DE as a Capacitor platform (#25), its common plugins (#26), and real
Capacitor apps running on it (#27).

## 7. The PinePhone without Phosh

X-DE replaces Phosh on the PinePhone; see [the decision](decisions.md#x-de-replaces-phosh-on-the-pinephone-before-it-has-every-phosh-feature)
and [Phosh features](phosh-features.md). The NixOS module and the phone's surfaces are built; left are locking (#28),
the on-screen keyboard (#29), prompts (#30), calls (#31) and mobile data (#32). Done when the phone runs X-DE every day
with Phosh no longer needed.

## Changes outside this repository

X-App: apps export their desktop definition (X-App #527), a stated range of X-App versions X-DE serves (X-App #528),
the daemon, autostart, idle and tray through the platform driver, `define_app` home screens and widgets, and later a
sandbox for strangers' plugins. WPE-Node: the shared host daemon, the platform driver API and launch hand-off, an
`electron` module X-DE can make once per app, an armv7 package, and `wrap_app` writing X-DE's manifest. river: none
planned.
