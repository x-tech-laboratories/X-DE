# Glass features

X-Glass was to give Google Glass a launcher and a phone companion on Android 4.4. Glass now runs mainline Linux and
NixOS, X-DE's shell is its launcher, and X-Glass is retired. Its specification is kept as
[reference](reference/x-glass-spec.md). This page says where each of its features goes: into X-DE, into X-Control,
whose KDE Connect link to the phone already does much of what X-Glass's own link was to do, or into the X-app the
feature belongs to.

## The phone link

X-Control runs on Glass, as an X-App app inside X-DE, and links to the phone over the KDE Connect protocol: to the
KDE Connect Android app, or to X-Control's own Android app where KDE Connect has no plugin for what Glass needs. It
replaces the Bluetooth protocol of X-Glass's specification (section 3).

| Feature (spec section) | Where | State |
| --- | --- | --- |
| Notification mirroring, with reply and dismiss (4.2) | X-Control's Notifications plugin; X-DE's shell shows them through the session bus | Built in X-Control; needs X-Control on Glass |
| Battery and charging to the phone (4.4) | X-Control's Battery plugin | Built |
| Now Playing, the phone's media from Glass (4.14) | X-Control's Media players plugin, with a touchpad home screen | Plugin built; home screen to do |
| Time zone from the phone (4.5) | A new X-Control plugin, phone to Glass, setting the zone through timedated | To do |
| Location from the phone (4.6) | A new X-Control plugin, phone to Glass, offered to Glass's apps | To do |
| Clock off Wi-Fi (4.5, OQ-7) | Network time on Wi-Fi in the Glass image; the time plugin when off it | To do |
| Photos and videos (4.7) | X-Control's Share and Browse files plugins, both ways | Built |
| Glass's screen on the phone (4.8) | A new X-Control plugin: captures the screen through river's capture protocol, streamed to the phone | To do |
| Wi-Fi set up from the phone (4.18) | A new X-Control plugin, through NetworkManager | To do |
| Remote input from the phone (4.18) | X-Control's Remote input plugin | Built |
| Alert settings (4.15) | X-DE's Settings: the chime, waking on a nod, quiet while not worn | Partly built: do not disturb |

## Apps

Each is an X-app with a touchpad layout and a home screen, so it works on Glass's slideshow and on every other device.

| Feature (spec section) | Where | State |
| --- | --- | --- |
| Navigation steps from the phone (4.10) | X-Control, which reads the phone's navigation notification and shows the next step as a home screen | To do |
| Weather (4.13) | A Weather system app of X-DE, beside Clock, from Open-Meteo, at the phone's location | To do |
| Recipes, read step by step (4.11) | X-Fitness, which already keeps recipes: a cooking view stepping through one | To do |
| Airports and METARs (4.12) | An X-app of its own, since it is for pilots only | To do; to decide |

## Left behind

The native timeline, the Glass Development Kit, voice hotwords, APK packaging and the add-on hub, flashing and adb
tools, signing keys, and the Android WireGuard app: all Android only. The Glass image (glass-xe-nixos) sets up its own
network and VPN.
