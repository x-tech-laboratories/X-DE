# Architecture

How X-DE is put together: which processes run, what each one holds, and how apps reach each other and the system.

## From one app per runtime to one runtime for every app

X-WebView today runs one app per launch. Each app gets:

- a Node process for its main process, with `electron` answered by X-WebView's module;
- a GJS window host drawing its windows with GTK 3 and WebKitGTK 4.1, spoken to over JSON lines;
- WebKit's own web and network processes for its pages.

Ten apps therefore run ten Node processes, ten window hosts and ten network processes. X-DE runs one of each, and
gives each app only what must be its own.

| Part                          | X-WebView today, per app | X-DE                                                       |
| ----------------------------- | ------------------------ | ---------------------------------------------------------- |
| Node                          | one process per app      | one shared process, each app's main code in its own worker |
| Window host (GJS, GTK)        | one per app              | one, drawing every app's windows                           |
| WebKit network process        | one per app              | shared, with a separate data store per app                 |
| WebKit web process            | per page                 | per app, so one app's page cannot take down another's      |
| Daemon (X-App apps)           | its own Node process     | a worker in the shared Node, or its own process if untrusted |

The changes this needs belong in X-WebView itself, so that a single app launched with `x-webview` and a full X-DE
desktop run the same code.

## Processes

```
compositor (phoc, labwc or sway; see "Windows")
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
worker really saves on the PinePhone.

### The window host

One GJS process draws every window, as X-WebView's host does now for one app. Each app gets its own
`WebKitWebContext`, which gives it its own web process, cookies, storage and cache. The shell's surfaces are pages in
the same host with a privileged context of their own.

If the window host fails, every window closes but no app's state is lost: the apps' main code and daemons keep running
in the system process, and their windows are reopened when the host restarts.

## Windows

Apps' windows are ordinary GTK windows, so they are ordinary Wayland windows to the compositor. Which compositor runs
them is decision [a7](decisions.md#open-who-manages-windows), still open. The recommended answer:

- An existing wlroots compositor (phoc on phones and Glass, labwc or sway on desktops) arranges and composites the
  windows. These composite through OpenGL ES 2.0, which every target device has.
- The shell's own parts are WebKit pages in layer-shell surfaces, through gtk-layer-shell, which GJS can use.
- The shell learns about windows, and switches between them, through the foreign-toplevel protocol.
- Native Linux apps, such as a terminal, appear beside X-DE apps with no extra work.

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
