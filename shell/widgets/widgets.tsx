// The shell's own widgets: a clock, a timer and a note. Each draws one placed widget and saves what it keeps through
// `save`, into the widget's data in the shell's settings. Apps' widgets join these once X-App defines them; see
// docs/shell.md#widgets.

import { useEffect, useRef, useState } from "react";

import { use_countdown, use_now } from "@x-tech-laboratories/x-app/web/react/time";
import { AppWindow, Clock, StickyNote, Timer, type LucideIcon } from "lucide-react";

import type { AppWidget, PlacedWidget, WidgetKind } from "../settings.ts";
import { clock_time, long_date } from "../format.ts";

export interface WidgetProps {
  widget: PlacedWidget;
  save: (data: Record<string, unknown>) => void;
}

/** How each kind of widget is named, drawn and sized. A `fill` widget takes the height the others leave. */
export const widget_info: Record<WidgetKind, { name: string; icon: LucideIcon; fill: boolean }> = {
  clock: { name: "Clock", icon: Clock, fill: false },
  timer: { name: "Timer", icon: Timer, fill: false },
  note: { name: "Note", icon: StickyNote, fill: true },
};

/** How a placed widget is named, drawn and sized, an app's as well as the shell's own. */
export function placed_info(widget: PlacedWidget): { name: string; icon: LucideIcon; fill: boolean } {
  if (widget.kind !== "app") return widget_info[widget.kind];
  return { name: widget.app?.name ?? "Widget", icon: AppWindow, fill: widget.app?.size === "fill" };
}

/** An app's widget as a list of widgets to add names it. */
export const offered_name = (widget: AppWidget) => `${widget.app_name}: ${widget.name}`;

export function ClockWidget() {
  const now = use_now(1000);
  return (
    <div className="widget_clock">
      <span className="widget_clock_time">{clock_time(now)}</span>
      <span className="desk_detail">{long_date(now)}</span>
    </div>
  );
}

/** Minutes and seconds, or hours too once there are any. */
export function countdown_text(seconds: number): string {
  const whole = Math.max(0, Math.ceil(seconds));
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const rest = String(whole % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`;
}

const presets = [5, 15, 25, 50];

export function TimerWidget() {
  const [done, set_done] = useState(false);
  const { countdown, start, stop, pause, resume } = use_countdown(() => set_done(true));
  const paused = countdown !== null && countdown.ends_at === null;
  return (
    <div className="widget_timer">
      <span className="widget_timer_time" aria-live="polite">
        {countdown ? countdown_text(countdown.remaining) : done ? "Done" : "0:00"}
      </span>
      {countdown ? (
        <div className="widget_buttons">
          <button type="button" className="desk_plain" onClick={paused ? resume : pause}>
            {paused ? "Resume" : "Pause"}
          </button>
          <button type="button" className="desk_plain" onClick={stop}>
            Stop
          </button>
        </div>
      ) : (
        <div className="widget_buttons">
          {presets.map((minutes) => (
            <button
              key={minutes}
              type="button"
              className="desk_plain"
              onClick={() => {
                set_done(false);
                start(minutes * 60);
              }}
            >
              {minutes} min
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const save_after_ms = 600;

export function NoteWidget({ widget, save }: WidgetProps) {
  const saved = typeof widget.data.text === "string" ? widget.data.text : "";
  const [text, set_text] = useState(saved);
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef({ text, save });
  latest.current = { text, save };

  // Saved a moment after typing stops, and when the widget goes, so a note is never lost to a fold or a closed panel.
  useEffect(
    () => () => {
      if (pending.current) {
        clearTimeout(pending.current);
        latest.current.save({ text: latest.current.text });
      }
    },
    [],
  );

  return (
    <textarea
      className="widget_note"
      aria-label="Note"
      placeholder="Write a note"
      value={text}
      onChange={(event) => {
        const next = event.target.value;
        set_text(next);
        if (pending.current) clearTimeout(pending.current);
        pending.current = setTimeout(() => {
          pending.current = null;
          save({ text: next });
        }, save_after_ms);
      }}
    />
  );
}

export function WidgetBody(props: WidgetProps) {
  if (props.widget.kind === "clock") return <ClockWidget />;
  if (props.widget.kind === "timer") return <TimerWidget />;
  return <NoteWidget {...props} />;
}
