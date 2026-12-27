// The phone shell: a status bar to pull the sheet down from, the launcher as the home screen, apps full screen, and
// navigation at the bottom by gesture handle or by buttons, as Settings picks. See docs/shell.md#phone.

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";

import { Icon, CloseIcon } from "@x-tech-laboratories/x-app/web/react/icons";
import { Battery, BatteryCharging, Bell, BellOff, Bluetooth, ChevronLeft, Circle, Moon, Square, Sun, Wifi, WifiOff } from "lucide-react";

import type { ShellBridge, SystemState, WindowInfo } from "../bridge.ts";
import { AppMark, CountedMark, NoticeBody, Results, SearchField, app_named, counted_name, recent_windows, use_search } from "../desktop/parts.tsx";
import { clock_time } from "../format.ts";
import { use_system } from "../use_system.ts";
import { handle_gesture, pulled_down } from "./gestures.ts";
import "../desktop/desktop.css";
import "./phone.css";

type View = "home" | "app";

interface PhoneShellProps {
  bridge: ShellBridge;
  now?: () => number;
  /** Draws an app's window; on X-DE the windows are the compositor's, so the preview passes a stand-in frame. */
  window_view?: (window: WindowInfo) => ReactNode;
}

/** Where a drag started and when, so its end can be read as a swipe. */
interface DragStart {
  x: number;
  y: number;
  at: number;
}

export function use_drag(on_end: (dx: number, dy: number, ms: number) => void, now: () => number) {
  const start = useRef<DragStart | null>(null);
  return {
    onPointerDown: (event: ReactPointerEvent) => {
      start.current = { x: event.clientX, y: event.clientY, at: now() };
    },
    onPointerUp: (event: ReactPointerEvent) => {
      const from = start.current;
      start.current = null;
      if (from) on_end(event.clientX - from.x, event.clientY - from.y, now() - from.at);
    },
  };
}

export function PhoneShell({ bridge, now = Date.now, window_view = () => null }: PhoneShellProps) {
  const system = use_system(bridge);
  const [view, set_view] = useState<View>(system.windows.some((window) => window.focused) ? "app" : "home");
  const [sheet, set_sheet] = useState<"closed" | "open" | "full">("closed");
  const [clock, set_clock] = useState(now());
  const navigation = system.settings.phone.navigation;
  const recent = recent_windows(system);
  const focused = system.windows.find((window) => window.focused && !window.minimized);

  useEffect(() => {
    const timer = setInterval(() => set_clock(now()), 1000);
    return () => clearInterval(timer);
  }, [now]);

  const open_app = (window: WindowInfo | undefined) => {
    if (!window) return;
    bridge.focus(window.id);
    set_view("app");
  };
  const go = (gesture: ReturnType<typeof handle_gesture>) => {
    if (gesture === "home" || gesture === "switcher") set_view((was) => (was === "app" ? "home" : focused ? "app" : "home"));
    else if (gesture === "previous") open_app(recent[1]);
    else if (gesture === "next") open_app(recent.at(-1));
  };

  const status_drag = use_drag((_dx, dy) => {
    if (pulled_down(dy)) set_sheet((was) => (was === "closed" ? "open" : "full"));
  }, now);
  const handle_drag = use_drag((dx, dy, ms) => go(handle_gesture(dx, dy, ms)), now);

  return (
    <div className={`desk phone phone_nav_${navigation}`}>
      <header className="phone_status" aria-label="Status bar" {...status_drag} onClick={() => set_sheet((was) => (was === "closed" ? "open" : was))}>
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

      <main className="phone_body">
        {view === "app" && focused ? (
          <div className="phone_app">{window_view(focused)}</div>
        ) : (
          <PhoneOverview system={system} bridge={bridge} windows={recent} open={open_app} opened={() => set_view("app")} />
        )}
      </main>

      {sheet !== "closed" && <PhoneSheet system={system} bridge={bridge} full={sheet === "full"} close={() => set_sheet("closed")} clock={clock} />}

      {navigation === "gestures" ? (
        <div className="phone_handle" role="button" aria-label="Gesture handle: swipe up for the open apps and the app grid, sideways to change app" tabIndex={0} {...handle_drag}>
          <span />
        </div>
      ) : (
        <nav className="phone_buttons" aria-label="Navigation">
          <button type="button" aria-label="Back" onClick={() => bridge.back()}>
            <Icon icon={ChevronLeft} />
          </button>
          <button type="button" aria-label="Home" onClick={() => set_view("home")}>
            <Icon icon={Circle} />
          </button>
          <button type="button" aria-label="Open apps" onClick={() => set_view((was) => (was === "app" ? "home" : "app"))}>
            <Icon icon={Square} />
          </button>
        </nav>
      )}
    </div>
  );
}

/** The overview, as on Phosh: the open apps as cards across the top, to tap or swipe away, and the launcher under them.
 *  It is the home screen, and a swipe up on the handle brings it over the app. */
export function PhoneOverview({ system, bridge, windows, open, opened }: { system: SystemState; bridge: ShellBridge; windows: WindowInfo[]; open: (window: WindowInfo) => void; opened: () => void }) {
  return (
    <section className="phone_overview" aria-label="Overview">
      {windows.length > 0 && <PhoneSwitcher system={system} bridge={bridge} windows={windows} open={open} />}
      <PhoneHome system={system} bridge={bridge} opened={opened} />
    </section>
  );
}

/** The launcher: search at the top, every app under it. */
export function PhoneHome({ system, bridge, opened }: { system: SystemState; bridge: ShellBridge; opened: () => void }) {
  const [query, set_query] = useState("");
  const results = use_search(bridge, query);
  const first = results[0];
  return (
    <section className="phone_home" aria-label="Home">
      <SearchField query={query} set_query={set_query} label="Search apps and items" on_enter={() => first && (bridge.launch(first.app_id), opened())} />
      {query.trim() ? (
        <Results results={results} system={system} bridge={bridge} done={opened} />
      ) : (
        <ul className="phone_grid" aria-label="Apps">
          {system.apps.map((app) => (
            <li key={app.id}>
              <button
                type="button"
                aria-label={counted_name(system, app.id)}
                onClick={() => {
                  bridge.launch(app.id);
                  opened();
                }}
              >
                <CountedMark system={system} id={app.id} size={40} />
                <span>{app.name}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The open apps as cards side by side; a tap opens one, and a swipe up on it, or its close button, closes it. */
export function PhoneSwitcher({ system, bridge, windows, open }: { system: SystemState; bridge: ShellBridge; windows: WindowInfo[]; open: (window: WindowInfo) => void }) {
  return (
    <section className="phone_switcher" aria-label="Open apps">
      {windows.length === 0 ? (
        <p className="desk_detail">No open apps</p>
      ) : (
        <ul>
          {windows.map((window) => (
            <SwitcherCard key={window.id} window={window} system={system} open={() => open(window)} close={() => bridge.close(window.id)} />
          ))}
        </ul>
      )}
    </section>
  );
}

function SwitcherCard({ window, system, open, close }: { window: WindowInfo; system: SystemState; open: () => void; close: () => void }) {
  const drag = use_drag((dx, dy) => {
    if (-dy >= 60 && -dy > Math.abs(dx)) close();
  }, Date.now);
  const app = app_named(system, window.app_id);
  return (
    <li className="phone_card" {...drag}>
      <button type="button" className="phone_card_open" aria-label={`Open ${window.title}`} onClick={open}>
        <AppMark app={app} size={28} />
        <b>{app?.name ?? window.app_id}</b>
        <span className="desk_detail">{window.title}</span>
      </button>
      <button type="button" className="desk_row_close" aria-label={`Close ${window.title}`} onClick={close}>
        <Icon icon={CloseIcon} />
      </button>
    </li>
  );
}

/** Quick settings and the notifications, pulled down over the app. Four tiles show at first; a second pull shows all. */
export function PhoneSheet({ system, bridge, full, close, clock }: { system: SystemState; bridge: ShellBridge; full: boolean; close: () => void; clock: number }) {
  const status = system.status;
  const tiles = [
    { label: "Wi-Fi", icon: status.network.kind === "none" ? WifiOff : Wifi, on: status.network.wifi ?? status.network.kind !== "none", toggle: status.network.wifi === null ? undefined : () => bridge.set_status({ wifi: !status.network.wifi }) },
    { label: "Bluetooth", icon: Bluetooth, on: status.bluetooth === true, toggle: status.bluetooth === null ? undefined : () => bridge.set_status({ bluetooth: !status.bluetooth }) },
    { label: "Do not disturb", icon: status.do_not_disturb ? BellOff : Bell, on: status.do_not_disturb, toggle: () => bridge.set_status({ do_not_disturb: !status.do_not_disturb }) },
    { label: "Dark theme", icon: status.dark ? Moon : Sun, on: status.dark, toggle: () => bridge.set_status({ dark: !status.dark }) },
  ];
  const notices = [...system.notices].sort((a, b) => b.at - a.at);
  return (
    <section className={full ? "phone_sheet phone_sheet_full" : "phone_sheet"} aria-label="Quick settings and notifications">
      <ul className="phone_tiles">
        {tiles.map((tile) => (
          <li key={tile.label}>
            <button type="button" className={tile.on ? "desk_tile desk_tile_on" : "desk_tile"} aria-pressed={tile.on} disabled={!tile.toggle} onClick={tile.toggle}>
              <Icon icon={tile.icon} />
              <span>{tile.label}</span>
            </button>
          </li>
        ))}
      </ul>
      {full && (
        <div className="phone_sliders">
          <label>
            Brightness <input type="range" min={1} max={100} value={status.brightness ?? 100} disabled={status.brightness === null} onChange={(event) => bridge.set_status({ brightness: Number(event.target.value) })} />
          </label>
          <label>
            Volume <input type="range" min={0} max={100} value={status.volume ?? 0} disabled={status.volume === null} onChange={(event) => bridge.set_status({ volume: Number(event.target.value) })} />
          </label>
        </div>
      )}
      <ul className="phone_notices" aria-label="Notifications">
        {notices.map((notice) => (
          <li key={notice.id} className="desk_notice">
            <NoticeBody notice={notice} system={system} clock={clock} />
            <button type="button" className="desk_row_close" aria-label={`Dismiss ${notice.title}`} onClick={() => bridge.dismiss(notice.id)}>
              <Icon icon={CloseIcon} />
            </button>
          </li>
        ))}
        {notices.length === 0 && <li className="desk_detail">No notifications</li>}
      </ul>
      <button type="button" className="phone_sheet_close" aria-label="Close" onClick={close}>
        <span />
      </button>
    </section>
  );
}
