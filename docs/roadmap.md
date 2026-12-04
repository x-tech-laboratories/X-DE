# Roadmap

Each milestone ends with something that runs on a real device and numbers measured on it.

## 1. One runtime, two apps

Prove that sharing one runtime works and saves what it should.

- X-WebView runs two apps at once in one Node process, each app's main code in its own worker with its own `electron`
  module, and both apps' windows in one window host with a WebKit context each.
- The app registry reads each app's manifest, and the `x-de` command runs apps with `dev` and `run`.
- One X-App app, such as X-Tasks, runs with its daemon as a worker.
- Runs under phoc on the PinePhone.
- Measured as set out in [Devices](devices.md#what-to-measure-first), against the same two apps launched with
  `x-webview` on their own.

Done when both apps run side by side on the PinePhone and the memory saved is known.

## 2. Shell

- The panel, launcher, notifications and window switcher as layer-shell pages, built with X-App's widgets and Halon.
- The shell's parts written as bundled X-App plugins, with mods loaded from the user's folder, and safe mode.
- [Who manages windows](decisions.md#open-who-manages-windows) settled before this starts.

## 3. Permissions and lifecycle

- Manifest permissions checked on every platform call, with prompts for sensitive ones.
- Untrusted apps in their own Node process under bubblewrap.
- Memory management: slowing, ending and reloading hidden apps' pages, and stopping idle apps.

## 4. Google Glass

- An armv7 build of X-WebView and Node 24.
- The single-card shell layout, driven by the touchpad.
- Whether WebKitGTK composites through the SGX540, and the rendering mode Glass uses.

## 5. Packaging and the standard

- X-App gains its X-DE entry point, and every X-app's flake can package it for X-DE.
- The Application Standard gains its X-DE row.
- A NixOS module that boots straight into X-DE.

## Changes outside this repository

| Where     | Change                                                                       | Milestone |
| --------- | ---------------------------------------------------------------------------- | --------- |
| X-WebView | Several apps in one Node and one window host, each with its own `electron`   | 1         |
| X-WebView | An armv7 package                                                             | 4         |
| X-App     | An X-DE entry point beside `run_desktop`                                     | 5         |
| X-App     | A sandbox for plugins from strangers, for shell mods                         | later     |
| Standard  | The X-DE row in Stack per target                                             | 5         |
