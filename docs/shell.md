# Shell

The shell is everything X-DE draws that is not an app: the bar, the launcher, notifications, quick settings, the
window switcher and the lock screen. It is written like an X-App app's page, in TypeScript and React with X-App's
widgets and Halon's styles, and anyone who can build a web page can change it.

## Parts

| Part            | What it does                                                                  |
| --------------- | ----------------------------------------------------------------------------- |
| Top bar         | The clock, the focused window, and the status area (network, sound, battery, apps' status items) |
| Dock or sidebar | On a desktop, the pinned apps and the open windows                            |
| Navigation      | On a phone, the gesture handle or the Back, Home and switcher buttons         |
| Launcher        | Installed apps, and search across apps through their item calls              |
| Notifications   | Popups as they arrive, and the history, grouped by app                       |
| Quick settings  | Wi-Fi, Bluetooth, brightness, volume, the theme and do-not-disturb            |
| Window switcher | Every open window, native ones included, from the foreign-toplevel protocol   |
| Overview        | On a desktop, every open window at once, scaled to fit, with search and workspaces |
| Hot corners     | On a desktop, actions started by pushing the pointer into a corner of the screen |
| Widget sidebar  | On a desktop, a strip on a screen edge of tabs of apps' widgets, as Linux Sidebar has; collapses to its tabs' icons |
| Lock screen     | Locks the session and shows what the user allows while locked                |
| OSD             | The brief level shown when volume or brightness changes                      |
| Dialogs         | Open, save and message boxes that apps ask for through the platform driver    |
| Settings        | Every shell setting and the trusted apps; the shell's own page for now, an app like any other once X-DE has permissions |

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
| Dock or sidebar    | top                       | bottom or side edge (desktop) | yes, unless hidden       | none        |
| Widget sidebar     | top                       | a side edge, under the bar (desktop) | yes, through the window manager, unless hidden | on demand   |
| Navigation         | top                       | bottom edge, full width (phone) | yes                    | none        |
| Launcher           | overlay                   | depends on the layout         | no                       | exclusive   |
| Sheet              | overlay                   | depends on the layout         | no                       | on demand   |
| Notification popups | overlay                  | depends on the layout         | no                       | none        |
| Window switcher    | overlay                   | all edges                     | no                       | exclusive   |
| Overview           | overlay                   | all edges                     | no                       | exclusive   |
| Hot corners        | overlay, 1 by 1 px each   | each corner of each screen    | no                       | none        |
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
- **X-DE places windows.** X-DE's system process is river's window manager, so each layout places windows as well
  as drawing around them; see
  [Windows](architecture.md#windows).
- **Built from X-App's widgets.** The launcher's search is `SearchDialog`, desktop widgets on the background are
  `CardGrid`, popups are X-App's toasts, quick-settings rows are its controls, and each slot is a `PluginSlot`.
- **One page per part on every device.** A layout changes where and how big a part is, and which parts it uses; it does
  not fork the part's code.

### Desktop

For river on a screen of 1280 by 720 and up, with a pointer and keyboard. The desktop has two layouts, picked in
Settings: **top bar and dock**, and **top bar and sidebar**. Both share the top bar, the launcher, the sheet,
notifications and the window switcher; they differ in where the open windows and the pinned apps live.

The top bar, in both layouts:

- **At the top**, 32 px, taking its height from windows. Left to right: the launcher button (the X-Tech hexagon), the
  focused window's app and title, the clock in the centre, then the status area: apps' status items, network, sound
  and battery.
- **Launcher** drops from the hexagon or Super+A: a search field with the apps grid under it. Typing searches app
  names and, through every app's item calls, the apps' items, so "groceries" finds a list in X-Tasks; Enter opens the
  first result. It is a panel of about 640 by 480, not the whole screen, so the desktop stays in view.
- **Sheet** drops from the clock or the status area at the right: notifications and the calendar on the left of it,
  quick settings on the right. Each app's status item opens its own menu from the bar, as a tray does.
- **Notification popups** stack at the top right under the bar, for 5 seconds each, longer for ones with actions.
- **Window switcher** on Alt+Tab: a row of the open windows' titles and icons in the centre of the screen, the most
  recently used first. It opens on the window used before this one; each Alt+Tab moves one further, Shift+Tab and the
  arrows move back and forth, and letting go of Alt focuses the window shown. Escape leaves it. The dock and the vertical
  tabs keep their steady order; only the switcher goes by use, from the window manager's stack.
- **Background** holds the wallpaper, and the desktop's widgets as a `CardGrid` a mod fills.
- **Lock screen** on Super+Escape, the Lock button in the sheet, or a hot corner set to it: Halon's login screen, the
  clock large at the top and a card in the middle with the user, the computer's name and a password field. It covers
  every screen through the session lock, and only the account's password unlocks it; while it shows, the window
  manager's key bindings do nothing. In the preview its password is `x-de`.

#### Overview and hot corners

Both are part of every desktop layout, and cannot be turned off; what opens them can be changed.

```
┌─────────────────────────────────────────────────────────────────────────────┐
│ ⬡  Overview                     Fri 4 Dec 21:40            ⌂ ▴ ◖)) ▮▮▮ 87% │  top bar stays
├─────────────────────────────────────────────────────────────────────────────┤
│                   ┌──────────────────────────────────┐                      │
│                   │ ⌕ Search apps, items and windows │                      │
│                   └──────────────────────────────────┘                      │
│     ┌──────────────┐   ┌──────────────┐   ┌──────────────┐                  │
│     │   X-Tasks    │   │   X-Budget   │   │   Terminal   │                  │  every window,
│     │              │   │              │   │              │                  │  scaled to fit
│     └──────────────┘   └──────────────┘   └──────────────┘                  │
│     ┌──────────────┐   ┌──────────────┐                                     │
│     │   Terminal   │   │    Files     │                                     │
│     └──────────────┘   └──────────────┘                                     │
│                                                                             │
│          ┌──────┐  ┌──────┐  ┌──────┐  ┌ ─ ─ ─┐                             │  workspaces
│          │  1 ● │  │  2   │  │  3   │  │  +   │                             │
│          └──────┘  └──────┘  └──────┘  └ ─ ─ ─┘                             │
└─────────────────────────────────────────────────────────────────────────────┘
```

- **Overview** shows every open window of the current workspace at once, each a live thumbnail scaled to fit a grid
  laid out by the shell, over a dimmed background. The top bar, and the dock or sidebar, stay where they are.
  - A click on a thumbnail focuses that window and leaves the overview; a middle click or its × closes it; dragging
    one onto a workspace moves it there.
  - The search field at the top has the focus, so typing at once searches apps, the apps' items and the open windows'
    titles, as the launcher does; Enter opens the first result.
  - The workspaces run along the foot: a click switches to one, the last one is always empty, and one emptied is
    removed.
  - It opens with the Super key, the top-left hot corner or a three-finger swipe up on a touchpad, and leaves with
    the same, Escape or a click on the background. Windows move between their places and the grid in an animation
    that follows the swipe.
- **Hot corners** are the four corners of each screen. Pushing the pointer into one, and holding it there for a moment
  (150 ms by default, so a pointer passing through starts nothing), runs that corner's action. Each corner's action is
  set in Settings, from: the overview, the launcher, the sheet, show the desktop, lock the screen, or nothing. By
  default the top-left corner opens the overview and the others do nothing. A corner where a dock or sidebar sits
  still works, since its surface lies above them.

#### Top bar and dock

```
┌─────────────────────────────────────────────────────────────────────────────┐
│ ⬡  X-Tasks · Today              Fri 4 Dec 21:40            ⌂ ▴ ◖)) ▮▮▮ 87% │  top bar, 32 px
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│                     ┌───────────────────────────┐                           │
│                     │        app window         │                           │
│                     └───────────────────────────┘                           │
│                                                                             │
│               ┌───────────────────────────────────────────┐                 │
│               │ ⬡  ⬡  ⬡  ⬡  ⬡  │  ⬡  ⬡          ▦        │                 │  dock, 56 px
│               └─•──•───────────────•───────────────────────┘                 │
└─────────────────────────────────────────────────────────────────────────────┘
       pinned apps        │ running apps not pinned     all apps
```

- **Dock at the bottom**, centred, 56 px: the pinned apps, then a divider and the running apps that are not pinned,
  then the all-apps button that opens the launcher. A dot under an icon marks an app with open windows.
- An app's count, such as how many items are unread, sits on its icon's top right corner as Halon's badge, here, in the
  launcher's grid and on the phone's home: 99+ over 99, with the whole number in its name for a screen reader, and none at 0.
- A click on an app with no window starts it; with one window, focuses it or minimises it if focused; with several,
  shows its windows' titles above the icon to pick from. A middle click opens a new window. Right-click gives the
  app's menu: its windows, Pin or Unpin, Quit.
- Apps are pinned by dragging them onto the dock or from the menu, and reordered by dragging.
- The dock takes its height from windows by default. A setting hides it while a window covers it, so it slides up
  when the pointer reaches the bottom edge.
- Settings: the dock's edge (bottom, left or right), its icon size, and hiding.

#### Top bar and sidebar

Laid out like Firefox's vertical tabs: the open windows are a list down the left edge, and the pinned apps sit above
it as a grid of icons.

```
┌─────────────────────────────────────────────────────────────────────────────┐
│ ⬡  X-Tasks · Today              Fri 4 Dec 21:40            ⌂ ▴ ◖)) ▮▮▮ 87% │  top bar, 32 px
├────────────────────┬────────────────────────────────────────────────────────┤
│ ⌕ Search           │                                                        │
│ ⬡ ⬡ ⬡ ⬡            │   pinned apps                                          │
│ ⬡ ⬡                │                                                        │
│ ─────────────────  │          ┌───────────────────────────┐                 │
│ ▣ X-Tasks · Today ×│          │        app window         │                 │
│ ▢ X-Budget · Dec   │          └───────────────────────────┘                 │
│ ▾ Terminal (2)     │                                                        │
│   ▢ ~/X-DE         │                                                        │
│   ▢ ~/X-Libs       │                                                        │
│                    │                                                        │
│ ⚙  ◧               │   settings, collapse                                   │
└────────────────────┴────────────────────────────────────────────────────────┘
  sidebar, 240 px; 48 px collapsed
```

- **Sidebar on the left**, under the top bar, 240 px wide and resizable, taking its width from windows.
- **At the top**, a search field that opens the launcher with what is typed, then the pinned apps as a grid of icons,
  as Firefox shows pinned tabs. A click starts or focuses the app.
- **Under them, the open windows** as rows, one per window, with the app's icon and the window's title, the focused
  one raised as Halon's selected item. A click focuses a window; a middle click or the row's × closes it; dragging
  reorders the rows, and the order is kept.
- **An app with several windows** folds them under one row with a count, opened and closed with its arrow, as a tab
  group. A setting turns grouping off.
- **At the foot**, Settings and the button that collapses the sidebar to a 48 px strip of icons, the pinned apps and
  the open windows. A setting widens the collapsed strip while the pointer is over it, without moving the windows.
- Settings: the sidebar's edge (left or right), grouping, and collapsed or not at start.

Both layouts are the same parts in different places, so a mod that adds to the top bar's slots works in either, and
a mod can add a third layout as a provider. Either layout can also show the [widget sidebar](#widgets) on the other
edge.

### Phone

For river on the PinePhone: 720 by 1440 at scale 2, so 360 by 720 to the pages, with touch only. A phone still has a
pointer device, such as keyd's virtual one, so the window manager sends the pointer to the screen's bottom-right corner
at the start, where river draws only the tip of its arrow; a mouse moves it out as usual.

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
└────────────────────────┘    or    │  ◁     ○     ▢   │ buttons, 44 px
```

- **Status bar at the top**, 28 px: the clock on the left, status icons on the right. It shows no window list.
- **Sheet** pulled down from the status bar, over the app: quick settings as a grid of tiles at the top (Wi-Fi,
  Bluetooth, do-not-disturb, rotation, the theme, a torch where there is one), brightness and volume sliders, then the
  notifications, newest first, each dismissed with a sideways swipe. A second pull opens every tile.
- **Navigation at the bottom**, gestures or buttons, picked in Settings:
  - **Gestures** (the default): a 20 px handle. A swipe up brings the overview over the app, as on Phosh, and the
    next one puts it away; a sideways swipe along it moves to the previous or next app.
  - **Buttons**: a 44 px bar with Back, Home and the window switcher. Back asks the focused app to go back a page
    through the `x-de` module's `windows`; X-App's pages answer it with their own history, and a page with nowhere to
    go back to closes. Native apps get no Back.
- **Overview**, as on Phosh: the open apps as cards across the top, side by side to swipe through, a tap opening one
  and a swipe up on one closing it; under them the launcher, search and the apps grid. It is the home screen, and a
  swipe up on the handle brings it over the app. Apps open full screen, as the window manager places them on a phone.
- **Notification popups** drop as a banner under the status bar, and a swipe up puts one away.
- **Keyboard**: the on-screen keyboard rises from the bottom when a text field is focused, over the navigation.
- **Lock screen**: the clock large, the [widgets](#widgets) the user put there, the notifications the user allows
  while locked, and a PIN pad on a swipe up.

Built so far, in the preview (`npm run shell`, or `?device=phone`): the status bar, the sheet pulled down from it with
four tiles and the notifications and every tile with the sliders on a second pull, the launcher as home with search,
apps full screen, the gesture handle (a swipe up the overview, sideways the app used before or after), the buttons
with Back, Home and the open apps, and the overview's cards closing on a swipe up. Back reaches the
system as the bridge's `back`, which waits on WPE-Node's driver to ask a page to go back. In `x-de session --device
phone` each part is a layer surface of its own: the status bar and the navigation keep their space at the top and the
foot, the overview is home on the layer under the apps, so going home minimises every app, the sheet drops over
everything and the overview comes over the apps on a swipe up, and notifications drop across the top. The sheet and
the overview over the apps are made hidden at the start and hidden again when put away, so they show at once. Still to
come: the on-screen keyboard, the phone's lock screen, and the rest of [Phosh's features](phosh-features.md).

### Glass

For river on Google Glass: 640 by 360, driven by the touchpad on the side, with no keyboard and no touchscreen. The
display is a prism in front of the eye, where black shows as clear, so the Glass layout is always Halon's dark scheme
with a black background, and only what matters is drawn.

Glass has no launcher grid and no timeline. Every app has a **home screen**: one page showing the most relevant and
up-to-date things it has, such as X-Tasks' tasks due next or X-Fitness' day so far. The launcher is a **slideshow** of
those home screens.

```
                         slideshow: one home screen at a time
   ◀ swipe back                                                  swipe forward ▶
┌────────────────────┐  ┌────────────────────┐  ┌────────────────────┐  ┌────────────────────┐
│ Clock              │  │ X-Tasks            │  │ X-Fitness          │  │ Other apps         │
│      21:40         │  │ Review X-DE docs   │  │ 1 420 / 2 200 kcal │  │ X-Budget           │
│   Fri 4 Dec        │  │ Groceries          │  │ Push day, 3 of 5   │  │ X-Nix              │
│                    │  │ 2 more today       │  │                    │  │ Settings           │
│ ● ○ ○ ○            │  │ ○ ● ○ ○            │  │ ○ ○ ● ○            │  │ ○ ○ ○ ●            │
└────────────────────┘  └────────────────────┘  └────────────────────┘  └────────────────────┘
                          tap: open X-Tasks, pinned on its home screen
                        ┌────────────────────┐        ┌────────────────────┐
                        │ X-Tasks         ▣  │  tap   │ Review X-DE docs   │
                        │ ▸ Review X-DE docs │ ─────▶ │ Due 22:00          │
                        │   Groceries        │        │ Mark done          │
                        │   Today · Upcoming │ ◀───── │                    │
                        └────────────────────┘ swipe  └────────────────────┘
                                                down
```

- **The slideshow.** The home screens of the shown apps, in the user's order, one at a time, with Other apps last.
  [Widgets](#widgets) the user placed on Glass are cards among them.
  Each app has one of three places, set in Settings:
  - **In the slideshow**: its slide comes up by itself, staying for the slide duration before the next slides in;
  - **Swipe only**: its slide keeps its place in the order, but the slideshow passes over it, so it shows only when
    the user swipes to it;
  - **Other apps**: it has no slide, and is listed in the Other apps slide instead.

  A swipe forward or back moves one slide at once, swipe-only slides included, and restarts the slide's time. A row of
  dots at the foot shows where the current slide is, a swipe-only slide's dot drawn hollow.
- **Tap opens.** A tap on the slide showing opens that app, **pinned**: the slideshow stops, and the app stays on its
  home screen, now taking the touchpad. Its home screen links to its other pages; a tap follows a link, a swipe
  forward or back moves between the things on the page, and a swipe down goes back a page.
- **Back to the slideshow.** A swipe down on the app's home screen unpins it: the slideshow carries on from that app.
  Until then the app stays pinned however long it is left, so a to-do list stays in view through a long task. A
  setting can unpin an app left with no touch for a while instead (after 1, 5 or 15 minutes); it is off by default.
- **Other apps.** Apps placed in Other apps are listed in the Other apps slide, in the same style. A tap on the slide
  stops the slideshow and gives the list the touchpad: swipes move through it, a tap opens the app picked, pinned like
  any other, on its home screen, and a swipe down goes back to the slideshow.
- **Slideshow settings**, in Settings, which sync from X-DE on another device through X-App's settings sync, since
  ordering a list with a touchpad is slow:
  - the order of the slides;
  - each app's place: in the slideshow, swipe only, or Other apps;
  - the slide duration (8 seconds by default), and whether the slideshow moves on by itself at all;
  - whether a pinned app left alone unpins itself, and after how long (never, by default);
  - which way a swipe goes, since on some units it feels reversed.
- **The clock** is a home screen like any other, the Clock app's, first by default: the time, the date, the battery,
  the network and how many notifications are new. It can be moved, made swipe only or put in Other apps like the
  rest.
- **Notifications** chime, and show as a strip at the foot of whatever is showing for a few seconds; a tap on the strip
  opens its app, pinned, on the page the notification links to. The display wakes for one only on a tap or a head-up
  nod, read from the IMU, and while Glass is not worn they wait. The app's own home screen shows what changed, so the slideshow is up to
  date by itself. The history is the Notifications app's home screen.
- **Quick settings** are the Settings app's home screen: the network, the battery, brightness and volume, and
  automatic brightness from the light sensor.
- **Worn or not.** Taken off, Glass's display goes off and the slideshow pauses where it was; put back on, it carries
  on. The camera button is home: it unpins the app showing and returns to the slideshow, as a swipe down on the app's
  home screen does.
- **Style.** Large text and short footers, no emoji or special glyphs, and sounds for tap, disallowed, dismissed,
  success and error, since there is little else to give feedback.
- **Last data first.** A home screen shows what it last had at once and then refreshes, so the slideshow never waits
  on the network.

How it is built:

- **A home screen is the app's own page.** An app offers a home screen by naming a route in its manifest's `home`;
  X-DE opens the app's window on that route. An X-App app describes it once with `define_app`, as it describes its
  other pages, and the same page could later serve a phone's widgets. An app with no home screen is shown in the
  slideshow as its icon and name.
- **Each slide is the app's window.** Every app is a full-screen window on Glass, opened on its home screen. The
  slideshow shows the next app's window and hides the others, as river's window manager, and a transparent layer-shell
  surface of the shell's over every window takes the touchpad while the slideshow runs, and draws the dots. Pinning
  drops that surface's input region, so the app gets the touchpad; unpinning, asked for by the app through the `x-de`
  module's `windows`, takes it back. The shell's surfaces use only standard protocols, as on every device.
- **Without a compositor**, as Glass starts
  ([decision](decisions.md#glass-starts-without-a-compositor-river-follows)), the shell's one window draws every slide:
  the shell's own home screens, and an app's icon and name. A tap starts the app, or finds it running, and gives it the
  display. The shell stays up until the app has a window, then hides, and the app's newest window shows alone. An app
  that shows a window while it is not open waits until it is. When the app closes or hides its last window or ends, the
  shell takes the display back on that app's slide, and a window the app shows after that waits for the next tap. So an
  app that swaps one window for another, such as a splash screen for its main window, shows the new one before it closes
  the old. An app whose page dies gives the display back and is ended, so the next tap starts it afresh. The camera
  button gives the shell the display at any time: X-DE reads it from its input device, whatever window has the display.
  An app left for the shell keeps running, hidden, so it shows at once the next time. The shell's page counts no time
  while an app has the display, so the setting that unpins an app left alone does nothing there: it would count the
  touches the app got as none.
- **Memory.** With 1 GiB usable, only the slide showing and the next one are live pages; the others keep the
  screenshot of their last frame and have their web process ended, as [Memory](architecture.md#memory) sets out,
  and are reloaded a slide before they come up. A pinned app stays live until it is unpinned.
- **Only apps that take the touchpad.** Every app named in `services.x-de.apps` counts as taking it
  ([decision](decisions.md#on-glass-the-apps-the-session-is-given-count-as-taking-the-touchpad)). An app the user only
  trusts, an installed Linux app and Settings are not offered. Once X-DE reads apps' manifests (#23), an app is offered
  when its manifest lists `touchpad` among its input.

Voice is not part of the first Glass layout: Linux has no hotword engine on Glass. When it comes, the set of commands
stays fixed while an app is pinned, and commands that do not apply are refused rather than the set rebuilt, since
rebuilding it made Glass listen without the wake phrase.

## Widgets

A widget is a small, live view an app offers of its own things: X-Tasks' tasks due today, X-Fitness' day so far, a
note, a timer, a command's output. The app defines it once; the shell places it wherever the user puts it.

### What an app declares

Each widget is a page of the app, named in its definition beside its home screen, with what the shell needs to place
it:

| Field       | Meaning                                                                                     |
| ----------- | ------------------------------------------------------------------------------------------- |
| `id`, `name` | The widget's id within the app, and the name the user picks it by                          |
| `route`     | The app's page that draws it, which takes the place and size from its query                 |
| `sizes`     | The heights it can be drawn at: `small` (a line or two), `medium`, `tall`, and `fill`, which takes what the widgets around it leave |
| `places`    | Where it makes sense: `sidebar`, `lock_screen`, `glass`                                     |
| `lock_screen` | `safe` when it shows nothing private, so it may appear before unlocking; otherwise it is left off the lock screen |
| `settings`  | Its own settings, drawn by the shell from X-App's settings shapes, such as the list a task widget shows |

Each widget is drawn by a small window of the app's own, laid over the slot the sidebar leaves for it. X-App opens that
window, so an app only declares its widgets. The widget runs in its app's own session, so it reads its data through the app's usual calls, follows the app's change
events, and opens the app on the right page when clicked, through the app's item links. An app that is not running has
its widgets started with it in the background, as its daemon is.

The sidebar follows these rules for an app's widget:

- The app's window shows only while its slot is in full view. It hides while the widget is folded, on another tab or
  scrolled partly out of view, since a window over the slot would cover what is beside the stack.
- It hides while a menu of the sidebar is open, which the window would cover.
- It hides while the sidebar is collapsed. Widened under the pointer, the sidebar says to expand it instead: the pointer
  moving onto the app's window would leave the sidebar and close it.
- Removing the widget closes its window. An app started only for its widgets then ends, unless it shows a tray icon.
- An app's widgets can be added once it has run in X-DE, which is when it says what it offers. X-DE remembers them in
  `app_widgets.json`, beside the shell's settings.

### Where the shell places them

- **Widget sidebar (desktop).** A strip on a side edge from the top bar down, on the top layer so it opens over the
  windows when widened under the pointer, keeping its width clear of windows, in both desktop layouts. It holds tabs; each tab is a stack of widgets, each under
  a header that folds it away. A `fill` widget takes the height the others leave. Ctrl+Tab moves between tabs while it
  has the keyboard. It collapses, as the vertical-tabs sidebar does, to a 48 px strip of its tabs' icons, keeping
  only that width clear of windows; clicking a tab's icon opens the sidebar on that tab, and a setting widens the
  collapsed strip while the pointer is over it, without moving the windows. Collapsed or expanded from the button at
  its foot, and shown or hidden from the top bar and with Super+S; its edge (the right by default, so it faces the dock
  or vertical-tabs sidebar), width, tabs and whether it starts collapsed are set in Settings, where widgets are added,
  reordered and set up.
- **Lock screen (phone).** Under the large clock, the widgets the user chose that their apps mark safe, in a column the
  user scrolls; a tap asks to unlock, then opens the app there.
- **Glass.** A widget placed on Glass is a card in the slideshow, between the apps' home screens, drawn at Glass's size
  for the touchpad's tap and swipes; a tap opens its app pinned on its home screen.

The shell's own widgets, such as the clock, a calendar, a timer, a note and a command's output, are widgets of its
system apps, made the same way, so they carry Linux Sidebar's plugins over.

Built so far: the widget sidebar on the desktop, with the clock, the timer and the note, in the preview and as a layer
surface of its own on X-DE. It is edited in place, as Linux Sidebar's settings are: the tab's menu adds a widget, a new
tab, renames, moves or removes the tab (the last tab stays), and each widget's menu moves it up or down or removes it.
Settings offers the same changes, through the same plain functions beside the settings. The note saves into the shell's settings a moment after typing stops. Widening the collapsed
strip under the pointer works in the preview; on X-DE it waits for WPE-Node to resize a layer surface in place, since
the surface is only the strip's width while collapsed. Apps' widgets are in the sidebar, added from the same menus; their
own settings, the lock screen and Glass follow.

### Open

- Widgets for native apps and PWAs, which have no X-App definition: a web page widget, as Linux Sidebar's web plugin is,
  covers them first.

## The code

The shell's pages are in `shell/`, written in TypeScript and React on X-App's widgets and Halon; the parts the system
process shares with them are in `src/shell/`, and the shell's main code in `src/session/`:

| File                          | What it holds                                                                     |
| ----------------------------- | --------------------------------------------------------------------------------- |
| `src/shell/bridge.ts`         | `ShellBridge`: everything the shell reads of the system and asks of it            |
| `src/shell/settings.ts`       | The shell's settings and their defaults                                           |
| `shell/stand_in.ts`           | A system in memory with made-up apps, windows and notifications, for the preview and tests |
| `shell/remote.ts`             | The bridge on X-DE: the system process's state, handed over through the preload  |
| `shell/phone/PhoneShell.tsx`  | The phone: status bar, sheet, home, open apps, and gestures or buttons            |
| `shell/phone/gestures.ts`     | What a swipe on the handle or a pull on the status bar means                      |
| `shell/glass/slideshow.ts`    | Glass's slideshow as plain functions: the slides, moving on, pinning, Other apps  |
| `shell/glass/GlassShell.tsx`  | Glass's page                                                                      |
| `shell/desktop/parts.tsx`     | The top bar, dock, sidebar, launcher, sheet, overview, popups and window switcher |
| `shell/desktop/hot_corners.ts` | When a corner's action runs                                                      |
| `shell/desktop/widget_sidebar.tsx` | The widget sidebar: tabs of folding widgets, collapsing to its tabs' icons    |
| `shell/desktop/app_widget.tsx` | The slot an app's widget has in the sidebar, and telling the system where it is      |
| `src/session/app_widgets.ts`  | What widgets the apps offer, and the windows wanted of each                          |
| `shell/widgets/widgets.tsx`   | The shell's own widgets: the clock, the timer and the note                       |
| `shell/settings/SettingsApp.tsx` | The Settings app: every shell setting and the trusted apps, on X-App's `SettingsPage` |
| `src/session/settings_file.ts` | Keeps the shell's settings in `$XDG_CONFIG_HOME/x-de/shell.json`, read at start and written after each change |
| `shell/lock/LockScreen.tsx`   | The lock screen: the clock, the user and the password field                      |
| `shell/desktop/DesktopShell.tsx` | The desktop's parts on one screen, with Super, Super+A, Super+S and Escape, for the preview |
| `shell/surface/`              | The page each layer surface loads on X-DE, drawing one part, and its preload      |
| `shell/preview/`              | The preview page `npm run shell` serves                                           |
| `src/notify_bus.ts`           | The notification service on the session bus, and which programs' notifications show |
| `src/notify_bus_thread.ts`    | The worker that serves it, so no message on the bus can end X-DE                 |
| `src/bus_worker.ts`           | Runs a listener on the session bus in a worker, and starts it again when it ends |
| `src/launcher_counts.ts`      | The counts other programs on the session bus put on their icons                  |
| `src/launcher_counts_thread.ts` | The worker that hears those counts, so no message on the bus can end X-DE     |
| `src/session/state.ts`        | The state every surface draws from, and the pages' calls as window manager commands |
| `src/session/surfaces.ts`     | Which layer surfaces the layout and the open panel call for, and where each sits  |
| `src/session/shell_main.ts`   | The shell's main code: one WPE-Node window per surface, opened and closed as they change, and a lock screen on each screen while locked |
| `src/session/password.ts`     | Checks the account password for the lock screen, through PAM's `unix_chkpwd`     |
| `src/session/session.ts`      | `x-de session`: the shell and the apps it starts in one window host               |
| `src/session/camera_button.ts` | Glass's camera button, read from its input device                               |
| `src/session/glass_display.ts` | Which window has Glass's display, the shell's or an app's, with no compositor    |

The shell never reaches the system around the bridge. In the preview the stand-in answers it. On X-DE, `x-de session`
runs the shell like an app, in a worker of the system process with its own session in the shared window host. Its main
code follows the window manager over its control socket and opens a WPE-Node window for each part, with
`wpeNode.shell` settings that X-DE's shell module (`module/`, loaded into WPE-Node's host daemon) turns into a layer
surface: the top bar and the dock or sidebar keep their space clear of
windows, a hot corner is a 4-pixel surface over everything, and the open panel is a surface of its own that closes when
it loses focus. The panel open is part of the system's state, since the top bar, a corner and a key binding all open
one. A part keeps its layer, so a change to it, such as the dock moving to another edge or the widget sidebar
collapsing, is made in place and keeps its page. The windows are transparent, so the dock and the panels float with their rounded corners, and the
collapsed widget sidebar widens over the windows under the pointer, its surface growing while its reserved strip stays
the collapsed one's. River applies the space the surfaces of one layer keep in an order X-DE cannot rely on, which let
the dock cut the widget sidebar short in some sessions and the sidebar cut the bar short in others. So the widget
sidebar takes no space through layer shell: it runs from under the bar to the screen's foot, ignoring the others'
space, and the shell tells the window manager to keep its strip clear (`reserve right 280` on the control socket, sent
again whenever the window manager restarts). The dock, the sheet and the overview keep beside it, so the dock and the
sheet centre in the space it leaves.

The wallpaper is a surface of its own on the background layer, filling the screen: a colour, and a picture over it,
filled, fitted or centred, set in Settings' Appearance with the dark theme and do not disturb. The pages are files, so
the picture is loaded from its path; Browse asks WPE-Node's file dialog, through the desktop portal. Every part and
Settings follow the dark theme through Halon's `data-theme`, and the theme and do not disturb are kept with the rest of
the shell's settings.

Apps' notifications and tray items reach the shell through X-DE's platform driver. Each app's worker installs a driver
whose notifications and tray parts post to the system process over a port of the app's own, and the system process
passes them to the shell, with the user's answers going back the same way. A notification joins the sheet's list and
pops up at the top right, under the top bar, for five seconds unless do not disturb is on, in a surface of its own that
takes no keyboard. A click on it tells its app it was clicked, a button tells it which, and either takes the
notification away, as dismissing it does, which the app hears as closed. A tray item shows in the top bar's status
area, its icon read into the page by the system process; a click goes to the app, or opens the item's menu when it has
one, as the right button always does. The menu is a panel of its own dropping from the top bar, sized to its entries,
and choosing an entry tells the app which. When an app ends its tray items go, and its notifications stay in the list
with no app to hear them. Programs that notify the way Linux desktops expect, through the
`org.freedesktop.Notifications` service on the session bus, reach the shell the same way, since X-DE's system process
serves that service: notify-send, X-App's daemons (X-Tasks' reminders among them) and any other program. Their actions
become the notification's buttons, a click invokes the `default` action when there is one, and closing it sends
`NotificationClosed`. A desktop that already has a notification service keeps it, and X-DE says so in its log. The
service reads the bus in a worker of its own, since a malformed message, which any program can send, can end the D-Bus
library's thread. It is back after a tenth of a second at first and twice as long each time, up to half a minute, and a
program's `Notify` fails until then. What shows is kept in the system process, so the notifications stay, their ids are
not given again, and a button pressed or a notification dismissed meanwhile reaches its program once the service is
back. The phone's layout on X-DE is still to come.

## Quick settings and installed apps

The sheet's quick settings are the computer's own, read and changed through X-App's `agent/desktop_controls`: Wi-Fi's
radio, naming the connection in use, Bluetooth, the backlight, the sound with a mute button, and the battery in the top
bar. The shell reads them at start, again whenever the sound server or NetworkManager reports a change, and every half
minute for the battery and the backlight, which report nothing. A change shows at once and goes to the system one
program at a time, the latest value of a dragged slider winning, then is read back. What the computer lacks, such as a
backlight on a desktop or a Bluetooth adapter, is left out rather than shown at a made-up value. The Power button opens
Suspend, Restart and Shut down, each offered only when logind allows it now, and Log out, which ends river and the
session. The dark theme and do not disturb are the shell's own and kept with its settings.

The launcher lists every app installed on the computer, read from the desktop entries through X-App's
`agent/desktop_entries` a moment after the shell starts and every ten minutes after, with their icons from the icon
themes. The apps X-DE runs come first, an X-app taking its icon from its folder's `resources/icon.png` or its desktop
entry; the shell's own follow; then the rest by name. An installed app starts on its own, as its desktop entry says, in
a terminal when it asks for one, and its windows are named by its entry, by the entry's `StartupWMClass` or by the last
part of a reverse-domain id, so the dock and the top bar show its name and icon.

The counts on the icons come two ways. An app X-DE runs sets its own with `app.setBadgeCount`, which reaches the shell
through X-DE's platform driver and goes when the app ends or crashes. Any other program, such as an Electron, KDE or
GNOME app, sends `com.canonical.Unity.LauncherEntry.Update` on the session bus, naming its desktop file, which finds its
app as a window's app id does. X-DE takes the bus name `com.canonical.Unity`, so programs already running send theirs
again, and drops a program's count when it leaves the bus. A program that changes an app's count many times a second has
only its latest count shown, about every 100 milliseconds. An app two programs count for shows the count that came last,
and a count for an app that is neither listed nor open is not shown. The bus is read in a worker of its own, since a
malformed message can end the D-Bus library's thread: the counts then go, and come back when the worker has started
again, after a second at first and twice as long each time, up to five minutes.

## Settings

Settings opens from the top bar's and the sheet's Settings buttons, the launcher, or `show settings` on the window
manager's socket. It is the shell's own page, `surface.html?surface=settings`, in an ordinary window: the window
manager tiles or floats it as an app's, and lists it as Settings, though WPE-Node gives it the shell's app id. A second
ask brings the open window forward. Its sections, on X-App's `SettingsPage` with an outline beside them:

- **Desktop**: the layout (top bar and dock, or top bar and sidebar), the dock's edge, icon size and hiding, the
  sidebar's edge, width, grouping and starting collapsed; the pinned apps, ordered, unpinned and pinned; what each hot
  corner does and how long it waits; the widget sidebar, shown, its edge, width, collapsing and widening, and its tabs,
  renamed, ordered, added and removed, with their widgets ordered, added and removed.
- **Phone and Glass**: the phone's gestures or buttons; Glass's slide time, moving on by itself, reversed swipes,
  unpinning an app left alone, and each app's place and order in the slideshow.
- **Apps**: the trusted apps, each with where it was trusted from, marked when nothing is installed there now, and a
  button that stops trusting it. It runs on its own from its next launch and leaves the apps the shell offers. Above
  them, the apps waiting to be trusted, each with Trust and Reject: an app a launcher ran on its own stays here until
  answered, so a notification asking (which has the same two buttons) can be dismissed or missed.

Every change is kept at once in `$XDG_CONFIG_HOME/x-de/shell.json`. In the preview, Settings' window draws the page
on the stand-in.

## Mods

The [Application Standard](https://x-tech-laboratories.github.io/standards/application/#plugins) says every app takes
plugins through the X-App plugin host, and the shell is no different: a mod is an X-App plugin of the shell. A mod
author meets the same manifest, extension points and settings section as in any X-app.

What the shell offers mods:

- **Slots**: places in each part where a mod adds its own content: the top bar's left, centre and status area, the
  dock's and sidebar's ends, the
  quick-settings tiles, the lock screen and the desktop's background widgets;
- **Providers**: parts a mod can replace whole, such as the launcher, Glass's slideshow, the lock screen, the
  notification layout, or a whole device layout;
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

- **Live window thumbnails** for the overview, of native windows as well as X-DE's, come from river's window capture
  (`ext-image-copy-capture` with a toplevel as its source), since the window manager cannot scale windows. Checked
  first; where it fails, native windows show their icon and title.
- **Workspaces** are the window manager's own: river has none, so X-DE hides the windows of the workspaces not showing.
- **The phone's on-screen keyboard.** A keyboard of web code needs the input-method and virtual-keyboard protocols,
  which the host daemon does not speak. Phosh's squeekboard runs on any compositor with them, river included, and is
  the stand-in until then.
- **Glass's swipe down in a pinned app.** The swipe reaches the app, not the shell, so each Glass app answers it as
  back and asks the shell to unpin it at its home screen. X-App's touchpad layout can do that for every X-app at once.
- **Glass's slide changes.** The window manager shows the next app's window and hides the last in one frame, with no
  slide animation of river's; whether that is smooth enough, or the shell draws the move over the two screenshots, is
  checked on Glass.
- **Gestures on the phone** come from the shell's own edge surfaces (the status bar and the navigation), as Phosh
  does, so no compositor change is needed. Whether river gives a layer surface the touch that starts on it, while an
  app is full screen, is checked with layer-shell in milestone 1.
