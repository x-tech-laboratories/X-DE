// A page to try the shell: pick the device, change the layout's settings, and send a notification. The stand-in's
// windows are drawn as plain frames, since the real ones are the compositor's.

import { useEffect, useMemo } from "react";

import type { DeviceClass, ShellBridge, WindowInfo } from "../bridge.ts";
import { SettingsApp } from "../settings/SettingsApp.tsx";
import { DesktopShell } from "../desktop/DesktopShell.tsx";
import { GlassShell } from "../glass/GlassShell.tsx";
import { PhoneShell } from "../phone/PhoneShell.tsx";
import { corner_actions, corners, with_widgets, type ShellSettings, type SlidePlace } from "../settings.ts";
import { StandInBridge } from "../stand_in.ts";
import { use_system } from "../use_system.ts";
import { glass_apps } from "../glass/slideshow.ts";

const devices: [DeviceClass, string][] = [["desktop", "Desktop"], ["phone", "Phone"], ["glass", "Glass"]];

export function device_from(search: string): DeviceClass {
  const asked = new URLSearchParams(search).get("device");
  return asked === "phone" || asked === "glass" ? asked : "desktop";
}

export function Preview() {
  // ?device=phone or ?device=glass opens the preview on that device, for a link or a screenshot.
  const bridge = useMemo(() => new StandInBridge({ device: device_from(location.search) }), []);
  const system = use_system(bridge);
  const device = system.device.class;
  const set = (change: (settings: ShellSettings) => ShellSettings) => bridge.update_settings(change);

  // Halon's dark scheme follows the root's data-theme, as the shell's own pages will on X-DE.
  useEffect(() => {
    document.documentElement.dataset.theme = system.status.dark ? "dark" : "light";
  }, [system.status.dark]);

  return (
    <div className="preview">
      <aside className="preview_controls" aria-label="Preview controls">
        <h1>X-DE shell</h1>
        <p className="preview_note">On a stand-in system. The windows are drawn here as plain frames; on X-DE they are the compositor's.</p>
        <fieldset>
          <legend>Device</legend>
          {devices.map(([value, label]) => (
            <label key={value}>
              <input type="radio" name="device" checked={device === value} onChange={() => bridge.set_device(value)} /> {label}
            </label>
          ))}
        </fieldset>
        {device === "desktop" && (
          <>
            <fieldset>
              <legend>Layout</legend>
              {(["dock", "sidebar"] as const).map((layout) => (
                <label key={layout}>
                  <input type="radio" name="layout" checked={system.settings.desktop.layout === layout} onChange={() => set((s) => ({ ...s, desktop: { ...s.desktop, layout } }))} />{" "}
                  {layout === "dock" ? "Top bar and dock" : "Top bar and sidebar"}
                </label>
              ))}
            </fieldset>
            {system.settings.desktop.layout === "dock" ? (
              <fieldset>
                <legend>Dock</legend>
                <label>
                  Edge{" "}
                  <select value={system.settings.desktop.dock.edge} onChange={(event) => set((s) => ({ ...s, desktop: { ...s.desktop, dock: { ...s.desktop.dock, edge: event.target.value as "bottom" } } }))}>
                    <option value="bottom">Bottom</option>
                    <option value="left">Left</option>
                    <option value="right">Right</option>
                  </select>
                </label>
              </fieldset>
            ) : (
              <fieldset>
                <legend>Sidebar</legend>
                <label>
                  <input type="checkbox" checked={system.settings.desktop.sidebar.group_windows} onChange={(event) => set((s) => ({ ...s, desktop: { ...s.desktop, sidebar: { ...s.desktop.sidebar, group_windows: event.target.checked } } }))} /> <span>Group an app's windows</span>
                </label>
                <label>
                  Edge{" "}
                  <select value={system.settings.desktop.sidebar.edge} onChange={(event) => set((s) => ({ ...s, desktop: { ...s.desktop, sidebar: { ...s.desktop.sidebar, edge: event.target.value as "left" } } }))}>
                    <option value="left">Left</option>
                    <option value="right">Right</option>
                  </select>
                </label>
              </fieldset>
            )}
            <fieldset>
              <legend>Widget sidebar</legend>
              <label>
                <input type="checkbox" checked={system.settings.desktop.widgets.shown} onChange={(event) => set((s) => with_widgets(s, (w) => ({ ...w, shown: event.target.checked })))} /> <span>Shown (Super+S)</span>
              </label>
              <label>
                <input type="checkbox" checked={system.settings.desktop.widgets.widen_on_hover} onChange={(event) => set((s) => with_widgets(s, (w) => ({ ...w, widen_on_hover: event.target.checked })))} /> <span>Widen when collapsed and pointed at</span>
              </label>
              <label>
                Edge{" "}
                <select value={system.settings.desktop.widgets.edge} onChange={(event) => set((s) => with_widgets(s, (w) => ({ ...w, edge: event.target.value as "left" | "right" })))}>
                  <option value="left">Left</option>
                  <option value="right">Right</option>
                </select>
              </label>
            </fieldset>
            <fieldset>
              <legend>Hot corners</legend>
              {corners.map((corner) => (
                <label key={corner}>
                  {corner.replace("_", " ")}{" "}
                  <select value={system.settings.desktop.hot_corners[corner]} onChange={(event) => set((s) => ({ ...s, desktop: { ...s.desktop, hot_corners: { ...s.desktop.hot_corners, [corner]: event.target.value } } }))}>
                    {corner_actions.map((action) => (
                      <option key={action} value={action}>
                        {action.replace("_", " ")}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </fieldset>
            <p className="preview_note">Super opens the overview, Super+A the launcher, Escape closes. Browsers may keep Super for themselves; the top-left corner works too.</p>
          </>
        )}
        {device === "phone" && (
          <fieldset>
            <legend>Navigation</legend>
            {(["gestures", "buttons"] as const).map((navigation) => (
              <label key={navigation}>
                <input type="radio" name="navigation" checked={system.settings.phone.navigation === navigation} onChange={() => set((s) => ({ ...s, phone: { ...s.phone, navigation } }))} /> {navigation === "gestures" ? "Gesture handle" : "Back, Home and apps buttons"}
              </label>
            ))}
            <p className="preview_note">Drag down from the status bar for the sheet, twice for every tile. On the handle, swipe up for home, hold for the open apps, sideways to change app.</p>
          </fieldset>
        )}
        {device === "glass" && (
          <>
            <fieldset>
              <legend>Slideshow</legend>
              <label>
                Slide duration{" "}
                <input type="number" min={3} max={60} value={system.settings.glass.slide_seconds} onChange={(event) => set((s) => ({ ...s, glass: { ...s.glass, slide_seconds: Number(event.target.value) || 8 } }))} /> s
              </label>
              <label>
                <input type="checkbox" checked={system.settings.glass.auto_advance} onChange={(event) => set((s) => ({ ...s, glass: { ...s.glass, auto_advance: event.target.checked } }))} /> <span>Moves on by itself</span>
              </label>
              <label>
                Unpin when idle{" "}
                <select
                  value={system.settings.glass.unpin_after_seconds ?? "never"}
                  onChange={(event) => set((s) => ({ ...s, glass: { ...s.glass, unpin_after_seconds: event.target.value === "never" ? null : Number(event.target.value) } }))}
                >
                  <option value="never">Never</option>
                  <option value="60">After 1 min</option>
                  <option value="300">After 5 min</option>
                  <option value="900">After 15 min</option>
                </select>
              </label>
              <label>
                <input type="checkbox" checked={system.settings.glass.reverse_swipes} onChange={(event) => set((s) => ({ ...s, glass: { ...s.glass, reverse_swipes: event.target.checked } }))} /> <span>Reverse swipes</span>
              </label>
            </fieldset>
            <fieldset>
              <legend>Each app's place</legend>
              {glass_apps(system.apps).map((app) => (
                <label key={app.id}>
                  {app.name}{" "}
                  <select
                    value={system.settings.glass.places[app.id] ?? "slideshow"}
                    onChange={(event) => set((s) => ({ ...s, glass: { ...s.glass, places: { ...s.glass.places, [app.id]: event.target.value as SlidePlace } } }))}
                  >
                    <option value="slideshow">Slideshow</option>
                    <option value="swipe_only">Swipe only</option>
                    <option value="other">Other apps</option>
                  </select>
                </label>
              ))}
            </fieldset>
            <p className="preview_note">Arrow keys or a mouse drag swipe, Enter taps, Escape or a drag down swipes down.</p>
          </>
        )}
        {device === "desktop" && (
          <button type="button" onClick={() => (bridge.state().panel === "switcher" ? bridge.switch_next() : bridge.open_panel("switcher"))}>
            Alt+Tab
          </button>
        )}
        <button type="button" onClick={() => bridge.notify("x-budget", "Groceries over plan", "12% over for December", "x-budget://line/groceries")}>
          Send a notification
        </button>
      </aside>
      <div className={`preview_screen preview_${device}`} style={{ width: system.device.width, height: system.device.height }}>
        {device === "glass" ? (
          <GlassShell bridge={bridge} />
        ) : device === "phone" ? (
          <PhoneShell bridge={bridge} window_view={(window) => <Frame window={window} />} />
        ) : (
          <DesktopShell bridge={bridge} thumbnail={(window) => <Frame window={window} small />}>
            <Windows bridge={bridge} windows={system.windows} active={system.workspaces.find((space) => space.active)?.id} focus={(id) => bridge.focus(id)} />
          </DesktopShell>
        )}
      </div>
    </div>
  );
}

function Windows({ bridge, windows, active, focus }: { bridge: ShellBridge; windows: WindowInfo[]; active: string | undefined; focus: (id: string) => void }) {
  const shown = windows.filter((window) => window.workspace === active && !window.minimized);
  return (
    <>
      {shown.map((window, index) => (
        <div
          key={window.id}
          className={`preview_window${window.focused ? " preview_window_focused" : ""}${window.app_id === "settings" ? " preview_window_settings" : ""}`}
          style={{ left: 80 + index * 60, top: 40 + index * 40, zIndex: window.focused ? 2 : 1 }}
          onMouseDown={(event) => {
            event.stopPropagation();
            focus(window.id);
          }}
        >
          <Frame window={window} bridge={bridge} />
        </div>
      ))}
    </>
  );
}

function Frame({ window, small = false, bridge }: { window: WindowInfo; small?: boolean; bridge?: ShellBridge }) {
  // Settings is the shell's own page, so the preview draws it for real; other apps are plain frames.
  const settings = window.app_id === "settings" && bridge && !small;
  return (
    <div className={small ? "preview_frame preview_frame_small" : "preview_frame"}>
      <div className="preview_frame_title">{window.title}</div>
      {settings ? (
        <div className="preview_frame_page">
          <SettingsApp bridge={bridge} />
        </div>
      ) : (
        <div className="preview_frame_body">
          <span />
          <span />
          <span />
        </div>
      )}
    </div>
  );
}
