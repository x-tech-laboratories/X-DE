// The widget sidebar: a strip on a screen edge holding tabs, each a stack of widgets that fold away under their
// headers, as Linux Sidebar has. It is apart from the vertical-tabs sidebar, which manages windows, and collapses to a
// strip of its tabs' icons. See docs/shell.md#widgets.

import { useRef, useState } from "react";

import { RenameField } from "@x-tech-laboratories/x-app/web/react/forms";
import { Icon } from "@x-tech-laboratories/x-app/web/react/icons";
import { Section, Tabs } from "@x-tech-laboratories/x-app/web/react/layout";
import { open_context_menu, type MenuItem } from "@x-tech-laboratories/x-app/web/react/menus";
import { Ellipsis, LayoutGrid, PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen } from "lucide-react";

import type { ShellBridge, SystemState } from "../bridge.ts";
import { add_tab, add_widget, move_tab, move_widget, remove_tab, remove_widget, rename_tab, widget_kinds, with_widget, with_widgets, type WidgetSidebarSettings, type WidgetTab } from "../settings.ts";
import { offered_name, placed_info, WidgetBody, widget_info } from "../widgets/widgets.tsx";
import { AppWidgetSlot, use_widget_slots } from "./app_widget.tsx";

/** A tab's icon: its first widget's, or a grid for an empty tab. */
export function tab_icon(tab: WidgetTab) {
  const first = tab.widgets[0];
  return first ? placed_info(first).icon : LayoutGrid;
}

export function WidgetSidebar({ system, bridge }: { system: SystemState; bridge: ShellBridge }) {
  const widgets = system.settings.desktop.widgets;
  const [hovered, set_hovered] = useState(false);
  const [renaming, set_renaming] = useState(false);
  const edit = (change: (was: WidgetSidebarSettings) => WidgetSidebarSettings) => bridge.update_settings((settings) => with_widgets(settings, change));
  const tab = widgets.tabs.find((each) => each.id === widgets.active_tab) ?? widgets.tabs[0];
  const change = (part: Partial<typeof widgets>) => bridge.update_settings((settings) => with_widgets(settings, (was) => ({ ...was, ...part })));
  const open = !widgets.collapsed || (widgets.widen_on_hover && hovered);
  const stack = useRef<HTMLDivElement>(null);
  use_widget_slots(stack, bridge, !widgets.collapsed);
  // On X-DE the sidebar is a surface of its own, which the system widens while the pointer is over the strip.
  const hover = (on: boolean) => {
    set_hovered(on);
    if (widgets.collapsed && widgets.widen_on_hover) bridge.peek_widgets(on);
  };
  const right = widgets.edge === "right";
  const collapse_icon = right ? (widgets.collapsed ? PanelRightOpen : PanelRightClose) : widgets.collapsed ? PanelLeftOpen : PanelLeftClose;

  const tab_menu = (current: WidgetTab): MenuItem[] => [
    ...widget_kinds.map((kind) => ({ label: `Add ${widget_info[kind].name.toLowerCase()}`, run: () => edit((was) => add_widget(was, current.id, kind)) })),
    ...system.app_widgets.map((offered) => ({ label: `Add ${offered_name(offered)}`, run: () => edit((was) => add_widget(was, current.id, offered)) })),
    { label: "New tab", run: () => { edit((was) => add_tab(was, "New tab")); set_renaming(true); }, separator_before: true },
    { label: "Rename tab", run: () => set_renaming(true) },
    { label: "Move tab earlier", run: () => edit((was) => move_tab(was, current.id, -1)), disabled: widgets.tabs[0]?.id === current.id },
    { label: "Move tab later", run: () => edit((was) => move_tab(was, current.id, 1)), disabled: widgets.tabs.at(-1)?.id === current.id },
    { label: "Remove tab", run: () => edit((was) => remove_tab(was, current.id)), danger: true, disabled: widgets.tabs.length <= 1, separator_before: true },
  ];
  const widget_menu = (tab_widgets: WidgetTab["widgets"], id: string): MenuItem[] => [
    { label: "Move up", run: () => edit((was) => move_widget(was, id, -1)), disabled: tab_widgets[0]?.id === id },
    { label: "Move down", run: () => edit((was) => move_widget(was, id, 1)), disabled: tab_widgets.at(-1)?.id === id },
    { label: "Remove", run: () => edit((was) => remove_widget(was, id)), danger: true, separator_before: true },
  ];

  const classes = ["desk_widgets", `desk_widgets_${widgets.edge}`, widgets.collapsed && "desk_widgets_collapsed", widgets.collapsed && open && "desk_widgets_peek"].filter(Boolean).join(" ");
  // Collapsed, the slot keeps the strip's width, so the sidebar widened over it by the pointer moves no window.
  return (
    <div className={widgets.collapsed ? `desk_widgets_slot desk_widgets_slot_${widgets.edge} desk_widgets_slot_collapsed` : `desk_widgets_slot desk_widgets_slot_${widgets.edge}`}>
    <aside
      className={classes}
      style={open ? { width: widgets.width } : undefined}
      aria-label="Widgets"
      onPointerEnter={() => hover(true)}
      onPointerLeave={() => hover(false)}
    >
      {open ? (
        <>
          {tab && (
            <div className="desk_widgets_head">
              {renaming ? (
                <RenameField
                  label="Tab name"
                  value={tab.name}
                  on_done={(name) => {
                    set_renaming(false);
                    if (name?.trim()) edit((was) => rename_tab(was, tab.id, name.trim()));
                  }}
                />
              ) : widgets.tabs.length > 1 ? (
                <Tabs label="Widget tabs" items={widgets.tabs.map((each) => ({ id: each.id, label: each.name }))} active={tab.id} on_select={(id) => change({ active_tab: id })} />
              ) : (
                <span className="desk_label">{tab.name}</span>
              )}
              <button type="button" className="desk_widgets_menu" aria-label={`${tab.name} tab menu`} onClick={(event) => open_context_menu(event, tab_menu(tab))}>
                <Icon icon={Ellipsis} />
              </button>
            </div>
          )}
          <div className="desk_widgets_stack" ref={stack}>
            {tab?.widgets.map((widget) => {
              const info = placed_info(widget);
              return (
                <Section
                  key={widget.id}
                  level={3}
                  title={info.name}
                  tools={
                    <button type="button" className="desk_widgets_menu" aria-label={`${info.name} menu`} onClick={(event) => open_context_menu(event, widget_menu(tab.widgets, widget.id))}>
                      <Icon icon={Ellipsis} />
                    </button>
                  }
                  class_name={info.fill && !widget.folded ? "desk_widget desk_widget_fill" : "desk_widget"}
                  fold={{ open: !widget.folded, on_toggle: () => bridge.update_settings((settings) => with_widget(settings, widget.id, (was) => ({ ...was, folded: !was.folded }))) }}
                >
                  {!widget.folded && widget.kind === "app" && <AppWidgetSlot widget={widget} peeking={widgets.collapsed} />}
                  {!widget.folded && widget.kind !== "app" && <WidgetBody widget={widget} save={(data) => bridge.update_settings((settings) => with_widget(settings, widget.id, (was) => ({ ...was, data })))} />}
                </Section>
              );
            })}
            {tab && tab.widgets.length === 0 && <p className="desk_detail">No widgets on this tab; add one from the tab's menu.</p>}
          </div>
        </>
      ) : (
        <ul className="desk_widgets_icons" aria-label="Widget tabs">
          {widgets.tabs.map((each) => (
            <li key={each.id}>
              <button type="button" aria-label={each.name} title={each.name} className={each.id === tab?.id ? "desk_raised" : undefined} onClick={() => change({ active_tab: each.id, collapsed: false })}>
                <Icon icon={tab_icon(each)} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="desk_side_foot">
        <button type="button" aria-label={widgets.collapsed ? "Expand the widgets" : "Collapse the widgets"} onClick={() => change({ collapsed: !widgets.collapsed })}>
          <Icon icon={collapse_icon} />
        </button>
      </div>
    </aside>
    </div>
  );
}
