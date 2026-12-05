// Times and dates as the shell shows them, and files as the pages load them.

/** A file path as an address the page can load: the shell's pages are files themselves. */
export function file_address(path: string): string {
  return `file://${path.split("/").map((part) => encodeURIComponent(part)).join("/")}`;
}

export function clock_time(at: Date): string {
  return `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
}

export function long_date(at: Date): string {
  return at.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
}

export function short_date(at: Date): string {
  return at.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
}

/** How long ago, in the fewest words: "now", "5 min", "2 h", "3 d". */
export function ago(then: number, now: number): string {
  const minutes = Math.floor((now - then) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h`;
  return `${Math.floor(hours / 24)} d`;
}
