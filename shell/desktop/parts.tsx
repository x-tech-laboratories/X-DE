// The desktop's parts: the top bar, the dock, the sidebar, the launcher, the sheet, the overview and the notification
// popups. On X-DE each is a page in its own layer surface; DesktopShell puts them together for one screen.

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { Icon, SearchIcon, SettingsIcon, CloseIcon, LockIcon, ChevronDownIcon, ChevronRightIcon } from "@x-tech-laboratories/x-app/web/react/icons";
import { Badge } from "@x-tech-laboratories/x-app/web/react/badges";
import { open_context_menu, Popover, type MenuItem } from "@x-tech-laboratories/x-app/web/react/menus";
import { LayoutGrid, PanelLeftClose, PanelLeftOpen, PanelRight, Power, Wifi, WifiOff, Volume2, VolumeX, Battery, BatteryCharging, Cable } from "lucide-react";

import { popup_ms, type AppInfo, type Notice, type Panel, type SearchResult, type ShellBridge, type Status, type SystemState, type TrayItem, type TrayMenuItem, type WindowInfo } from "../bridge.ts";
import { ago, clock_time, file_address, short_date } from "../format.ts";

export type { Panel };

/** An app's icon, or X-Tech's hexagon for one without: blue for an X-app, grey for the rest. */
export function AppMark({ app, size = 24 }: { app: AppInfo | undefined; size?: number }) {
  if (app?.icon) return <img src={file_address(app.icon)} width={size} height={size} alt="" aria-hidden="true" className="desk_mark desk_mark_image" />;
  const colour = !app || app.system || app.entry ? "var(--text-tertiary)" : "#0088ff";
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" className="desk_mark">
      <path d="M63 32 47.5 58.847 16.5 58.847 1 32 16.5 5.153 47.5 5.153Z" fill={colour} />
    </svg>
  );
}

export const app_named = (system: SystemState, id: string) => system.apps.find((app) => app.id === id);

/** The count an app put on its icon; 0 for none. */
export const icon_count = (system: SystemState, id: string) => system.counts.find((counted) => counted.app_id === id)?.count ?? 0;

/** An app's name and the count on its icon, for a screen reader and a tooltip. */
export function counted_name(system: SystemState, id: string): string {
  const name = app_named(system, id)?.name ?? id;
  const count = icon_count(system, id);
  return count > 0 ? `${name}, count ${count}` : name;
}

/** An app's icon with its count on the corner; whatever holds it says the count, by counted_name. */
export function CountedMark({ system, id, size }: { system: SystemState; id: string; size: number }) {
  const count = icon_count(system, id);
  return (
    <span className="desk_counted">
      <AppMark app={app_named(system, id)} size={size} />
      {count > 0 && (
        <span className="desk_icon_count" aria-hidden="true">
          <Badge tone="info">{count > 99 ? "99+" : count}</Badge>
        </span>
      )}
    </span>
  );
}

/** The windows of the workspace showing, in the order the compositor lists them. */
export function current_windows(system: SystemState): WindowInfo[] {
  const active = system.workspaces.find((space) => space.active)?.id;
  return system.windows.filter((window) => window.workspace === active);
}

// ---------------------------------------------------------------------------------------------------------------------
// Top bar

/** Shows the widget sidebar, or hides it; Super+S and the top bar's button do this. */
export function toggle_widgets(bridge: ShellBridge) {
  bridge.update_settings((settings) => ({ ...settings, desktop: { ...settings.desktop, widgets: { ...settings.desktop.widgets, shown: !settings.desktop.widgets.shown } } }));
}

export function TopBar({ system, clock, open, toggle_widgets, bridge }: { system: SystemState; clock: number; open: (panel: Panel) => void; toggle_widgets?: () => void; bridge?: ShellBridge }) {
  const focused = system.windows.find((window) => window.focused);
  // A window of an app X-DE does not list, such as a terminal, goes by its own app id.
  const app = focused ? (app_named(system, focused.app_id) ?? { name: focused.app_id }) : undefined;
  return (
    <header className="desk_bar" aria-label="Top bar">
      <button type="button" className="desk_bar_button" aria-label="Launcher" onClick={() => open("launcher")}>
        <svg width="18" height="18" viewBox="0 0 64 64" aria-hidden="true">
          <path d="M63 32 47.5 58.847 16.5 58.847 1 32 16.5 5.153 47.5 5.153Z" fill="#0088ff" />
        </svg>
      </button>
      <span className="desk_bar_focus">
        {app ? (
          <>
            <b>{app.name}</b>
            {focused && focused.title !== app.name && <span> · {focused.title}</span>}
          </>
        ) : (
          "Desktop"
        )}
      </span>
      <button type="button" className="desk_bar_button desk_bar_clock" onClick={() => open("sheet")}>
        {short_date(new Date(clock))} {clock_time(new Date(clock))}
      </button>
      {toggle_widgets && (
        <button type="button" className="desk_bar_button" aria-label={system.settings.desktop.widgets.shown ? "Hide the widgets" : "Show the widgets"} aria-pressed={system.settings.desktop.widgets.shown} onClick={toggle_widgets}>
          <Icon icon={PanelRight} />
        </button>
      )}
      {bridge && system.tray.map((item) => <TrayButton key={item.id} item={item} system={system} bridge={bridge} />)}
      <button type="button" className="desk_bar_button desk_bar_status" aria-label="Status and quick settings" onClick={() => open("sheet")}>
        <StatusIcons status={system.status} />
      </button>
    </header>
  );
}

/** An app's tray item: a click goes to the app, the menu opens from the right button, or a click when the app gave a
 *  menu and nothing else to click. */
function TrayButton({ item, system, bridge }: { item: TrayItem; system: SystemState; bridge: ShellBridge }) {
  const name = item.tooltip || item.title || app_named(system, item.app_id)?.name || item.app_id;
  return (
    <button
      type="button"
      className="desk_bar_button desk_tray"
      aria-label={name}
      title={name}
      aria-expanded={system.tray_open === item.id}
      onClick={() => (item.menu.length > 0 ? bridge.open_tray(item.id) : bridge.tray_click(item.id))}
      onContextMenu={(event) => {
        event.preventDefault();
        bridge.open_tray(item.id);
      }}
    >
      {item.icon ? <img src={item.icon} alt="" width={18} height={18} /> : <AppMark app={app_named(system, item.app_id)} size={18} />}
      {item.title && <span>{item.title}</span>}
    </button>
  );
}

/** The menu of the tray item that is open, as its app built it. */
export function TrayMenu({ system, bridge }: { system: SystemState; bridge: ShellBridge }) {
  const item = system.tray.find((tray) => tray.id === system.tray_open);
  if (!item) return null;
  const entries = (menu: TrayMenuItem[]): ReactNode =>
    menu.map((entry) =>
      entry.type === "separator" ? (
        <li key={entry.id} role="separator" className="desk_tray_separator" />
      ) : entry.type === "submenu" ? (
        <li key={entry.id} role="none">
          <span className="desk_tray_heading">{entry.label}</span>
          <ul role="group" className="desk_tray_sub">
            {entries(entry.submenu)}
          </ul>
        </li>
      ) : (
        <li key={entry.id} role="none">
          <button
            type="button"
            role={entry.type === "checkbox" ? "menuitemcheckbox" : entry.type === "radio" ? "menuitemradio" : "menuitem"}
            aria-checked={entry.type === "normal" ? undefined : entry.checked}
            disabled={!entry.enabled}
            onClick={() => bridge.tray_menu(item.id, entry.id)}
          >
            <span className="desk_tray_check" aria-hidden="true">
              {entry.type !== "normal" && entry.checked ? "✓" : ""}
            </span>
            {entry.label}
          </button>
        </li>
      ),
    );
  return (
    <ul className="desk_tray_menu desk_floating" role="menu" aria-label={item.tooltip || app_named(system, item.app_id)?.name || item.app_id}>
      {entries(item.menu)}
    </ul>
  );
}

function StatusIcons({ status }: { status: Status }) {
  return (
    <>
      <Icon icon={status.network.kind === "none" ? WifiOff : status.network.kind === "wired" ? Cable : Wifi} label={status.network.kind === "none" ? "Offline" : `Network ${status.network.name}`} />
      {status.volume !== null && <Icon icon={status.muted || status.volume === 0 ? VolumeX : Volume2} label={status.muted ? "Muted" : `Volume ${status.volume}%`} />}
      {status.battery !== null && (
        <span className="desk_battery">
          <Icon icon={status.charging ? BatteryCharging : Battery} label="Battery" />
          {status.battery}%
        </span>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Dock

/** The dock's entries: the pinned apps, then running apps that are not pinned. */
export function dock_entries(system: SystemState): { pinned: string[]; running: string[] } {
  const pinned = system.settings.desktop.pinned.filter((id) => app_named(system, id));
  const running = [...new Set(system.windows.map((window) => window.app_id))].filter((id) => !pinned.includes(id));
  return { pinned, running };
}

/** What a click on an app does: start it with no window, focus or minimise its one window, or list several. */
export function click_app(bridge: ShellBridge, system: SystemState, app_id: string): WindowInfo[] | null {
  const windows = system.windows.filter((window) => window.app_id === app_id);
  if (windows.length === 0) {
    bridge.launch(app_id);
    return null;
  }
  if (windows.length === 1) {
    const [only] = windows;
    if (only) {
      if (only.focused) bridge.minimize(only.id);
      else bridge.focus(only.id);
    }
    return null;
  }
  return windows;
}

export function toggle_pin(bridge: ShellBridge, app_id: string) {
  bridge.update_settings((settings) => {
    const pinned = settings.desktop.pinned.includes(app_id)
      ? settings.desktop.pinned.filter((id) => id !== app_id)
      : [...settings.desktop.pinned, app_id];
    return { ...settings, desktop: { ...settings.desktop, pinned } };
  });
}

function app_menu(bridge: ShellBridge, system: SystemState, app_id: string) {
  const windows = system.windows.filter((window) => window.app_id === app_id);
  const pinned = system.settings.desktop.pinned.includes(app_id);
  return [
    ...windows.map((window) => ({ label: window.title, run: () => bridge.focus(window.id) })),
    { label: pinned ? "Unpin" : "Pin", run: () => toggle_pin(bridge, app_id), separator_before: windows.length > 0 },
    ...(windows.length > 0 ? [{ label: "Quit", danger: true, run: () => windows.forEach((window) => bridge.close(window.id)) }] : []),
  ];
}

export function Dock({ system, bridge, open }: { system: SystemState; bridge: ShellBridge; open: (panel: Panel) => void }) {
  const { pinned, running } = dock_entries(system);
  const [choosing, set_choosing] = useState<{ anchor: HTMLElement; windows: WindowInfo[] } | null>(null);
  const edge = system.settings.desktop.dock.edge;

  const entry = (id: string) => {
    const name = counted_name(system, id);
    const has_windows = system.windows.some((window) => window.app_id === id);
    const focused = system.windows.some((window) => window.app_id === id && window.focused);
    return (
      <li key={id}>
        <button
          type="button"
          className={focused ? "desk_dock_app desk_raised" : "desk_dock_app"}
          aria-label={name}
          title={name}
          onClick={(event) => {
            const several = click_app(bridge, system, id);
            if (several) set_choosing({ anchor: event.currentTarget, windows: several });
          }}
          onContextMenu={(event) => open_context_menu(event, app_menu(bridge, system, id))}
        >
          <CountedMark system={system} id={id} size={system.settings.desktop.dock.icon_size} />
          <span className={has_windows ? "desk_dot desk_dot_on" : "desk_dot"} />
        </button>
      </li>
    );
  };

  return (
    <nav className={`desk_dock desk_dock_${edge}`} aria-label="Dock">
      <ul>
        {pinned.map(entry)}
        {running.length > 0 && <li className="desk_divider" aria-hidden="true" />}
        {running.map(entry)}
        <li className="desk_divider" aria-hidden="true" />
        <li>
          <button type="button" className="desk_dock_app" aria-label="All apps" onClick={() => open("launcher")}>
            <Icon icon={LayoutGrid} size="large" />
          </button>
        </li>
      </ul>
      {choosing && (
        <Popover anchor={choosing.anchor} label="Windows" on_close={() => set_choosing(null)}>
          <ul className="desk_choose">
            {choosing.windows.map((window) => (
              <li key={window.id}>
                <button
                  type="button"
                  onClick={() => {
                    bridge.focus(window.id);
                    set_choosing(null);
                  }}
                >
                  {window.title}
                </button>
              </li>
            ))}
          </ul>
        </Popover>
      )}
    </nav>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Sidebar, laid out like Firefox's vertical tabs

/** The sidebar's rows: one per window, an app's several windows folded under one row when grouping is on. */
export type SidebarRow =
  | { kind: "window"; window: WindowInfo; nested: boolean }
  | { kind: "group"; app_id: string; windows: WindowInfo[] };

export function sidebar_rows(windows: WindowInfo[], group: boolean): SidebarRow[] {
  if (!group) return windows.map((window) => ({ kind: "window", window, nested: false }));
  const rows: SidebarRow[] = [];
  const seen = new Set<string>();
  for (const window of windows) {
    if (seen.has(window.app_id)) continue;
    seen.add(window.app_id);
    const same = windows.filter((other) => other.app_id === window.app_id);
    rows.push(same.length > 1 ? { kind: "group", app_id: window.app_id, windows: same } : { kind: "window", window, nested: false });
  }
  return rows;
}

export function Sidebar({ system, bridge, search }: { system: SystemState; bridge: ShellBridge; search: (query: string) => void }) {
  const { sidebar, pinned } = system.settings.desktop;
  const [folded, set_folded] = useState<Set<string>>(new Set());
  const collapsed = sidebar.collapsed;
  const rows = sidebar_rows(system.windows, sidebar.group_windows);
  const set_collapsed = (value: boolean) =>
    bridge.update_settings((settings) => ({ ...settings, desktop: { ...settings.desktop, sidebar: { ...settings.desktop.sidebar, collapsed: value } } }));

  const window_row = (window: WindowInfo, nested: boolean) => {
    const app = app_named(system, window.app_id);
    return (
      <li key={window.id} className={["desk_row", window.focused ? "desk_raised" : "", nested ? "desk_nested" : ""].join(" ").trim()}>
        <button type="button" className="desk_row_main" title={`${app?.name ?? window.app_id} · ${window.title}`} onClick={() => bridge.focus(window.id)} onAuxClick={(event) => event.button === 1 && bridge.close(window.id)}>
          <AppMark app={app} size={16} />
          {!collapsed && <span className="desk_row_title">{nested ? window.title : `${app?.name ?? window.app_id} · ${window.title}`}</span>}
        </button>
        {!collapsed && (
          <button type="button" className="desk_row_close" aria-label={`Close ${window.title}`} onClick={() => bridge.close(window.id)}>
            <Icon icon={CloseIcon} />
          </button>
        )}
      </li>
    );
  };

  return (
    <nav className={`desk_sidebar desk_sidebar_${sidebar.edge}${collapsed ? " desk_sidebar_collapsed" : ""}`} style={collapsed ? undefined : { width: sidebar.width }} aria-label="Sidebar">
      {!collapsed && (
        <label className="desk_side_search">
          <Icon icon={SearchIcon} />
          <input placeholder="Search apps and items" aria-label="Search apps and items" onChange={(event) => search(event.target.value)} />
        </label>
      )}
      <ul className="desk_pinned" aria-label="Pinned apps">
        {pinned.map((id) => {
          const app = app_named(system, id);
          if (!app) return null;
          return (
            <li key={id}>
              <button type="button" aria-label={app.name} title={app.name} onClick={() => void click_app(bridge, system, id)} onContextMenu={(event) => open_context_menu(event, app_menu(bridge, system, id))}>
                <AppMark app={app} size={22} />
              </button>
            </li>
          );
        })}
      </ul>
      <ul className="desk_rows" aria-label="Open windows">
        {rows.map((row) => {
          if (row.kind === "window") return window_row(row.window, row.nested);
          const app = app_named(system, row.app_id);
          const open = !folded.has(row.app_id);
          return (
            <li key={row.app_id} className="desk_group">
              <button
                type="button"
                className="desk_row_main desk_row"
                aria-expanded={open}
                onClick={() => set_folded((was) => {
                  const next = new Set(was);
                  if (next.has(row.app_id)) next.delete(row.app_id);
                  else next.add(row.app_id);
                  return next;
                })}
              >
                {!collapsed && <Icon icon={open ? ChevronDownIcon : ChevronRightIcon} />}
                <AppMark app={app} size={16} />
                {!collapsed && (
                  <span className="desk_row_title">
                    {app?.name ?? row.app_id} <span className="desk_count">{row.windows.length}</span>
                  </span>
                )}
              </button>
              {open && <ul>{row.windows.map((window) => window_row(window, true))}</ul>}
            </li>
          );
        })}
      </ul>
      <div className="desk_side_foot">
        <button type="button" aria-label="Settings" onClick={() => bridge.launch("settings")}>
          <Icon icon={SettingsIcon} />
        </button>
        <button type="button" aria-label={collapsed ? "Expand the sidebar" : "Collapse the sidebar"} onClick={() => set_collapsed(!collapsed)}>
          <Icon icon={collapsed ? PanelLeftOpen : PanelLeftClose} />
        </button>
      </div>
    </nav>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Search, shared by the launcher and the overview

export function use_search(bridge: ShellBridge, query: string): SearchResult[] {
  const [results, set_results] = useState<SearchResult[]>([]);
  useEffect(() => {
    let current = true;
    void bridge.search(query).then((found) => current && set_results(found));
    return () => {
      current = false;
    };
  }, [bridge, query]);
  return results;
}

export function open_result(bridge: ShellBridge, result: SearchResult) {
  if (result.kind === "app") bridge.launch(result.app_id);
  else if (result.kind === "window") bridge.focus(result.id);
  else bridge.open_link(result.id);
}

export function Results({ results, system, bridge, done }: { results: SearchResult[]; system: SystemState; bridge: ShellBridge; done: () => void }) {
  const groups: [SearchResult["kind"], string][] = [["app", "Apps"], ["item", "Items"], ["window", "Windows"]];
  return (
    <div className="desk_results">
      {groups.map(([kind, title]) => {
        const found = results.filter((result) => result.kind === kind);
        if (found.length === 0) return null;
        return (
          <section key={kind} aria-label={title}>
            <h3 className="desk_label">{title}</h3>
            <ul>
              {found.map((result) => (
                <li key={`${result.kind}:${result.id}`}>
                  <button
                    type="button"
                    className="desk_result"
                    onClick={() => {
                      open_result(bridge, result);
                      done();
                    }}
                  >
                    <AppMark app={app_named(system, result.app_id)} size={20} />
                    <span>{result.title}</span>
                    {result.detail && <span className="desk_detail">{result.detail}</span>}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

export function SearchField({ query, set_query, label, on_enter }: { query: string; set_query: (query: string) => void; label: string; on_enter: () => void }) {
  return (
    <label className="desk_search">
      <Icon icon={SearchIcon} />
      <input
        autoFocus
        value={query}
        aria-label={label}
        placeholder={label}
        onChange={(event) => set_query(event.target.value)}
        onKeyDown={(event) => event.key === "Enter" && on_enter()}
      />
    </label>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Launcher

export function Launcher({ system, bridge, close, initial = "" }: { system: SystemState; bridge: ShellBridge; close: () => void; initial?: string }) {
  const [query, set_query] = useState(initial);
  const results = use_search(bridge, query);
  const apps = useMemo(() => [...system.apps].sort((a, b) => a.name.localeCompare(b.name)), [system.apps]);
  const first = results[0];
  return (
    <section className="desk_launcher desk_floating" aria-label="Launcher" role="dialog">
      <SearchField query={query} set_query={set_query} label="Search apps and items" on_enter={() => first && (open_result(bridge, first), close())} />
      {query.trim() ? (
        <Results results={results} system={system} bridge={bridge} done={close} />
      ) : (
        <ul className="desk_grid" aria-label="Apps">
          {apps.map((app) => (
            <li key={app.id}>
              <button
                type="button"
                aria-label={counted_name(system, app.id)}
                onClick={() => {
                  bridge.launch(app.id);
                  close();
                }}
              >
                <CountedMark system={system} id={app.id} size={36} />
                <span className="desk_grid_name" title={app.name}>
                  {app.name}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Sheet: notifications and the calendar, then quick settings

export function month_days(at: Date): (number | null)[] {
  const first = new Date(at.getFullYear(), at.getMonth(), 1);
  const days = new Date(at.getFullYear(), at.getMonth() + 1, 0).getDate();
  const lead = (first.getDay() + 6) % 7; // weeks start on Monday
  return [...Array.from({ length: lead }, () => null), ...Array.from({ length: days }, (_, day) => day + 1)];
}

export function Sheet({ system, bridge, clock }: { system: SystemState; bridge: ShellBridge; clock: number }) {
  const at = new Date(clock);
  const { status } = system;
  const tile = (name: string, on: boolean, state: string, toggle?: () => void) => (
    <button type="button" className={on ? "desk_tile desk_tile_on" : "desk_tile"} aria-pressed={on} onClick={toggle}>
      <b>{name}</b>
      <span>{state}</span>
    </button>
  );
  return (
    <section className="desk_sheet desk_floating" aria-label="Notifications and quick settings" role="dialog">
      <div className="desk_sheet_col">
        <div className="desk_head">
          <h2>Notifications</h2>
          {system.notices.length > 0 && (
            <button type="button" className="desk_link" onClick={() => bridge.dismiss_all()}>
              Clear all
            </button>
          )}
        </div>
        {system.notices.length === 0 ? <p className="desk_detail">No notifications</p> : <NoticeList notices={system.notices} system={system} bridge={bridge} clock={clock} />}
        <h2>{at.toLocaleDateString("en-GB", { month: "long", year: "numeric" })}</h2>
        <div className="desk_month" role="grid" aria-label="Calendar">
          {["M", "T", "W", "T", "F", "S", "S"].map((day, index) => (
            <span key={`h${index}`} className="desk_month_head">
              {day}
            </span>
          ))}
          {month_days(at).map((day, index) => (
            <span key={index} className={day === at.getDate() ? "desk_today" : undefined}>
              {day ?? ""}
            </span>
          ))}
        </div>
      </div>
      <div className="desk_sheet_col">
        <h2>Quick settings</h2>
        <div className="desk_tiles">
          {network_tile(status, tile, bridge)}
          {status.bluetooth !== null && tile("Bluetooth", status.bluetooth, status.bluetooth ? "On" : "Off", () => bridge.set_status({ bluetooth: !status.bluetooth }))}
          {tile("Dark theme", status.dark, status.dark ? "On" : "Off", () => bridge.set_status({ dark: !status.dark }))}
          {tile("Do not disturb", status.do_not_disturb, status.do_not_disturb ? "On" : "Off", () => bridge.set_status({ do_not_disturb: !status.do_not_disturb }))}
        </div>
        {status.brightness !== null && (
          <label className="desk_slider">
            Brightness
            <input type="range" min={1} max={100} value={status.brightness} onChange={(event) => bridge.set_status({ brightness: Number(event.target.value) })} />
          </label>
        )}
        {status.volume !== null && (
          <div className="desk_slider">
            <span>Volume</span>
            <span className="desk_slider_row">
              <button type="button" className="desk_icon_button" aria-label={status.muted ? "Unmute" : "Mute"} aria-pressed={status.muted} onClick={() => bridge.set_status({ muted: !status.muted })}>
                <Icon icon={status.muted ? VolumeX : Volume2} />
              </button>
              <input type="range" min={0} max={100} aria-label="Volume" value={status.volume} onChange={(event) => bridge.set_status({ volume: Number(event.target.value) })} />
            </span>
          </div>
        )}
        <div className="desk_sheet_foot">
          <button type="button" className="desk_plain" onClick={() => bridge.launch("settings")}>
            <Icon icon={SettingsIcon} /> Settings
          </button>
          <button type="button" className="desk_plain" onClick={() => bridge.lock()}>
            <Icon icon={LockIcon} /> Lock
          </button>
          <button type="button" className="desk_plain" aria-label="Power" onClick={(event) => open_context_menu(event, power_menu(status, bridge))}>
            <Icon icon={Power} />
          </button>
        </div>
      </div>
    </section>
  );
}

/** The network tile: Wi-Fi's radio when the system can switch it, naming the connection in use. */
function network_tile(status: Status, tile: (name: string, on: boolean, state: string, toggle?: () => void) => ReactNode, bridge: ShellBridge) {
  const { kind, name, wifi } = status.network;
  const state = kind === "none" ? (wifi === false ? "Off" : "Not connected") : kind === "wired" ? `Wired · ${name}` : name;
  if (wifi === null) return tile("Network", kind !== "none", state);
  return tile("Wi-Fi", wifi || kind !== "none", state, () => bridge.set_status({ wifi: !wifi }));
}

/** Logging out, and the power actions the system allows now. */
export function power_menu(status: Status, bridge: ShellBridge): MenuItem[] {
  return [
    { label: "Suspend", run: () => bridge.power("suspend"), disabled: !status.power.suspend },
    { label: "Restart", run: () => bridge.power("restart"), disabled: !status.power.restart },
    { label: "Shut down", run: () => bridge.power("shutdown"), disabled: !status.power.shutdown, danger: true },
    { label: "Log out", run: () => bridge.power("log_out"), separator_before: true },
  ];
}

function NoticeList({ notices, system, bridge, clock }: { notices: Notice[]; system: SystemState; bridge: ShellBridge; clock: number }) {
  return (
    <ul className="desk_notices">
      {notices.map((notice) => (
        <li key={notice.id} className="desk_notice">
          <NoticeBody notice={notice} system={system} clock={clock} bridge={bridge} />
          <button type="button" className="desk_row_close" aria-label={`Dismiss ${notice.title}`} onClick={() => bridge.dismiss(notice.id)}>
            <Icon icon={CloseIcon} />
          </button>
        </li>
      ))}
    </ul>
  );
}

/** A notification's text; with a bridge, a click on it goes to its app, as do its buttons. */
export function NoticeBody({ notice, system, clock, bridge }: { notice: Notice; system: SystemState; clock: number; bridge?: ShellBridge }) {
  const text = (
    <>
      <span className="desk_detail">
        {app_named(system, notice.app_id)?.name ?? notice.app_id} · {ago(notice.at, clock)}
      </span>
      <b>{notice.title}</b>
      <span>{notice.body}</span>
    </>
  );
  if (!bridge) return <div className="desk_notice_body">{text}</div>;
  return (
    <div className="desk_notice_body">
      <button type="button" className="desk_notice_open" onClick={() => bridge.activate_notice(notice.id)}>
        {text}
      </button>
      {notice.actions && notice.actions.length > 0 && (
        <span className="desk_notice_actions">
          {notice.actions.map((label, index) => (
            <button key={label} type="button" className="desk_plain" onClick={() => bridge.activate_notice(notice.id, index)}>
              {label}
            </button>
          ))}
        </span>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Notification popups: each new one at the top right for a few seconds

export { popup_ms };

/** The notifications showing as popups: those the system says, while they are new. */
export function popup_notices(system: SystemState, clock: number): Notice[] {
  return system.notices.filter((notice) => system.popups.includes(notice.id) && !notice.read && clock - notice.at < popup_ms);
}

export function Popups({ system, bridge, clock }: { system: SystemState; bridge: ShellBridge; clock: number }) {
  const fresh = popup_notices(system, clock);
  if (fresh.length === 0) return null;
  return (
    <ul className="desk_popups" aria-label="New notifications">
      {fresh.slice(0, 3).map((notice) => (
        <li key={notice.id} className="desk_notice desk_floating" role="status">
          <NoticeBody notice={notice} system={system} clock={clock} bridge={bridge} />
          <button type="button" className="desk_row_close" aria-label={`Dismiss ${notice.title}`} onClick={() => bridge.dismiss(notice.id)}>
            <Icon icon={CloseIcon} />
          </button>
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Overview: every window of the workspace at once, search, and the workspaces

export function Overview({ system, bridge, close, thumbnail }: { system: SystemState; bridge: ShellBridge; close: () => void; thumbnail: (window: WindowInfo) => ReactNode }) {
  const [query, set_query] = useState("");
  const results = use_search(bridge, query);
  const windows = current_windows(system);
  const dragging = useRef<string | null>(null);
  const spaces = system.workspaces;
  const empty_id = String(Math.max(0, ...spaces.map((space) => Number(space.id) || 0)) + 1);
  const first = results[0];

  return (
    <section className="desk_overview" aria-label="Overview" role="dialog" onClick={(event) => event.target === event.currentTarget && close()}>
      <SearchField query={query} set_query={set_query} label="Search apps, items and windows" on_enter={() => first && (open_result(bridge, first), close())} />
      {query.trim() ? (
        <div className="desk_floating desk_overview_results">
          <Results results={results} system={system} bridge={bridge} done={close} />
        </div>
      ) : (
        <ul className="desk_thumbs" aria-label="Windows">
          {windows.map((window) => {
            const app = app_named(system, window.app_id);
            return (
              <li key={window.id} draggable onDragStart={() => (dragging.current = window.id)}>
                <button
                  type="button"
                  className={window.focused ? "desk_thumb desk_thumb_focused" : "desk_thumb"}
                  aria-label={`${app?.name ?? window.app_id} · ${window.title}`}
                  onClick={() => {
                    bridge.focus(window.id);
                    close();
                  }}
                  onAuxClick={(event) => event.button === 1 && bridge.close(window.id)}
                >
                  {thumbnail(window)}
                </button>
                <span className="desk_thumb_title">
                  <AppMark app={app} size={14} /> {app?.name ?? window.app_id} · {window.title}
                  <button type="button" className="desk_row_close" aria-label={`Close ${window.title}`} onClick={() => bridge.close(window.id)}>
                    <Icon icon={CloseIcon} />
                  </button>
                </span>
              </li>
            );
          })}
          {windows.length === 0 && <li className="desk_detail">No windows on this workspace</li>}
        </ul>
      )}
      <ul className="desk_spaces" aria-label="Workspaces">
        {[...spaces.filter((space) => space.active || system.windows.some((window) => window.workspace === space.id)), { id: empty_id, name: "+", active: false }].map((space) => (
          <li key={space.id}>
            <button
              type="button"
              className={space.active ? "desk_space desk_space_on" : space.name === "+" ? "desk_space desk_space_new" : "desk_space"}
              aria-label={space.name === "+" ? "New workspace" : `Workspace ${space.name}${space.active ? ", current" : ""}`}
              onClick={() => bridge.switch_workspace(space.id)}
              onDragOver={(event) => event.preventDefault()}
              onDrop={() => {
                if (dragging.current) bridge.move_to_workspace(dragging.current, space.id);
                dragging.current = null;
              }}
            >
              {space.name}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Window switcher

/** The window `step` places back from the most recent, wrapping round; Alt+Tab once is the one used before. */
export function switcher_index(count: number, step: number): number {
  return count === 0 ? 0 : ((step % count) + count) % count;
}

/** The windows the switcher shows, the most recently used first. */
export function recent_windows(system: SystemState): WindowInfo[] {
  const by_id = new Map(system.windows.map((window) => [window.id, window]));
  const listed = system.recent.flatMap((id) => by_id.get(id) ?? []);
  return [...listed, ...system.windows.filter((window) => !system.recent.includes(window.id))];
}

export function Switcher({ system, bridge, step, close }: { system: SystemState; bridge: ShellBridge; step: number; close: () => void }) {
  const windows = recent_windows(system);
  const [offset, set_offset] = useState(0);
  const index = switcher_index(windows.length, step + offset);
  const choose = (window: WindowInfo | undefined) => {
    if (window) bridge.focus(window.id);
    close();
  };
  const chosen = useRef<() => void>(() => undefined);
  chosen.current = () => choose(windows[index]);

  // The switcher's surface has the keyboard: letting go of Alt picks the window shown, Tab and the arrows move, and
  // Escape leaves without changing anything.
  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (event.key === "Tab") {
        event.preventDefault();
        set_offset((was) => was + (event.shiftKey ? -1 : 1));
      } else if (event.key === "ArrowRight") set_offset((was) => was + 1);
      else if (event.key === "ArrowLeft") set_offset((was) => was - 1);
      else if (event.key === "Enter") chosen.current();
    };
    const up = (event: KeyboardEvent) => {
      if (event.key === "Alt") chosen.current();
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, []);

  return (
    <section className="desk_switcher desk_floating" aria-label="Window switcher" role="dialog">
      {windows.length === 0 ? (
        <p className="desk_detail">No open windows</p>
      ) : (
        <ul className="desk_switcher_row" role="listbox" aria-label="Open windows">
          {windows.map((window, position) => {
            const app = app_named(system, window.app_id);
            return (
              <li key={window.id} role="option" aria-selected={position === index}>
                <button type="button" className={position === index ? "desk_switcher_item desk_raised" : "desk_switcher_item"} onClick={() => choose(window)} onPointerEnter={() => set_offset(position - step)}>
                  <AppMark app={app} size={40} />
                  <span className="desk_switcher_title">{window.title}</span>
                  <span className="desk_detail">{app?.name ?? window.app_id}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
