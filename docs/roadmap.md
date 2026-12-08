# Roadmap

Each milestone ends with something that runs on a real device and numbers measured on it.

## 1. One runtime, two apps

Prove that sharing one runtime works and saves what it should.

- X-WebView split into target and backend: `HostLink` as an interface and a `Backend` that chooses it, a shared
  implementation, a window host that holds many apps, and a worker backend (done). Standalone launches keep working
  unchanged. These parts move into WPE-Node's core.
- X-DE's system process runs two apps at once, each app's main code in its own worker, and both apps' windows in one
  window host with a WebKit context each (done on X-WebView: `x-de run`, checked in a real window host by
  `npm run smoke`).
- X-DE runs on WPE-Node: it depends on WPE-Node's core only, implements the platform driver with its worker app
  runner, and drops the multi-app plumbing core now owns. Done when `npm run smoke` passes and two apps run in one
  shared host daemon. Started: X-DE depends on WPE-Node's core from a checkout beside it, and `npm run smoke` passes
  with two apps in one `wpe-node-host`; the driver follows WPE-Node's driver API. See [the decision](decisions.md#x-de-runs-on-wpe-node-through-its-platform-driver).
- The `wpe-node` launcher hands an app to X-DE when X-DE is running, through the driver's launch hand-off. Done for
  the apps a session offers: `x-de session` answers at the launch socket and runs them as workers; see
  [Architecture](architecture.md#one-target-two-platforms).
- Then X-App apps share one desktop side instead of a worker each, as set out in
  [One X-App desktop side for every X-App app](architecture.md#one-x-app-desktop-side-for-every-x-app-app-planned), and
  the saving is measured.
- The app registry reads each app's manifest, and the `x-de` command runs apps with `dev` and `run`.
- One X-App app, such as X-Tasks, runs with its daemon as a worker. X-DE runs trusted apps' daemons as workers when
  X-App asks it to (X-App 0.138.0's daemon runner); checked with X-Tasks on a local X-App build.
- Runs under river on the PinePhone, with a first window manager in X-DE's system process and layer-shell surfaces
  checked from the host daemon's Wayland backend.
- Measured as set out in [Devices](devices.md#what-to-measure-first), against the same two apps launched with
  `x-webview` on their own. First run: [three X-apps in X-DE](measurements/2026-12-04-pinephone-x-de.md) save 114 MB
  against standalone, from the shared window host; workers and network processes are not yet cheaper.

Done when both apps run side by side on the PinePhone and the memory saved is known.

## 2. Shell

- The panel, launcher, notifications and window switcher as layer-shell pages, built with X-App's widgets and Halon.
  Started on a stand-in system: Glass's slideshow, and the desktop's top bar, dock, sidebar, launcher, sheet,
  overview, popups and hot corners (`npm run shell`). The window switcher and the phone's layout followed; the lock screen is
  next.
- Widgets: apps' small live views, placed in the desktop's widget sidebar, on the phone's lock screen and on Glass.
  Started: the widget sidebar with the shell's own clock, timer and note; apps' widgets wait on `define_app` in X-App.
- The shell's parts written as bundled X-App plugins, with mods loaded from the user's folder, and safe mode.
- X-DE's window manager for river: the desktop's tiling and floating, workspaces, the phone's full-screen apps and
  Glass's slideshow; see [Windows](architecture.md#windows). Started: `x-de wm` with workspaces, tiling and floating
  per workspace, dialogs, fullscreen, maximise, pointer moves and keys, checked on river 0.5.2. Then: resizing with
  the pointer, the master's width, and the control socket the shell's bridge will use, with `show <app>` for Glass's
  slideshow. Then: `x-de session`, the shell in the shared window host with each part a WPE-Node window of its
  own, fed by that socket. Next: the parts as layer surfaces once WPE-Node's layer-shell build is in its cache.
- Runs on river on the PinePhone, Glass and a desktop.

## 3. Permissions and lifecycle

- Manifest permissions checked on every platform call, with prompts for sensitive ones.
- Untrusted apps in their own Node process under bubblewrap.
- Memory management: slowing, ending and reloading hidden apps' pages, and stopping idle apps.

## 4. Google Glass

- An armv7 build of WPE WebKit, WPE-Node's host daemon and Node 24.
- The Glass slideshow: every shown app's home screen in turn, tap to pin an app, driven by the touchpad; see
  [Glass](shell.md#glass).
- Home screens for the X-apps that run on Glass, starting with X-Tasks and X-Fitness.
- The hardware the shell reads: worn or not, the camera button as home, a head-up nod from the IMU, automatic
  brightness from the light sensor, and the sounds on the bone-conduction speaker; see [Devices](devices.md#google-glass).
- The time zone, the time off Wi-Fi and the location, which Glass cannot find for itself, from the phone.
- Apps worth having on Glass, from X-Glass's specification (see [Glass features](glass-features.md) for where each
  goes): the phone's notifications with reply and dismiss,
  navigation steps from the phone, Now Playing, weather, recipes read step by step, airports and METARs, Glass's photos
  and videos, and Glass's screen shown on the phone. Each is an X-app with a touchpad layout and a home screen; what
  needs the phone comes over the phone link, the rest from the app's own daemon.
- Whether WPE WebKit composites through the SGX540, and the rendering mode Glass uses.

## 5. Packaging and the standard

- WPE-Node's `wrap_app` writes the X-DE manifest, so every X-app's existing package installs on X-DE.
- The Application Standard gains its X-DE row.
- A NixOS module that boots straight into X-DE.

## 6. Capacitor apps

See [Capacitor apps](apps.md#capacitor-apps).

- X-DE registers as a Capacitor platform, and answers Capacitor's page-side bridge.
- Capacitor's common plugins are implemented on the `x-de` module and its permission checks.
- One Ionic or Capacitor phone app, and one X-App app's Android build, run on X-DE.

## 7. The PinePhone without Phosh

X-DE replaces Phosh on the PinePhone; see [the decision](decisions.md#x-de-replaces-phosh-on-the-pinephone-before-it-has-every-phosh-feature)
and [Phosh features](phosh-features.md), which lists every Phosh feature, where it goes in X-DE and which are needed
for daily use.

- A NixOS module that runs river with X-DE's window manager and session on the phone, on its GPU, with an aarch64
  package of X-DE and WPE-Node's window host in X-DE's cache. Built: `services.x-de.device = "phone"`.
- The phone's surfaces in the session: status bar, sheet, launcher as home, gesture handle and window switcher (done).
- Locking on idle and on the power button, with the phone's PIN pad.
- The on-screen keyboard.
- Prompts: polkit, Wi-Fi and VPN passwords, the SIM's PIN.
- Calls: in the status bar, answered while locked, the proximity sensor, and feedback for rings and messages.
- Mobile data and signal, and the rest of Phosh's quick settings.

Done when the phone runs X-DE every day with Phosh no longer needed.

## Changes outside this repository

| Where     | Change                                                                       | Milestone |
| --------- | ---------------------------------------------------------------------------- | --------- |
| X-WebView | `HostLink` as an interface, and a `Backend` that chooses it (done)           | 1         |
| X-WebView | A shared `HostLink` that tags messages with the app's id (done)              | 1         |
| X-WebView | A window host that holds many apps (done)                                    | 1         |
| X-WebView | A worker backend, linking an app in a worker through a port (done)           | 1         |
| X-WebView | Builds when npm installs it from git, as X-DE does (done)                    | 1         |
| WPE-Node  | X-WebView becomes WPE-Node: core and desktop module, MIT, its own organisation | 1       |
| WPE-Node  | The shared host daemon in C on WPEPlatform                                   | 1         |
| WPE-Node  | The platform driver API, with an app runner hook                             | 1         |
| WPE-Node  | The launcher hands apps to a running host daemon, through the driver         | 1         |
| WPE-Node  | An `electron` module X-DE can make once per app on one thread                | 1         |
| X-App     | Apps export their desktop definition as well as running it                   | 1         |
| X-App     | A stated range of X-App versions X-DE serves, like an API level              | 1         |
| WPE-Node  | An armv7 package                                                             | 4         |
| WPE-Node  | `wrap_app` writes the X-DE manifest from the app's `define_app`               | 5         |
| Standard  | The Linux target names WPE-Node, and apps' flakes take `wrap_app` from it     | 5         |
| X-App     | Daemon start, autostart, idle and the tray go through the platform driver    | 5         |
| X-App     | `define_app` describes an app's home screen and touchpad layout, and writes `home` to the manifest | 4 |
| river     | None planned: X-DE uses `river-window-management-v1` as it stands             | 1         |
| X-App     | A sandbox for plugins from strangers, for shell mods                         | later     |
| Standard  | The X-DE row in Stack per target                                             | 5         |
