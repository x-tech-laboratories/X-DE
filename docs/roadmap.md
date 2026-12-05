# Roadmap

Each milestone ends with something that runs on a real device and numbers measured on it.

## 1. One runtime, two apps

Prove that sharing one runtime works and saves what it should.

- X-WebView split into target and backend: `HostLink` as an interface and a `Backend` that chooses it, a shared
  implementation, a window host that holds many apps, and a worker backend (done). Standalone launches keep working
  unchanged.
- X-DE's system process runs two apps at once, each app's main code in its own worker, and both apps' windows in one
  window host with a WebKit context each (done: `x-de run`, checked in a real window host by `npm run smoke`).
- `x-webview` hands an app to X-DE when X-DE is running.
- Then X-App apps share one desktop side instead of a worker each, as set out in
  [One X-App desktop side for every X-App app](architecture.md#one-x-app-desktop-side-for-every-x-app-app-planned), and
  the saving is measured.
- The app registry reads each app's manifest, and the `x-de` command runs apps with `dev` and `run`.
- One X-App app, such as X-Tasks, runs with its daemon as a worker.
- Runs under phoc on the PinePhone, without Phosh's shell, with gtk-layer-shell checked in the window host.
- Measured as set out in [Devices](devices.md#what-to-measure-first), against the same two apps launched with
  `x-webview` on their own. First run: [three X-apps in X-DE](measurements/2026-12-04-pinephone-x-de.md) save 114 MB
  against standalone, from the shared window host; workers and network processes are not yet cheaper.

Done when both apps run side by side on the PinePhone and the memory saved is known.

## 2. Shell

- The panel, launcher, notifications and window switcher as layer-shell pages, built with X-App's widgets and Halon.
- The shell's parts written as bundled X-App plugins, with mods loaded from the user's folder, and safe mode.
- Runs on phoc on the PinePhone and labwc on a desktop, through standard protocols only; see
  [Windows](architecture.md#windows).

## 3. Permissions and lifecycle

- Manifest permissions checked on every platform call, with prompts for sensitive ones.
- Untrusted apps in their own Node process under bubblewrap.
- Memory management: slowing, ending and reloading hidden apps' pages, and stopping idle apps.

## 4. Google Glass

- An armv7 build of X-WebView and Node 24.
- The single-card shell layout, driven by the touchpad.
- Whether WebKitGTK composites through the SGX540, and the rendering mode Glass uses.

## 5. Packaging and the standard

- `wrap_app` writes the X-DE manifest, so every X-app's existing X-WebView package installs on X-DE.
- The Application Standard gains its X-DE row.
- A NixOS module that boots straight into X-DE.

## 6. Capacitor apps

See [Capacitor apps](apps.md#capacitor-apps).

- X-DE registers as a Capacitor platform, and answers Capacitor's page-side bridge.
- Capacitor's common plugins are implemented on the `x-de` module and its permission checks.
- One Ionic or Capacitor phone app, and one X-App app's Android build, run on X-DE.

## Changes outside this repository

| Where     | Change                                                                       | Milestone |
| --------- | ---------------------------------------------------------------------------- | --------- |
| X-WebView | `HostLink` as an interface, and a `Backend` that chooses it (done)           | 1         |
| X-WebView | A shared `HostLink` that tags messages with the app's id (done)              | 1         |
| X-WebView | A window host that holds many apps (done)                                    | 1         |
| X-WebView | A worker backend, linking an app in a worker through a port (done)           | 1         |
| X-WebView | Builds when npm installs it from git, as X-DE does (done)                    | 1         |
| X-WebView | The launcher hands apps to X-DE when it is running                           | 1         |
| X-WebView | An `electron` module X-DE can make once per app on one thread                | 1         |
| X-App     | Apps export their desktop definition as well as running it                   | 1         |
| X-App     | A stated range of X-App versions X-DE serves, like an API level              | 1         |
| X-WebView | An armv7 package                                                             | 4         |
| X-WebView | `wrap_app` writes the X-DE manifest from the app's `define_app`               | 5         |
| X-App     | A sandbox for plugins from strangers, for shell mods                         | later     |
| Standard  | The X-DE row in Stack per target                                             | 5         |
