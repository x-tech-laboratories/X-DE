// The widget sidebar: a strip on a screen edge holding tabs, each a stack of widgets that fold away under their
// headers, as Linux Sidebar has. It is apart from the vertical-tabs sidebar, which manages windows, and collapses to a
// strip of its tabs' icons. See docs/shell.md#widgets.

import { useState } from "react";

import { Icon } from "@x-tech-laboratories/x-app/web/react/icons";
import { Section, Tabs } from "@x-tech-laboratories/x-app/web/react/layout";
import { LayoutGrid, PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen } from "lucide-react";

import type { ShellBridge, SystemState } from "../bridge.ts";
import { with_widget, with_widgets, type WidgetTab } from "../settings.ts";
import { WidgetBody, widget_info } from "../widgets/widgets.tsx";

/** A tab's icon: its first widget's, or a grid for an empty tab. */
export function tab_icon(tab: WidgetTab) {
  const first = tab.widgets[0];
  return first ? widget_info[first.kind].icon : LayoutGrid;
}

export function WidgetSidebar({ system, bridge }: { system: SystemState; bridge: ShellBridge }) {
  const widgets = system.settings.desktop.widgets;
  const [hovered, set_hovered] = useState(false);
  const tab = widgets.tabs.find((each) => each.id === widgets.active_tab) ?? widgets.tabs[0];
  const change = (part: Partial<typeof widgets>) => bridge.update_settings((settings) => with_widgets(settings, (was) => ({ ...was, ...part })));
  const open = !widgets.collapsed || (widgets.widen_on_hover && hovered);
  const right = widgets.edge === "right";
  const collapse_icon = right ? (widgets.collapsed ? PanelRightOpen : PanelRightClose) : widgets.collapsed ? PanelLeftOpen : PanelLeftClose;

  const classes = ["desk_widgets", `desk_widgets_${widgets.edge}`, widgets.collapsed && "desk_widgets_collapsed", widgets.collapsed && open && "desk_widgets_peek"].filter(Boolean).join(" ");
  // Collapsed, the slot keeps the strip's width, so the sidebar widened over it by the pointer moves no window.
  return (
    <div className={widgets.collapsed ? `desk_widgets_slot desk_widgets_slot_${widgets.edge} desk_widgets_slot_collapsed` : `desk_widgets_slot desk_widgets_slot_${widgets.edge}`}>
    <aside
      className={classes}
      style={open ? { width: widgets.width } : undefined}
      aria-label="Widgets"
      onPointerEnter={() => set_hovered(true)}
      onPointerLeave={() => set_hovered(false)}
    >
      {open ? (
        <>
          {widgets.tabs.length > 1 && tab && <Tabs label="Widget tabs" items={widgets.tabs.map((each) => ({ id: each.id, label: each.name }))} active={tab.id} on_select={(id) => change({ active_tab: id })} />}
          <div className="desk_widgets_stack">
            {tab?.widgets.map((widget) => {
              const info = widget_info[widget.kind];
              return (
                <Section
                  key={widget.id}
                  level={3}
                  title={info.name}
                  class_name={info.fill && !widget.folded ? "desk_widget desk_widget_fill" : "desk_widget"}
                  fold={{ open: !widget.folded, on_toggle: () => bridge.update_settings((settings) => with_widget(settings, widget.id, (was) => ({ ...was, folded: !was.folded }))) }}
                >
                  {!widget.folded && <WidgetBody widget={widget} save={(data) => bridge.update_settings((settings) => with_widget(settings, widget.id, (was) => ({ ...was, data })))} />}
                </Section>
              );
            })}
            {tab && tab.widgets.length === 0 && <p className="desk_detail">No widgets on this tab</p>}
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
