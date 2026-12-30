# Decisions

What has been decided about X-DE, why, and what was ruled out. A decision changes only by a new entry that says what
replaced it and why.

## Apps and the shell are written with web technologies

Every app and the shell are HTML, CSS and TypeScript. Native code is an exception: WebAssembly, or a Node module the
platform ships prebuilt.

**Why.** Building a full system app should be as easy as building a website. Languages such as Rust, Java on Android or
C with GTK make a system app a project of its own, which is why Dart and Flutter, Go and the web-based app frameworks
came about. Web code also makes the shell moddable by anyone who can write a page.

**Ruled out.** Tauri and other frameworks with a Rust or Go backend, for apps written for X-DE. Apps already built with
them still run, as native windows.

## One shared runtime

Every app runs in one runtime, with only its own code shipped, instead of each app bringing its own browser and Node.

**Why.** Each Electron app carries a few hundred MB of browser on disk and a browser's processes in memory. Sharing one
runtime, as Boot to Gecko and webOS did, makes each app small and lets small devices hold many of them.

## The runtime is X-WebView on WebKit

Replaced by [X-DE runs on WPE-Node through its platform driver](#x-de-runs-on-wpe-node-through-its-platform-driver):
the engine stays WebKit, now WPE WebKit in place of WebKitGTK.

X-DE's shared runtime is X-WebView, which runs Electron's API on the system WebKitGTK, grown from one app per process
into one host for every app.

**Why.**

- WebKitGTK draws through the GPU on OpenGL ES 2.0 devices, where Chromium falls back to the CPU. On the PinePhone,
  X-WebView measured 55 frames a second for a CSS animation with GPU compositing, against 19 on the CPU.
- X-WebView already exists and is the Application Standard's Linux phone target, so every X-app is already meant to run
  on it.
- It answers `import ... from "electron"` itself, so existing Electron apps drop in.

**Costs accepted.** Chromium-only web APIs (File System Access, WebUSB, Web Serial, Web Bluetooth) are not available,
and some Electron APIs are not either; X-WebView's README keeps the list. Apps that need them run on real Electron as
native windows.

**Ruled out.**

- Electron (Chromium) as the shared runtime: full Electron compatibility, but drawing on the CPU on OpenGL ES 2.0
  devices, and a second runtime to keep beside X-WebView.
- Both behind one API, WebKit on phones and Chromium on desktops: the most flexible, but two backends to keep.
- Gecko, as Boot to Gecko used: Electron apps expect a Chromium-like engine, and WebKit is the closer match that also
  has an Electron layer already written.

## Apps build once for X-WebView and run standalone or on X-DE

Replaced by [X-DE runs on WPE-Node through its platform driver](#x-de-runs-on-wpe-node-through-its-platform-driver):
apps build once for WPE-Node, and the platform driver takes the place of X-WebView's two backends.

X-WebView is split into the target and API apps build for, and the backend that runs them. An app built for X-WebView
runs standalone, with its own Node and window host, or on X-DE, as a worker with its windows in the shared host, without
being rebuilt. The `x-webview` launcher hands an app to X-DE when an X-DE session is running. See
[One target, two backends](architecture.md#one-target-two-backends).

**Why.** Run standalone, every app brings its own Node and window host, which is the cost X-DE exists to remove. Making
X-DE a second backend of the same target, rather than a separate build target, means one package serves desktops with
and without X-DE, and the `electron` module apps use is one piece of code in X-WebView.

**Ruled out.** A separate X-DE build target: apps would be packaged twice, and the two `electron` modules would drift.

## X-DE runs on WPE-Node through its platform driver

X-DE runs on WPE-Node, a separate project that X-WebView becomes: a small Electron replacement for any Linux
developer, under the MPL-2.0 license, in a GitHub organisation of its own and with no X-Tech or X-DE code in it. X-DE
uses WPE-Node's core and implements its platform driver; it does not use WPE-Node's desktop integration module.

WPE-Node has two parts:

- **Core**: the Electron compatibility module; one shared host daemon, written in C on WPE WebKit's WPEPlatform
  (Wayland, DRM or headless, no WebKitGTK), that draws every app's windows and injects the page side of Electron's API;
  each app's main code on the system's own Node; and the **platform driver API**, a TypeScript interface the core
  calls for everything that depends on the system around it.
- **Desktop integration module**: the driver for ordinary Linux desktops, through XDG desktop portals and
  StatusNotifierItem.

The driver covers surfaces (with a role hint the shell uses for its panels and overlays), dialogs, opening URLs and
files, notifications, the status item, the clipboard, the theme, displays, lifecycle (single instance, autostart, an
app's daemon, idle and power), the launcher's hand-off and the app runner. X-DE answers all of it from its system
process and its shell. Its app runner runs trusted X-apps as worker threads in its own process, where core's default
runner gives each app its own `node` process.

**Why.**

- X-WebView grew parts only X-DE needed (a window host for many apps, the worker backend, the launch hand-off), so every
  X-DE step needed an X-WebView change, and the hand-off was one protocol split across two repositories. With a driver
  API, WPE-Node knows nothing about X-DE, and X-DE depends only on WPE-Node's public API.
- WPE WebKit draws straight into Wayland, DRM or an offscreen buffer without GTK, so the host is one small C daemon
  rather than a GJS process with GTK and WebKitGTK, and it can later hand its buffers to a compositor directly.
- A standalone Electron replacement is useful far beyond X-Tech, and a project of its own is the place for that.

**Costs accepted.**

- X-DE waits on WPE-Node for its runtime: the shared host daemon, the driver API and the generalised launcher hand-off
  are built there first. Until then X-DE keeps running on X-WebView at a pinned commit.
- Each app keeps a WebKit network process of its own (about 19 MB on the PinePhone), since each app needs its own
  network session for separate cookies and storage.
- WPE-Node draws on Wayland only. Native X11 apps still run through the compositor's XWayland, but no X-DE app gets
  an X11 window.
- WPE-Node comes from two places: its window host from the flake's pin, its JavaScript from npm. Both have to be the
  same version, or the host lacks requests the JavaScript makes; `scripts/check_wpe_node_pin.sh` fails CI otherwise.

**Ruled out.**

- Folding X-WebView into X-DE: tried and reverted, kept as tag `archive/runtime-fold`. It would have left every other
  user of X-WebView with an X-DE-sized runtime, and X-DE with an Electron replacement to keep.
- Keeping X-WebView's two backends (standalone and X-DE) inside X-WebView: X-DE's needs would keep landing in the
  runtime.
- X-DE using WPE-Node's desktop integration module: portals and StatusNotifierItem are what other desktops offer; X-DE
  is the desktop, so it answers those calls itself.


## X-DE ships a shell module for WPE-Node's host daemon

The roles of the shell's own surfaces, layer-shell surfaces for the top bar, dock, sidebars and panels and
session-lock surfaces for the lock screen, live in a host module that X-DE ships (`module/`), not in WPE-Node. The
module is C, built against the host's module SDK (`wpe-node-host-module`, API version 1), and the daemon loads it with
`--module`. A shell window asks for its role with `wpeNode.shell` settings, `{ role: "layer", ... }` or
`{ role: "lock", screen }`, and changes them in place with `setWpeNodeShell`; locking goes through
`wpeNode.shellRequest` and `shell-event`. The module talks `zwlr_layer_shell_v1` and `ext_session_lock_v1` straight
to the compositor on WPE's own Wayland connection, gives a surface its whole state before its first frame, and never
unlocks on its own, so a lock screen that dies leaves the session locked.

**Why.** WPE-Node stays a general Electron replacement that knows nothing of any one desktop's shell; what a desktop
shell needs of the compositor is the desktop's to say. X-DE needs no WPE build of its own: the module rides on the
host's Wayland connection.

**Costs accepted.**

- Native code in X-DE, an exception to its rule that everything is web code. It is kept to the one module, which
  only gives surfaces their roles; everything drawn in them is still a web page.
- The module is built per architecture with Nix (the flake's `shell-module`, against the WPE-Node host it pins), and
  its SDK version has to match the host's. Glass's armv7 build is not set up yet.

**Ruled out.** Keeping the roles in WPE-Node's core, which tied WPE-Node's releases to X-DE's shell, and patching
them into WPE WebKit, which made every role change a WPE rebuild.
## X-DE apps are X-App apps

An X-DE app is an app built on X-App to the Application Standard. Plain web apps, PWAs and existing Electron apps run
too.

**Why.** The standard already splits every app into a daemon and UIs, which is what X-DE needs: the daemon runs with
every window closed, and the page is a web page. Making X-DE apps X-App apps means every existing X-app runs on X-DE
unchanged, and X-DE adds no second way to build apps.

**Follow-up.** The Application Standard gains an X-DE row in its Stack per target table once X-DE runs an X-App app, not
before.

## X-App apps share one desktop side on X-DE

On X-DE, X-App apps whose desktop main is X-App's own `run_desktop` share one copy of X-App on one thread, each with
its own `electron` module, in place of a worker each. Other apps keep a worker each. Planned after the launcher hands
apps to X-DE.

**Why.** A worker costs about 27 MB on the PinePhone, as much as the app's own Node, and V8's settings do not change
that much. Six of the eight X-apps with a window run the same few lines through X-App, so sharing X-App's desktop side
saves about 20 MB an app with code X-Tech writes, rather than by sharing arbitrary apps' code. See
[One X-App desktop side for every X-App app](architecture.md#one-x-app-desktop-side-for-every-x-app-app-planned).

**Order.** The launcher hand-off comes first, since it is what makes X-DE usable day to day.

**What it rules out.** A V8 isolate shared by arbitrary apps: one app's code could reach another's.

## The repository is published

X-DE lived in a local repository until December 2026, when it was published at
[github.com/x-tech-laboratories/X-DE](https://github.com/x-tech-laboratories/X-DE).

## Capacitor apps are a kind of app

X-DE becomes a Capacitor platform, answering Capacitor's bridge and its common plugins on the `x-de` module, so
Capacitor and Ionic phone apps, and X-apps' Android builds, install on X-DE. See [Capacitor apps](apps.md#capacitor-apps).

**Not the interface layer.** Capacitor cannot replace the Electron API as what apps build against: it has no main
process or daemon, so Electron apps and X-App apps' daemons have no place in it, and its desktop platform, the community
Electron platform, runs on Chromium, which X-DE moved away from. X-App already uses Capacitor where it fits, wrapping
its plugins for Android beside the Electron bridge on the desktop.

**When.** A later milestone, after the shell and permissions, since its plugins sit on the `x-de` module and the
permission checks those milestones build.

## Existing compositors manage windows

Replaced by [river composites, and X-DE manages the windows](#river-composites-and-x-de-manages-the-windows): river
takes the place of phoc and labwc, and window placement becomes X-DE's own.

phoc runs X-DE's windows on the PinePhone and Glass, without Phosh's shell, and labwc on desktops. The shell is WebKit
pages in layer-shell surfaces and talks to the compositor only through standard Wayland protocols. See
[Windows](architecture.md#windows).

**Why.** Both compositors exist, are built on wlroots and composite through OpenGL ES 2.0; phoc already runs on the
PinePhone and brings phone behaviour. Native Linux apps work with no extra code. Because the shell uses only standard
protocols, the compositor can be replaced without touching the shell.

**Costs accepted.** Window placement (where windows open, tiling, snapping) belongs to the compositor, so mods reach it
only through what the compositor offers.

**Ruled out.**

- One full-screen GTK window with the shell placing each app's WebKit view inside it, as Boot to Gecko did: window
  management would be all web code, but native apps could not appear.
- A compositor of X-DE's own on wlroots: full control, but a C or Zig codebase to keep, against the aim of making
  everything as easy as a website. It stays the fallback if placement mods turn out to matter, and needs no change to
  the shell.

## Each device class has its own shell layout

The shell's parts (top bar, launcher, sheet, notifications, window switcher, lock screen) are the same pages on every
device, and each device class lays them out its own way, chosen from the device the system process reports rather
than from the screen's width. Each layout is a provider, so a mod can replace one whole or add another. See
[Layouts](shell.md#layouts).

**Why.** A desktop, a phone and Glass differ in input more than in size: a pointer and keyboard, a touchscreen, a side
touchpad. One page per part keeps the code shared; one layout per device class keeps each fit for its input.

## The desktop has two layouts: dock, or sidebar

Picked in Settings, both under the same top bar (launcher, focused window, clock, status area):

- **Top bar and dock**: pinned and running apps in a dock at the bottom, as macOS and GNOME with a dock do.
- **Top bar and sidebar**: pinned apps as a grid of icons above a list of the open windows down the left edge, as
  Firefox lays out its vertical tabs, with an app's windows folded under one row and a collapsed strip of icons.

**Why.** The user's choice: a dock suits few windows and apps used by icon; a sidebar suits many windows, whose
titles stay readable in a list, as vertical tabs do for many tabs.

**Ruled out.** One bar with a window list in it, as the first draft had: titles get squeezed as windows are opened.

## The phone's navigation is gestures or buttons

Picked in Settings: a gesture handle at the bottom (the default), or a bar with Back, Home and the window switcher.

**Why.** The user's choice. Gestures leave the most of a 720 px tall screen to apps; buttons are easier to find and to
use with a stylus. Back asks the focused app to go back through the `x-de` module, which X-App's pages answer with
their own history; native apps get no Back.

## Glass's launcher is a slideshow of apps' home screens

On Glass, every app has a home screen showing its most relevant, up-to-date things, and the launcher shows those home
screens one at a time as a slideshow. A tap opens the app showing, pinned on its home screen, which stops the
slideshow; the app's pages are reached from there, and a swipe down on the home screen goes back to the slideshow.
Settings set the order of the slides, the slide duration, and each app's place: in the slideshow, swipe only (shown
only when swiped to), or in Other apps, the last slide. A pinned app stays pinned until the user swipes down on its
home screen, however long it is left; unpinning one left alone is a setting, off by default. See
[Glass](shell.md#glass).

**Why.** The user's design. Pinning lasts because the user may be following an app through a long task, such as a
to-do list. A head-mounted display is glanced at, so the launcher itself should show what each app
knows rather than its icon, and a slideshow does that with no input at all. Pinning keeps opening an app to one tap,
on the screen the user was already looking at.

**Ruled out.** A timeline of cards with the clock as home, as Glass's own launcher had and the first draft followed:
it shows notifications in time order, not what each app knows now.

## Every desktop layout has an overview and hot corners

Both desktop layouts have an overview, every open window at once scaled to fit with search and the workspaces, and
hot corners, each corner running an action chosen in Settings. Neither can be turned off. Super, the top-left corner
and a three-finger swipe up open the overview by default. See
[Overview and hot corners](shell.md#overview-and-hot-corners).

**Why.** The user's requirement: finding a window among many, and reaching the shell's main views by throwing the
pointer at a corner, are part of how the desktop is used, not an extra a mod adds.

**Costs accepted.** Live thumbnails of every window need the compositor's window capture, which river offers and is
checked first; without it, native windows show their icon and title in the overview.

## Apps offer widgets, which the shell places on every device

Any app can offer widgets: small, live views of its own things, such as X-Tasks' tasks due today, X-Fitness' day so
far or a note. The shell places the same widget wherever the user puts it: in the **widget sidebar** on a desktop, on
the **phone's lock screen**, or as a **card on Glass**. The widget sidebar is a native part of the desktop shell, in
both desktop layouts: a full-height strip on a screen edge that keeps its space clear of windows, holding tabs, each a
stack of widgets that fold away by their headers, as [Linux Sidebar](https://github.com/BeatLink/linux-sidebar) does
today. Like the vertical-tabs sidebar, it collapses to a narrow strip of its tabs' icons. It is separate from that
sidebar, on the opposite edge: the vertical tabs manage windows, the widget sidebar shows apps' widgets. The shell's own widgets, such as the clock, a timer and a note, are widgets of its system apps, made the same
way. See [Widgets](shell.md#widgets).

**Why.** The user's design. An app's most useful glance belongs wherever the user looks: next to their windows on a
desktop, before unlocking a phone, or in the slideshow on Glass. Defining it once in the app, and placing it in the
shell, means no app writes a sidebar plugin, a lock screen view and a Glass card separately, and Linux Sidebar's plugins
become widgets any X-DE device can show.

**Ruled out.** Widget tabs inside the vertical-tabs sidebar, which would crowd its window list and leave the dock
layout without widgets.

**Costs accepted.** Widgets need a part of X-App that does not exist yet, `define_app({ widgets })`, listed in X-App's
TODO; until it does, only the shell's own widgets exist. A widget on the lock screen is seen by anyone holding the
phone, so it shows there only when its app marks it safe to and the user puts it there.

## The shell reaches the system through one bridge

The shell's pages see the system only through `ShellBridge` (`shell/bridge.ts`): the apps, windows, workspaces,
notifications, status and settings, and the calls that change them. A stand-in in memory answers it in the browser
preview and in tests; X-DE's system process answers it on a device.

**Why.** The shell could be built and tested before WPE-Node's host daemon existed, and when it lands only the bridge's
real side is new. It also keeps each part's code free of how it is hosted, so the same page runs in one browser page in
the preview and in its own layer surface on X-DE.

## river composites, and X-DE manages the windows

river draws the screen on every device: desktops, the PinePhone and Glass. X-DE's system process is river's window
manager, through `river-window-management-v1`: it decides where every window goes, its size, whether it shows, its
stacking and focus, and the keyboard shortcuts. The shell's parts stay WebKit pages in layer-shell surfaces, and
X-DE uses only standard protocols besides river's window management one. See [Windows](architecture.md#windows).

**Why.** The user's choice, after comparing compositors (see the [notes on compositors](#the-compositors-compared)).

- Tiling and floating, workspaces, the overview, the phone's full-screen apps and Glass's slideshow all need
  control over window placement, and with river that control is X-DE's own code, as moddable as the rest of the shell.
- river does the hard parts a compositor of X-DE's own would have to: drawing through the GPU on OpenGL ES 2.0, input,
  outputs, XWayland and the Wayland protocols. It is small, on wlroots, and its window manager protocol is stable.
- One compositor everywhere means one configuration and one set of checks, and the same features on every device.
- Native Linux apps keep working, as ordinary windows.

**Costs accepted.**

- X-DE depends on river and its window manager protocol, which is young (river 0.4, March 2026), though promised
  stable.
- The window manager cannot scale windows, so the overview draws window images from window capture.
- What phoc did for phones (apps full screen, rotation, the on-screen keyboard's plumbing) is X-DE's window manager's
  and river's to do, and is checked on the PinePhone and Glass first.

**Ruled out.**

- phoc on phones and Glass with labwc on desktops: two compositors, no tiling, and placement out of the shell's reach.
- Cage: one full-screen client at a time, with no layer shell or input method, so the host daemon would have to
  composite every app into one surface itself, and native apps would each take the whole screen.
- A compositor of X-DE's own, on wlroots or smithay: a large C, Zig or Rust codebase, against the aim of making
  everything as easy as a website.
- Hyprland: needs OpenGL ES 3.0, which neither the PinePhone nor Glass has.

### The compositors compared

Measured against the protocols the shell needs and OpenGL ES 2.0, in December 2026: Mango had them all with tiling and
floating but is young and tiling-first; labwc had them all but only snaps windows; COSMIC tiles and floats well but
lists windows through a protocol of its own; Sway has no workspaces protocol; niri has no window capture; KWin, Mutter,
Wayfire and phoc each lack several. river was chosen over them because it hands window placement to X-DE.

## The lock screen unlocks with the account password, checked by PAM's helper

The lock screen asks for the user's account password to start; a PIN, which the phone's lock screen shows a pad for,
comes later. The shell sends the password to its main code, which hands it on standard input to `unix_chkpwd`, the
small setuid helper every Linux-PAM system ships for checking the password of the user who runs it. The helper exits 0
for the right password; anything else, a missing helper included, is wrong, and a wrong answer waits 1.5 seconds. Only
then does the shell ask the shell module to unlock. While the session is locked, X-DE's window manager ignores its key
bindings, as river's `session_locked` event lets it.

**Why.** The account password is what the user already has, and the lock needs nothing set up first. The helper is the
one way an unprivileged program may check its own user's password without reading the shadow file, and it is already
on every system X-DE runs on (NixOS keeps it in `/run/wrappers/bin`), so the check needs no native code and no PAM
binding of X-DE's own.

**Costs accepted.**

- The helper checks only `pam_unix`'s password. A system that signs in with something else, such as a fingerprint or
  a security key, cannot unlock with it yet; a full PAM conversation, through a small helper or a portal, would.
- The password passes through the shell's page and the shell's worker on its way to the helper. Both are X-DE's own
  code in one process; neither keeps or logs it.

**Ruled out.** A PAM binding for Node, which is native code; reading `/etc/shadow`, which needs root; and a PIN of
X-DE's own as the only way in, which would need setting up before the first lock.

## The user trusts apps from a notification, and X-DE keeps the list

Which apps run inside X-DE's own process is a list in `$XDG_CONFIG_HOME/x-de/trusted.json`, beside the apps a session
offers. When a launcher hands over an app X-DE does not trust, X-DE answers `standalone`, so it runs on its own at
once, and the shell asks, once a session, in a notification with a Trust button, whether to run it inside X-DE from
then on. `x-de trust`, `x-de untrust` and `x-de trusted` keep the list from a terminal. Each app is kept by the target
it was launched by and matched by where it is installed, so a different app of the same name is not trusted with it.
A handed-over app starts from the launcher's variables when the launcher sends them, keeping X-DE's for the session's
display, bus, runtime folder, daemon runner and window host.

**Why.** Trust is the user's choice, asked the first time it matters, with no settings page needed before X-DE has a
Settings app. Asking after the app started on its own costs nothing: it runs either way, and the next launch is the
faster one. An app started from a terminal should see that terminal's variables, as it would without X-DE.

**Costs accepted.** An app installed at a path that changes with each version, such as a Nix store path in a desktop
file, is asked about again after an update; a profile's stable path keeps it. The Settings app lists the trusted apps
and stops trusting one; trusting one is still the notification's or `x-de trust`'s. The launcher's variables need WPE-Node's launcher to send them; until it does, apps get X-DE's.

## Settings is the shell's own page, and the shell's settings are a file

X-DE's Settings app is a page of the shell, drawn on X-App's `SettingsPage` from the same state as the shell's parts
and changing it through the same bridge, in an ordinary window the window manager places like an app's. It holds every
shell setting (the desktop's layout, dock, sidebar, pinned apps, hot corners and widget sidebar with its tabs; the
phone's navigation; Glass's slideshow) and the apps the user trusts, with a button to stop trusting each. The shell's
settings are kept in `$XDG_CONFIG_HOME/x-de/shell.json`, read as the shell starts and written, whole, after each
change. A value that is missing or damaged, such as one kept by an older X-DE, reads as its default and costs only
itself.

**Why.** The settings and the trust list live in X-DE's system process, which the shell's bridge already reaches; a
Settings app of its own, an X-App app with a daemon, would need a way into the system process that apps do not have.
The shell's settings were lost with each session, and the trust list could be changed only from a terminal.

**Costs accepted.**

- Settings has the shell's rights, more than an app's. It stays the shell's until X-DE has permissions an app could be
  given for it, when it can become an app like the rest, as the shell's parts list says it should be.
- The settings are this computer's alone; Glass's slideshow settings syncing from X-DE on another device, through
  X-App's settings sync, comes with that move.
- A setting changed from outside, by editing the file while the session runs, is overwritten by the shell's next
  change; the file is read only at start.

## The widget sidebar reserves its strip through the window manager

The widget sidebar ignores the space other layer-shell surfaces keep and runs from under the top bar to the screen's
foot; the shell tells X-DE's window manager to keep its strip clear of windows with `reserve <edge> <width>`, which the
window manager takes off river's area. The dock, the sheet and the overview are placed beside it.

**Why.** River applies the space the surfaces of one layer keep in an order that changed from session to session, so
the dock sometimes cut the sidebar short and the sidebar sometimes cut the top bar short. The window manager is X-DE's
own, so asking it is exact every time.

**Costs accepted.** A window manager other than X-DE's would not hear the reservation, and windows would go under the
sidebar there.

## Quick settings and installed apps come from X-App's desktop modules

The sheet's quick settings read and change the computer through X-App's `agent/desktop_controls` (pactl, brightnessctl,
nmcli, bluetoothctl, logind and the kernel's battery files), and the launcher lists the computer's apps through
`agent/desktop_entries` (desktop entries and icon themes). Installed apps that are not X-apps start on their own, as their
desktop entries say, and are not run inside X-DE.

**Why.** Both are features other X-apps need too: X-Control already reads the same settings, and X-Glass's launcher
lists apps. So they are X-App modules, and X-DE stays a shell over them. The programs used are the ones every Linux
desktop ships, which keeps X-DE free of native code.

**Costs accepted.** Each reading runs a few short programs, so the battery and the backlight are read every half minute
rather than followed. X-DE needs X-App 0.139.0 or later.


## X-Glass retires; its features move to X-DE and X-Control

X-Glass, the Android launcher and phone companion for Glass, is retired now that Glass runs Linux and X-DE's shell is
its launcher. Its specification stays as [reference](reference/x-glass-spec.md). Glass's phone link is X-Control on
Glass, over the KDE Connect protocol, with new X-Control plugins for what KDE Connect lacks (time zone, location, Wi-Fi
setup, Glass's screen on the phone). Glass's apps are X-apps with touchpad home screens: X-DE's own system apps where
they are the desktop's (Weather), and the X-app a feature belongs to otherwise (recipes in X-Fitness).
[Glass features](glass-features.md) says where each feature goes.

**Why.** X-Control already mirrors notifications with replies, controls media, shares files and sends the battery
over KDE Connect, which is most of X-Glass's planned link, and it is an X-App app that runs inside X-DE. A second phone
link would be built and kept for one device. Apps made for the touchpad work on every device as well.

**Costs accepted.** X-Control's memory on Glass's 1 GiB is not measured yet. Time zone, location and the screen need
X-Control's Android app, since the KDE Connect app has no plugins for them.

## Glass starts without a compositor; river follows

On Glass, X-DE first runs with no compositor. WPE-Node draws straight to the display through WPE's DRM backend, which
allows one fullscreen window, so the Glass shell is that window and apps' home screens are slides inside it. A pinned
app shows its own window in the shell's place: the shell hides its window, then the app's is shown. X-DE itself reads
the camera button while an app's window holds the display; a swipe home is planned, and is not there yet. river is
prepared alongside: X-DE's flake builds it for 32-bit Arm without Xwayland, X11 or Vulkan, and CI publishes it to X-DE's
armv7l cache.

**Why.** WPE-Node already draws on Glass this way, with its window host, page and network processes in about 94 MB, so
X-DE reaches the device soonest on a stack proven there, and the numbers from it decide whether river is worth its
memory on 1 GiB. Glass's design fits one thing on screen at a time: alerts chime and wait for a look or a tap.

The system process switches the windows, in `src/session/glass_display.ts`. Every app's lines to the shared window host
pass through it in one stream, so the window on the display is always hidden before the next one shows, and an app's own
call to show a window waits until the app is open. When the window on the display closes, or its app ends, the next
window is shown before it closes. That does not remove the risk of closing the window on the display, which lies in WPE's
DRM backend ([wpe-node#51](https://github.com/WPE-Node/wpe-node/issues/51)).

An app whose page dies, as when memory runs out, is ended: its window would stay on the display with nothing in it, and
come back at each tap.

The camera button is read from its input device under `/dev/input`, which the `input` group may read. WPE's seat reads
input through libinput and does not keep a device to itself, so X-DE hears the button while any window has the display.
`cat` reads the device in a process of its own, since a read inside X-DE would hold one of the four threads all the apps'
file calls share until the next press.

**Ruled out.** Hiding and showing from each app's worker: the two orders would reach the window host over separate
ports, with nothing to keep the hide first, and WPE's DRM backend shows one window at a time.
Ending an app when it is left: it would start again from nothing at the next tap.

**Costs accepted.** Nothing draws over a pinned app, so a notification or the status line takes the app's place for a
moment rather than sitting over it. Switching between the slideshow and an app is a cut, not an animation. Glass's path
differs from the phone's and the desktop's until river runs there, which this does not replace: river on every device
stays the plan.

## On Glass, the apps the session is given count as taking the touchpad

Glass offers only apps that take the touchpad. An app's manifest is to say so in `devices.input`, and until X-DE reads
manifests (#23), every app named in `services.x-de.apps` counts as taking it on Glass. The manifest takes over then. On
a desktop and a phone the list changes nothing, and an app the user only trusts is not offered on Glass.

**Why.** The list is picked by hand for that one device. On WPE's DRM display the touchpad moves a pointer and a tap
clicks, so an app made for a pointer can be used before it has a touchpad layout.

**Ruled out.** Reading only `devices.input` from an app's `x-de.json` now: no app has the file yet, so it needs X-App to
write one first.

**Costs accepted.** An app named there without a touchpad layout is offered all the same, small and driven by the
pointer.

## X-DE replaces Phosh on the PinePhone, before it has every Phosh feature

The PinePhone moves from Phosh to X-DE now, as river with X-DE's window manager and session, drawn on the phone's GPU.
What Phosh does is listed in [Phosh features](phosh-features.md), with where each feature goes in X-DE and which are
needed before X-DE is a phone's only shell. The phone keeps Phosh installed, so going back is one setting.

**Why.** A real phone in daily hands tests what the preview cannot: river and WPE WebKit on the Mali-400 through Lima,
touch, the phone's memory, and the platform-independent parts of X-DE (the session, the window manager, the platform
driver, quick settings and installed apps) on a second device beside the desktop.

**Costs accepted.** Until the list's daily rows are done, the phone lacks some of what Phosh gave it: the on-screen
keyboard, the PIN pad, locking on idle and the power button, the call in the status bar and answering while locked, and
the system prompts. The keyboard case and SSH cover the gaps meanwhile.

## The phone's swipe up brings Phosh's overview: the open apps over the app grid

On the phone a swipe up on the handle used to go home, and a held swipe opened a separate window switcher. Phosh, which
X-DE replaces on the PinePhone, has one overview instead: the open apps as cards across the top and the app grid
under them, brought up by a swipe up from the bottom. X-DE's phone now works the same way. Home is that overview, under
the apps, and a swipe up brings it over the app showing; the next swipe puts it away. The held swipe no longer means
anything different, so the handle has one gesture up and two sideways. The buttons keep Home (every app minimised,
showing the overview) and the open apps button, which brings the overview over the app.

## Panels stay loaded, hidden; WebKit keeps drawing pages on the CPU

On the PinePhone, every open of the sheet or the overview made a new window and loaded a new page, a second or more on
its Cortex-A53 cores. The panels that come and go (the launcher, sheet, tray, overview and the phone's switcher) are
now hidden rather than closed, keeping their pages, and the ones opened most (the phone's sheet and overview, the
desktop's launcher and sheet) are made hidden at the start.

WebKit's drawing on the GPU was measured against WPE-Node's hybrid mode (pages drawn on the CPU, put together on the
GPU) on the PinePhone's Mali-400, scrolling a grid of 120 cards: about 9 to 10 frames a second on the GPU against 11
on the CPU with a shadow on each card, and 59 either way without. The GPU gains nothing there, so X-DE stays on the
hybrid mode. The shadows are what cost: drawn on the CPU each frame, they took the grid from 59 frames a second to 11.

## No shadows on the phone

Measured on the PinePhone (see the entry above), shadows took a scrolling grid from 59 frames a second to about 11,
with WebKit drawing on the CPU or the GPU. The phone shell has none: the overview's cards and the sheet are edged with
a border, and a rule in the phone's styles turns off any shadow a shared part brings with it. The desktop keeps its
shadows, on GPUs that draw them cheaply.

Cheaper ways to draw a shadow were measured too, under X-DE's own session on the phone, scrolling the same grid: a
blurred shadow 3 frames a second, each card with a blurred shadow on a layer of its own (drawn once, then moved) 10,
a hard shadow with no blur 16, a shadow painted as a gradient in the card's background 18, and no shadow 32. None
comes near none at all, so the phone stays flat; a gradient is the one to reach for if a part ever needs depth.

## An app's widget is a window of the app's own, over the sidebar

The widget sidebar leaves an empty slot for each app's widget, and the app lays a layer surface of its own exactly over
it. The sidebar's page measures the slots, the shell's main code turns them into layer settings, and the system process
sends each app the windows it wants of it over the app's worker port. The messages are X-App's
(`app/widget_windows`), so an app built on X-App declares its widgets and does nothing more.

**Why.** Each app keeps its own session, so a widget works offline, needs no server and no sign-in, and cannot read the
shell's page or another app's. It needs nothing new of WPE-Node.

**Costs accepted.**

- Each widget in view takes the memory of one more web page.
- A widget cannot scroll smoothly past the stack's edge or show under a menu of the sidebar, so it hides instead.
- Only apps X-DE runs itself have a worker port, so an app it does not trust has no widgets.

**Ruled out.** The sidebar embedding a page from the app's server: it needs a running server and a sign-in inside the
sidebar, which many sign-in pages refuse. It may still come as a web page widget for sites that are not X-apps.
