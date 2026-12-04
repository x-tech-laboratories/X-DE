# PinePhone: the same X-apps in X-DE

What X-Tasks, X-Fitness and X-Budget cost when X-DE runs them in one shared runtime, against the
[standalone baseline](2026-12-03-pinephone-standalone.md) measured the day before on the same phone. Raw output:
[2026-12-04-pinephone-x-de-raw.txt](2026-12-04-pinephone-x-de-raw.txt), made by [measure_x_de.sh](measure_x_de.sh).

## Setup

- The same PinePhone, NixOS, phoc and Phosh, and the same installed X-app packages as the baseline.
- X-DE at its first working version (`x-de run`), on X-WebView main with the shared window host, the worker backend and
  the fix for a host that stops reading (X-WebView PR #9). It ran as plain Node through the `x-webview` command the
  apps' packages already use, which provides gjs and the libraries, and started each app from its package's launcher.
- Three runs: X-Tasks alone, then X-Tasks and X-Fitness, then all three. Each run started X-DE afresh with its apps,
  waited until every page had loaded, and was measured 20 seconds later. Memory is PSS in MiB, as in the baseline.
- The X-Tasks and X-Fitness daemons were running from login throughout; X-Budget's daemon was started by the app, as in
  the baseline. Daemons are left out of the window totals below.

## Memory

Window totals, every process the apps' windows need, daemons left out:

| Apps open | Standalone | X-DE   | Saved   |
| --------- | ---------- | ------ | ------- |
| 1         | 349 MB     | 366 MB | −17 MB  |
| 2         | 547 MB     | 462 MB | 85 MB   |
| 3         | 708 MB     | 594 MB | 114 MB  |

By process, with all three open:

| Process                 | Standalone                | X-DE                                 |
| ----------------------- | ------------------------- | ------------------------------------ |
| Node                    | 129 MB in three processes | 140 MB in one, with a worker per app |
| GJS window host         | 215 MB in three           | 115 MB in one                        |
| WebKit network process  | 58 MB in three            | 61 MB in three                       |
| WebKit web process      | 306 MB in three           | 278 MB in three                      |

Available memory fell by 652 MB from opening three apps in X-DE, against 785 MB standalone.

What that shows:

- **The shared window host works and pays.** One GJS host draws every app's windows for about the cost of one, which is
  where nearly all of the saving comes from: about 50 MB for every app after the first.
- **Workers do not save memory yet.** X-DE's Node process was 85 MB with one app and grew by about 27 MB for each app
  after it, against about 45 MB for a Node process of the app's own. Each worker is a V8 isolate of its own, with its own heap and its own copy of
  the app's main code and X-WebView's `electron` module, so it is far from the few MB the
  [baseline's estimate](2026-12-03-pinephone-standalone.md#what-x-de-should-save) assumed. With one app, X-DE costs a
  little more than standalone: its own Node thread, plus the worker.
- **The network process is not shared.** Each app has a WebKit context of its own, to keep its website data apart, and
  WebKitGTK's 4.1 API starts a network process for every context. The estimate counted one network process for all.
- **Web processes cost the same,** one per app's page, as expected.

So X-DE saves about 114 MB for three apps, against the 260 MB estimated, and the difference is the two assumptions above.

## Startup

From launch to every page's clock (which X-WebView prints 3 seconds after a page loads):

| Run                    | Every page clock seen |
| ---------------------- | --------------------- |
| X-Tasks                | 13.9 s                |
| X-Tasks, X-Fitness     | 19.4 s                |
| All three              | 19.7 s                |

X-Tasks alone loaded about 10.9 s after launch, as it does standalone (10.7 s): a cold X-DE still starts a window host
before the first app. Two things stand out in the timing log:

- X-DE waits for the window host to be ready before it starts any app's worker, so the app's own startup cannot overlap
  the host's. Starting workers straight away would take most of the host's start off the first launch.
- The gain the shared host promises, an app opening without starting a host, needs X-DE to be running before the app
  is launched: that is the launcher hand-off, still to come.

## Starting apps with the host

X-DE then started each app's worker straight away instead of after the window host was ready (X-DE 1e092a8), and the
same three runs were made again. Raw output:
[2026-12-04-pinephone-x-de-early-start-raw.txt](2026-12-04-pinephone-x-de-early-start-raw.txt).

| Run                    | Every page clock seen, before | After  |
| ---------------------- | ----------------------------- | ------ |
| X-Tasks                | 13.9 s                        | 11.1 s |
| X-Tasks, X-Fitness     | 19.4 s                        | 13.5 s |
| All three              | 19.7 s                        | 18.7 s |

X-Tasks now loads about 8.1 s after launch, against 10.7 s standalone, so a cold X-DE launch is already faster than a
standalone one. The three-app run gains least; X-Budget's daemon, started cold, is the likely reason.

Memory in these runs came out higher than in the first, in every process alike (394, 555 and 613 MB for one, two and
three apps), although nothing that decides memory changed. One run each is not enough to tell X-DE's memory to within
50 MB or so: the phone's swap and caches differ from run to run, and PSS counts only what is resident. Memory figures
from here on should be the median of several runs.

## V8 settings for workers

Whether V8's own settings make workers cheaper: X-DE ran the three apps under each setting twice, set before any worker
started by [v8_flags.mjs](v8_flags.mjs), and [measure_worker_flags.sh](measure_worker_flags.sh) read X-DE's Node
process once every page had loaded.

| Setting                         | X-DE's Node, three apps |
| ------------------------------- | ----------------------- |
| Default                         | 141 MB, 162 MB          |
| `--max-semi-space-size=1`       | 132 MB, 135 MB          |
| `--lite-mode`                   | 156 MB, 157 MB          |
| `--jitless`                     | crashed at start        |

A smaller young generation saves 5 to 8 MB a worker, about the size of the noise between two runs of the same setting.
Lite mode saves nothing. Jitless cannot be switched on once V8 is running, and slows every app. No setting brings a
worker near the few MB the estimate assumed: the cost is the app's own code and X-WebView's, loaded once per isolate.

## Found along the way

- **X-WebView crashed when its host died mid-write.** A window host going down stops reading before its exit is seen,
  and a message written in between ended the whole process with `EPIPE`. Found on the first run here; fixed in
  X-WebView PR #9 before these runs.
- **X-Budget's first page is blank while its daemon starts.** With its daemon started cold, X-Budget's page had no text
  3 seconds after loading, in X-DE and standalone alike; with the daemon already running it shows its Plan page. That is
  X-Budget waiting for its daemon, not X-DE.

## What to try next

- Start apps' workers without waiting for the window host to be ready.
- Make workers fewer rather than cheaper: V8's settings barely move their cost (see above), so the remaining lever is
  one isolate for several trusted apps, which means emulating each app's own `process` (environment, arguments,
  exit) in one thread.
- Share one network process between apps' contexts. WebKitGTK's 6.0 API keeps website data in network sessions rather
  than contexts, which may allow it; to be checked when the window host moves to GTK 4.
- Run the daemons in X-DE too, where the same per-worker cost decides whether that saves anything.
