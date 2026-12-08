// One part of the desktop shell, as a layer surface of its own shows it: the top bar, the dock or sidebar, a panel, or
// a hot corner. The parts are DesktopShell's; here each fills its surface, and the open panel is the system's.

import { useEffect, useMemo, useRef, useState } from "react";

import { ContextMenus } from "@x-tech-laboratories/x-app/web/react/menus";

import type { Panel, ShellBridge } from "../bridge.ts";
import { corners, type Corner, type CornerAction } from "../settings.ts";
import { use_system } from "../use_system.ts";
import { CornerWatch } from "../desktop/hot_corners.ts";
import { Dock, Launcher, Overview, Popups, Sheet, Sidebar, Switcher, toggle_widgets, TopBar, TrayMenu } from "../desktop/parts.tsx";
import { WidgetSidebar } from "../desktop/widget_sidebar.tsx";
import { Background } from "../desktop/background.tsx";
import { LockScreen } from "../lock/LockScreen.tsx";
import { GlassShell } from "../glass/GlassShell.tsx";
import { PhoneSurface } from "../phone/surfaces.tsx";
import { SettingsApp } from "../settings/SettingsApp.tsx";
import "../desktop/desktop.css";
import "./surface.css";

export type SurfaceName = "background" | "glass" | "phone_bar" | "phone_nav" | "home" | "settings" | "lock" | "bar" | "dock" | "sidebar" | "widgets" | "switcher" | "launcher" | "sheet" | "overview" | "tray" | "popups" | `corner_${Corner}`;

const names = new Set<string>(["background", "glass", "phone_bar", "phone_nav", "home", "settings", "lock", "bar", "dock", "sidebar", "widgets", "switcher", "launcher", "sheet", "overview", "tray", "popups", ...corners.map((corner) => `corner_${corner}`)]);

export function surface_named(name: string | null): SurfaceName | null {
  return name && names.has(name) ? (name as SurfaceName) : null;
}

export function Surface({ name, bridge, now = Date.now }: { name: SurfaceName; bridge: ShellBridge; now?: () => number }) {
  const system = use_system(bridge);
  const [clock, set_clock] = useState(now());
  const settings = useRef(system.settings);
  settings.current = system.settings;

  useEffect(() => {
    if (name !== "bar" && name !== "phone_bar" && name !== "sheet" && name !== "popups" && name !== "lock") return;
    const timer = setInterval(() => set_clock(now()), 1000);
    return () => clearInterval(timer);
  }, [name, now]);

  // Halon's dark colours follow the root's data-theme, in every part and in Settings alike.
  useEffect(() => {
    document.documentElement.dataset.theme = system.status.dark ? "dark" : "light";
  }, [system.status.dark]);

  // A panel's surface has the keyboard while it is open, so Escape here closes it.
  useEffect(() => {
    const down = (event: KeyboardEvent) => event.key === "Escape" && bridge.open_panel("none");
    window.addEventListener("keydown", down);
    return () => window.removeEventListener("keydown", down);
  }, [bridge]);

  const open = (panel: Panel) => bridge.open_panel(system.panel === panel ? "none" : panel);
  const close = () => bridge.open_panel("none");
  const run_corner = (action: CornerAction) => {
    if (action === "overview" || action === "launcher" || action === "sheet") open(action);
    else if (action === "show_desktop") bridge.show_desktop();
    else if (action === "lock") bridge.lock();
  };
  const run = useRef(run_corner);
  run.current = run_corner;
  const watch = useMemo(() => new CornerWatch(() => settings.current, (action) => run.current(action)), []);

  // Settings is an ordinary window of the shell's, a page of its own.
  if (name === "glass") return <GlassShell bridge={bridge} />;
  if (name === "settings") return <SettingsApp bridge={bridge} />;

  // The phone's own parts; its popups and wallpaper are the desktop's.
  if (name === "phone_bar" || name === "phone_nav" || name === "home" || (system.device.class === "phone" && (name === "sheet" || name === "switcher"))) {
    return <PhoneSurface name={name} system={system} bridge={bridge} clock={clock} now={now} />;
  }

  // A lock screen fills a session-lock surface, with nothing of the desktop around it.
  if (name === "lock") return <LockScreen system={system} bridge={bridge} clock={clock} />;

  let part;
  if (name === "background") return <Background wallpaper={system.settings.appearance.wallpaper} />;
  if (name === "bar") part = <TopBar system={system} clock={clock} open={open} toggle_widgets={() => toggle_widgets(bridge)} bridge={bridge} />;
  else if (name === "tray") part = <TrayMenu system={system} bridge={bridge} />;
  else if (name === "popups") part = <Popups system={system} bridge={bridge} clock={clock} />;
  else if (name === "widgets") part = <WidgetSidebar system={system} bridge={bridge} />;
  else if (name === "dock") part = <Dock system={system} bridge={bridge} open={open} />;
  else if (name === "sidebar") part = <Sidebar system={system} bridge={bridge} search={(query) => query.trim() && bridge.open_panel("launcher")} />;
  else if (name === "launcher") part = <Launcher system={system} bridge={bridge} close={close} />;
  else if (name === "sheet") part = <Sheet system={system} bridge={bridge} clock={clock} />;
  else if (name === "switcher") part = <Switcher key={system.switcher_step} system={system} bridge={bridge} step={system.switcher_step} close={close} />;
  else if (name === "overview") part = <Overview system={system} bridge={bridge} close={close} thumbnail={() => null} />;
  else {
    const corner = name.slice("corner_".length) as Corner;
    part = <div className="desk_surface_corner" data-corner={corner} aria-hidden="true" onPointerEnter={() => watch.enter(corner)} onPointerLeave={() => watch.leave()} />;
  }

  return (
    <div className={`desk desk_layout_${system.settings.desktop.layout} desk_surface desk_surface_${name}`}>
      {part}
      <ContextMenus />
    </div>
  );
}
