// X-DE's Settings app: every shell setting, the apps the user trusts, and the widget sidebar's tabs, on X-App's
// SettingsPage. It is the shell's own page in an ordinary window, drawing the same state as the shell's parts, and each
// change goes through the bridge, which keeps it. See docs/shell.md#settings.

import { useEffect, useState } from "react";

import { ColorPicker, CommitInput, NumberField, PathInput, Segmented, Select, Switch } from "@x-tech-laboratories/x-app/web/react/controls";
import { RowActions, SettingRow, SettingsPage, type SettingsCategory } from "@x-tech-laboratories/x-app/web/react/layout";

import type { AppInfo, ShellBridge, SystemState } from "../bridge.ts";
import {
  add_tab,
  add_widget,
  type AppWidget,
  corner_actions,
  corners,
  move_tab,
  moved,
  remove_tab,
  remove_widget,
  rename_tab,
  widget_kinds,
  with_widgets,
  type Corner,
  type CornerAction,
  type ShellSettings,
  type SlidePlace,
  type Wallpaper,
  type WidgetSidebarSettings,
} from "../settings.ts";
import { use_system } from "../use_system.ts";
import { offered_name, placed_info, widget_info } from "../widgets/widgets.tsx";
import "./settings.css";

export const corner_names: Record<Corner, string> = { top_left: "Top left", top_right: "Top right", bottom_left: "Bottom left", bottom_right: "Bottom right" };
export const action_names: Record<CornerAction, string> = { overview: "Overview", launcher: "Launcher", sheet: "Notifications and quick settings", show_desktop: "Show the desktop", lock: "Lock the screen", none: "Nothing" };
const place_names: Record<SlidePlace, string> = { slideshow: "In the slideshow", swipe_only: "Only when swiped to", other: "In Other apps" };
const unpin_choices: [string, string][] = [["never", "Never"], ["60", "After 1 minute"], ["300", "After 5 minutes"], ["900", "After 15 minutes"]];

type Change = (settings: ShellSettings) => ShellSettings;

export function SettingsApp({ bridge }: { bridge: ShellBridge }) {
  const system = use_system(bridge);
  const set = (change: Change) => bridge.update_settings(change);
  // The window's title, as the top bar and the window list show it.
  useEffect(() => {
    document.title = "Settings";
  }, []);
  const categories: SettingsCategory[] = [
    {
      heading: "Appearance",
      sections: [{ id: "appearance", heading: "Theme and wallpaper", content: <AppearanceSettings settings={system.settings} set={set} bridge={bridge} /> }],
    },
    {
      heading: "Desktop",
      sections: [
        { id: "layout", heading: "Layout", content: <LayoutSettings settings={system.settings} set={set} /> },
        { id: "pinned", heading: "Pinned apps", hint: "In the dock, or at the head of the sidebar, in this order.", content: <PinnedApps system={system} set={set} /> },
        { id: "corners", heading: "Hot corners", hint: "What pushing the pointer into a corner of the screen does.", content: <HotCorners settings={system.settings} set={set} /> },
        { id: "widgets", heading: "Widget sidebar", content: <WidgetSettings offered={system.app_widgets} widgets={system.settings.desktop.widgets} set={(change) => set((settings) => with_widgets(settings, change))} /> },
      ],
    },
    {
      heading: "Phone and Glass",
      sections: [
        { id: "phone", heading: "Phone", content: <PhoneSettings settings={system.settings} set={set} /> },
        { id: "glass", heading: "Glass", content: <GlassSettings system={system} set={set} /> },
      ],
    },
    {
      heading: "Apps",
      sections: [
        {
          id: "trusted",
          heading: "Trusted apps",
          hint: "These run inside X-DE, starting faster and sharing its memory, and can reach all that X-DE can. The apps X-DE was started with are trusted too.",
          content: <TrustedApps system={system} bridge={bridge} />,
        },
      ],
    },
  ];
  return (
    <main className="x_de_settings">
      <h1>Settings</h1>
      <SettingsPage categories={categories} />
    </main>
  );
}

export const wallpaper_swatches = ["#cbd5e1", "#94a3b8", "#1e3a5f", "#0f172a", "#14532d", "#7c2d12", "#4c1d95"];
const fit_names: [Wallpaper["fit"], string][] = [["cover", "Fill the screen"], ["contain", "Fit inside"], ["center", "Centred, unscaled"]];

function AppearanceSettings({ settings, set, bridge }: { settings: ShellSettings; set: (change: Change) => void; bridge: ShellBridge }) {
  const { appearance } = settings;
  const change = (part: Partial<ShellSettings["appearance"]>) => set((s) => ({ ...s, appearance: { ...s.appearance, ...part } }));
  const wallpaper = (part: Partial<Wallpaper>) => change({ wallpaper: { ...appearance.wallpaper, ...part } });
  return (
    <>
      <SettingRow label="Dark theme" as_label>
        <Switch label="Dark theme" checked={appearance.dark} on_change={(on) => change({ dark: on })} />
      </SettingRow>
      <SettingRow label="Do not disturb" hint="Notifications go to the list without popping up." as_label>
        <Switch label="Do not disturb" checked={appearance.do_not_disturb} on_change={(on) => change({ do_not_disturb: on })} />
      </SettingRow>
      <SettingRow label="Wallpaper colour" hint="Shown around a picture that does not fill the screen, or alone.">
        <ColorPicker label="Wallpaper colour" value={appearance.wallpaper.color} swatches={wallpaper_swatches} allow_none={false} on_change={(color) => color && wallpaper({ color })} />
      </SettingRow>
      <SettingRow label="Wallpaper picture">
        <PathInput label="Wallpaper picture" value={appearance.wallpaper.image} placeholder="No picture" pick={() => bridge.pick_image()} on_change={(image) => wallpaper({ image: image.trim() })} />
      </SettingRow>
      {appearance.wallpaper.image && (
        <SettingRow label="Picture fit">
          <Select bare label="Picture fit" value={appearance.wallpaper.fit} options={fit_names} on_change={(fit) => wallpaper({ fit })} />
        </SettingRow>
      )}
    </>
  );
}

function LayoutSettings({ settings, set }: { settings: ShellSettings; set: (change: Change) => void }) {
  const { layout, dock, sidebar } = settings.desktop;
  const desktop = (change: Partial<ShellSettings["desktop"]>) => set((s) => ({ ...s, desktop: { ...s.desktop, ...change } }));
  return (
    <>
      <SettingRow label="Layout" hint="A dock of pinned and open apps, or a sidebar of them with each window as a tab.">
        <Segmented label="Layout" value={layout} choices={[{ value: "dock", label: "Top bar and dock" }, { value: "sidebar", label: "Top bar and sidebar" }]} on_change={(value) => desktop({ layout: value })} />
      </SettingRow>
      {layout === "dock" ? (
        <>
          <SettingRow label="Dock's edge">
            <Select bare label="Dock's edge" value={dock.edge} options={[["bottom", "Bottom"], ["left", "Left"], ["right", "Right"]]} on_change={(edge) => desktop({ dock: { ...dock, edge } })} />
          </SettingRow>
          <SettingRow label="Icon size">
            <NumberField bare label="Icon size" value={dock.icon_size} min={24} max={64} step={4} unit="px" on_change={(size) => size !== null && desktop({ dock: { ...dock, icon_size: size } })} />
          </SettingRow>
          <SettingRow label="Hide the dock" hint="It shows again when the pointer reaches its edge." as_label>
            <Switch label="Hide the dock" checked={dock.autohide} on_change={(on) => desktop({ dock: { ...dock, autohide: on } })} />
          </SettingRow>
        </>
      ) : (
        <>
          <SettingRow label="Sidebar's edge">
            <Select bare label="Sidebar's edge" value={sidebar.edge} options={[["left", "Left"], ["right", "Right"]]} on_change={(edge) => desktop({ sidebar: { ...sidebar, edge } })} />
          </SettingRow>
          <SettingRow label="Width">
            <NumberField bare label="Sidebar's width" value={sidebar.width} min={160} max={480} step={20} unit="px" on_change={(width) => width !== null && desktop({ sidebar: { ...sidebar, width } })} />
          </SettingRow>
          <SettingRow label="Group an app's windows" as_label>
            <Switch label="Group an app's windows" checked={sidebar.group_windows} on_change={(on) => desktop({ sidebar: { ...sidebar, group_windows: on } })} />
          </SettingRow>
          <SettingRow label="Start collapsed" hint="As a strip of icons." as_label>
            <Switch label="Start the sidebar collapsed" checked={sidebar.collapsed} on_change={(on) => desktop({ sidebar: { ...sidebar, collapsed: on } })} />
          </SettingRow>
        </>
      )}
    </>
  );
}

const app_name = (apps: AppInfo[], id: string) => apps.find((app) => app.id === id)?.name ?? id;

function PinnedApps({ system, set }: { system: SystemState; set: (change: Change) => void }) {
  const pinned = system.settings.desktop.pinned;
  const pin = (next: string[]) => set((s) => ({ ...s, desktop: { ...s.desktop, pinned: next } }));
  const unpinned = system.apps.filter((app) => !pinned.includes(app.id));
  return (
    <>
      <ul className="x_de_settings_list">
        {pinned.map((id, index) => (
          <li key={id}>
            <span>{app_name(system.apps, id)}</span>
            <RowActions index={index} count={pinned.length} on_move={(from, to) => pin(moved(pinned, from, to))} on_remove={() => pin(pinned.filter((other) => other !== id))} remove_label={`Unpin ${app_name(system.apps, id)}`} />
          </li>
        ))}
      </ul>
      {pinned.length === 0 && <p className="muted">No apps are pinned.</p>}
      {unpinned.length > 0 && (
        <SettingRow label="Pin an app">
          <Select bare label="Pin an app" value="" options={[["", "Choose…"], ...unpinned.map((app): [string, string] => [app.id, app.name])]} on_change={(id) => id && pin([...pinned, id])} />
        </SettingRow>
      )}
    </>
  );
}

function HotCorners({ settings, set }: { settings: ShellSettings; set: (change: Change) => void }) {
  const desktop = (change: Partial<ShellSettings["desktop"]>) => set((s) => ({ ...s, desktop: { ...s.desktop, ...change } }));
  return (
    <>
      {corners.map((corner) => (
        <SettingRow key={corner} label={corner_names[corner]}>
          <Select
            bare
            label={`${corner_names[corner]} corner`}
            value={settings.desktop.hot_corners[corner]}
            options={corner_actions.map((action): [CornerAction, string] => [action, action_names[action]])}
            on_change={(action) => desktop({ hot_corners: { ...settings.desktop.hot_corners, [corner]: action } })}
          />
        </SettingRow>
      ))}
      <SettingRow label="Wait before acting" hint="So the pointer passing through a corner starts nothing.">
        <NumberField bare label="Wait before acting" value={settings.desktop.corner_delay_ms} min={0} max={1000} step={50} unit="ms" on_change={(delay) => delay !== null && desktop({ corner_delay_ms: delay })} />
      </SettingRow>
    </>
  );
}

function WidgetSettings({ offered, widgets, set }: { offered: AppWidget[]; widgets: WidgetSidebarSettings; set: (change: (widgets: WidgetSidebarSettings) => WidgetSidebarSettings) => void }) {
  const [new_tab, set_new_tab] = useState("");
  // The shell's own widgets, then the apps'.
  const addable = [...widget_kinds.map((kind) => ({ id: kind as string, name: widget_info[kind].name, what: kind })), ...offered.map((widget) => ({ id: `${widget.app_id}/${widget.widget}`, name: offered_name(widget), what: widget }))];
  const change = (part: Partial<WidgetSidebarSettings>) => set((w) => ({ ...w, ...part }));
  return (
    <>
      <SettingRow label="Show the widget sidebar" hint="Super+S shows or hides it." as_label>
        <Switch label="Show the widget sidebar" checked={widgets.shown} on_change={(on) => change({ shown: on })} />
      </SettingRow>
      <SettingRow label="Edge">
        <Select bare label="Widget sidebar's edge" value={widgets.edge} options={[["left", "Left"], ["right", "Right"]]} on_change={(edge) => change({ edge })} />
      </SettingRow>
      <SettingRow label="Width">
        <NumberField bare label="Widget sidebar's width" value={widgets.width} min={200} max={560} step={20} unit="px" on_change={(width) => width !== null && change({ width })} />
      </SettingRow>
      <SettingRow label="Start collapsed" hint="As a strip of its tabs' icons." as_label>
        <Switch label="Start the widget sidebar collapsed" checked={widgets.collapsed} on_change={(on) => change({ collapsed: on })} />
      </SettingRow>
      <SettingRow label="Widen when pointed at" hint="While collapsed, over the windows, without moving them." as_label>
        <Switch label="Widen when pointed at" checked={widgets.widen_on_hover} on_change={(on) => change({ widen_on_hover: on })} />
      </SettingRow>
      <h4 className="x_de_settings_subheading">Tabs</h4>
      {widgets.tabs.map((tab, index) => (
        <div key={tab.id} className="x_de_settings_tab">
          <div className="x_de_settings_tab_head">
            <CommitInput aria-label={`Name of tab ${tab.name}`} value={tab.name} on_commit={(event) => event.currentTarget.value.trim() && set((w) => rename_tab(w, tab.id, event.currentTarget.value.trim()))} />
            <RowActions
              index={index}
              count={widgets.tabs.length}
              on_move={(from, to) => set((w) => move_tab(w, tab.id, to < from ? -1 : 1))}
              {...(widgets.tabs.length > 1 ? { on_remove: () => set((w) => remove_tab(w, tab.id)) } : {})}
              remove_label={`Remove tab ${tab.name}`}
            />
          </div>
          <ul className="x_de_settings_list">
            {tab.widgets.map((widget, place) => (
              <li key={widget.id}>
                <span>{placed_info(widget).name}</span>
                <RowActions
                  index={place}
                  count={tab.widgets.length}
                  on_move={(from, to) => set((w) => ({ ...w, tabs: w.tabs.map((other) => (other.id === tab.id ? { ...other, widgets: moved(other.widgets, from, to) } : other)) }))}
                  on_remove={() => set((w) => remove_widget(w, widget.id))}
                  remove_label={`Remove ${placed_info(widget).name} from ${tab.name}`}
                />
              </li>
            ))}
          </ul>
          <Select bare label={`Add a widget to ${tab.name}`} value="" options={[["", "Add a widget…"], ...addable.map((each): [string, string] => [each.id, each.name])]} on_change={(id) => {
            const chosen = addable.find((each) => each.id === id);
            if (chosen) set((w) => add_widget(w, tab.id, chosen.what));
          }} />
        </div>
      ))}
      <form
        className="x_de_settings_add"
        onSubmit={(event) => {
          event.preventDefault();
          if (!new_tab.trim()) return;
          set((w) => add_tab(w, new_tab.trim()));
          set_new_tab("");
        }}
      >
        <input type="text" aria-label="New tab's name" placeholder="New tab's name" value={new_tab} onChange={(event) => set_new_tab(event.currentTarget.value)} />
        <button type="submit" disabled={!new_tab.trim()}>Add tab</button>
      </form>
    </>
  );
}

function PhoneSettings({ settings, set }: { settings: ShellSettings; set: (change: Change) => void }) {
  return (
    <SettingRow label="Navigation" hint="A handle to swipe at the bottom of the screen, or Back, Home and apps buttons.">
      <Segmented
        label="Navigation"
        value={settings.phone.navigation}
        choices={[{ value: "gestures", label: "Gestures" }, { value: "buttons", label: "Buttons" }]}
        on_change={(navigation) => set((s) => ({ ...s, phone: { navigation } }))}
      />
    </SettingRow>
  );
}

function GlassSettings({ system, set }: { system: SystemState; set: (change: Change) => void }) {
  const glass = system.settings.glass;
  const change = (part: Partial<ShellSettings["glass"]>) => set((s) => ({ ...s, glass: { ...s.glass, ...part } }));
  // The slides in order: the ordered apps first, then the rest as installed.
  const order = [...glass.order.filter((id) => system.apps.some((app) => app.id === id)), ...system.apps.map((app) => app.id).filter((id) => !glass.order.includes(id))];
  return (
    <>
      <SettingRow label="Each slide shows for">
        <NumberField bare label="Each slide shows for" value={glass.slide_seconds} min={3} max={60} unit="s" on_change={(seconds) => seconds !== null && change({ slide_seconds: seconds })} />
      </SettingRow>
      <SettingRow label="Move on by itself" as_label>
        <Switch label="Move on by itself" checked={glass.auto_advance} on_change={(on) => change({ auto_advance: on })} />
      </SettingRow>
      <SettingRow label="Reverse swipes" as_label>
        <Switch label="Reverse swipes" checked={glass.reverse_swipes} on_change={(on) => change({ reverse_swipes: on })} />
      </SettingRow>
      <SettingRow label="Unpin an app left alone" hint="A pinned app otherwise stays until you swipe down on its home screen.">
        <Select bare label="Unpin an app left alone" value={glass.unpin_after_seconds === null ? "never" : String(glass.unpin_after_seconds)} options={unpin_choices} on_change={(value) => change({ unpin_after_seconds: value === "never" ? null : Number(value) })} />
      </SettingRow>
      <h4 className="x_de_settings_subheading">Apps</h4>
      <ul className="x_de_settings_list">
        {order.map((id, index) => (
          <li key={id}>
            <span>{app_name(system.apps, id)}</span>
            <Select
              bare
              label={`Where ${app_name(system.apps, id)} is`}
              value={glass.places[id] ?? "slideshow"}
              options={Object.entries(place_names) as [SlidePlace, string][]}
              on_change={(place) => change({ places: { ...glass.places, [id]: place } })}
            />
            <RowActions index={index} count={order.length} on_move={(from, to) => change({ order: moved(order, from, to) })} remove_label="" />
          </li>
        ))}
      </ul>
    </>
  );
}

function TrustedApps({ system, bridge }: { system: SystemState; bridge: ShellBridge }) {
  const waiting = system.trust_offers.length > 0 && (
    <ul className="x_de_settings_list" aria-label="Waiting to be trusted">
      {system.trust_offers.map((offer) => (
        <li key={offer.id}>
          <span className="x_de_settings_app">
            <span>{offer.name}</span>
            <span className="muted small">Ran on its own from {offer.target}</span>
          </span>
          <span className="x_de_settings_buttons">
            <button type="button" className="primary" onClick={() => bridge.answer_trust(offer.id, true)}>Trust</button>
            <button type="button" onClick={() => bridge.answer_trust(offer.id, false)}>Reject</button>
          </span>
        </li>
      ))}
    </ul>
  );
  if (system.trusted.length === 0) {
    return (
      <>
        {waiting}
        <p className="muted">None yet. X-DE asks whether to trust an app the first time a launcher runs it on its own, and x-de trust adds one from a terminal.</p>
      </>
    );
  }
  return (
    <>
    {waiting}
    <ul className="x_de_settings_list">
      {system.trusted.map((app) => (
        <li key={app.id}>
          <span className="x_de_settings_app">
            <span>{app.name}</span>
            <span className="muted small">
              {app.target}
              {!app.installed && " (not installed there now)"}
            </span>
          </span>
          <button type="button" onClick={() => bridge.untrust(app.id)}>Stop trusting</button>
        </li>
      ))}
    </ul>
    </>
  );
}
