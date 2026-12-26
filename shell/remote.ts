// The bridge a shell surface uses on X-DE: the system process holds the state and hands every surface a copy after each
// change, through the preload's window.x_de_shell; the surface's calls go back to it by name.

import type { Panel, PowerAction, SearchResult, ShellBridge, StatusChange, SystemState, WidgetSlot } from "./bridge.ts";
import type { ShellSettings } from "./settings.ts";

/** What the shell's preload puts on the page. */
export interface ShellChannel {
  state(): Promise<SystemState>;
  call(name: string, args: unknown[]): Promise<unknown>;
  on_state(listener: (state: SystemState) => void): void;
}

export class RemoteBridge implements ShellBridge {
  #channel: ShellChannel;
  #current: SystemState;
  #listeners = new Set<() => void>();

  private constructor(channel: ShellChannel, first: SystemState) {
    this.#channel = channel;
    this.#current = first;
    channel.on_state((state) => {
      this.#current = state;
      for (const listener of this.#listeners) listener();
    });
  }

  /** Connects once the system has given its first state, so the page never draws an empty one. */
  static async connect(channel: ShellChannel): Promise<RemoteBridge> {
    return new RemoteBridge(channel, await channel.state());
  }

  state(): SystemState {
    return this.#current;
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #call(name: string, ...args: unknown[]): void {
    this.#channel.call(name, args).catch((error: unknown) => console.error(`[x-de shell] ${name} failed:`, error));
  }

  launch(app_id: string) { this.#call("launch", app_id); }
  open_link(link: string) { this.#call("open_link", link); }
  focus(window_id: string) { this.#call("focus", window_id); }
  minimize(window_id: string) { this.#call("minimize", window_id); }
  close(window_id: string) { this.#call("close", window_id); }
  move_to_workspace(window_id: string, workspace_id: string) { this.#call("move_to_workspace", window_id, workspace_id); }
  switch_workspace(workspace_id: string) { this.#call("switch_workspace", workspace_id); }
  show_desktop() { this.#call("show_desktop"); }
  lock() { this.#call("lock"); }
  unlock(password: string): Promise<boolean> { return this.#channel.call("unlock", [password]).then(Boolean); }
  dismiss(notice_id: string) { this.#call("dismiss", notice_id); }
  dismiss_all() { this.#call("dismiss_all"); }
  activate_notice(notice_id: string, action?: number) { this.#call("activate_notice", notice_id, action); }
  tray_click(tray_id: string) { this.#call("tray_click", tray_id); }
  open_tray(tray_id: string) { this.#call("open_tray", tray_id); }
  tray_menu(tray_id: string, item_id: number) { this.#call("tray_menu", tray_id, item_id); }
  mark_read() { this.#call("mark_read"); }
  set_status(change: StatusChange) { this.#call("set_status", change); }
  power(action: PowerAction | "log_out") { this.#call("power", action); }
  // A function cannot cross to the system process, so the change is worked out here and the result sent.
  update_settings(change: (settings: ShellSettings) => ShellSettings) { this.#call("set_settings", change(this.#current.settings)); }
  search(query: string): Promise<SearchResult[]> { return this.#channel.call("search", [query]) as Promise<SearchResult[]>; }
  show_home(app_id: string) { this.#call("show_home", app_id); }
  // On X-DE an app's home screen is its own window, so there is no snapshot to draw.
  home_snapshot(): null { return null; }
  pin(app_id: string | null) { this.#call("pin", app_id); }
  open_panel(panel: Panel) { this.#call("open_panel", panel); }
  back() { this.#call("back"); }
  peek_widgets(on: boolean) { this.#call("peek_widgets", on); }
  place_widgets(slots: WidgetSlot[]) { this.#call("place_widgets", slots); }
  untrust(app_id: string) { this.#call("untrust", app_id); }
  answer_trust(offer: number, trust: boolean) { this.#call("answer_trust", offer, trust); }
  pick_image(): Promise<string | null> { return this.#channel.call("pick_image", []).then((path) => (typeof path === "string" ? path : null)); }
}
