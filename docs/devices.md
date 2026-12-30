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
- **32-bit ARM.** Glass needs armv7 builds of WPE WebKit, WPE-Node's host daemon and Node 24. WPE-Node's CI
  cross-builds them and publishes them to its armv7l binary cache, named by the `aarch64-linux` attributes
  (`packages.aarch64-linux.wpe-node-armv7l`, `host-armv7l`, `wpewebkit-armv7l`), so Glass's image substitutes them
  rather than building WebKit.
- **The GPU driver.** Whether WPE WebKit composites through the SGX540's driver is not known. If it cannot, drawing
  everything on the CPU costs little at 640 by 360.

X-DE starts on Glass with no compositor ([decision](decisions.md#glass-starts-without-a-compositor-river-follows)):
WPE-Node draws straight to the display through WPE's DRM backend, which allows one fullscreen window at a time. river is
prepared for Glass meanwhile. `nix build .#river-armv7l` builds it for 32-bit Arm with only DRM, libinput and OpenGL
ES 2 (or pixman) in wlroots, and CI's cross workflow publishes it to X-DE's armv7l cache. river 0.5.2 needs three fixes
for 32-bit Arm, made in [nix/river-glass.nix](../nix/river-glass.nix) and worth sending upstream: listener pointers
need an alignment cast, a millisecond timestamp overflows 32 bits, and Zig has to be told the target, glibc version,
loader and run path.

X-DE's flake packages the session for Glass (`x-de-armv7l`: X-DE's JavaScript on armv7l Node, with WPE-Node's armv7l
window host), and its NixOS module runs it: `services.x-de = { enable = true; user = "<account>"; }` starts
`x-de session --device glass` on the first virtual terminal as that user, in the video, input and audio groups, with
WPE's DRM backend and Noto fonts. Glass takes the `aarch64-linux` packages, which CI publishes to X-DE's armv7l cache.

Before the session runs there, `scripts/glass-demo.sh` builds the Glass shell alone, on the stand-in system, as an app
WPE-Node runs by itself (`WPE_DISPLAY=wpe-display-drm wpe-node glass-demo` on Glass), to see it and measure it on the
device.

What the hardware layer (the glass-xe-nixos port) gives the shell, and what the shell does with it:

| Hardware | On mainline Linux | What X-DE uses it for |
| --- | --- | --- |
| Touchpad | Synaptics RMI4, three fingers | The slideshow's swipes and taps; apps' touchpad layout |
| Camera button | A key event, `KEY_CAMERA` of the `gpio-keys` device, open to the `input` group | Home: unpins the app showing and returns to the slideshow |
| Head detection | The glasshub controller, `glass-display worn` | Taken off: the display goes off, the slideshow pauses and notifications wait; put on: they show |
| IMU | MPU9150 as an IIO device, with Glass's mounting matrix | A head-up nod wakes the display for a waiting notification |
| Light sensor | LTR-506 as an IIO device | Automatic brightness, a setting, off by default |
| Speaker | The bone-conduction speaker on the TWL6040 card | The sounds for tap, disallowed, dismissed, success and error, and the notification chime |
| Microphone | Weak: speech is only about 9 dB over the noise without the DSP stock used | Not used for voice yet |
| Battery | bq27520 gauge, charging over USB | The status line and the Settings home screen, through X-App's desktop controls |
| Wi-Fi and Bluetooth | BCM4330, brcmfmac and BlueZ | The network, and a phone link |

Winks show in the eye sensor's raw reading but the controller's own detector stays silent; a wink to select is a later
option. The display blanks itself after a minute idle, which the slideshow keeps from happening while it moves on.

What Glass lacks, which on Android the phone supplied:

- **No GPS.** Location comes from the phone over the phone link, or not at all; apps that need it, such as weather,
  ask the phone's position through the link.
- **No cellular radio,** so nothing sets the time zone. The phone link sends the phone's zone, an IANA id checked
  against the zones Glass has before it is set.
- **The clock drifts** off Wi-Fi. Network time sets it whenever Glass is on Wi-Fi; the phone link can send the phone's
  time when it is not.
- **Bluetooth is slow.** On Android, Glass managed about 5 KB/s over RFCOMM and sustained large frames crashed its
  stack. Mainline BlueZ may do better, but the link keeps Bluetooth for small messages, one phone at a time, and moves
  anything large over Wi-Fi.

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
