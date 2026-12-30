// Glass's shell: the slideshow of apps' home screens, one at a time, driven by the touchpad. On X-DE each app's slide
// is its own window on its home screen and this page is the see-through layer over it that takes the touchpad and draws
// the dots; in the preview, and on Glass with no compositor, it draws the slides too, and an opened app takes its place.

import { useEffect, useMemo, useRef, useState } from "react";

import type { AppInfo, Notice, ShellBridge, Status, SystemState } from "../bridge.ts";
import { ago, clock_time, file_address, long_date } from "../format.ts";
import { use_system } from "../use_system.ts";
import {
  build_slides,
  clamp,
  gesture,
  oriented,
  other_apps,
  start,
  tick,
  type Gesture,
  type Slide,
  type SlideshowState,
} from "./slideshow.ts";
import { classify_drag, key_gesture, stroke_gap_ms, Strokes } from "./touchpad.ts";
import "./glass.css";

/** How long a new notification's strip stays at the foot of the screen. */
const strip_ms = 5000;

/** `log`, when given, hears the touchpad's movement and the swipes read from it, for checking on a Glass. */
export function GlassShell({ bridge, now = Date.now, log }: { bridge: ShellBridge; now?: () => number; log?: (line: string) => void }) {
  const system = use_system(bridge);
  const slides = useMemo(() => build_slides(system.apps, system.settings), [system.apps, system.settings]);
  const others = useMemo(() => other_apps(system.apps, system.settings), [system.apps, system.settings]);
  const [show, set_show_state] = useState<SlideshowState>(() => start(now()));
  // The latest state, read by moves that arrive before the page redraws, such as two keys at once.
  const latest = useRef(show);
  const set_show = (next: SlideshowState | ((state: SlideshowState) => SlideshowState)) => {
    latest.current = typeof next === "function" ? next(latest.current) : next;
    set_show_state(latest.current);
  };
  const [clock, set_clock] = useState(now());
  const shown = clamp(show, slides);

  // The time passing: moves the slideshow on, and unpins an app left alone when the setting asks for it. While an app has
  // the display this page is hidden and hears no touch, so no time passes for it.
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.hidden) return;
      const at = now();
      set_clock(at);
      const state = latest.current;
      const next = tick(clamp(state, slides), slides, system.settings, at);
      if (state.pinned !== null && next.pinned === null) bridge.pin(null);
      if (next !== state) set_show(next);
    }, 250);
    return () => clearInterval(timer);
  }, [bridge, slides, system.settings, now]);

  // The app showing is brought forward, so its window is the slide on X-DE.
  const slide = slides[shown.index];
  useEffect(() => {
    if (slide?.kind === "app") bridge.show_home(slide.app_id);
  }, [bridge, slide]);

  // An app that gave the display back on its own, as when it closed, is a slide again, and the slideshow carries on from it.
  const pinned_before = useRef(system.pinned);
  useEffect(() => {
    const before = pinned_before.current;
    pinned_before.current = system.pinned;
    if (before === null || system.pinned !== null || latest.current.pinned !== before) return;
    const at = now();
    set_show((state) => ({ ...state, pinned: null, shown_at: at, touched_at: at }));
  }, [system.pinned, now]);

  const move = (raw: Gesture) => {
    const result = gesture(clamp(latest.current, slides), slides, others, oriented(raw, system.settings.glass.reverse_swipes), now());
    set_show(result.state);
    if (result.open) {
      bridge.launch(result.open);
      bridge.pin(result.open);
    }
    if (result.unpinned) bridge.pin(null);
  };

  const keys = useRef(move);
  keys.current = move;
  useEffect(() => {
    const on_key = (event: KeyboardEvent) => {
      const found = key_gesture(event.key);
      if (!found) return;
      event.preventDefault();
      keys.current(found);
    };
    window.addEventListener("keydown", on_key);
    return () => window.removeEventListener("keydown", on_key);
  }, []);

  const drag = useRef<{ x: number; y: number } | null>(null);
  // On Glass the touchpad has no button: a swipe is pointer movement with none pressed, or two fingers scrolling.
  const strokes = useRef(new Strokes());
  const stroke_end = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Glass's touchpad reports a finger moving towards the front as moving right, the opposite of a drag on a screen.
  const stroke = (source: string, dx: number, dy: number) => {
    log?.(`${source} ${dx} ${dy}`);
    const ended = strokes.current.add(-dx, -dy, performance.now());
    if (ended) move(ended);
    clearTimeout(stroke_end.current);
    stroke_end.current = setTimeout(() => {
      const found = strokes.current.finish();
      log?.(`stroke ${found ?? "none"}`);
      if (found) keys.current(found);
    }, stroke_gap_ms);
  };
  useEffect(() => () => clearTimeout(stroke_end.current), []);
  const strip = system.notices.find((notice) => !notice.read && clock - notice.at < strip_ms);

  return (
    <div
      className="glass"
      role="application"
      aria-label="Glass"
      aria-roledescription="slideshow"
      onPointerDown={(event) => (drag.current = { x: event.clientX, y: event.clientY })}
      onPointerUp={(event) => {
        if (!drag.current) return;
        const found = classify_drag(event.clientX - drag.current.x, event.clientY - drag.current.y);
        drag.current = null;
        if (found) move(found);
      }}
      onPointerMove={(event) => {
        if (event.buttons !== 0 || event.pointerType !== "mouse") return;
        // The pointer stops at the display's edge, and with it the movement, so the next swipe the same way would read
        // as nothing. Locked, the pointer stays put and the movement keeps coming.
        if (!document.pointerLockElement) lock_pointer(event.currentTarget, log);
        stroke("pointer", event.movementX, event.movementY);
      }}
      onWheel={(event) => stroke("wheel", event.deltaX, event.deltaY)}
    >
      {shown.pinned !== null ? (
        <PinnedApp app={system.apps.find((app) => app.id === shown.pinned)} bridge={bridge} system={system} clock={clock} />
      ) : (
        <SlideView slide={slide} system={system} bridge={bridge} others={others} show={shown} clock={clock} />
      )}
      {shown.pinned === null && <Dots slides={slides} index={shown.index} />}
      {strip && <Strip notice={strip} app={system.apps.find((app) => app.id === strip.app_id)} />}
    </div>
  );
}

function lock_pointer(element: HTMLElement, log?: (line: string) => void) {
  try {
    const asked = element.requestPointerLock?.() as Promise<void> | undefined;
    asked?.catch((error: unknown) => log?.(`pointer lock refused: ${String(error)}`));
  } catch (error) {
    log?.(`pointer lock refused: ${String(error)}`);
  }
}

function SlideView(props: { slide: Slide | undefined; system: SystemState; bridge: ShellBridge; others: AppInfo[]; show: SlideshowState; clock: number }) {
  const { slide, system, bridge, others, show, clock } = props;
  if (!slide) return null;
  if (slide.kind === "other") return <OtherApps apps={others} open={show.other.open} picked={show.other.index} />;
  const app = system.apps.find((candidate) => candidate.id === slide.app_id);
  return <Home app={app} system={system} bridge={bridge} clock={clock} />;
}

function PinnedApp({ app, bridge, system, clock }: { app: AppInfo | undefined; bridge: ShellBridge; system: SystemState; clock: number }) {
  return (
    <div className="glass_pinned">
      <Home app={app} system={system} bridge={bridge} clock={clock} />
      <span className="glass_pin">pinned</span>
    </div>
  );
}

/** An app's home screen: the shell's own for its system apps, the app's snapshot otherwise, and its icon and name when
 *  it has neither. */
function Home({ app, system, bridge, clock }: { app: AppInfo | undefined; system: SystemState; bridge: ShellBridge; clock: number }) {
  if (!app) return null;
  if (app.id === "clock") return <ClockHome status={system.status} notices={system.notices} clock={clock} />;
  if (app.id === "notifications") return <NotificationsHome notices={system.notices} apps={system.apps} clock={clock} />;
  if (app.id === "settings") return <SettingsHome status={system.status} />;
  const snapshot = bridge.home_snapshot(app.id);
  if (!snapshot) {
    return (
      <section className="glass_card glass_bare" aria-label={app.name}>
        <AppMark app={app} />
        <h2>{app.name}</h2>
      </section>
    );
  }
  return (
    <section className="glass_card" aria-label={`${app.name} home screen`}>
      <p className="glass_label">
        {app.name} · {snapshot.heading}
      </p>
      <ul className="glass_lines">
        {snapshot.lines.map((line) => (
          <li key={line.text}>
            {line.text}
            {line.detail && <span className="glass_detail"> {line.detail}</span>}
          </li>
        ))}
      </ul>
      {snapshot.footer && <p className="glass_footer">{snapshot.footer}</p>}
    </section>
  );
}

export function ClockHome({ status, notices, clock }: { status: Status; notices: Notice[]; clock: number }) {
  const at = new Date(clock);
  const fresh = notices.filter((notice) => !notice.read).length;
  const facts = [
    fresh > 0 ? `${fresh} new` : null,
    status.battery !== null ? `${status.battery}%` : null,
    status.network.kind === "none" ? "Offline" : status.network.kind === "wifi" ? "Wi-Fi" : status.network.name,
  ].filter((fact) => fact !== null);
  return (
    <section className="glass_card glass_clock" aria-label="Clock">
      <p className="glass_time">{clock_time(at)}</p>
      <p className="glass_date">{long_date(at)}</p>
      <p className="glass_facts">{facts.join("  ·  ")}</p>
    </section>
  );
}

function NotificationsHome({ notices, apps, clock }: { notices: Notice[]; apps: AppInfo[]; clock: number }) {
  const name = (id: string) => apps.find((app) => app.id === id)?.name ?? id;
  return (
    <section className="glass_card" aria-label="Notifications">
      <p className="glass_label">Notifications</p>
      {notices.length === 0 ? (
        <p className="glass_lines">None</p>
      ) : (
        <ul className="glass_lines glass_small">
          {notices.slice(0, 3).map((notice) => (
            <li key={notice.id}>
              {notice.title}
              <span className="glass_detail">
                {" "}
                {name(notice.app_id)}, {ago(notice.at, clock)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function SettingsHome({ status }: { status: Status }) {
  return (
    <section className="glass_card" aria-label="Quick settings">
      <p className="glass_label">Settings</p>
      <ul className="glass_lines glass_small">
        <li>
          Network <span className="glass_detail">{status.network.kind === "none" ? "off" : status.network.name}</span>
        </li>
        {status.battery !== null && (
          <li>
            Battery <span className="glass_detail">{status.battery}%</span>
          </li>
        )}
        {status.brightness !== null && (
          <li>
            Brightness <span className="glass_detail">{status.brightness}%</span>
          </li>
        )}
        {status.volume !== null && (
          <li>
            Volume <span className="glass_detail">{status.muted ? "muted" : `${status.volume}%`}</span>
          </li>
        )}
      </ul>
    </section>
  );
}

function OtherApps({ apps, open, picked }: { apps: AppInfo[]; open: boolean; picked: number }) {
  return (
    <section className="glass_card" aria-label="Other apps">
      <p className="glass_label">Other apps</p>
      {apps.length === 0 ? (
        <p className="glass_lines glass_small">None</p>
      ) : (
        <ul className="glass_lines glass_list" aria-activedescendant={open ? `other-${picked}` : undefined}>
          {apps.slice(Math.max(0, picked - 2), Math.max(0, picked - 2) + 4).map((app) => {
            const index = apps.indexOf(app);
            const current = open && index === picked;
            return (
              <li key={app.id} id={`other-${index}`} className={current ? "glass_picked" : undefined} aria-selected={current}>
                {app.name}
              </li>
            );
          })}
        </ul>
      )}
      <p className="glass_footer">{open ? "Tap to open, swipe down to go back" : `${apps.length} apps, tap to choose`}</p>
    </section>
  );
}

function Dots({ slides, index }: { slides: Slide[]; index: number }) {
  return (
    <div className="glass_dots" role="img" aria-label={`Slide ${index + 1} of ${slides.length}`}>
      {slides.map((slide, at) => (
        <span
          key={slide.kind === "app" ? slide.app_id : "other"}
          className={["glass_dot", at === index ? "glass_dot_on" : "", slide.kind === "app" && slide.place === "swipe_only" ? "glass_dot_swipe" : ""].join(" ").trim()}
        />
      ))}
    </div>
  );
}

function Strip({ notice, app }: { notice: Notice; app: AppInfo | undefined }) {
  return (
    <div className="glass_strip" role="status">
      <span className="glass_strip_app">{app?.name ?? notice.app_id}</span> {notice.title}
    </div>
  );
}

/** An app's icon, or X-Tech's hexagon for one without. */
function AppMark({ app }: { app: AppInfo }) {
  if (app.icon) return <img className="glass_icon" src={file_address(app.icon)} width="96" height="96" alt="" />;
  return (
    <svg width="96" height="96" viewBox="0 0 64 64" aria-hidden="true">
      <path d="M63 32 47.5 58.847 16.5 58.847 1 32 16.5 5.153 47.5 5.153Z" fill="#0088ff" />
    </svg>
  );
}
