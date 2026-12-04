# PinePhone baseline: X-apps standalone on X-WebView

What three X-apps cost when each runs standalone on X-WebView, as they do today. This is the number X-DE's shared runtime
has to beat. Raw output: [2026-12-03-pinephone-standalone-raw.txt](2026-12-03-pinephone-standalone-raw.txt), made by
[measure_standalone.sh](measure_standalone.sh).

## Setup

- PinePhone 1.2, 3 GB of memory and 1.5 GB of swap, NixOS 27.05, phoc and Phosh, Wi-Fi on.
- X-WebView 0.1.0 as installed, before the backend refactor. X-Tasks, X-Fitness and X-Budget desktop builds.
- The X-Tasks and X-Fitness daemons were already running from login; opening X-Budget started its own daemon.
- Each app was opened in turn and measured 20 seconds after it had loaded. Memory is PSS in MiB, which splits shared pages
  between the processes that share them, so the figures add up to the real total.

## Memory

Each app's window, when it was the only one open (X-Tasks):

| Process                    | PSS     |
| -------------------------- | ------- |
| Node main process          | 56 MB   |
| GJS window host            | 118 MB  |
| WebKit network process     | 26 MB   |
| WebKit web process         | 149 MB  |
| **Window total**           | **349 MB** |

With all three open, averaged over the three apps:

| Process                    | PSS per app |
| -------------------------- | ----------- |
| Node main process          | 43 MB       |
| GJS window host            | 72 MB       |
| WebKit network process     | 19 MB       |
| WebKit web process         | 102 MB      |
| **Window total**           | **236 MB**  |
| Daemon (Node, per app)     | 44 MB       |

The per-app figures fall as more apps open because shared libraries are split across more processes, and because the
phone began swapping: 357 MB was in swap by the end, so the last snapshot understates what the apps would use with
memory to spare.

Available memory, which includes everything the system had to give up:

| After                        | MemAvailable | Change   |
| ---------------------------- | ------------ | -------- |
| Two daemons only             | 1,413 MB     |          |
| Opening X-Tasks              | 1,204 MB     | −209 MB  |
| Opening X-Fitness            | 961 MB       | −243 MB  |
| Opening X-Budget and its daemon | 646 MB    | −315 MB  |

Three standalone X-apps with their daemons are about as much as this phone holds next to Phosh before it swaps.

## Startup

From launch, as X-WebView's timing log reports it:

| App       | Window host ready | Page loaded |
| --------- | ----------------- | ----------- |
| X-Tasks   | 5.2 s             | 10.7 s      |
| X-Fitness | 4.7 s             | 9.8 s       |
| X-Budget  | 3.6 s             | 8.2 s       |

Starting the GJS window host alone took 1.8 to 2.6 seconds of that.

## What X-DE should save

An estimate from these figures, to be checked by measuring X-DE itself in milestone 1:

- Per app, X-DE keeps only the web process (about 100 MB) and a worker in place of the Node main process (a few MB).
  The window host and network process (about 90 MB together) run once for every app, and the Node main process (about
  45 MB) once for every app's worker.
- For three apps that is roughly 450 MB against the 710 MB measured here, about 260 MB saved, before the daemons.
- Daemons as workers in one Node instead of three processes of about 45 MB each should save most of another 90 MB.
- A warm, shared window host removes the 2 to 2.6 seconds it takes to start one, from every launch after the first.

## Found along the way

- `webContents.executeJavaScript` fails on pages whose Content-Security-Policy forbids `unsafe-eval`, which every
  X-app's page does: WebKit refuses the string. Electron runs it regardless of the page's policy. X-WebView's own
  page-timing probe is one of its victims, which is why the table above uses its other timing marks.
- The installed X-WebView predates the fix that points Node at the system's certificates, and logs that it cannot open
  them.
