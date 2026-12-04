# Shell

The shell is everything X-DE draws that is not an app: the panel, the launcher, notifications, quick settings, the
lock screen and the window switcher. It is written like an X-App app's page, in TypeScript and React with X-App's
widgets and Halon's styles, and anyone who can build a web page can change it.

## Parts

| Part            | What it does                                                              |
| --------------- | ------------------------------------------------------------------------- |
| Panel           | The clock, battery, network and the running apps                          |
| Launcher        | Installed apps, and search across apps through their item calls          |
| Notifications   | Notifications from every app, grouped by app, and their history           |
| Quick settings  | Wi-Fi, Bluetooth, brightness, volume, the theme and do-not-disturb        |
| Window switcher | Every open window, native ones included, from the foreign-toplevel protocol |
| Lock screen     | Locks the session and shows what the user allows while locked             |
| Settings        | An app like any other, using the same permissions as the rest              |

Each part is a page in its own layer-shell surface, drawn by the window host in a privileged WebKit context. The shell
reaches the system process through a bridge with calls no app gets, such as listing every app's windows.

Each device class lays the shell out differently: a panel and windows on a desktop, a phone's top bar and full-screen
apps on the PinePhone, and a single card at a time on Google Glass. The parts are the same; their layouts are the
shell's own.

## Mods

The [Application Standard](https://x-tech-laboratories.github.io/standards/application/#plugins) says every app takes
plugins through the X-App plugin host, and the shell is no different: a mod is an X-App plugin of the shell. A mod
author meets the same manifest, extension points and settings section as in any X-app.

What the shell offers mods:

- **Slots**: places in each part where a mod adds its own content, such as a panel item or a quick-settings tile;
- **Providers**: parts a mod can replace whole, such as the launcher, the lock screen or the notification layout;
- **Hooks**: events such as a window opening, an app starting or the device locking;
- **Commands**: actions a mod adds, bound to shortcuts and gestures.

Themes need no code: a theme is a stylesheet of Halon tokens.

### Keeping mods safe

The standard notes that X-App's folder plugins run with their app's full rights and are not sandboxed. In the shell
that would mean full rights over the whole desktop, so:

- the shell's own parts are written as bundled plugins, so a mod that replaces one uses the same path the shell does;
- a plugin that throws is left out without taking the shell down, as X-App's `PluginSlot` already does;
- the shell starts in **safe mode**, with every mod off, when it has failed to start twice in a row, or when the user
  holds a key or a button at boot;
- mods from strangers need a sandbox that X-App does not have yet. Until it does, only mods the user chose to install
  are loaded, and the shell's settings say so.
