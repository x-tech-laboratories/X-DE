// The lock screen, as Halon's login screen draws one: the clock large at the top, and alone in the middle a card with the
// user and a password field. On X-DE it fills a session-lock surface on each screen; the password goes to the system,
// which checks it against the user's account, and the page keeps none of it after.

import { useEffect, useRef, useState, type FormEvent } from "react";

import { ArrowRightIcon, Icon } from "@x-tech-laboratories/x-app/web/react/icons";

import type { ShellBridge, SystemState } from "../bridge.ts";
import { clock_time, long_date } from "../format.ts";
import "./lock.css";

export function LockScreen({ system, bridge, clock }: { system: SystemState; bridge: ShellBridge; clock: number }) {
  const [password, set_password] = useState("");
  const [checking, set_checking] = useState(false);
  const [wrong, set_wrong] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const at = new Date(clock);

  useEffect(() => field.current?.focus(), [checking]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (checking || !password) return;
    set_checking(true);
    set_wrong(false);
    void bridge.unlock(password).then((right) => {
      set_password("");
      set_checking(false);
      set_wrong(!right);
    });
  };

  return (
    <main className="lock" data-checking={checking || undefined}>
      <header className="lock_clock">
        <div className="lock_time">{clock_time(at)}</div>
        <div className="lock_date">{long_date(at)}</div>
      </header>
      <section className="lock_card" aria-labelledby="lock_user">
        <div className="lock_identity">
          <div className="lock_avatar" aria-hidden="true">{system.user.name.slice(0, 1).toUpperCase()}</div>
          <div className="lock_identity_text">
            <h1 className="lock_name" id="lock_user">{system.user.name}</h1>
            <p className="lock_host">{system.user.host}</p>
          </div>
        </div>
        <form onSubmit={submit} autoComplete="off">
          <label className="lock_label" htmlFor="lock_password">Password</label>
          <div className="lock_input_group">
            <input
              ref={field}
              id="lock_password"
              className="lock_input"
              type="password"
              value={password}
              disabled={checking}
              autoFocus
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              onChange={(event) => set_password(event.target.value)}
            />
            <button className="lock_submit" type="submit" aria-label="Unlock" disabled={checking}>
              <Icon icon={ArrowRightIcon} />
            </button>
          </div>
        </form>
        <p className="lock_message" role="status" aria-live="polite" data-type={wrong ? "error" : undefined}>
          {checking ? "Checking…" : wrong ? "That is not the password. Try again." : ""}
        </p>
      </section>
    </main>
  );
}
