# Devices

X-DE is meant for any Linux device, from a desktop to a phone to a head-mounted display. The small devices decide the
design, since what fits on them fits everywhere.

| Device        | Processor                   | GPU                              | Memory          | Screen and input            |
| ------------- | --------------------------- | -------------------------------- | --------------- | --------------------------- |
| Desktop       | x86_64 or aarch64           | Any                              | 8 GB and more   | Pointer and keyboard         |
| PinePhone     | Allwinner A64, aarch64      | Mali-400, OpenGL ES 2.0 (Lima)   | 2 or 3 GB       | 720 by 1440, touch           |
| Google Glass XE | TI OMAP4430, 32-bit ARM (armv7) | PowerVR SGX540, OpenGL ES 2.0 | 1 GiB usable today | 640 by 360, touchpad   |

## OpenGL ES 2.0

Chromium no longer draws through the GPU on OpenGL ES 2.0 drivers like the PinePhone's, and falls back to the CPU.
WebKit does use them: X-WebView, on WebKitGTK, measured, on a PinePhone, a CSS transform and opacity animation at 55
frames a second with pages drawn on the CPU and composited on the GPU, against 19 with everything on the CPU. That
measurement is why X-DE runs on WebKit, now WPE WebKit through WPE-Node. See
[Decisions](decisions.md#x-de-runs-on-wpe-node-through-its-platform-driver).

What OpenGL ES 2.0 rules out:

- WebGL 2 and WebGPU, which need OpenGL ES 3 or newer. WebGL 1 may work where the driver allows.
- An app that needs them says so in its manifest's `devices`, and X-DE does not offer it on these devices.

The compositor composites through OpenGL ES 2.0 too: river draws through wlroots, which has a renderer for it.

## PinePhone

X-WebView already runs X-apps on the PinePhone through the standard's Linux phone target, and wlroots compositors
already run there. X-DE's first device is the PinePhone for that reason: the runtime is known to work, and river, on the
same wlroots, is checked there first.

With 2 or 3 GB, a shared runtime is the difference between a few apps and many: every app running on its own today
brings its own Node, window host and network process.

## Google Glass

Glass runs mainline Linux and NixOS, with its SGX540 drawing OpenGL ES 2.0 through the Maemo Leste graphics stack.
Three things limit it:

- **Memory.** Only 1 GiB is usable until the upper 1 GiB works. After the system, the compositor and the shared
  runtime, a few apps fit at once, and [memory management](architecture.md#memory) matters most here.
- **32-bit ARM.** Glass needs armv7 builds of WPE WebKit, WPE-Node's host daemon and Node 24; that build is under way.
- **The GPU driver.** Whether WPE WebKit composites through the SGX540's driver is not known. If it cannot, drawing
  everything on the CPU costs little at 640 by 360.

On Glass, the shell shows one app's home screen at a time, as a slideshow, and is driven by the touchpad's swipes and
taps; apps declare the input they need, so ones that need a keyboard are not offered.

## What to measure first

Before building more than the first milestone, measure on the PinePhone and on Glass:

1. The memory of the system process, the window host and the compositor with no apps running.
2. The memory each further app adds, as a worker and as its own process.
3. The frame rate of the shell and of one X-App app in each of WPE WebKit's rendering modes.
4. The time from tapping an app to its first frame.

These numbers decide how many apps a device can hold, whether workers are worth their weaker isolation, and which
rendering mode each device uses.
