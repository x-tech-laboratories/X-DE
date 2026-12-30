import { spawnSync } from "node:child_process";
import { chmodSync, closeSync, mkdirSync, mkdtempSync, openSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { camera_key, device_with_key, event_bytes, follow_camera_button, KeyPresses } from "../../src/session/camera_button.ts";

const until = async (test: () => boolean) => {
  while (!test()) await new Promise((resolve) => setTimeout(resolve, 5));
};

/** A folder listing input devices as /sys/class/input does, with each one's list of keys. */
function device_list(devices: Record<string, string>): string {
  const folder = mkdtempSync(join(tmpdir(), "x-de-input-"));
  for (const [name, keys] of Object.entries(devices)) {
    mkdirSync(join(folder, name, "device", "capabilities"), { recursive: true });
    writeFileSync(join(folder, name, "device", "capabilities", "key"), `${keys}\n`);
  }
  return folder;
}

function event(type: number, code: number, value: number): Buffer {
  const bytes = Buffer.alloc(event_bytes);
  bytes.writeUInt16LE(type, event_bytes - 8);
  bytes.writeUInt16LE(code, event_bytes - 6);
  bytes.writeInt32LE(value, event_bytes - 4);
  return bytes;
}
const camera = (value: number) => event(1, camera_key, value);
const report_end = event(0, 0, 0);

/** KEY_CAMERA alone, as the kernel lists it in words of 64 and of 32 bits. */
const camera_in_64_bits = "100000 0 0 0";
const camera_in_32_bits = "100000 0 0 0 0 0 0";

describe("device_with_key", () => {
  it("finds the device whose list of keys has the key, on 64-bit and 32-bit kernels", () => {
    const wide = device_list({ event0: "10000000000000 0", event1: camera_in_64_bits, mouse0: camera_in_64_bits });
    expect(device_with_key(camera_key, wide, 64)).toBe("event1");
    const narrow = device_list({ event2: "e520 0 0 0 0 0 0 0 0 0", event10: camera_in_32_bits });
    expect(device_with_key(camera_key, narrow, 32)).toBe("event10");
  });

  it("takes the computer's own buttons over another device that lists the key", () => {
    const folder = device_list({ event0: camera_in_64_bits, event1: camera_in_64_bits, event2: camera_in_64_bits });
    writeFileSync(join(folder, "event0", "device", "name"), "USB Keyboard\n");
    writeFileSync(join(folder, "event2", "device", "name"), "gpio-keys\n");
    expect(device_with_key(camera_key, folder, 64)).toBe("event2");
  });

  it("finds none where no device has the key, one cannot be read, or there are no devices", () => {
    const folder = device_list({ event0: "0" });
    mkdirSync(join(folder, "event1"));
    expect(device_with_key(camera_key, folder)).toBeNull();
    expect(device_with_key(camera_key, join(folder, "nowhere"))).toBeNull();
  });
});

describe("KeyPresses", () => {
  it("counts the key's presses alone, not its releases, its repeats or other keys", () => {
    const presses = new KeyPresses(camera_key);
    expect(presses.add(Buffer.concat([camera(1), report_end, camera(2), camera(0), event(1, 116, 1), camera(1)]))).toBe(2);
  });

  it("puts together an event that arrives in pieces", () => {
    const presses = new KeyPresses(camera_key);
    const bytes = Buffer.concat([camera(1), camera(0)]);
    expect(presses.add(bytes.subarray(0, 5))).toBe(0);
    expect(presses.add(bytes.subarray(5, event_bytes + 3))).toBe(1);
    expect(presses.add(bytes.subarray(event_bytes + 3))).toBe(0);
  });
});

describe("follow_camera_button", () => {
  it("hears each press, finds the button again after its device went away, and stops when closed", async () => {
    const list_folder = device_list({ event3: event_bytes === 24 ? camera_in_64_bits : camera_in_32_bits });
    const device_folder = mkdtempSync(join(tmpdir(), "x-de-devices-"));
    // A pipe stands in for the device: it too gives its reader what is written, when it is written.
    const device = join(device_folder, "event3");
    expect(spawnSync("mkfifo", [device]).status).toBe(0);
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    let pressed = 0;
    const button = follow_camera_button(() => (pressed += 1), { list_folder, device_folder, retry_ms: 10 });

    let writer = openSync(device, "r+");
    writeSync(writer, Buffer.concat([camera(1), report_end, camera(0), report_end]));
    await until(() => pressed === 1);

    // The reader ends with its device and is started again, saying so once.
    closeSync(writer);
    await until(() => errors.mock.calls.length > 0);
    writer = openSync(device, "r+");
    writeSync(writer, camera(1));
    await until(() => pressed === 2);
    expect(errors).toHaveBeenCalledTimes(1);
    expect(String(errors.mock.calls[0]?.[0])).toContain(`${device} was closed`);

    button.close();
    closeSync(writer);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(errors).toHaveBeenCalledTimes(1);
    errors.mockRestore();
  });

  it("says once why the button cannot be read, and goes on looking for it", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const nowhere = join(tmpdir(), "x-de-no-input");
    const none = follow_camera_button(() => undefined, { list_folder: nowhere, device_folder: nowhere, retry_ms: 1 });
    await new Promise((resolve) => setTimeout(resolve, 30));
    none.close();
    expect(errors).toHaveBeenCalledTimes(1);
    expect(String(errors.mock.calls[0]?.[0])).toContain("no input device has it");

    // The device is listed but has no file.
    const list_folder = device_list({ event0: event_bytes === 24 ? camera_in_64_bits : camera_in_32_bits });
    const unreadable = follow_camera_button(() => undefined, { list_folder, device_folder: nowhere, retry_ms: 1 });
    unreadable.close();
    expect(errors).toHaveBeenCalledTimes(2);
    expect(String(errors.mock.calls[1]?.[0])).toContain("ENOENT");
    errors.mockRestore();
  });

  it("says so when the device is there but may not be read", () => {
    // The root user may read any file.
    if (process.getuid?.() === 0) return;
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const list_folder = device_list({ event0: event_bytes === 24 ? camera_in_64_bits : camera_in_32_bits });
    const device_folder = mkdtempSync(join(tmpdir(), "x-de-devices-"));
    const device = join(device_folder, "event0");
    writeFileSync(device, "");
    chmodSync(device, 0o000);
    follow_camera_button(() => undefined, { list_folder, device_folder, retry_ms: 1 }).close();
    expect(errors).toHaveBeenCalledTimes(1);
    expect(String(errors.mock.calls[0]?.[0])).toContain("EACCES");
    errors.mockRestore();
  });
});
