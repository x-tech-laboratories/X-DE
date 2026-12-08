// The phone's parts as X-DE's session shows them, each alone in its layer surface: the status bar, the navigation, the
// launcher as home, the sheet and the window switcher. The parts are PhoneShell's; here the apps are the compositor's
// windows, home is every app minimised, and the open panel is the system's. See docs/shell.md#phone.

import { useState } from "react";

import { Icon } from "@x-tech-laboratories/x-app/web/react/icons";
import { Battery, BatteryCharging, ChevronLeft, Circle, Square, Wifi, WifiOff } from "lucide-react";

import type { ShellBridge, SystemState, WindowInfo } from "../bridge.ts";
import { recent_windows } from "../desktop/parts.tsx";
import { clock_time } from "../format.ts";
import { handle_gesture, pulled_down, swipe_distance } from "./gestures.ts";
import { PhoneHome, PhoneSheet, PhoneSwitcher, use_drag } from "./PhoneShell.tsx";
import "./phone.css";

export type PhoneSurfaceName = "phone_bar" | "phone_nav" | "home" | "sheet" | "switcher";

interface PartProps {
  system: SystemState;
  bridge: ShellBridge;
  clock: number;
  now?: () => number;
}

export function PhoneSurface({ name, system, bridge, clock, now = Date.now }: PartProps & { name: PhoneSurfaceName }) {
  const close = () => bridge.open_panel("none");
  const open_app = (window: WindowInfo | undefined) => {
    if (!window) return;
    bridge.focus(window.id);
    close();
  };
  let part;
  if (name === "phone_bar") part = <StatusBar system={system} bridge={bridge} clock={clock} now={now} />;
  else if (name === "phone_nav") part = <Navigation system={system} bridge={bridge} open_app={open_app} now={now} />;
  else if (name === "home") part = <PhoneHome system={system} bridge={bridge} opened={close} />;
  else if (name === "switcher") part = <PhoneSwitcher system={system} bridge={bridge} windows={recent_windows(system)} open={open_app} />;
  else part = <SheetSurface system={system} bridge={bridge} clock={clock} now={now} />;
  return <div className={`desk phone phone_nav_${system.settings.phone.navigation} phone_surface phone_surface_${name}`}>{part}</div>;
}

function StatusBar({ system, bridge, clock, now }: PartProps) {
  const drag = use_drag((_dx, dy) => pulled_down(dy) && bridge.open_panel("sheet"), now ?? Date.now);
  return (
    <header className="phone_status" aria-label="Status bar" {...drag} onClick={() => bridge.open_panel("sheet")}>
      <span>{clock_time(new Date(clock))}</span>
      <span className="phone_status_icons">
        <Icon icon={system.status.network.kind === "none" ? WifiOff : Wifi} label={`Network ${system.status.network.name}`} />
        {system.status.battery !== null && (
          <span>
            <Icon icon={system.status.charging ? BatteryCharging : Battery} label="Battery" /> {system.status.battery}%
          </span>
        )}
      </span>
    </header>
  );
}

/** Home minimises every app, so the launcher under them shows. */
function go_home(bridge: ShellBridge) {
  bridge.open_panel("none");
  bridge.show_desktop();
}

function Navigation({ system, bridge, open_app, now }: Omit<PartProps, "clock"> & { open_app: (window: WindowInfo | undefined) => void }) {
  const recent = recent_windows(system);
  const drag = use_drag((dx, dy, ms) => {
    const gesture = handle_gesture(dx, dy, ms);
    if (gesture === "home") go_home(bridge);
    else if (gesture === "switcher") bridge.open_panel("switcher");
    else if (gesture === "previous") open_app(recent[1]);
    else if (gesture === "next") open_app(recent.at(-1));
  }, now ?? Date.now);
  if (system.settings.phone.navigation === "gestures") {
    return (
      <div className="phone_handle" role="button" aria-label="Gesture handle: swipe up for home, hold for the switcher, sideways to change app" tabIndex={0} {...drag}>
        <span />
      </div>
    );
  }
  return (
    <nav className="phone_buttons" aria-label="Navigation">
      <button type="button" aria-label="Back" onClick={() => bridge.back()}>
        <Icon icon={ChevronLeft} />
      </button>
      <button type="button" aria-label="Home" onClick={() => go_home(bridge)}>
        <Icon icon={Circle} />
      </button>
      <button type="button" aria-label="Open apps" onClick={() => bridge.open_panel(system.panel === "switcher" ? "none" : "switcher")}>
        <Icon icon={Square} />
      </button>
    </nav>
  );
}

/** The sheet fills the screen so a tap beside it closes it; a pull down on it shows every tile, a swipe up closes it. */
function SheetSurface({ system, bridge, clock, now }: PartProps) {
  const [full, set_full] = useState(false);
  const close = () => bridge.open_panel("none");
  const drag = use_drag((_dx, dy) => {
    if (pulled_down(dy)) set_full(true);
    else if (-dy >= swipe_distance) close();
  }, now ?? Date.now);
  return (
    <div className="phone_sheet_shade" {...drag} onClick={(event) => event.target === event.currentTarget && close()}>
      <PhoneSheet system={system} bridge={bridge} full={full} close={close} clock={clock} />
    </div>
  );
}
