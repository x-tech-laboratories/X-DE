// What an app's worker and X-DE's system process say to each other for the platform driver's parts X-DE answers: the
// app's notifications, its tray items and the count on its icon. Each app has a port of its own, so the app is known from the port.

import type { MenuItemSpec, NotificationSpec, TraySpec } from "wpe-node/runtime";

export type DriverRequest =
  | { notification: "show"; spec: NotificationSpec }
  | { notification: "close"; id: number }
  | { tray: "create" | "update"; spec: TraySpec }
  | { tray: "destroy"; id: number }
  // 0 takes the count off.
  | { badge: "set"; count: number };

export type NotificationEvent = { event: "shown" | "clicked" | "closed" } | { event: "action"; index: number } | { event: "failed"; error: string };
export type TrayEvent = { event: "click" | "right_click" } | { event: "menu_click"; item_id: number };

export type DriverEvent = ({ notification: number } & NotificationEvent) | ({ tray: number } & TrayEvent);

export type { MenuItemSpec, NotificationSpec, TraySpec };
