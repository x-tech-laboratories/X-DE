// The desktop's wallpaper: its colour, and a picture over it when one is set. On X-DE it fills a surface of its own on
// the background layer; the pages are files, so a picture's path is a file address they may load.

import { file_address } from "../format.ts";
import type { Wallpaper } from "../settings.ts";

export function Background({ wallpaper }: { wallpaper: Wallpaper }) {
  return (
    <div className="desk_background" style={{ background: wallpaper.color }}>
      {wallpaper.image && <img className={`desk_background_image desk_background_${wallpaper.fit}`} src={file_address(wallpaper.image)} alt="" />}
    </div>
  );
}
