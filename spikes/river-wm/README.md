# A first window manager on river

The test that led to X-DE's window manager in `src/wm/`, kept as it ran. Use `scripts/river.sh` and `x-de wm` now.

A test, run on 2026-12-04, of whether X-DE can be river's window manager from TypeScript, before X-DE builds on it.
See [the decision](../../docs/decisions.md#river-composites-and-x-de-manages-the-windows).

```sh
spikes/river-wm/run.sh nested     # river as a window in your desktop; Alt is the modifier
spikes/river-wm/run.sh headless   # river offscreen, driven through $XDG_RUNTIME_DIR/x-de-wm.sock
```

Keys: mod+Return a terminal, mod+1..4 a workspace, mod+shift+1..4 move the window there, mod+f float or tile,
mod+j/k focus, mod+q close, mod+left drag a floating window, mod+shift+e leave.

| File         | What it is                                                                          |
| ------------ | ----------------------------------------------------------------------------------- |
| `wayland.ts` | A Wayland client in plain TypeScript, read from the protocol XML files (about 210 lines) |
| `wm.ts`      | The window manager: workspaces, master-and-stack tiling, floating, focus, keys (about 340 lines) |
| `run.sh`     | Starts river 0.5.2 from nixpkgs with it                                             |

## What it showed

- **No native code is needed.** river's window management, layer shell and key binding protocols pass no file
  descriptors, so the window manager speaks the Wayland wire format over river's socket from Node, with no library
  and no addon. Node 24 runs the TypeScript as it is.
- **Workspaces are a few lines.** A workspace is a number on each window; the windows of the others are hidden in the
  render sequence. Moving a window to workspace 2 hid it and the rest of workspace 1 re-tiled in the same frame.
- **Tiling is a plain function.** Master and stack over the area river reports took about 20 lines; three terminals
  tiled at once.
- **Floating works beside tiling.** A window toggled to floating was centred over the tiled ones, given the focus
  border and stacked on top; its own size came back from the app (foot rounds to its character grid), so the proposed
  size is a proposal, as the protocol says.
- **The bar and dock's space reaches the window manager.** river ships `river-layer-shell-v1`, whose
  `non_exclusive_area` event gives the area left after layer-shell surfaces keep their space; the layout tiles inside
  it.
- **Screen capture works** under river (grim took the screenshot of the test), and windows report their capture
  sessions to the window manager.
- **Key and pointer bindings** are accepted from TypeScript (`river-xkb-bindings-v1`, `get_pointer_binding`); they were
  not pressed in the headless run, which has no keyboard.

## Still to check

- The keys, pointer dragging and touch on a real seat (`run.sh nested`, then the PinePhone and Glass).
- river drawing through the PinePhone's Mali-400 and Glass's SGX540 on OpenGL ES 2.0.
- The on-screen keyboard (input method v2) and the shell's layer surfaces from WPE-Node's host daemon.
- Per-window capture for the overview's thumbnails (the test captured the whole screen).
