// The desktop shell on one screen: the top bar, the dock or the sidebar, the launcher, the sheet, the overview, the
// notification popups and the hot corners. The windows are the compositor's; `children` stands in for them in the
// preview, and `thumbnail` draws a window in the overview until the compositor's window capture gives a real one.

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { ContextMenus } from "@x-tech-laboratories/x-app/web/react/menus";

import type { ShellBridge, WindowInfo } from "../bridge.ts";
import { corners, type Corner, type CornerAction } from "../settings.ts";
import { use_system } from "../use_system.ts";
import { CornerWatch } from "./hot_corners.ts";
import { WidgetSidebar } from "./widget_sidebar.tsx";
import { LockScreen } from "../lock/LockScreen.tsx";
import { Dock, Launcher, Overview, Popups, Sheet, Sidebar, Switcher, toggle_widgets, TopBar, TrayMenu, type Panel } from "./parts.tsx";
import { Background } from "./background.tsx";
import "./desktop.css";

interface DesktopShellProps {
  bridge: ShellBridge;
  now?: () => number;
  children?: ReactNode;
  thumbnail?: (window: WindowInfo) => ReactNode;
}

export function DesktopShell({ bridge, now = Date.now, children, thumbnail = () => null }: DesktopShellProps) {
  const system = use_system(bridge);
  const [panel, set_panel] = useState<Panel>("none");
  const [launcher_query, set_launcher_query] = useState("");
  const [clock, set_clock] = useState(now());
  const settings = useRef(system.settings);
  settings.current = system.settings;

  useEffect(() => {
    const timer = setInterval(() => set_clock(now()), 1000);
    return () => clearInterval(timer);
  }, [now]);

  const toggle = (next: Panel) => set_panel((was) => (was === next ? "none" : next));

  const run_corner = (action: CornerAction) => {
    if (action === "overview" || action === "launcher" || action === "sheet") set_panel(action);
    else if (action === "show_desktop") bridge.show_desktop();
    else if (action === "lock") bridge.lock();
  };
  const run = useRef(run_corner);
  run.current = run_corner;
  const watch = useMemo(() => new CornerWatch(() => settings.current, (action) => run.current(action)), []);

  // Super alone toggles the overview, Super+A the launcher, and Escape closes whatever is open.
  useEffect(() => {
    let super_alone = false;
    const down = (event: KeyboardEvent) => {
      if (event.key === "Meta" || event.key === "OS") {
        super_alone = true;
        return;
      }
      if (event.metaKey) super_alone = false;
      if (event.metaKey && event.key.toLowerCase() === "s") {
        event.preventDefault();
        toggle_widgets(bridge);
      } else if (event.metaKey && event.key.toLowerCase() === "a") {
        event.preventDefault();
        set_launcher_query("");
        toggle("launcher");
      } else if (event.key === "Escape") {
        set_panel("none");
      }
    };
    const up = (event: KeyboardEvent) => {
      if ((event.key === "Meta" || event.key === "OS") && super_alone) toggle("overview");
      super_alone = false;
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, []);

  const layout = system.settings.desktop.layout;
  const close = () => set_panel("none");
  const open = (next: Panel) => {
    if (next === "launcher") set_launcher_query("");
    toggle(next);
  };

  return (
    <div className={`desk desk_layout_${layout}`} data-panel={panel}>
      <TopBar system={system} clock={clock} open={open} toggle_widgets={() => toggle_widgets(bridge)} bridge={bridge} />
      <div className="desk_body">
        {layout === "sidebar" && (
          <Sidebar
            system={system}
            bridge={bridge}
            search={(query) => {
              set_launcher_query(query);
              if (query.trim()) set_panel("launcher");
            }}
          />
        )}
        <div className="desk_windows" onClick={() => panel !== "overview" && close()}>
          <Background wallpaper={system.settings.appearance.wallpaper} />
          {children}
        </div>
        {system.settings.desktop.widgets.shown && <WidgetSidebar system={system} bridge={bridge} />}
      </div>
      {layout === "dock" && <Dock system={system} bridge={bridge} open={open} />}
      {panel === "launcher" && <Launcher key={launcher_query} system={system} bridge={bridge} close={close} initial={launcher_query} />}
      {panel === "sheet" && <Sheet system={system} bridge={bridge} clock={clock} />}
      {panel === "overview" && <Overview system={system} bridge={bridge} close={close} thumbnail={thumbnail} />}
      {system.panel === "switcher" && <Switcher key={system.switcher_step} system={system} bridge={bridge} step={system.switcher_step} close={() => bridge.open_panel("none")} />}
      {system.panel === "tray" && <TrayMenu system={system} bridge={bridge} />}
      <Popups system={system} bridge={bridge} clock={clock} />
      {corners.map((corner: Corner) => (
        <div key={corner} className={`desk_corner desk_corner_${corner}`} data-corner={corner} aria-hidden="true" onPointerEnter={() => watch.enter(corner)} onPointerLeave={() => watch.leave()} />
      ))}
      {system.lock !== "unlocked" && (
        <div className="desk_lock">
          <LockScreen system={system} bridge={bridge} clock={clock} />
        </div>
      )}
      <ContextMenus />
    </div>
  );
}
