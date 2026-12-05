# Shell

The shell is everything X-DE draws that is not an app: the bar, the launcher, notifications, quick settings, the
window switcher and the lock screen. It is written like an X-App app's page, in TypeScript and React with X-App's
widgets and Halon's styles, and anyone who can build a web page can change it.

## Parts

| Part            | What it does                                                                  |
| --------------- | ----------------------------------------------------------------------------- |
| Bar             | The clock, the status area (network, sound, battery, apps' status items) and, on a desktop, the open windows |
| Launcher        | Installed apps, and search across apps through their item calls              |
| Notifications   | Popups as they arrive, and the history, grouped by app                       |
| Quick settings  | Wi-Fi, Bluetooth, brightness, volume, the theme and do-not-disturb            |
| Window switcher | Every open window, native ones included, from the foreign-toplevel protocol   |
| Lock screen     | Locks the session and shows what the user allows while locked                |
| OSD             | The brief level shown when volume or brightness changes                      |
| Dialogs         | Open, save and message boxes that apps ask for through the platform driver    |
| Settings        | An app like any other, using the same permissions as the rest                 |

Each part is a page in its own surface, drawn by WPE-Node's host daemon in the shell's privileged session. The shell
reaches the system process through a bridge with calls no app gets, such as listing every app's windows.

### Surfaces

The shell asks for each surface through the platform driver's role hint, and the host daemon makes it a layer-shell
surface on the layer below, or the lock surface. Every part's page is loaded once and kept, so opening one is showing
a surface, not starting a page.

| Surface            | Layer or protocol         | Anchored                      | Takes space from windows | Keyboard    |
| ------------------ | ------------------------- | ----------------------------- | ------------------------ | ----------- |
| Background         | background                | all edges                     | no                       | none        |
| Bar                | top                       | top edge, full width          | yes                      | on demand   |
| Gesture handle     | top                       | bottom edge, full width (phone) | yes                    | none        |
| Launcher           | overlay                   | depends on the layout         | no                       | exclusive   |
| Sheet              | overlay                   | depends on the layout         | no                       | on demand   |
| Notification popups | overlay                  | depends on the layout         | no                       | none        |
| Window switcher    | overlay                   | all edges                     | no                       | exclusive   |
| OSD                | overlay                   | centre, or the bar's edge     | no                       | none        |
| Dialogs            | overlay                   | centre, over a dimmed screen  | no                       | exclusive   |
| Lock screen        | ext session lock          | every output                  | the whole screen         | exclusive   |

The sheet is one surface that holds notifications and quick settings together; each layout decides whether it shows
them side by side, stacked, or as separate cards.

## Layouts

Each device class has its own layout of the same parts, chosen from the `device` the system process reports, not from
the window's width, since a desktop with a narrow screen is still a desktop. Each layout is a provider, so a mod can
replace one whole. The [Devices](devices.md) page gives each class's screen and input.

Rules every layout keeps:

- **Halon only.** Every colour, size and space is a Halon token, so a theme changes the whole shell; the frame (bar,
  sheet, launcher) sits one step back from the content surface, and the selected item in it is a raised card, as Halon
  sets out. Text is Noto Sans.
- **The compositor places windows.** Layouts draw around windows, never move them; see
  [Windows](architecture.md#windows).
- **Built from X-App's widgets.** The launcher's search is `SearchDialog`, desktop widgets on the background are
  `CardGrid`, popups are X-App's toasts, quick-settings rows are its controls, and each slot is a `PluginSlot`.
- **One page per part on every device.** A layout changes where and how big a part is, and which parts it uses; it does
  not fork the part's code.

### Desktop

For labwc on a screen of 1280 by 720 and up, with a pointer and keyboard.

```
┌─────────────────────────────────────────────────────────────────────────────┐
│ ⬡  [X-Tasks] [X-Budget] [Terminal]     Fri 4 Dec 21:40     ⌂ ▴ ◖)) ▮▮▮ 87% │  bar, 32 px
├─────────────────────────────────────────────────────────────────────────────┤
│ ┌──────────────────────┐                          ┌───────────────────────┐ │
│ │ Search apps & items  │                          │ ▸ X-Tasks             │ │  notification
│ │ ┌──┐ ┌──┐ ┌──┐ ┌──┐  │     ┌──────────────┐     │   Review X-DE docs    │ │  popup, top right
│ │ │  │ │  │ │  │ │  │  │     │  app window  │     └───────────────────────┘ │
│ │ └──┘ └──┘ └──┘ └──┘  │     │              │                               │
│ │ ┌──┐ ┌──┐ ┌──┐ ┌──┐  │     └──────────────┘                               │
│ │ └──┘ └──┘ └──┘ └──┘  │                                                     │
│ └──────────────────────┘                                                     │
│  launcher, from the ⬡ or the Super key                                       │
└─────────────────────────────────────────────────────────────────────────────┘
```

- **Bar at the top**, 32 px, taking its height from windows. Left to right: the launcher button (the X-Tech hexagon),
  the open windows as buttons from foreign-toplevel (the focused one raised; a click focuses or minimises; a middle
  click closes), the clock in the centre, then the status area: apps' status items, network, sound and battery.
- **Launcher** drops from the hexagon or the Super key: a search field with the apps grid under it. Typing searches app
  names and, through every app's item calls, the apps' items, so "groceries" finds a list in X-Tasks; Enter opens the
  first result. It is a panel of about 640 by 480, not the whole screen, so the desktop stays in view.
- **Sheet** drops from the clock or the status area at the right: notifications and the calendar on the left of it,
  quick settings on the right. Each app's status item opens its own menu from the bar, as a tray does.
- **Notification popups** stack at the top right under the bar, for 5 seconds each, longer for ones with actions.
- **Window switcher** on Alt+Tab: a row of the open windows' titles and icons in the centre of the screen.
- **Background** holds the wallpaper, and the desktop's widgets as a `CardGrid` a mod fills.

A bar at the bottom, as Windows and KDE place theirs, is a setting, not a second layout: the same bar anchored to the
other edge, with the launcher and sheet rising from it.

### Phone

For phoc on the PinePhone: 720 by 1440 at scale 2, so 360 by 720 to the pages, with touch only.

```
┌────────────────────────┐
│ 21:40        ▴ ◖)) 87% │ status bar, 28 px; drag down for the sheet
├────────────────────────┤
│                        │
│                        │
│   app, full screen     │
│                        │
│                        │
│                        │
├────────────────────────┤
│         ────           │ gesture handle, 20 px
└────────────────────────┘
```

- **Status bar at the top**, 28 px: the clock on the left, status icons on the right. It shows no window list.
- **Sheet** pulled down from the status bar, over the app: quick settings as a grid of tiles at the top (Wi-Fi,
  Bluetooth, do-not-disturb, rotation, the theme, a torch where there is one), brightness and volume sliders, then the
  notifications, newest first, each dismissed with a sideways swipe. A second pull opens every tile.
- **Gesture handle at the bottom**, 20 px: a short swipe up goes home, to the launcher; a swipe up that holds opens the
  window switcher; a sideways swipe along it moves to the previous or next app.
- **Launcher** is the home screen: search at the top, the apps grid under it, filling the screen between the bars.
  Apps open full screen, as phoc places them.
- **Window switcher** shows the open apps as cards, side by side, to swipe through; a swipe up on a card closes it.
- **Notification popups** drop as a banner under the status bar, and a swipe up puts one away.
- **Keyboard**: the on-screen keyboard rises from the bottom when a text field is focused, over the gesture handle.
- **Lock screen**: the clock large, the notifications the user allows while locked, and a PIN pad on a swipe up.

### Glass

For phoc on Google Glass: 640 by 360, driven by the touchpad on the side, with no keyboard and no touchscreen. The
display is a prism in front of the eye, where black shows as clear, so the Glass layout is always Halon's dark scheme
with a black background, and only what matters is drawn.

```
   ◀ swipe back                 swipe forward ▶
┌──────────────┐  ┌──────────────────────┐  ┌──────────────┐
│ ▴  87%       │  │                      │  │ X-Tasks      │
│ quick        │  │        21:40         │  │ Review X-DE  │
│ settings     │  │     Fri 4 Dec        │  │ docs         │
│              │  │                      │  │              │
│              │  │  2 new · 18 °C       │  │ 5 min ago    │
└──────────────┘  └──────────────────────┘  └──────────────┘
   settings          home: the clock          newest first
                      tap: the launcher
```

- **One card at a time.** The shell is one full-screen surface showing the timeline: the clock is the home card, the
  timeline's newest cards (notifications and what apps post) run to its right, and the quick settings and running apps
  sit to its left.
- **Touchpad.** A swipe forward or back moves one card; a tap selects; a swipe down goes back, and from the clock
  turns the display off. A setting reverses the direction of the swipes, since on some units they feel reversed.
- **Tap on the clock** opens the launcher: the apps as a row of cards to swipe through, and a tap opens one.
- **Apps open full screen** and are left with a swipe down. Only apps whose manifest lists `touchpad` among their input
  are offered on Glass, so every app here understands the same swipe down.
- **Cards** carry large text and a short footer, with no emoji or special glyphs; the sounds for tap, disallowed,
  dismissed, success and error give feedback where nothing else does.
- **No status bar.** The clock card shows the battery, the network and how many notifications are new.
- **Alerts** chime, and wake the display only on a tap or a head-up nod; while Glass is not worn they wait in the
  timeline.
- **Memory.** With 1 GiB usable, the timeline is the lightest part of the shell, and apps are cards that open on
  demand, not apps kept running behind it.
- **Last data first.** Each card shows what it last had at once and then refreshes, so the timeline never waits on the
  network.

Voice is not part of the first Glass layout: Linux has no hotword engine on Glass. When it comes, the set of commands
stays fixed while a card is open, and commands that do not apply are refused rather than the set rebuilt, since
rebuilding it made Glass listen without the wake phrase.

## Mods

The [Application Standard](https://x-tech-laboratories.github.io/standards/application/#plugins) says every app takes
plugins through the X-App plugin host, and the shell is no different: a mod is an X-App plugin of the shell. A mod
author meets the same manifest, extension points and settings section as in any X-app.

What the shell offers mods:

- **Slots**: places in each part where a mod adds its own content: the bar's left, centre and status area, the
  quick-settings tiles, the lock screen, the desktop's background widgets and Glass's timeline cards;
- **Providers**: parts a mod can replace whole, such as the launcher, the lock screen, the notification layout, or a
  whole device layout;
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

## Open questions

- **The phone's on-screen keyboard.** A keyboard of web code needs the input-method and virtual-keyboard protocols,
  which the host daemon does not speak. Phosh's squeekboard runs without Phosh and is the stand-in until then.
- **Glass's swipe down in apps.** The swipe reaches the focused app, not the shell. Either every Glass app answers it
  as back and asks the shell to close it at its root (X-App's pages can do that for every X-app at once), or the host
  daemon hands swipes no page used to the platform driver. Either way, Glass offers only apps that declare `touchpad`.
- **Gestures on the phone** come from the shell's own edge surfaces (the status bar and the gesture handle), as Phosh
  does, so no compositor change is needed. Whether phoc gives a layer surface the touch that starts on it, while an
  app is full screen, is checked with layer-shell in milestone 1.
