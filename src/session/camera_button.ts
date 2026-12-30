// Glass's camera button, which is home. With no compositor to bind it, X-DE reads the button's input device itself,
// whatever window has the display: the window host reads the same device without taking it for itself, and the user's
// input group lets both.

import { spawn, type ChildProcess } from "node:child_process";
import { accessSync, constants, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** KEY_CAMERA in Linux's input-event-codes.h. */
export const camera_key = 212;
/** A key event's type, EV_KEY, and the value of a press; 0 is a release and 2 a repeat. */
const key_event = 1;
const press = 1;

/** The width of the kernel's long, which sizes both an event's time and the words of a device's list of keys. */
const long_bits = process.arch === "arm" ? 32 : 64;
/** struct input_event: two longs of time, then the type, the code and the value. */
export const event_bytes = (long_bits / 8) * 2 + 8;

/** The input device that has a key, by its lists of keys under /sys/class/input, such as event0; null for none. Of
 *  several, such as a keyboard that lists every key, it is the one of the computer's own buttons, named gpio-keys. */
export function device_with_key(key: number, folder: string, word_bits = long_bits): string | null {
  let devices: string[];
  try {
    devices = readdirSync(folder).filter((name) => /^event\d+$/.test(name));
  } catch {
    return null;
  }
  const has_key = (device: string) => {
    try {
      // Hexadecimal words, the highest keys first.
      const words = readFileSync(join(folder, device, "device", "capabilities", "key"), "utf8").trim().split(/\s+/).reverse();
      const word = BigInt(`0x${words[Math.floor(key / word_bits)] ?? "0"}`);
      return ((word >> BigInt(key % word_bits)) & 1n) === 1n;
    } catch {
      return false;
    }
  };
  const is_own_buttons = (device: string) => {
    try {
      return readFileSync(join(folder, device, "device", "name"), "utf8").trim() === "gpio-keys";
    } catch {
      return false;
    }
  };
  const having = devices.filter(has_key);
  return having.find(is_own_buttons) ?? having[0] ?? null;
}

/** Counts a key's presses in what an input device gives, which may arrive cut anywhere. */
export class KeyPresses {
  readonly #key: number;
  #rest: Buffer = Buffer.alloc(0);

  constructor(key: number) {
    this.#key = key;
  }

  add(chunk: Buffer): number {
    const data = Buffer.concat([this.#rest, chunk]);
    let presses = 0;
    let at = 0;
    for (; at + event_bytes <= data.length; at += event_bytes) {
      const type = data.readUInt16LE(at + event_bytes - 8);
      const code = data.readUInt16LE(at + event_bytes - 6);
      const value = data.readInt32LE(at + event_bytes - 4);
      if (type === key_event && code === this.#key && value === press) presses += 1;
    }
    this.#rest = data.subarray(at);
    return presses;
  }
}

export interface CameraButtonOptions {
  /** Where the kernel lists the input devices, and where their events are read. */
  list_folder?: string;
  device_folder?: string;
  /** How long to wait before looking for the button again, when it is not there or its device went away. */
  retry_ms?: number;
}

export interface CameraButton {
  close(): void;
}

/** Calls `pressed` at each press of the camera button until closed. */
export function follow_camera_button(pressed: () => void, options: CameraButtonOptions = {}): CameraButton {
  const { list_folder = "/sys/class/input", device_folder = "/dev/input", retry_ms = 5000 } = options;
  let reader: ChildProcess | null = null;
  let timer: NodeJS.Timeout | null = null;
  let is_closed = false;
  let complained = false;

  const try_again = (reason: string) => {
    if (is_closed || timer) return;
    if (!complained) console.error(`[x-de] the camera button cannot be read, so it does not go home: ${reason}`);
    complained = true;
    timer = setTimeout(start, retry_ms);
  };

  function start(): void {
    timer = null;
    const device = device_with_key(camera_key, list_folder);
    if (!device) return try_again("no input device has it");
    const path = join(device_folder, device);
    try {
      accessSync(path, constants.R_OK);
    } catch (error) {
      return try_again(error instanceof Error ? error.message : String(error));
    }
    const presses = new KeyPresses(camera_key);
    // A program of its own waits for the events, since a read here would hold one of the few threads every app's files
    // share until the next press.
    reader = spawn("cat", [path], { stdio: ["ignore", "pipe", "ignore"] });
    reader.stdout?.on("data", (chunk: Buffer) => {
      for (let count = presses.add(chunk); count > 0; count -= 1) pressed();
    });
    reader.once("error", (error) => try_again(error.message));
    reader.once("close", () => try_again(`${path} was closed`));
  }
  start();

  return {
    close() {
      is_closed = true;
      if (timer) clearTimeout(timer);
      reader?.kill();
    },
  };
}
