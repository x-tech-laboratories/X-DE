# Architecture

How X-DE is put together: which processes run, what each one holds, and how apps reach each other and the system.

## From one app per runtime to one runtime for every app

X-WebView today runs one app per launch. Each app gets:

- a Node process for its main process, with `electron` answered by X-WebView's module;
- a GJS window host drawing its windows with GTK 3 and WebKitGTK 4.1, spoken to over JSON lines;
- WebKit's own web and network processes for its pages.

Run that way, every app brings its own Node and window host, which is the cost X-DE exists to remove. X-DE does not
replace X-WebView to remove it: it splits X-WebView into the target apps build for and the backend that runs them.

## One target, two backends

An app is built once, for X-WebView, and runs on either of two backends without being rebuilt. Capacitor works the
same way: an app is written against one API, and each platform supplies its own implementation.

| Layer       | What it is                                                                          | Same on both backends |
| ----------- | ----------------------------------------------------------------------------------- | --------------------- |
| Target      | The built app folder: main code, preloads bundled at build time, pages and manifest  | Yes                   |
| API         | The `electron` module in the main code, and its page side in the preload             | Yes                   |
| Host link   | How the API reaches a window host: the messages of X-WebView's protocol              | Yes, the messages     |
| Backend     | What answers those messages, and which processes the app gets                         | No                    |

The two backends:

- **Standalone.** What X-WebView does today: the app gets its own Node process and its own GJS window host. It suits a
  desktop without X-DE, such as Phosh or GNOME, and it is how an app is tested on its own.
- **X-DE.** The app's main code runs as a worker in X-DE's system process, and its windows are drawn by X-DE's one
  window host. Every message the app's `electron` module sends is tagged with the app's id, and the host keeps each
  app's windows, WebKit context and URL schemes apart.

The `x-webview` launcher chooses: when an X-DE session is running, it hands the app to X-DE through X-DE's socket,
`$XDG_RUNTIME_DIR/x-de/apps.sock`, and exits; otherwise it starts the app standalone. The same package, the same command
and the same desktop file therefore work in both places, and nobody packages an app twice.

### Where X-WebView splits

X-WebView's `electron` module reaches the window host only through `host()` in `src/node/runtime.ts`. The split:

1. **Done:** `HostLink` is an interface. `ProtocolHostLink` speaks the protocol over any `HostConnection`, and
   `spawn_host` starts a GJS host of the app's own over its standard input and output.
2. **Done:** a `Backend` decides where an app's window host comes from (`start_host`) and how the app ends (`exit`).
   `standalone_backend` is the default; a desktop that hosts many apps calls `use_backend` before the app's main code
   runs.
3. **Done:** the window host holds many apps, each attached as a session with its own windows, WebKit context, URL
   schemes and theme choice. `SharedHost` starts it and links each app to its session, tagging every message with the
   app's id.
4. **Done:** `worker_backend` links an app's main code in a worker to its session through a `MessagePort`, which X-DE's
   process serves with `serve_port`. X-DE's `x-de run` puts these together: see `src/system.ts`.
5. The `x-webview` launcher looks for X-DE's socket before starting anything.

What the runtime reads from `process.env` and `process` needs no change: a `worker_threads` worker gets its own copy
of every module, its own `process.env` and `argv`, and `process.exit` in a worker ends only that worker. One exception:
the single-instance lock writes and compares `process.pid`, which every worker in a process shares, so X-DE's backend
handles single instances itself.

These changes belong in X-WebView, not X-DE, so that a standalone app and an app on X-DE run the same `electron`
module. X-DE adds the system process that hosts the workers, the shared window host's lifecycle, the socket, and
everything else on this page.

### What each backend costs

| Part                          | Standalone, per app      | X-DE                                                       |
| ----------------------------- | ------------------------ | ---------------------------------------------------------- |
| Node                          | one process per app      | one shared process, each app's main code in its own worker |
| Window host (GJS, GTK)        | one per app              | one, drawing every app's windows                           |
| WebKit network process        | one per app              | shared, with a separate data store per app                 |
| WebKit web process            | per page                 | per app, so one app's page cannot take down another's      |
| Daemon (X-App apps)           | its own Node process     | a worker in the shared Node, or its own process if untrusted |

Ten apps run standalone start ten Node processes, ten window hosts and ten network processes; on X-DE they start one of
each.

## Processes

```
compositor (phoc on phones and Glass, labwc on desktops; see "Windows")
└── x-de system process (Node)
    ├── system services: app registry, permissions, lifecycle, memory
    ├── app A: main code in a worker, daemon in a worker
    ├── app B: main code in a worker
    └── untrusted app C: its own sandboxed Node process
x-de window host (GJS, GTK 3, WebKitGTK)
├── shell surfaces: panel, launcher, notifications, lock screen
├── app A windows ── WebKit web process for A
└── app B windows ── WebKit web process for B
```

### The system process

The system process is the Node process that hosts everything that is not drawing. It plays the part Android's
`system_server` plays, and it holds no app's own code on its main thread:

- the **app registry**: which apps are installed, their manifests and where their files are;
- **lifecycle**: starting, freezing and stopping apps, and restarting the shell if it fails;
- **permissions**: checking every platform call against the app's manifest and the user's answers;
- **routing**: carrying messages between each app's main code, its windows and other apps;
- **memory**: watching each app's use and reclaiming it, as set out under [Memory](#memory).

### App main code and daemons

An Electron-style app's main process, and an X-App app's daemon, run as `worker_threads` workers in the system
process. A worker costs a few MB where a whole Node process costs tens. Each worker gets its own `electron` module,
scoped to its app: `app.getPath` answers with the app's own folders, `BrowserWindow` makes windows owned by the app, and
`ipcMain` hears only the app's own pages.

A worker shares the system process's memory and crashes, so only apps the user trusts run this way: apps shipped with
X-DE and apps the user marks as trusted. Any other app's main code runs in its own Node process, confined as set out
under [Permissions](#permissions). The app cannot tell which it got.

To check in the first milestone: how X-WebView's `electron` module hook behaves per worker, and how much memory a
worker really saves on the PinePhone. Measured: about 27 MB a worker, near what a Node process of the app's own costs,
and V8's settings take off only 5 to 8 MB of it; see the
[measurement](measurements/2026-12-04-pinephone-x-de.md).

### One X-App desktop side for every X-App app (planned)

Most of a worker's cost is a second copy of the same code. Six of the eight X-apps with a window have a main of 9 to 17
lines that hands its app to X-App's `run_desktop` with a window size and, in some, tray rows; X-Music and X-Stream have
mains of their own. `run_desktop` keeps everything it holds for an app in its own call (profile folders, the daemon it
starts, the server connections, tray, notices, the bridges between the page and the daemon) and takes `electron`, the
environment, the arguments and the folder as parameters. So one copy of X-App can run every such app on one thread, each
call with its own `electron`, and X-DE can do that in place of a worker per app. That saves about 20 MB an app.

It needs three changes:

1. **X-WebView** makes its `electron` module something X-DE can make once per app on one thread. Today `app`,
   `BrowserWindow`, `ipcMain` and the link to the window host are made once per thread.
2. **X-App apps** export their desktop definition (the app and its options to `run_desktop`) as well as running it. On
   their own, as on Electron and standalone X-WebView, they run it as now; on X-DE, X-DE imports the definition and
   runs it.
3. **X-DE** runs every such app on one copy of X-App. Each app ships its own X-App today (X-Tasks and X-Fitness 0.132.1,
   X-Budget 0.135.0), so X-DE declares the range of X-App versions it serves, like an Android API level, and an app
   outside the range, or one with a main of its own, runs in its own worker as now.

The shared copy is X-App's own code, not the apps', so this is safer than putting arbitrary apps' code on one thread:
an app's own code still runs inside X-App's calls, but only X-apps that X-DE trusts run this way. Sharing happens only
on X-DE, the one place where a process holds several apps; an app run on its own keeps its own copy.

### The window host

One GJS process draws every window, as X-WebView's host does now for one app. Each app gets its own
`WebKitWebContext`, which gives it its own web process, cookies, storage and cache. The shell's surfaces are pages in
the same host with a privileged context of their own.

If the window host fails, every window closes but no app's state is lost: the apps' main code and daemons keep running
in the system process, and their windows are reopened when the host restarts.

## Windows

Apps' windows are ordinary GTK windows, so they are ordinary Wayland windows to the compositor. X-DE writes no
compositor of its own: see [the decision](decisions.md#existing-compositors-manage-windows).

| Device             | Compositor | Why                                                                              |
| ------------------ | ---------- | -------------------------------------------------------------------------------- |
| PinePhone, Glass   | phoc       | Phosh's compositor, already running on the PinePhone; phone behaviour built in    |
| Desktops           | labwc      | Small stacking compositor configured with plain files; sway for tiling           |

- phoc runs without Phosh's shell; X-DE's shell takes its place. It brings apps full screen by default, scaling,
  rotation and the on-screen keyboard.
- Both are built on wlroots and composite through OpenGL ES 2.0, which every target device has.
- The shell's own parts are WebKit pages in layer-shell surfaces, through gtk-layer-shell, which GJS can use.
- The shell talks to the compositor only through standard protocols both implement, so the compositor can be
  swapped and the shell is the same code on every device:

  | Protocol                     | What the shell uses it for                       |
  | ---------------------------- | ------------------------------------------------ |
  | wlr layer shell              | Its own surfaces: panel, launcher, notifications |
  | wlr foreign toplevel management | The window list, switching and closing windows |
  | ext session lock             | The lock screen                                  |
  | wlr output management        | Screens, resolution and scale                    |
  | ext idle notify              | Dimming, locking and memory management when idle |

- Where windows open, tiling and snapping are the compositor's: mods change everything the shell draws, but window
  placement only through what the compositor offers.
- Native Linux apps, such as a terminal, appear beside X-DE apps with no extra work.

Checked first, in milestone 1: phoc running without Phosh with X-DE's surfaces in its place, and gtk-layer-shell inside
X-WebView's window host.

## Messages

| Between                                | How                                                                        |
| -------------------------------------- | -------------------------------------------------------------------------- |
| An app's page and its main code        | Electron's IPC (`ipcRenderer`, `ipcMain`, `contextBridge`) through X-WebView |
| The window host and the system process | X-WebView's JSON-lines protocol, with every message tagged with its app    |
| An X-App app's main code and its daemon | X-App's calls, as on the desktop, without a socket when both are workers  |
| One app and another                    | Item links (`x-<app>://<kind>/<id>`) and the item calls of the standard     |
| An app and the platform                | The `x-de` module, each call checked against the app's permissions          |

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
