# Apps

What runs on X-DE, how an app describes itself, and how to build one.

## Kinds of app

| Kind                | What it is                                                         | What X-DE runs                                         |
| ------------------- | ------------------------------------------------------------------ | ------------------------------------------------------ |
| X-App app           | An app built on X-App to the Application Standard                 | Its daemon in the shared Node, its page in the window host |
| Electron app        | Any Electron app's built main process, preload and page           | Its main code in the shared Node, through X-WebView    |
| Web app             | A folder with a manifest and pages, with or without a background script | Its pages, and its script as main code           |
| PWA                 | A site with a web app manifest                                     | Its pages, in a window of its own, with its own storage |
| Native Linux app    | Any Wayland or X11 program                                         | Nothing: the compositor shows it beside X-DE apps      |
| Capacitor app (tentative) | A Capacitor or Ionic app's built web assets                  | Its pages, with Capacitor's plugins answered by X-DE   |

### X-App apps

X-App apps are the main kind. The [Application Standard](https://x-tech-laboratories.github.io/standards/application/)
already splits every app into a daemon that holds all of its work and UIs that draw one React tree, described once
with `define_app`. X-DE runs both halves in its shared runtime:

- the daemon runs as a worker in the system process, so it keeps running with every window closed, as the standard
  requires;
- the desktop app's main process and preload run through X-WebView, as the standard's Linux phone target already does;
- the page draws with X-App's widgets and Halon's styles, so it matches the shell.

Nothing in the app changes, and it is not packaged again: the X-WebView package its flake already makes with
`wrap_app` runs standalone or on X-DE, as [One target, two backends](architecture.md#one-target-two-backends) sets
out. `wrap_app` gains the X-DE manifest, written from the app's `define_app`.

Once X-DE runs an X-App app, the Application Standard gains an X-DE row in its Stack per target table. Until then the
standard is unchanged.

### Electron apps

Any Electron app whose calls X-WebView answers runs on X-DE. X-WebView's README lists which parts of Electron it covers
and which it cannot, such as `safeStorage` and Chromium-only APIs like WebUSB. An app that needs those runs on real
Electron instead, as an ordinary native window.

To package an app for X-DE, its built folder is given a manifest. When the manifest is missing, X-DE writes one from
the app's `package.json` and the Electron calls found in its code, with every permission those calls need, for the user
to review before the app first runs.

### Web apps and PWAs

The smallest app is a folder with a `manifest.json` and an `index.html`, and an optional background script for work
that runs with its windows closed. It needs no build step and no framework, though it can use any. A PWA installed from
a site is kept the same way, with its pages loaded from the site and its storage kept apart from every other app.

### Capacitor apps (tentative)

Not decided yet: this section describes a possible later addition, not part of the plan.

Capacitor supports third-party platforms beside Android and iOS, so X-DE could be one. X-DE would answer Capacitor's
page-side bridge, and implement Capacitor's common plugins (App, Preferences, Filesystem, Local Notifications, Share,
Device, Network, Status Bar and Haptics) on the `x-de` module, checked against the app's permissions like every other
call. Capacitor and Ionic apps built for phones would then install on X-DE much as Android apps install on a phone, and
X-App's phone modules, which wrap Capacitor plugins on Android, would work there too.

What it would not do is replace the Electron API as X-DE's interface. A Capacitor app is a page calling plugins, with
no main process and no daemon, so it cannot carry an Electron app's main process or an X-App app's daemon. It would be
one more kind of app, beside web apps and PWAs.

If it goes ahead, it comes after [permissions](roadmap.md#3-permissions-and-lifecycle), since its plugins would sit
on the permission checks that milestone builds.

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
  "links": ["x-tasks"],
  "permissions": {
    "notifications": true,
    "network": true,
    "files": { "read": ["~/Documents"], "write": [] }
  },
  "devices": { "min_memory_mb": 96, "input": ["touch", "pointer", "keyboard"] }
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
| `links`        | The link schemes the app opens, such as `x-tasks` for `x-tasks://task/<id>`               |
| `permissions`  | What the app may reach beyond its own folders: see [Permissions](architecture.md#permissions) |
| `devices`      | What the app needs from a device: memory, input and display, so X-DE can hide what will not fit |

The exact fields are settled when the first app runs; this is the starting point.

## Building and running an app

```sh
x-de dev path/to/app        # runs the app in the running desktop and reloads it on every change
x-de run path/to/app        # runs a built app once, without installing it
x-de install path/to/app    # installs it for this user
```

- `x-de dev` attaches WebKit's web inspector to the app's pages, and Node's inspector to its main code and daemon.
- An X-App app keeps its own scripts: `npm run dev` for the desktop, and `x-de dev` for X-DE.
- Apps are packaged with Nix, as every X-app is, and installed to the user's profile or the system's.
