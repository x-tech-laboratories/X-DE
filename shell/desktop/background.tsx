// The desktop's wallpaper: its colour, and a picture over it when one is set. On X-DE it fills a surface of its own on
// the background layer; the pages are files, so a picture's path is a file address they may load.

import type { Wallpaper } from "../settings.ts";

/** A file path as an address the page can load. */
export function file_address(path: string): string {
  return `file://${path.split("/").map((part) => encodeURIComponent(part)).join("/")}`;
}

export function Background({ wallpaper }: { wallpaper: Wallpaper }) {
  return (
    <div className="desk_background" style={{ background: wallpaper.color }}>
      {wallpaper.image && <img className={`desk_background_image desk_background_${wallpaper.fit}`} src={file_address(wallpaper.image)} alt="" />}
    </div>
  );
}
