# Apps

What runs on X-DE, how an app describes itself, and how to build one.

## Kinds of app

| Kind                | What it is                                                         | What X-DE runs                                         |
| ------------------- | ------------------------------------------------------------------ | ------------------------------------------------------ |
| X-App app           | An app built on X-App to the Application Standard                 | Its daemon in the shared Node, its page in the window host |
| Electron app        | Any Electron app's built main process, preload and page           | Its main code in the shared Node, through WPE-Node     |
| Web app             | A folder with a manifest and pages, with or without a background script | Its pages, and its script as main code           |
| PWA                 | A site with a web app manifest                                     | Its pages, in a window of its own, with its own storage |
| Native Linux app    | Any Wayland or X11 program                                         | Nothing: the compositor shows it beside X-DE apps      |
| Capacitor app       | A Capacitor or Ionic app's built web assets (milestone 6)          | Its pages, with Capacitor's plugins answered by X-DE   |

### X-App apps

X-App apps are the main kind. The [Application Standard](https://x-tech-laboratories.github.io/standards/application/)
already splits every app into a daemon that holds all of its work and UIs that draw one React tree, described once
with `define_app`. X-DE runs both halves in its shared runtime:

- the daemon runs as a worker in the system process, so it keeps running with every window closed, as the standard
  requires;
- the desktop app's main process and preload run through WPE-Node, the runtime the standard's Linux target moves to;
- the page draws with X-App's widgets and Halon's styles, so it matches the shell.

Nothing in the app changes, and it is not packaged again: the package its flake makes with `wrap_app` runs on an
ordinary desktop or on X-DE, as [One target, two platforms](architecture.md#one-target-two-platforms) sets out. `wrap_app` gains the X-DE manifest, written from the app's `define_app`.

Once X-DE runs an X-App app, the Application Standard gains an X-DE row in its Stack per target table. Until then the
standard is unchanged.

### Electron apps

Any Electron app whose calls WPE-Node answers runs on X-DE. WPE-Node's README lists which parts of Electron it covers
and which it cannot, such as `safeStorage` and Chromium-only APIs like WebUSB. An app that needs those runs on real
Electron instead, as an ordinary native window.

To package an app for X-DE, its built folder is given a manifest. When the manifest is missing, X-DE writes one from
the app's `package.json` and the Electron calls found in its code, with every permission those calls need, for the user
to review before the app first runs.

### Web apps and PWAs

The smallest app is a folder with a `manifest.json` and an `index.html`, and an optional background script for work
that runs with its windows closed. It needs no build step and no framework, though it can use any. A PWA installed from
a site is kept the same way, with its pages loaded from the site and its storage kept apart from every other app.

### Capacitor apps

Planned for [milestone 6](roadmap.md#6-capacitor-apps), after the shell and permissions.

Capacitor supports third-party platforms beside Android and iOS, and X-DE becomes one. X-DE answers Capacitor's
page-side bridge, and implements Capacitor's common plugins (App, Preferences, Filesystem, Local Notifications, Share,
Device, Network, Status Bar and Haptics) on the `x-de` module, checked against the app's permissions like every other
call. Capacitor and Ionic apps built for phones then install on X-DE much as Android apps install on a phone, and
X-App's phone modules, which wrap Capacitor plugins on Android, work there too.

What it does not do is replace the Electron API as X-DE's interface. A Capacitor app is a page calling plugins, with
no main process and no daemon, so it cannot carry an Electron app's main process or an X-App app's daemon. It is one
more kind of app, beside web apps and PWAs. It comes after [permissions](roadmap.md#3-permissions-and-lifecycle),
since its plugins sit on the permission checks that milestone builds.

## The manifest

Every app carries an X-DE manifest, `x-de.json`, beside its `package.json` or its `index.html`. An X-App app's manifest
is written from its `define_app` when it is built.

```json
{
  "id": "x-tasks",
  "name": "X-Tasks",
  "version": "0.3.0",
  "x_de": 1,
  "kind": "x-app",
  "main": "out/main/index.js",
  "daemon": "out/daemon/index.js",
  "icon": "resources/icon.svg",
  "background": true,
  "home": "/home",
  "links": ["x-tasks"],
  "permissions": {
    "notifications": true,
    "network": true,
    "files": { "read": ["~/Documents"], "write": [] }
  },
  "devices": { "min_memory_mb": 96, "input": ["touch", "pointer", "keyboard", "touchpad"] }
}
```

| Field          | Meaning                                                                                   |
| -------------- | ----------------------------------------------------------------------------------------- |
| `id`           | The app's id, the same as its X-App name                                                  |
| `x_de`         | The version of the `x-de` module the app was built for                                    |
| `kind`         | `x-app`, `electron`, `web` or `pwa`                                                       |
| `main`         | The main code to run, for `x-app` and `electron`                                          |
| `daemon`       | An X-App app's daemon, run with every window closed                                       |
| `background`   | Whether the app has work to do with every window closed, such as reminders or sync         |
| `home`         | The route of the app's home screen: the page of its most relevant things, shown in Glass's slideshow |
| `links`        | The link schemes the app opens, such as `x-tasks` for `x-tasks://task/<id>`               |
| `permissions`  | What the app may reach beyond its own folders: see [Permissions](architecture.md#permissions) |
| `devices`      | What the app needs from a device: memory, input and display, so X-DE can hide what will not fit |

The exact fields are settled when the first app runs; this is the starting point.

X-DE does not read manifests yet (#23). Until it does, an app's `devices.input` is taken to be the pointer and the
keyboard, and on Glass also the touchpad for every app named in `services.x-de.apps`. A manifest's own list then takes
over.

## Building and running an app

```sh
x-de dev path/to/app        # runs the app in the running desktop and reloads it on every change
x-de run path/to/app        # runs a built app once, without installing it
x-de install path/to/app    # installs it for this user
```

- `x-de dev` attaches WebKit's web inspector to the app's pages, and Node's inspector to its main code and daemon.
- An X-App app keeps its own scripts: `npm run dev` for the desktop, and `x-de dev` for X-DE.
- Apps are packaged with Nix, as every X-app is, and installed to the user's profile or the system's.
