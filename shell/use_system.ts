// The system's state in a React page, redrawn on every change.

import { useSyncExternalStore } from "react";
import type { ShellBridge, SystemState } from "./bridge.ts";

export function use_system(bridge: ShellBridge): SystemState {
  return useSyncExternalStore(
    (listener) => bridge.subscribe(listener),
    () => bridge.state(),
  );
}
