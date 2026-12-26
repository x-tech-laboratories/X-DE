// An app's widget in the sidebar: a slot the app's own window is laid over on X-DE. The sidebar's page only leaves the
// room and tells the system where it is, since the app draws in a window, and a session, of its own.

import { useEffect, useRef, type RefObject } from "react";

import type { ShellBridge, WidgetSlot } from "../bridge.ts";
import type { PlacedWidget } from "../settings.ts";

const slot_attribute = "data-widget-slot";

/** `peeking` is the collapsed sidebar widened under the pointer, which would leave it for the app's window. */
export function AppWidgetSlot({ widget, peeking }: { widget: PlacedWidget; peeking: boolean }) {
  return (
    <div className={`widget_app widget_app_${widget.app?.size ?? "medium"}`} {...{ [slot_attribute]: widget.id }}>
      <span className="desk_detail">{peeking ? "Expand the sidebar to use this widget." : widget.app?.app_name}</span>
    </div>
  );
}

/** The slots in full view in the stack, in the page's pixels. A slot scrolled partly out of view is left out, since the
 *  app's window over it would cover what is beside the stack. */
export function visible_slots(stack: HTMLElement): WidgetSlot[] {
  const view = stack.getBoundingClientRect();
  return [...stack.querySelectorAll<HTMLElement>(`[${slot_attribute}]`)].flatMap((element) => {
    const box = element.getBoundingClientRect();
    if (box.width < 1 || box.height < 1 || box.top < view.top - 1 || box.bottom > view.bottom + 1) return [];
    return [{ id: element.getAttribute(slot_attribute)!, x: Math.round(box.left), y: Math.round(box.top), width: Math.round(box.width), height: Math.round(box.height) }];
  });
}

/** Tells the system where the apps' widgets go, after every change to the stack. None are placed while the sidebar is
 *  not open for good, or while a menu is open, which the apps' windows would cover. */
export function use_widget_slots(stack: RefObject<HTMLElement | null>, bridge: ShellBridge, expanded: boolean): void {
  const told = useRef("[]");
  const report = useRef<() => void>(() => undefined);
  report.current = () => {
    const hidden = !expanded || !stack.current || [...document.querySelectorAll("[popover]")].some((each) => each.matches(":popover-open"));
    const slots = hidden ? [] : visible_slots(stack.current!);
    const text = JSON.stringify(slots);
    if (text === told.current) return;
    told.current = text;
    bridge.place_widgets(slots);
  };

  useEffect(() => {
    report.current();
    const element = stack.current;
    if (!element) return;
    // A widget folding above another moves it without resizing it, but always resizes itself.
    const sizes = new ResizeObserver(() => report.current());
    for (const each of [element, ...element.children]) sizes.observe(each);
    return () => sizes.disconnect();
  });

  useEffect(() => {
    const changed = () => report.current();
    // Neither event bubbles, so both are caught on the way down.
    document.addEventListener("scroll", changed, true);
    document.addEventListener("toggle", changed, true);
    return () => {
      document.removeEventListener("scroll", changed, true);
      document.removeEventListener("toggle", changed, true);
    };
  }, []);
}
