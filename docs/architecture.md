# Architecture

How X-DE is put together: which processes run, what each one holds, and how apps reach each other and the system.

## The runtime: WPE-Node

X-DE runs every app on [WPE-Node](decisions.md#x-de-runs-on-wpe-node-through-its-platform-driver), a separate project
that replaces Electron with WPE WebKit and the system's own Node. WPE-Node grew out of X-WebView, the runtime X-DE ran on
first, and knows nothing about X-DE. It has two parts:

- **Core**: the `electron` module an app imports; one shared **host daemon**, written in C on WPE WebKit's
  WPEPlatform, that draws every app's windows on Wayland, DRM or offscreen and injects the page side of Electron's API;
  each app's main code on the system's `node`; and the **platform driver API**.
- **Desktop integration module**: the platform driver for ordinary Linux desktops, through XDG desktop portals and
  StatusNotifierItem.

X-DE uses core only, and is itself the platform driver.

## One target, two platforms

An app is built once, for WPE-Node, and runs on an ordinary desktop or on X-DE without being rebuilt. Capacitor works
the same way: an app is written against one API, and each platform supplies its own implementation.

| Layer           | What it is                                                                        | Same on both |
| --------------- | --------------------------------------------------------------------------------- | ------------ |
| Target          | The built app folder: main code, preloads bundled at build time, pages and manifest | Yes          |
| API             | The `electron` module in the main code, and its page side in the preload           | Yes          |
| Host link       | WPE-Node's messages between an app's main code and the host daemon, tagged by app  | Yes          |
| Platform driver | What answers the calls that depend on the system, and how an app's main code runs  | No           |

The two platforms:

- **An ordinary desktop**, such as GNOME, KDE or Phosh: core with the desktop integration module. Each app's main code
  is its own `node` process, and every app shares the one host daemon.
- **X-DE**: core with X-DE's driver. A trusted app's main code runs as a worker in X-DE's system process; any other
  app's runs in its own `node` process. Dialogs, notifications, the status item and the rest are answered by X-DE's
  system process and shell.

The `wpe-node` launcher first asks a platform's app runner, at `$XDG_RUNTIME_DIR/wpe-node/launch.sock`, to run the app;
on X-DE that is X-DE's app runner, and the launcher stands for the app until it ends there, so a desktop file, autostart
or a terminal still sees it run and exit. X-DE runs an app it trusts as a worker and leaves any other to run itself,
in a `node` process of its own that joins the host daemon at `$XDG_RUNTIME_DIR/wpe-node/wpe.sock`. A second launch of
an app already running is left to run too, and reaches the running app through the app's own single-instance lock, as
on any desktop. `WPE_NODE_STANDALONE` skips the hand-off. The same package, command and desktop file therefore work in
both places, and nobody packages an app twice.

Built: `x-de session` listens at the launch socket, unless another runner already answers there. The trusted apps are
the ones the session offers and the ones the user marked, kept in `$XDG_CONFIG_HOME/x-de/trusted.json`; each is matched
by where it is installed as well as by name, so an app of the same name elsewhere runs itself. An app X-DE does not
trust is answered `standalone`, the launcher runs it itself, and the shell asks once a session, in a notification with
a Trust button, whether to run it inside X-DE from then on; `x-de trust <app>`, `x-de untrust <id>` and `x-de trusted`
do the same from a terminal, and a trusted app joins the apps the shell offers. An app handed over gets the launcher's
arguments and its folder, which WPE-Node gives a worker as its own `process.cwd()`, so relative arguments resolve from
where it was launched; a relative path handed straight to `fs` still reads from X-DE's folder. When the launcher sends
its variables (the request's optional `env`), the app starts from them, but where the session's display, bus and
runtime folder are, X-DE's daemon runner and the `WPE_NODE_*` settings stay X-DE's; otherwise the app gets X-DE's.
WPE-Node's launcher sends them from ea3aca5 on. Since they travel over the socket, and Node cannot ask a connection's
peer who it is, X-DE opens its launch and daemon sockets only in a folder that is the user's and closed to everyone
else (closing one of the user's that is not), and makes each socket the user's alone.

### The platform driver

The driver is one TypeScript interface that core calls. Each call returns a value or rejects as unsupported, and core
falls back. What X-DE answers each part with:

| Driver part       | What it covers                                                   | X-DE answers it with                                     |
| ----------------- | ---------------------------------------------------------------- | -------------------------------------------------------- |
| Surfaces          | Each window's toplevel, title, size, state and focus, and a role hint (normal, panel, overlay) | App windows as toplevels; the shell's surfaces as layer-shell and session-lock surfaces, through X-DE's shell module in the host daemon |
| Dialogs           | Open, save, message box                                          | The shell's own dialog pages                             |
| Shell             | Open a URL or path, show an item in its folder, trash            | Item links and the app that opens them                   |
| Notifications     | An app's notices                                                 | The shell's notification centre, which also serves `org.freedesktop.Notifications` for daemons and other programs (built) |
| Status item       | Tray rows, their menu and activation                             | The top bar's status area (built)                        |
| Badge             | The count on an app's icon                                       | The dock and the launcher's grid, which also show the `com.canonical.Unity.LauncherEntry` counts of other programs (built) |
| Clipboard, theme, displays | Copy and paste, dark mode and accent, screens            | The system process, Halon's tokens, output management    |
| Lifecycle         | Single instance, autostart, an app's daemon, idle time, power    | The system process                                       |
| Launch hand-off   | "Run this app" from the `wpe-node` launcher                      | The system process's app registry                        |
| App runner        | Starting and stopping an app's main code                         | Workers for trusted apps, `node` processes for the rest  |

X-App's own work with the system (starting its daemon, autostart, idle and the tray) goes through the same driver, so
X-DE owns it too. `run_desktop` in X-App already takes `electron`, the environment, the arguments, the folder and these
jobs as options, which is the seam X-DE's driver answers.

### Where X-DE stands today

X-DE runs on WPE-Node's core, with `wpe-node` from npm and the window host from its flake: the C host program
`wpe-node-host`, a `Backend` that X-DE replaces with `worker_backend`, and a `SharedHost` that holds many apps.
`src/system.ts` puts these together for `x-de run`, and `npm run smoke` checks two apps in a real host. Still to come
from WPE-Node: each app's own Wayland app id inside one shared host, shell windows as layer-shell surfaces, and the
driver API, which X-DE then implements and drops the multi-app plumbing core owns. See the [Roadmap](roadmap.md).

### What each platform costs

| Part                     | Ordinary desktop                          | X-DE                                                        |
| ------------------------ | ----------------------------------------- | ----------------------------------------------------------- |
| Node                     | one process per app                       | one shared process, each trusted app's main code in a worker |
| Host daemon              | one, drawing every app's windows          | the same                                                    |
| WebKit network process   | one per app, for its own network session  | the same                                                    |
| WebKit web process       | per app                                   | per app, so one app's page cannot take down another's       |
| Daemon (X-App apps)      | its own Node process                      | a worker in the shared Node, or its own process if untrusted |
| Desktop services         | portals and StatusNotifierItem            | X-DE's system process and shell                             |

Measured on the PinePhone with X-WebView's GJS host: three X-apps in one host save 114 MB against each running on its
own, from sharing the window host; a worker costs about 27 MB, near what an app's own Node costs. See the
[measurement](measurements/2026-12-04-pinephone-x-de.md).

## Processes

```
river, the compositor on every device (see "Windows")
├── wpe-node host daemon (C, WPE WebKit)
│   ├── shell surfaces: panel, launcher, notifications, lock screen
│   ├── app A windows ── WebKit web process for A, network process for A
│   └── app B windows ── WebKit web process for B, network process for B
└── x-de system process (Node)
    ├── platform driver: answers WPE-Node's calls
    ├── window manager: river's, placing every window
    ├── system services: app registry, permissions, lifecycle, memory
    ├── session bus: the notification service and the icon counts, a worker each
    ├── app A: main code in a worker, daemon in a worker
    ├── app B: main code in a worker
    └── untrusted app C: its own sandboxed Node process
```

### The system process

The system process is the Node process that hosts everything that is not drawing. It plays the part Android's
`system_server` plays, and it holds no app's own code on its main thread:

- the **platform driver**: every call WPE-Node's core makes about the system;
- the **app registry**: which apps are installed, their manifests and where their files are;
- **lifecycle**: starting, freezing and stopping apps, and restarting the shell if it fails;
- **permissions**: checking every platform call against the app's manifest and the user's answers;
- **routing**: carrying messages between each app's main code, its windows and other apps;
- **memory**: watching each app's use and reclaiming it, as set out under [Memory](#memory).

It never reads the D-Bus session bus on its main thread either. The notification service and the listener for other
programs' icon counts each have a worker, since the D-Bus library throws on some malformed messages, which any program on
the bus can send. That ends only the worker, which starts again after a growing delay.

### App main code and daemons

An Electron-style app's main process, and an X-App app's daemon, run as `worker_threads` workers in the system
process, through X-DE's app runner. Each worker gets its own `electron` module, scoped to its app: `app.getPath`
answers with the app's own folders, `BrowserWindow` makes windows owned by the app, and `ipcMain` hears only the app's
own pages. WPE-Node's core keeps what makes its `electron` module work inside a worker, but only the platform chooses
workers.

A worker shares the system process's memory and crashes, so only apps the user trusts run this way: apps shipped with
X-DE and apps the user marks as trusted. Any other app's main code runs in its own Node process, confined as set out
under [Permissions](#permissions). The app cannot tell which it got.

A worker gets its own copy of every module, its own `process.env` and `argv`, and `process.exit` in a worker ends only
that worker. One thing does not carry over: X-WebView's single-instance lock writes and compares `process.pid`, which
every worker in a process shares, so X-DE refuses a second session of an app already running. A second launch from
outside still works: X-DE leaves it to run in its own process, where the lock finds X-DE's process holding it and hands
the launch to the running app.

Measured: about 27 MB a worker, near what a Node process of the app's own costs, and V8's settings take off only 5 to
8 MB of it; see the [measurement](measurements/2026-12-04-pinephone-x-de.md).

An X-App app's daemon runs as a worker the same way. X-App's `start_daemon` asks a desktop's daemon runner first when
`X_APP_DAEMON_RUNNER` names one, and X-DE sets it, to `$XDG_RUNTIME_DIR/x-de/daemons.sock`, for the apps it trusts. X-DE
runs the daemon's script as a worker with the window's additions to its environment and its output in the daemon's
log, keeps it running when the window closes, and ends it with the session. Asked again, it answers that the daemon
runs, and replaces it only when the window asks and the script is another build. A script outside a trusted app's
folder, or a daemon X-DE did not start, is left to the window, which starts or replaces its daemon as on any desktop.
X-App never stops by signal a daemon that recorded the window's own process, since in a worker that would end X-DE.

### One X-App desktop side for every X-App app (planned)

Most of a worker's cost is a second copy of the same code. Six of the eight X-apps with a window have a main of 9 to 17
lines that hands its app to X-App's `run_desktop` with a window size and, in some, tray rows; X-Music and X-Stream have
mains of their own. `run_desktop` keeps everything it holds for an app in its own call (profile folders, the daemon it
starts, the server connections, tray, notices, the bridges between the page and the daemon) and takes `electron`, the
environment, the arguments and the folder as parameters. So one copy of X-App can run every such app on one thread, each
call with its own `electron`, and X-DE can do that in place of a worker per app. That saves about 20 MB an app.

It needs three changes:

1. **WPE-Node core** makes its `electron` module something X-DE can make once per app on one thread. Today `app`,
   `BrowserWindow`, `ipcMain` and the link to the window host are made once per thread.
2. **X-App apps** export their desktop definition (the app and its options to `run_desktop`) as well as running it. On
   their own, as on Electron and an ordinary desktop, they run it as now; on X-DE, X-DE imports the definition and
   runs it.
3. **X-DE** runs every such app on one copy of X-App. Each app ships its own X-App today (X-Tasks and X-Fitness 0.132.1,
   X-Budget 0.135.0), so X-DE declares the range of X-App versions it serves, like an Android API level, and an app
   outside the range, or one with a main of its own, runs in its own worker as now.

The shared copy is X-App's own code, not the apps', so this is safer than putting arbitrary apps' code on one thread:
an app's own code still runs inside X-App's calls, but only X-apps that X-DE trusts run this way. Sharing happens only
on X-DE, the one place where a process holds several apps; an app run on its own keeps its own copy.

### The host daemon

One WPE-Node host daemon draws every window. Each app gets its own WebKit network session, with its own data and cache
folders, which gives it its own cookies, storage and network process, and its own web process. The shell's surfaces are
pages in the same daemon, in a privileged session of their own.

If the host daemon fails, every window closes but no app's state is lost: the apps' main code and daemons keep running
in the system process, and their windows are reopened when the daemon restarts.

## Windows

river composites every device's screen, and X-DE's system process is river's window manager: see
[the decision](decisions.md#river-composites-and-x-de-manages-the-windows). Apps' windows are ordinary Wayland
toplevels drawn by WPE's Wayland backend, so river treats them like any other window, and native Linux apps, such as a
terminal, appear beside X-DE apps with no extra work.

river 0.4 split the compositor from the window manager:

- **river** draws the screen through wlroots, on OpenGL ES 2.0 on the PinePhone and Glass; it handles input, outputs,
  XWayland and the Wayland protocols apps and the shell speak, and it keeps every frame whole while windows change.
- **The window manager** is one client speaking `river-window-management-v1`. It decides each window's size and
  position, which windows show and which hide, their stacking, keyboard focus, fullscreen, borders, pointer bindings,
  and, through `river-xkb-bindings-v1`, keyboard shortcuts. Changes go in batches river applies in one frame, and river
  never waits on the window manager every frame, so a window manager in JavaScript does not slow drawing down.

X-DE's system process is that window manager, so window placement is X-DE's own code, driven by the shell's settings:

| What                         | How X-DE does it                                                                     |
| ---------------------------- | ------------------------------------------------------------------------------------ |
| Tiling and floating          | The desktop layout's choice per workspace or per window, set as sizes and positions  |
| Workspaces                   | The window manager's own: windows of other workspaces hidden, the overview's strip   |
| Phones                       | Every app window full screen, between the status bar and the navigation              |
| Glass                        | Every app full screen; the slideshow shows one app's window and hides the rest       |
| Shortcuts                    | Super, Super+A, Alt+Tab and the rest, bound through `river-xkb-bindings-v1`          |
| Focus                        | Moved on the clicks and touches river reports, so it never races the pointer          |

The protocol carries no file descriptors, so the window manager speaks it from TypeScript over river's socket with no
native code: `src/wm/wayland.ts` reads the protocol files in `protocols/` and speaks the Wayland wire format itself.

The window manager is in `src/wm/`:

| File          | What it holds                                                                              |
| ------------- | ------------------------------------------------------------------------------------------ |
| `policy.ts`   | Where windows go, as plain functions: tiling, floating, dialogs, fullscreen, each device    |
| `manager.ts`  | `WindowManager`: every window's state and the commands that change it, and the key bindings |
| `river.ts`    | `RiverBackend`: the manager on river, through river's manage and render sequences            |
| `control.ts`  | The socket the shell reaches it through: its windows and workspaces out, commands in        |
| `command.ts`  | `x-de wm`, which river starts; later the system process runs the manager itself              |

The shell reaches the window manager through `$XDG_RUNTIME_DIR/x-de/wm.sock`: each client gets the windows and
workspaces as a JSON line at once and after every change, and sends commands one per line: `focus 3`, `close 3`,
`minimize 3`, `send 3 2` (window 3 to workspace 2), `workspace 2`, `show x-tasks` (an app's window to the front, or
`launch x-tasks` passed to the shell when it has none). The dock, sidebar, overview and Glass's slideshow use these.

The manager reaches the compositor only through a `WindowBackend`, so river is one back end and another can follow,
such as one that drives labwc or Mango through standard protocols if river ever had to be left.

On the desktop each workspace either tiles (master and stack) or floats, switched with Super+T; Super+H and Super+L
narrow and widen the master. Any window can float on a tiling workspace (Super+F), be moved with Super and the left
button and resized with Super and the right button or from its own border. Dialogs float over their parents and take the focus. On
a phone and Glass the manager shows one app at a time, filling the area, with its dialogs over it.

The shell's own parts are still WebKit pages drawn by WPE-Node's host daemon, in layer-shell surfaces: the shell asks
for them with the driver's role hint (panel or overlay), and the host daemon's Wayland backend makes them layer-shell
surfaces. Besides the window manager, they and X-DE use only standard protocols river implements:

| Protocol                        | What it is used for                                        |
| ------------------------------- | ---------------------------------------------------------- |
| wlr layer shell                 | The shell's surfaces: bar, dock, launcher, notifications   |
| wlr foreign toplevel management | The window list, for parts that read it                    |
| ext image copy capture          | Window images for the overview's thumbnails                |
| ext session lock                | The lock screen                                            |
| input method v2                 | The on-screen keyboard                                     |
| wlr output management           | Screens, resolution and scale                              |
| ext idle notify                 | Dimming, locking and memory management when idle           |

Checked first, in milestone 1: river and a first window manager on the PinePhone and Glass (drawing through their
GPUs, touch, the on-screen keyboard), layer-shell surfaces from the host daemon's Wayland backend, and how the space the
bar and dock keep reaches the window manager's layout.

## Messages

| Between                                 | How                                                                          |
| --------------------------------------- | ---------------------------------------------------------------------------- |
| An app's page and its main code         | Electron's IPC (`ipcRenderer`, `ipcMain`, `contextBridge`) through WPE-Node    |
| The host daemon and apps' main code     | WPE-Node's JSON-lines protocol on its socket, every message tagged with its app |
| WPE-Node's core and X-DE                | The platform driver's calls                                                  |
| river and X-DE                          | `river-window-management-v1`, X-DE's system process as the window manager     |
| An X-App app's main code and its daemon | X-App's calls, as on the desktop, without a socket when both are workers     |
| One app and another                     | Item links (`x-<app>://<kind>/<id>`) and the item calls of the standard       |
| An app and the platform                 | The `x-de` module, each call checked against the app's permissions            |

The [Application Standard](https://x-tech-laboratories.github.io/standards/application/#apis-and-mcp) already makes
every X-app answer the same item calls and open its own item links. X-DE uses them for system-wide search, sharing and
"open with", instead of inventing a second way for apps to reach each other.

## Permissions

An Electron app's main process can do anything its user can. In one shared runtime that would let any app read every
other app's data, so X-DE gives each app only what its manifest asks for and the user allows.

- An app's manifest lists the permissions it needs: folders it may read or write, the network, notifications,
  starting programs, the camera and so on. See [Apps](apps.md#the-manifest).
- Platform calls in the `x-de` module and the parts of `electron` that touch the system check the permission first.
  Sensitive permissions ask the user the first time.
- An app's own data folder is always its own and needs no permission.
- An untrusted app's own Node process runs under bubblewrap, with only its own folders and the folders it was granted
  mounted, and with seccomp and Landlock where the kernel has them. A trusted app in a worker is trusted not to step
  around the checks, which is why only trusted apps run as workers.
- Pages never get Node. They reach the system only through their preload's bridge, as in any Electron app with context
  isolation.

## Memory

Memory, not the GPU, is the limit on small devices: Google Glass has 1 GiB usable. The system process manages it the
way Android does:

1. An app whose windows are all hidden has its pages' timers slowed after a short while.
2. After longer, or when memory runs low, its web process is ended. The window keeps a screenshot, and the page is
   reloaded when the window is shown again.
3. When memory is still low, apps with no windows and no declared background work have their main code stopped.
4. An app's daemon keeps running through all of these when its manifest says it does background work, such as
   reminders or sync, since the standard puts that work in the daemon.

Pages must therefore survive a reload. X-App apps already keep their state in the daemon, so they do.

## The `x-de` module

The platform's own calls, for what Electron has no API for, imported as `x-de` in an app's main code and through the
preload bridge in its page:

- `windows`: the app's place in the shell, such as asking to be shown full screen on a phone;
- `permissions`: asking for and checking permissions;
- `items`: opening another app's item link, and offering items to the shell's search and share sheet;
- `device`: the device class, screen and input, so an app can lay itself out for Glass's touchpad;
- `power`: holding the device awake for media and navigation.

The module is versioned, and an app names the version it was built for, as Android apps name an API level. A newer
X-DE keeps answering older versions.
