# X-DE

A Linux desktop environment where every app, and the desktop shell itself, is written with web technologies and runs
in one shared runtime. Building a full system app should be as easy as building a website, and the shell should be
as easy to change as a web page.

X-DE is early: its system process runs apps side by side in one shared runtime, with no shell yet. These documents
describe what it is meant to be and the decisions made so far.

## The idea

A desktop of Electron apps is heavy because each app brings its own browser and its own Node: a few hundred MB on disk
and a browser's worth of processes in memory, per app. X-DE runs every app in one runtime instead, the way Boot to
Gecko and webOS ran every app in one web engine. Each app ships only its own code, so it is small on disk and costs
little more than a browser tab in memory.

- **One runtime.** WPE-Node, a separate Electron replacement on WPE WebKit, runs every app: one host daemon draws
  every app's windows, and X-DE's one Node process holds the apps' background work. X-DE is WPE-Node's platform driver.
- **Build once, run anywhere.** An app built for WPE-Node runs on any Linux desktop, or on X-DE as part of the shared
  runtime, from the same package. The `wpe-node` launcher hands it to whichever is running.
- **Apps are X-App apps.** An app built on [X-App](https://github.com/x-tech-laboratories/X-App) to the
  [Application Standard](https://x-tech-laboratories.github.io/standards/application/) runs on X-DE unchanged: its
  daemon runs in the shared Node, and its page in the shared window host. Plain web apps and PWAs run too.
- **Existing Electron apps drop in.** WPE-Node answers `import ... from "electron"` with its own module, so an
  Electron app's built main process, preload and page run without Electron.
- **A web shell you can mod.** The panels, launcher, notifications and lock screen are web pages, styled by
  [Halon](https://github.com/x-tech-laboratories/X-Themes), and extended with plugins.
- **Old and small hardware.** WebKit draws through the GPU on OpenGL ES 2.0 devices that Chromium cannot use, such as
  the PinePhone and Google Glass.

## Running apps

```sh
npm ci
npm run build
node dist/cli.js run <app>...
```

X-DE runs on [WPE-Node](https://github.com/WPE-Node/wpe-node); see [the
decision](docs/decisions.md#x-de-runs-on-wpe-node-through-its-platform-driver). `wpe-node` is not on npm yet, so X-DE
depends on a WPE-Node checkout beside it, at `../X-WebView` (the folder keeps its old name): run `npm ci` and
`npm run build -w packages/core` there before `npm install` here. `x-de run` starts one WPE-Node window host
(`wpe-node-host`) and runs each app in it, its main code in a worker of X-DE's process, until every app has ended. An
app is an Electron app's folder, or a packaged app's launcher as WPE-Node's `wrap_app` builds it, such as
`/run/current-system/sw/bin/x-tasks-desktop`. `WPE_NODE_HOST` names the host program (`nix build
github:WPE-Node/wpe-node#host`), `WPE_NODE_RENDERING` picks the rendering mode for every app, and `WPE_DISPLAY` picks
WPE's display: Wayland by default, so run X-DE under a Wayland compositor, such as river nested.

`npm test` runs the tests against a stand-in window host. `npm run smoke` runs two apps in a real WPE-Node host on WPE's
headless display, and checks that both load in workers and keep their website data apart.

## The window manager

```sh
npm run build
scripts/river.sh nested            # river as a window in your desktop, with X-DE's window manager and a terminal
```

`x-de wm` is X-DE's window manager for river (`river -c "x-de wm"`): workspaces, tiling and floating per workspace,
dialogs over their parents, fullscreen and maximised windows, moving windows with the pointer, and the desktop's keys.
On a phone or Glass (`--device phone|glass`) it shows one app at a time, filling the screen. See
[Windows](docs/architecture.md#windows).

## The shell

```sh
npm run shell
```

serves the shell's preview at `http://localhost:3990`: every part of the shell, drawn on a stand-in system that keeps
made-up apps, windows and notifications in memory, with the desktop's two layouts, the overview, hot corners and
Glass's slideshow to try. The shell sees the system only through its bridge, so the same pages run on X-DE:

```sh
npm run build && npm run build:shell
scripts/river.sh nested --session
```

runs river with X-DE's window manager and the shell, each part of it a WPE-Node window of its own fed by the window
manager. `X_DE_APPS` names app folders or launchers for the shell to offer. The script builds X-DE's shell module
(`module/`, C, with Nix against the WPE-Node checkout beside X-DE), which gives the shell's windows their layer-shell
and lock-screen roles in WPE-Node's host. See [Shell](docs/shell.md#the-code) and
[the decision](docs/decisions.md#x-de-ships-a-shell-module-for-wpe-nodes-host-daemon).

## Layer map

![X-DE layer map: apps, shell, frameworks, the app-facing API, runtime backends, engine, display, OS and hardware](docs/layer-map.png)

The source is [docs/layer-map.drawio](docs/layer-map.drawio), editable in draw.io. Export the PNG again after changing it.

## Documents

| Document                                   | What it covers                                                         |
| ------------------------------------------ | ---------------------------------------------------------------------- |
| [Architecture](docs/architecture.md)       | The processes, the shared runtime, windows, permissions and memory      |
| [Apps](docs/apps.md)                       | What an X-DE app is, its manifest, and how to build and run one        |
| [Shell](docs/shell.md)                     | The desktop shell, its parts and how mods change it                    |
| [Devices](docs/devices.md)                 | Desktops, the PinePhone and Google Glass, and their limits              |
| [Decisions](docs/decisions.md)             | What was decided, why, and what was ruled out                          |
| [Roadmap](docs/roadmap.md)                 | The milestones, starting with what the first one must prove            |

## Related projects

| Project    | Role in X-DE                                                                  |
| ---------- | ----------------------------------------------------------------------------- |
| WPE-Node   | The runtime: Electron's API on WPE WebKit, with X-DE as its platform driver   |
| X-WebView  | WPE-Node's predecessor; X-DE ran on it until December 2026                     |
| X-App      | The app base every X-DE app is built on, and the shell's widgets and plugins  |
| Halon      | The system theme: tokens and widget styles for the shell and every app        |

## License

GPL-3.0-or-later.
