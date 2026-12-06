<!-- Kept from X-Glass, which is retired: the functional specification its Android launcher and companion were to be
     built from. Much of it is about Android 4.4 and no longer applies; what X-DE and X-Control take from it is in
     ../devices.md#google-glass, ../roadmap.md#4-google-glass and ../glass-features.md. -->

# X-Glass functional specification

## 1. Purpose and scope

X-Glass gives a Google Glass Explorer Edition (the first, "XE" generation) a working phone
companion again, now that Google's MyGlass service is gone. The phone mirrors its
notifications to Glass, lets the wearer act on them from Glass, feeds Glass the things it
can't get by itself (location, time zone, internet data), and lets the phone browse and
manage what is on Glass (photos, videos, add-on apps, a live view of the screen). A set of
optional Glass apps adds navigation, recipes, aviation weather, a general forecast and a
media remote. X-Glass also ships a new Glass launcher, which this document does not design
in detail (see 4.20).

**Clean-room note.** This is a functional specification written after studying GlassLink
(Shawn McHenry, github.com/drraccoony/glass-test), which has no license. It describes
observable behaviour, user-facing requirements and facts about the hardware, the firmware
and third-party services, in our own words. It contains none of GlassLink's code,
identifiers, package names, file layout, user-interface text, message names, field names,
UUIDs or framing. Where this document gives a number (a timeout, a size, an interval), it is
a behaviour that worked in practice and a reasonable default, not a value X-Glass must copy.
X-Glass designs its own protocol, its own names and its own UI.

**Where things run.** Each requirement is tagged with where it belongs:

- **[Glass]**: native Java app on Glass (Android 4.4, API 19, GDK). This is a documented
  deviation from the X-Tech Application Standard.
- **[Phone]**: the X-Glass Android phone app (Capacitor on the X-App base), mostly in the
  `phone_service` foreground-service worker and in reusable X-App modules (Bluetooth
  RFCOMM, notification listener, media sessions, share target).
- **[Daemon]**: could run in the X-Glass TypeScript daemon instead of the phone (pure
  network fetches and parsing with no phone-only input). The result still reaches Glass
  through the phone link unless a direct path is designed.
- **[Web]**: the React page (settings, browsing), on any X-App surface.

Requirement IDs (for example `NOTIF-3`) are stable handles for tracking. "Must" is a hard
requirement; "should" is strongly recommended; "may" is optional.

---

## 2. Platform facts and constraints

These are facts about Glass, its firmware, Android and the phone platform, gathered by
testing on real devices. They are numbered `PLAT-n` for reference.

### 2.1 Hardware

- **PLAT-1** Glass Explorer Edition: a prism display of 640×360 pixels, a touchpad on the
  right temple (tap, swipe forward, swipe back, swipe down; two-finger gestures exist), a
  camera button on top, a power button, a bone-conduction speaker, a microphone, an
  accelerometer/gyro (head gestures), a wink/eye sensor and an on-head ("donned") sensor.
  No cellular radio, **no GPS**. Bluetooth (Classic and LE) and **2.4 GHz-only Wi-Fi**.
- **PLAT-2** The display is black-background, additive (black is transparent). Content
  should be white or light on black. Icons drawn for phones (dark on light) must be
  re-tinted white to be visible.
- **PLAT-3** Battery is small. Glass reports level and charging state through the normal
  Android battery broadcast.
- **PLAT-4** Glass's camera saves, besides the plain photo, an extra copy that has the
  display contents composited onto it; those copies are recognisable by a filename suffix
  (`_x.jpg`). A gallery should be able to hide them.

### 2.2 Firmware, flashing, debug mode, root

- **PLAT-5** A stock Explorer Edition on old firmware sticks on a "get MyGlass" setup
  screen because the pairing service no longer exists. Google published a final firmware,
  **XE24** (image zip `signed-glass_1-img-5585826.zip`, build 5585826, Android 4.4.x,
  observed build id XRH35), on its "Glass system images" downloads page
  (developers.google.com/glass/downloads/system). XE24 removes the Google-account
  requirement. Everything in this spec assumes XE24.
- **PLAT-6** Flashing XE24: put Glass into fastboot (from adb: reboot to bootloader; by
  hand: power fully off, hold the camera button, press power, keep holding the camera
  button until the LED lights, then connect USB). Unlock the bootloader with the OEM unlock
  command; **Glass needs the unlock command issued twice** and drops out of fastboot
  briefly between them. Then flash the boot, system and recovery images from the zip, erase
  cache and userdata, optionally re-lock, and reboot. First boot can take several minutes.
  Flashing erases everything.
- **PLAT-7** Glass uses Google's USB vendor id `18d1` in both adb and fastboot modes. On
  Linux a udev rule granting the user access to that vendor id is needed; replug after
  adding it.
- **PLAT-8** Debug mode is turned on on Glass under Settings, Device info, "Turn on debug".
- **PLAT-9** **With debug mode on, XE24's adb shell runs as root** (uid 0, `ro.secure=0`).
  No exploit is needed. `/system` can be remounted read-write from adb.
- **PLAT-10** Glass's shell is old: there is no `adb exec-out` (take screenshots by writing
  a PNG to `/sdcard`, pulling it and deleting it); busybox `stat` has no `-c` (get an app's
  uid from the package manager dump, `userId=`); `content query` prints long integer columns
  truncated to 32 bits; there is no `wpa_cli` (Wi-Fi networks live in
  `/data/misc/wifi/wpa_supplicant.conf`, owner system:wifi, mode 660). In scripts, any
  `adb shell` inside a loop that reads stdin must have its stdin redirected from
  `/dev/null` or it swallows the loop's input.
- **PLAT-11** Driving Glass from adb: key event 26 is power (wake), 22 and 21 swipe forward
  and back, 23 is tap (select), 4 is swipe down (back). The home clock is the first card
  and the timeline lies to its right. Key events often do not move the timeline off an HTML
  card; posting a newer item so the wanted one is first is more reliable.
- **PLAT-12** Wi-Fi on Glass used to be configured by MyGlass or (on later Enterprise
  editions) by QR code. On XE24 without MyGlass, the practical routes are adb over USB
  (writing the supplicant config as root) or a companion feature that does it. It cannot be
  set from a PC over Bluetooth.

### 2.3 System apps and permissions

- **PLAT-13** Several capabilities need permissions of protection level `signature|system`,
  which only apps in `/system/priv-app` get: writing the native timeline, reading the frame
  buffer (screenshots/screencast), installing and deleting packages, writing secure
  settings. With adb root (PLAT-9) an app can be made a privileged system app:
  1. back up the app's `shared_prefs` if it is already installed normally, then uninstall
     the normal copy (a normal install of the same package blocks it);
  2. remount `/system` rw, copy the APK into `/system/priv-app/`, set mode 644 and owner
     root:root, remount ro;
  3. reboot; the app now has the SYSTEM and PRIVILEGED flags;
  4. restore the prefs with the **new** uid's ownership (from the package dump).
- **PLAT-14** After that, ordinary `adb install -r` updates still work: the app becomes an
  "updated system app" and **keeps** its privileged permissions. But an updated system app
  is only granted the system permissions **that its original `/system` copy requested**.
  Adding a new privileged permission to the manifest therefore needs the system install to
  be redone once. (Observed: `WRITE_SECURE_SETTINGS` not granted after an update, and
  install/delete-package permissions needing a re-run.) Verify grants with the package
  dump.
- **PLAT-15** A privileged app holding `INSTALL_PACKAGES` and `DELETE_PACKAGES` can install
  and remove apps by running the `pm` tool as a child process (`pm install -r <file>`,
  `pm uninstall <pkg>`); pm runs with the app's uid and permissions and prints `Success` or
  `Failure [REASON]`. The APK file and every directory on its path must be world-readable
  or world-executable respectively, because pm reads it as another user.
- **PLAT-16** On Android 4.4, reading signatures of an uninstalled APK archive through the
  package manager is unreliable; to verify an APK's signer, open it as a JAR, fully read one
  signed entry (for example the manifest), then compare that entry's certificates.
- **PLAT-17** On Android 4.4 a custom permission is never granted to an app installed
  **before** the app that defines it. Apps sharing a signature permission should each both
  define and request it, so install order does not matter.
- **PLAT-18** `SET_TIME_ZONE` is a normal (non-privileged) permission on Glass's Android
  4.4; any app can set the system time zone.
- **PLAT-19** `ACCESS_MOCK_LOCATION` is granted on Glass, but mock providers also need the
  secure setting `mock_location` = 1. A privileged app with `WRITE_SECURE_SETTINGS` can set
  it; otherwise set it from adb (`settings put secure mock_location 1`).
- **PLAT-20** `com.google.android.glass.permission.DEVELOPMENT` lets an app register its own
  home-screen voice triggers. `com.google.android.glass.permission.TIMELINE_HOST` is
  signature-only and cannot be obtained.
- **PLAT-21** A foreground service is needed on Glass too, or KitKat kills long-running
  background work. Services restart on boot via the boot-completed broadcast and after an
  app update via the package-replaced broadcast (an update stops the running service).

### 2.4 The native timeline (XE24 internals)

Facts from decompiling the firmware's GlassSync and GlassHome system apps and testing.

- **PLAT-22** The GDK on XE24 has **no public API for adding static timeline cards**. Only
  live cards exist. The older timeline manager was removed in XE16 and the Mirror API cloud
  service is shut down.
- **PLAT-23** The timeline is a content provider with authority `com.google.glass.sync.timeline`
  (process `com.google.glass.sync`, database `timeline.db`, table `timeline`). It is guarded
  by `com.google.glass.sync.permission.TIMELINE_PROVIDER` (signature|system), so only a
  privileged system app can write it (PLAT-13). Paths: `.../timeline` (hides expired
  items), `.../timeline/withExpired` (everything, including delete tombstones),
  `.../timeline/<id>` (one item).
- **PLAT-24** Each row stores the card as a serialized protobuf in a blob column (the Mirror
  API `TimelineItem` format); the other columns duplicate fields for sorting and filtering
  and must be filled consistently: id, creation/modified/display/delivery/expiration times,
  pin time (-1) and pin score (int max), deleted flag, media flag, sync status, sync
  protocol, bundle id (stored SQL-quoted), bundle cover status, source, the blob,
  attribution type (-1), processed HTML columns, source item id, bundle/directory cover
  flags.
- **PLAT-25** Useful `TimelineItem` field numbers: 1 id, 2 creation time, 3 modified time,
  4 source, 5 creator (Entity), 8 text, 11 menu item (repeated), 13 cloud sync protocol,
  14 source type (1 = made on device, 2 = companion), 15 is-deleted, 16 notification config,
  17 display time, 19 speakable text, 21 pinned, 23 title, 24 HTML, 25 bundle id, 30 source
  item id, 34 companion sync protocol, 38 speakable type, 39 expiration time. Entity: 1
  source, 2 id, 3 display name, 9 image URL. MenuItem: 1 id, 2 action, 3 value (MenuValue),
  5 broadcast action, 7 remove-when-selected, 11 voice command. MenuValue: 1 display name,
  2 icon URL, 3 state. NotificationConfig: 1 level, 2 delivery time. Menu action codes:
  0 custom, 2 reply, 3 delete, 4 share, 5 read aloud, 6 reply all, 7 broadcast, 8 voice
  call, 9 navigate, 13 open URI, 15 toggle pinned, 16 read more, 17 play video, 25 play
  audio.
- **PLAT-26** Setting the cloud sync protocol and the companion sync protocol to **2
  ("never sync")** (both in the blob and the column) removes the "syncing" icon Glass
  otherwise draws on the card and stops Glass trying to upload it.
- **PLAT-27** Inserting a row with an existing id replaces it only if the new modified time
  is greater. Deleting through the provider is a hard delete. When the user deletes a card
  on Glass, Glass does **not** remove the row: it overwrites it with a tombstone (deleted =
  1, same id and source, but the source item id and other fields wiped). The provider
  **ignores inserts over a tombstone**, so to re-post the same id, first delete the
  tombstone. To notice user deletions, observe the provider and query the "with expired"
  view for deleted rows from your source; keep your own id-to-key map, because the
  tombstone has lost the key.
- **PLAT-28** **Inserting a row is silent.** To make Glass chime and offer the card, send a
  broadcast with action `com.google.glass.action.NOTIFY_TIMELINE_ITEM` to package
  `com.google.glass.home` (no permission needed), with extras: `item` (the blob bytes),
  `item_id` (a serialized `com.google.glass.timeline.TimelineItemId`) and
  `num_notifications` (int, e.g. 1). The receiving side deserializes its own copy of that
  class, so the sender's class must have the same fully qualified name, the same fields
  (`String bundleId`, `long displayTime`, `boolean isBundleCover`, `boolean isPinned`,
  `String itemId`) and `serialVersionUID = 9213358818717748552L`. Glass's own scheduler only
  scans delivery times at startup and at times it scheduled, so it never notices new
  inserts by itself.
- **PLAT-29** **Glass drops timeline alerts while it is not being worn**; the card is still
  added. When worn and the screen is off, Glass plays the notification chime and opens a
  ~5 s window with the screen still dark; in that window a touchpad tap always wakes Glass
  onto the card, looking up does if head-wake is enabled, glancing does if notification
  glance is enabled (and its Labs flag is on). If the screen is already on, Glass only
  chimes. **Glass never turns the screen on by itself for a timeline notification.** (These
  Glass settings can be read from the `com.google.android.glass.settings` provider.) If a
  Labs speech flag is enabled, Glass opens a speech window instead.
- **PLAT-30** If an item has a bundle id, the home screen looks up the bundle's cover card
  and sends no alert if it cannot find one. Avoid bundles unless covers are managed.
- **PLAT-31** Card rendering: a text card shows **only** the text field (the title field is
  not displayed), so put the sender or subject on the first line. An HTML field takes
  priority over text and is rendered in a web view that wraps it, links Glass's built-in
  Mirror stylesheet and card script (both on the device, so offline works). Cards are
  640×360. Mirror CSS classes such as auto-sizing text, small text and muted (grey) work.
  Images: `data:` URIs load directly; attachment and `cid:` references load from the item's
  attachments; http(s) URLs are fetched over the network; `file:` works only for whitelisted
  paths. The Mirror "author" layout (header with a 64 px round picture, a name and a
  subtitle, then a section) suits messages. Glass draws the time footer itself, as a
  relative time from the display time. Timeline order is newest display time first, right
  of the clock.
- **PLAT-32** Menu items: action "reply" routes through the dead MyGlass companion and must
  not be used. A custom label (MenuValue display name, e.g. "Dismiss" on a delete action)
  **hides that item from the "ok glass" voice menu** unless the item also carries a voice
  command, which must be the name of one of the GDK's built-in contextual command values
  (e.g. dismiss-this, delete-this, reply, reply-to-all, read-aloud). Broadcast and custom
  items appear in the voice menu only with a valid voice command. A broadcast item sends a
  broadcast with the item's broadcast action and extras naming the card id and menu item
  id; this broadcast is unprotected, so the receiver must treat it as untrusted input. The
  delete action uses MenuValue states (pending/confirmed) to label its confirmation screen.
- **PLAT-33** The best template for a message card is how MyGlass built SMS cards: a creator
  entity, text, speakable text and speakable type, menu items, and a notification config
  with level 10 and delivery time set.
- **PLAT-34** The old MyGlass companion endpoint is still installed on Glass
  (`com.google.glass.companion`) and idle. Its envelope supported: timeline items, Glass
  asking the phone for location and the phone sending fixes, time zone, starting Glass's
  built-in navigation, opening a URL on the phone, Wi-Fi setup in both directions,
  screenshots/screencast, remote touch (motion events with pointer lists), Glass asking the
  phone for typed or free-form text input, Glass sending a photo to the phone, device info
  in both directions, feature info, and wallpaper. How it connects and authenticates was not
  investigated (OQ-1). It is a useful checklist of what a companion can offer.

### 2.5 Live cards, layouts, sounds (GDK on XE24)

- **PLAT-35** The GDK is not packaged into apps; Glass provides it as a system shared
  library (`/system/framework/glass-core.jar`) loaded through a required `uses-library`
  entry named `com.google.android.glass`. To compile, either use Google's GDK add-on or
  compile-only stubs whose signatures and constants match that jar.
- **PLAT-36** Live card: created with a tag, attached to a service, given RemoteViews (or
  direct rendering), and it **must have a tap action set before publishing**. Publish
  "silent" (appears next to the clock without moving the user) or "reveal" (jumps the
  timeline to it). It can be brought to the front later, unpublished, and pinned. Its views
  render in the home process, so only RemoteViews-safe widgets are allowed (text, image,
  progress bar, chronometer…). The usual menu pattern: the tap action opens a translucent
  activity that opens its options menu as soon as it is attached to the window and finishes
  when the menu closes.
- **PLAT-37** Card builder layouts available: alert, author, caption, columns, columns
  fixed, embed behind, embed inside, menu, text, text fixed, title (takes a background
  image). Practical limits: the **title** layout fits about 22 characters on one line (use
  caption for longer titles over an image, it wraps); the **text** layout shrinks text but
  cuts off with an ellipsis at roughly 6 lines of 35 characters (~170–200 characters), so
  split longer text across cards. Footnote sits bottom-left and timestamp bottom-right;
  with the voice menu enabled the "ok glass" prompt sits bottom-centre, so keep both short.
- **PLAT-38** The card scroller ignores a "select position" request made before it has laid
  out (e.g. in creation, or right after a data change); repeat it after layout.
- **PLAT-39** The KitKat Roboto font has **no emoji and no stopwatch glyph**; use words.
- **PLAT-40** Glass system sounds (tap, disallowed, dismissed, success, error, selected,
  notification chime) are played as sound effects with Glass-specific ids. The notification
  chime is the one Glass uses for its own notifications.
- **PLAT-41** A "grace period" slider widget (a bar that runs out, cancellable by swipe
  down) and an indeterminate progress slider exist in the GDK; Glass uses them for
  "Sending" confirmations.
- **PLAT-42** Screen wake: a screen-bright wake lock with acquire-causes-wakeup (and
  on-after-release) turns the display on for a few seconds; activities can also ask to turn
  the screen on, show when locked and keep the screen on.
- **PLAT-43** Screen capture: the hidden system screenshot call (reached by reflection)
  returns a bitmap of the display at a requested size, or nothing while the display is
  off. It needs `READ_FRAME_BUFFER` (signature|system), so privileged install (PLAT-13).

### 2.6 Voice

- **PLAT-44** **Only Glass's built-in offline phrases work on XE24**, at the home screen
  and inside apps, even with the development permission. Custom in-app phrases (e.g. "next
  step") never load: the offline decoder only adds hotwords it has models for (the log
  lists each hotword it loads). Custom phrases used to be recognised by Google servers that
  are gone. The full list of built-in hotwords is in
  `/data/data/com.google.glass.voice/files/en-US/hotword_prons.config` (entries prefixed
  `hotword_`) and matches the GDK's contextual command list. Spoken phrase strings are in
  `/system/framework/glass-framework-res.apk`.
- **PLAT-45** Useful built-in in-app phrases: "go forward", "go back", "show more", "see
  more", "show options", "show instructions", "show ingredients", "read aloud", "start a
  timer", "stop the timer", "pause the timer", "resume the timer", "stop this", "undo";
  media: "play music", "pause music", "stop music", "next track", "previous track",
  "change the volume", "exit music". Menu item titles in the voice menu must be the exact
  phrase.
- **PLAT-46** Home-screen ("ok glass, …") triggers declared with a built-in **command**
  work offline, e.g. the "show me the weather" command and the "listen to" command.
  Hotwords that have a disambiguation entry (such as listen-to) are shared home-menu
  commands several apps can use. Triggers declared with a custom **keyword** use a
  different compiled grammar and **may or may not** work offline (not verified; see OQ-2).
- **PLAT-47** **Never refresh the in-app voice menu.** Invalidating the voice panel, or
  preparing it dynamically, makes XE24 open the command list and listen without the user
  saying "ok glass", so stray speech fires commands. Build the voice menu once, keep it
  fixed, and ignore (with a "disallowed" sound) commands that don't apply to the current
  card. Only the tap menu may be dynamic. (The log line for opening the voice menu is the
  same in both cases; a screenshot tells them apart.)
- **PLAT-48** Glass has a speech recognizer activity for free-form dictation (used for
  replies); check it exists before offering voice reply. A text-to-speech engine is
  available for reading aloud.
- **PLAT-49** Head gestures available through the GDK: accelerometer tap, global look-up,
  nudge, relative look-up.

### 2.7 Bluetooth on Glass and the phone

- **PLAT-50** Glass runs KitKat's bluedroid stack. **Sustained streams of large frames
  over RFCOMM crash bluedroid, which drops every Bluetooth connection on Glass.** Keep
  Bluetooth traffic small and paced; move bulk data to Wi-Fi when possible.
- **PLAT-51** Observed real throughput for bulk data (an APK) Glass-bound over RFCOMM is
  about **5 KB/s**. A 60 KB app takes ~12 s; a few hundred KB takes minutes.
- **PLAT-52** RFCOMM server on Glass: listen with an SDP service record (a service UUID and
  name). An "insecure" listener lets an un-bonded phone connect without a pairing dialog; if
  the devices are bonded, the link is still encrypted. Serve **one phone at a time**: on
  KitKat, calling accept again while a session is open fails, and closing that failed
  server socket also kills the open session. Detect dead sessions with an idle timeout
  rather than by accepting again.
- **PLAT-53** After reinstalling or reconnecting, a logged "read failed" error from the old
  listener is the old socket being cut, not a crash.
- **PLAT-54** Making Glass discoverable uses the standard "request discoverable" system
  activity with a duration (300 s worked).
- **PLAT-55** The Glass Bluetooth address is readable from adb via the secure setting
  `bluetooth_address`, and in-app from the adapter.

### 2.8 Location and time on Glass

- **PLAT-56** Glass has no GPS, and its Wi-Fi network-location provider is normally off.
  Under MyGlass the phone was the only location source. Glass's home app runs its own
  location service for Glass apps, with a local source (Android's location manager: the
  "network" provider whenever it exists, and "gps" only when the Labs flag for local GPS is
  on) and a remote source through the MyGlass companion (unreachable from outside).
- **PLAT-57** Labs flags are system properties named `persist.lab.<feature name in lower
  case>`, set as root, and survive reboots. Turning on `persist.lab.gps_enable_local` makes
  Glass's own location service read the local "gps" provider.
- **PLAT-58** An app can register test (mock) providers named "gps" and "network"; doing so
  **replaces** any real provider of that name until removed or reboot. Every app that asks
  Android for location then sees the injected fixes, including the camera's geotags and
  Glass's own location service. Requirements: mock-location permission (granted),
  `mock_location` secure setting = 1 (PLAT-19), and each fix must carry **both** wall-clock
  time and elapsed-realtime nanos (Android 4.2+ rejects mock fixes otherwise). Registering a
  provider that already exists since boot throws; reuse it.
- **PLAT-59** Glass has no cellular radio, so its automatic time zone never updates. MyGlass
  used to set it; a companion must set it from the phone's IANA zone id. Validate the id
  against the zones Glass knows before applying.

### 2.9 Phone platform constraints (Android)

- **PLAT-60** Minimum phone OS in the studied implementation: Android 8.0 (API 26); tested
  mainly on a Samsung Galaxy Fold on Android 14+. X-App's Capacitor base sets its own
  minimum (OQ-5).
- **PLAT-61** Reading notifications needs the user to enable **notification access** for
  the app's listener in system settings. On Android 13+, apps installed outside a store
  (sideloaded) get **"restricted settings"**: notification access is greyed out until the
  user opens the app's App info, uses the overflow menu and chooses "Allow restricted
  settings". Installing with `adb install` avoids the block.
- **PLAT-62** Notification access also grants access to the phone's **active media
  sessions** (current track, playback state, transport controls, remote volume), keyed to
  the listener component.
- **PLAT-63** Bluetooth on Android 12+ needs the runtime `BLUETOOTH_CONNECT` permission;
  older versions need the legacy Bluetooth permissions. On Android 14+, starting a
  connected-device foreground service **without** that permission throws; handle it and
  ask. Android 12+ refuses some foreground-service starts from the background (boot
  receivers and the notification listener being bound are allowed paths; others may fail
  and must be retried later). Android 13+ needs `POST_NOTIFICATIONS` for the status
  notification.
- **PLAT-64** Vendor battery optimisation (Samsung especially) stops forwarding after a
  while unless the app's battery setting is "Unrestricted". The app must explain this.
- **PLAT-65** Location on Android 10+: background ("all the time") location is a separate
  grant obtained only from the system settings screen after an in-app explanation; Android
  12+ offers "precise" only when fine and coarse are requested together. Without background
  access, location calls from the background throw; fall back to the last known/saved fix.
  A one-shot "current location" call exists on Android 11+.
- **PLAT-66** Package visibility (Android 11+): to show app names and icons for other
  apps, declare queries (e.g. for launcher activities). Notifications carry the poster's
  application info in their extras, which yields the label even without visibility.
- **PLAT-67** Replying to a notification works like a smartwatch: find the notification's
  action that has remote inputs (prefer one marked with the "reply" semantic action, Android
  9+; else any action with remote inputs; else look in the wearable-extender actions, where
  some apps put their only reply action), fill each remote input's result key with the text,
  mark the source as free-form input (Android 9+), and fire the action's pending intent.
  Apps replace that pending intent on every update, so always use the latest one.
  Remote inputs may offer fixed choices and may or may not allow free-form text. Android
  10+ provides system "smart replies" in the notification ranking.
- **PLAT-68** Messaging-style notifications carry a list of messages (each with text and a
  sender name or sender person) and may set a conversation title and an is-group flag. Many
  group chats title themselves "Group: latest sender" without setting the flag.
- **PLAT-69** Google Maps turn-by-turn shows an ongoing notification in the "navigation"
  category. Observed in 2026: title like "350 ft · Turn right onto X St" (older builds put
  the distance in the title and the instruction in the text), sub-text like "Arrive 1:11
  AM", the turn arrow as the large icon, progress and progress-max along the route, and an
  "Exit navigation" action. Maps reposts it constantly with no change.
- **PLAT-70** Saving into the phone gallery on Android 10+ uses the media store with a
  relative path (Pictures/… or Movies/…) and a pending flag during the write.
- **PLAT-71** Firefox's Reader View shares a wrapped address (`about:reader?url=<percent-
  encoded real URL>`); unwrap it before use. Browsers usually share "Title URL" as text.
- **PLAT-72** Plain-HTTP (cleartext) requests to a LAN address need the app's network
  security configuration to allow cleartext.
- **PLAT-73** Phone debugging: `cmd notification post` posts a test notification (its
  timestamp is not real; some phones lack a cancel subcommand). `dumpsys notification
  --noredact` shows raw notifications. Starting Maps navigation from adb uses a
  `google.navigation:` view intent aimed at the Maps package. On the Fold, `exec-out
  screencap` prepends a multi-display warning that corrupts the PNG; screencap to a file
  and pull instead. `am force-stop` does not keep a foreground companion stopped, so editing
  its prefs from adb is overwritten.

### 2.10 Glass apps and add-on packaging

- **PLAT-74** Glass apps target API 19 and must use Java 8 language level at most (with
  desugaring) and no APIs above 19. Vector drawables become hdpi PNGs at build time.
- **PLAT-75** APK size matters because of PLAT-51. Ship add-ons as **release** builds;
  incrementally-updated debug APKs accumulate holes (one grew from ~60 KB of content to
  ~267 KB).

---

## 3. Phone ↔ Glass link: required capabilities

The link is a design for X-Glass to make. This section states what it must achieve.

### 3.1 Transport and roles

- **LINK-1** [Glass][Phone] The primary link is a Bluetooth Classic RFCOMM stream. Glass
  listens (advertising an SDP record with an X-Glass service UUID of our own); the phone
  connects by Glass's Bluetooth address. This direction is required because the phone can
  reconnect on its own schedule and Glass must not need to know the phone.
- **LINK-2** Messages are discrete, self-delimiting frames over the stream, each carrying a
  type and a payload. A frame must be written in one write call (Bluetooth sockets send each
  write as a burst). Writes from different threads must be serialised.
- **LINK-3** Either side must reject (and drop the connection on) a frame that declares a
  size above the agreed maximum. A maximum around **512 KB** worked; everything that can be
  bigger (photos, videos, APKs over the limit) must be chunked or moved to Wi-Fi.
- **LINK-4** Unknown message types must be ignored, so a newer phone works with older Glass
  builds and vice versa. A protocol version is exchanged at handshake; a mismatch is a
  rejection with a reason the phone can show ("update both apps").

### 3.2 Pairing and security

- **LINK-5** [Glass] Glass generates a random **6-digit pair code** on first run (secure
  random), stores it, and shows it, together with Glass's Bluetooth address, on its status
  card (formatted for reading, e.g. in two groups of three). Developer tooling can also print
  both.
- **LINK-6** [Phone] The user enters Glass's address (validated as a Bluetooth MAC, upper-
  cased) and the pair code (exactly 6 digits), or picks Glass from the phone's bonded
  devices to fill the address. Both are stored; the link is "not configured" until both are
  valid.
- **LINK-7** The first frame from the phone must authenticate with the pair code. Glass
  compares codes in **constant time**. Wrong code: Glass replies with a rejection naming the
  reason, waits briefly so it leaves, and closes. No authentication frame within **~10 s** of connecting:
  Glass closes. Nothing else is processed before authentication.
- **LINK-8** Bluetooth bonding is optional. Unbonded, the phone connects insecurely by
  address and the pair code alone guards access. Bonded, the phone uses a secure socket and
  the link is encrypted. The phone app should explain this and offer to make Glass
  discoverable for pairing (LINK-24).
- **LINK-9** Any token that grants access to Glass over Wi-Fi (media downloads,
  screencast) must be random, long (≥128 bits worked), created per Glass app run, given to
  the phone only over the authenticated Bluetooth link, and compared in constant time.

### 3.3 Handshake and lifecycle

- **LINK-10** Handshake: the phone sends version, pair code, its display name (device name,
  else model) and its IANA time zone. Glass replies with acceptance containing version,
  Glass's model name, battery percent and charging flag; or a rejection (bad code, bad
  version).
- **LINK-11** On acceptance Glass **clears its mirrored notification list** (and its own
  timeline cards), because the phone resends everything still active (NOTIF-14). Glass
  applies the time zone (CLOCK-1), marks itself connected with the phone's name, and only
  **after** the acceptance has been queued does it let add-on traffic flow and send its
  add-on app list (ADDON-2), so acceptance is always the first frame the phone reads.
- **LINK-12** [Phone] On acceptance the phone runs every "on connected" duty: resync
  notifications, push alert settings, start location sharing and send a recent fix, send
  cached and fresh weather / METAR data, resend navigation and now-playing state, refresh
  the add-on list state.
- **LINK-13** [Phone] Connection states shown to the user: off (forwarding disabled), not
  configured, missing Bluetooth permission, Bluetooth off, connecting (with a reason after a
  failure), connected (with Glass's name and battery), rejected (wrong code or version).
  The same text appears in the app and in the ongoing status notification.

### 3.4 Keep-alive and dead-link detection

- **LINK-14** The phone sends a ping every **~25 s** while connected; either side answers a
  ping with a pong.
- **LINK-15** The phone drops the link if nothing has been received from Glass for **~70 s**.
- **LINK-16** Glass checks every ~15 s and closes the session if nothing has arrived from
  the phone for **~75 s**. This is how Glass frees itself for a new connection (PLAT-52).

### 3.5 Reconnect and resync

- **LINK-17** [Phone] A single background loop owns the connection. While a precondition is
  missing (not configured, no permission, Bluetooth off) it waits (re-checking every ~15 s
  or when poked). Otherwise it connects; on failure it waits with **exponential backoff from
  ~2 s doubling to ~60 s**, resetting to the minimum after any session that got as far as
  acceptance.
- **LINK-18** [Phone] A rejection stops retrying (up to ~10 min) until the user changes the
  settings, since retrying can't help.
- **LINK-19** [Phone] Bluetooth turning on pokes the loop to try at once; Bluetooth turning
  off closes the socket. Saving new pairing details, and settings that require a resync,
  drop and reconnect immediately.
- **LINK-20** [Phone] Connection failures are shown in plain language. Socket "read
  failed", timeouts and service-discovery failures mean Glass isn't reachable: suggest
  opening the Glass app once and checking Bluetooth.
- **LINK-21** [Glass] When the Bluetooth adapter is off, Glass shows that on its status card
  and polls (~3 s) until it is on. After a listener error, it restarts listening after
  ~2 s.
- **LINK-22** Nothing is queued across disconnects. Sends while disconnected are dropped
  (and APIs report that). Correctness comes from the full resync on every connect.
- **LINK-23** Both apps start again after reboot and after their own update (PLAT-21). The
  phone runs the link in a **foreground service of type connected-device** with a low-
  importance ongoing notification showing link state and Glass battery; tapping it opens the
  app.

### 3.6 Discoverability

- **LINK-24** [Glass] Tapping the status card while not connected asks the system to make
  Glass discoverable for ~5 minutes (for optional bonding). While connected the tap plays a
  "disallowed" sound.

### 3.7 What flows which way

| Direction | Information | When |
|---|---|---|
| Phone → Glass | Authentication, phone name, time zone | Connect |
| Glass → Phone | Accept/reject, Glass model, battery, charging | Connect |
| Phone → Glass | Time zone changed | On phone time zone change |
| Glass → Phone | Battery percent and charging | On change only |
| Phone → Glass | Notification posted/updated (key, app, title, text, time, alert flag, icon, avatar, reply ability, suggested replies) | On post, and full resync on connect |
| Phone → Glass | Notification removed (key) | On removal on phone |
| Glass → Phone | Notification dismissed (key) | User dismissed on Glass |
| Glass → Phone | Reply (key, text) | User replied on Glass |
| Phone → Glass | Reply result (key, ok, error text) | After attempting the reply |
| Phone → Glass | Alert settings | Connect and on change |
| Phone → Glass | Location fix (lat, lon, accuracy, age, optional altitude, speed, bearing) | ~30 s while connected |
| Phone ↔ Glass | Media list / thumbnails / file transfer / delete | On demand |
| Phone ↔ Glass | Screencast start/stop, frames or stream address, acks, error | While viewer open |
| Glass → Phone | Installed add-ons (package, version, content hash) + whether Glass can install | After connect, on any add-on change |
| Phone → Glass | Install add-on (package, APK bytes) / remove add-on | On user action |
| Glass → Phone | Install/remove result | After the operation |
| Either | Add-on channel messages (opaque to the link) | Any time while connected |
| Either | Ping/pong | Keep-alive |

### 3.8 Large transfers

- **LINK-25** Bulk data goes over **Wi-Fi HTTP from Glass** when Glass is on Wi-Fi and the
  phone can reach it: Glass runs a tiny HTTP server on an ephemeral port on its Wi-Fi
  address and gives the phone a URL (containing the access token, LINK-9) over Bluetooth.
  The phone tries it with a short connect timeout (~4 s) and a read timeout (~10–15 s).
- **LINK-26** If Glass has no Wi-Fi address, or the phone can't fetch (different networks,
  client isolation, firewall), the phone asks again **forcing Bluetooth**, and the data
  comes as sequential chunks (~48 KB raw per chunk, which with text encoding stays well
  under the frame limit), each with its byte offset and a last-chunk flag. The receiver
  verifies offsets are contiguous and fails the transfer otherwise. The sender writes each
  chunk synchronously (not queued) so a big file doesn't pile up in memory, and stops if a
  write fails (link dropped).
- **LINK-27** A transfer can be cancelled by the receiver; the sender checks between chunks.
- **LINK-28** Listing and thumbnails are served from a separate worker from big transfers,
  so browsing stays responsive during a download.

### 3.9 Add-on channels (the hub)

- **LINK-29** The link carries **channel messages** for add-on apps alongside core messages.
  A channel is a name (1–100 characters of ASCII letters, digits, dot, dash, underscore;
  conventionally the app's package name). The link does not inspect channel payloads; it
  routes them to the app registered for that channel on the other device. Core messages
  never use channels.
- **LINK-30** [Glass][Phone] On each device the app that owns the link hosts a **hub** that
  local add-on apps can use: check the hub's API version, ask whether the devices are
  linked, register/unregister a listener for a channel, and send a JSON message on a
  channel (returns false when not linked, when the hub refuses it, or when it is over the
  size limit). Registered listeners hear connection changes, and get the current state
  immediately on registering.
- **LINK-31** Delivery: if any app is bound and listening on the channel, it gets the
  message. Otherwise the hub **wakes** apps that declared (statically, in their manifest)
  that they handle that channel, by sending them a broadcast carrying channel and message.
  Connection up/down is also broadcast to declared apps that are not currently listening,
  so a phone add-on can push its state the moment Glass connects.
- **LINK-32** The hub and the wake-up broadcasts are protected so only X-Glass-signed apps
  can use them (on Glass: a signature permission defined and requested by every
  participant, PLAT-17). A client must locate the hub by checking the candidate holds the
  permission, so another app can't pose as the hub. Clients reconnect by themselves if the
  hub app restarts or is updated.
- **LINK-33** On Glass, channel frames are only sent after the handshake acceptance
  (LINK-11).
- **LINK-34** Some channels are served by the phone app itself (navigation, weather,
  METAR, now playing in the studied design); everything else is passed to phone add-ons.
  In X-Glass the phone side of these features lives in the Capacitor app, so the phone hub
  is mainly for future third-party add-ons (OQ-6).

---

## 4. Features

### 4.1 Phone app shell and setup

- **SETUP-1** [Phone][Web] The phone app has four areas: **Glass** (link status, pairing,
  screencast, location sharing), **Notifications** (forwarding switch, test, quick
  replies, muted apps, alert and content options), **Photos** (Glass's gallery) and
  **Apps** (Glass add-ons with their settings). A header shows a coloured link dot
  (connected / connecting or off / problem) and a one-word state. The last tab is
  remembered; until pairing is done the app opens on the Glass area.
- **SETUP-2** A "finish setup" card appears only while something is missing: notification
  access (button opens the system listener settings, with the restricted-settings hint,
  PLAT-61) and Bluetooth permission (runtime request). The app requests Bluetooth and
  notification-posting permissions on first launch.
- **SETUP-3** Pairing section: shows the saved address and "code saved" with an edit
  toggle, or the entry form when not configured; "choose from paired devices" lists bonded
  devices by name and address (explains that bonding is optional if none); save validates,
  stores, enables forwarding if it was off, and reconnects.
- **SETUP-4** A master **forwarding** switch starts/stops the foreground link service.
  Default off until the user saves pairing details.
- **SETUP-5** **Send test** posts a synthetic alerting notification to Glass (app name, a
  greeting title, text explaining how to dismiss it); refuses with a message when not
  connected.
- **SETUP-6** The app must explain battery optimisation (PLAT-64) and how to find the pair
  code on Glass.

### 4.2 Notification mirroring

**Phone side [Phone]**

- **NOTIF-1** Listen to all notifications. Ignore the app's own notifications.
- **NOTIF-2** **Skip** (never send): ongoing notifications, foreground-service
  notifications, group summaries, notifications the app marked local-only (phone-only);
  categories transport (media), progress and service; anything with a progress bar
  (determinate or indeterminate); notifications whose importance is "min" or lower.
- **NOTIF-3** Record every app that posts a notification (even while disconnected), so the
  mute list only shows relevant apps.
- **NOTIF-4** **Muting**: the user picks apps (sorted by name, from the seen list plus
  already-muted ones) whose notifications are never sent. If none have been seen, say that
  apps appear after they post.
- **NOTIF-5** **Quiet notifications** (importance below default) are sent but never alert,
  when the "include silent notifications" option is on (default **on**); otherwise skipped.
- **NOTIF-6** **Do Not Disturb**: when "follow Do Not Disturb" is on (default **on**), a
  notification the system's current interruption filter would silence is still sent but
  does not alert.
- **NOTIF-7** **Title**: for group conversations (flag set, or the plain title begins with
  "<conversation title>: "), use the conversation title; otherwise the big title, else the
  title, else the conversation title.
- **NOTIF-8** **Body**: for messaging-style notifications, the **last 4 messages**, one per
  line as "Sender: text" (sender from the name or the person); else big text, else text,
  else text lines joined by newlines, else sub-text, else ticker. Drop the notification if
  both title and body are empty. Truncate the body to ~1200 characters with an ellipsis.
- **NOTIF-9** **Privacy option** "show message text on Glass" (default **on**): when off,
  the body never leaves the phone; Glass shows app and sender only, replying still works.
- **NOTIF-10** **De-duplication**: remember a hash of title+body per notification key; an
  update with identical content is not sent. The reply action is refreshed on every post
  regardless (PLAT-67).
- **NOTIF-11** **Alert decision** (should Glass chime/wake): not during a resync; not for
  quiet or DND-filtered notifications; not for an update to an already-sent notification
  that asks to alert only once; not within ~15 s after a reply was sent from Glass for that
  key (the app's own echo of the reply); not when "only alert when phone is locked" is on
  (default **off**) and the phone is unlocked with its screen on.
- **NOTIF-12** **Payload per notification**: a stable key (the system notification key),
  package, app label (cached), title, body, post time, alert flag, the app icon as a small
  PNG (~48 px, cached per app), the notification's own large icon (usually the sender's
  photo) as a ~64 px PNG when readable, whether free-form reply is possible, and up to **6**
  suggested replies.
- **NOTIF-13** **Suggested replies order**: the app's own choices from the remote input,
  then the system smart replies (only if free-form is allowed), then the user's quick
  replies (only if free-form is allowed); de-duplicated, capped at 6.
- **NOTIF-14** **Resync on connect**: read all active notifications, reset de-dup state,
  sort **oldest first** (so Glass ends with newest at the front), and send each through
  the same filter with alerting disabled. If the listener isn't bound yet when Glass
  connects, do it as soon as the listener binds.
- **NOTIF-15** **Removal on phone**: when a notification that was sent is removed, tell
  Glass to remove it.
- **NOTIF-16** **Dismiss from Glass**: cancel that notification on the phone.
- **NOTIF-17** **Reply from Glass**: fill and fire the reply action (PLAT-67) and report the
  result back to Glass with a short reason on failure: conversation no longer on the phone,
  app no longer accepts replies, app refused, notification access off, empty reply.
- **NOTIF-18** **Quick replies** are user-editable, one per line, with a reset to defaults.
  Defaults are a handful of short generic replies (an acknowledgement, "on my way", "busy,
  will reply later", thanks).

**Glass side [Glass]**

- **NOTIF-19** Keep an in-memory list of mirrored notifications, **newest first, capped at
  50**. A new or alerting notification moves to the front; a silent update keeps its place
  so the list doesn't jump.
- **NOTIF-20** The Glass app is a card scroller: card 0 is the **status card**, then one
  card per notification. Status card: link dot, app name and clock; when connected, the
  phone's name, notification count, Glass battery and pair code; when not, "waiting for
  phone" or "Bluetooth off", pair code and Glass address, and a hint that tapping makes Glass
  discoverable.
- **NOTIF-21** Notification card: app icon (if any), app name (or package), relative time
  (now / minutes / hours / date), title (hidden if empty), body, a position indicator
  ("n / total") and a hint whether tapping offers reply.
- **NOTIF-22** The selected card keeps its identity when the list changes; if it vanished,
  stay at the same index.
- **NOTIF-23** **Alerts (non-timeline mode)**: on an alerting notification, if sound is on,
  play Glass's notification chime; if wake is on, wake the screen briefly and open the app
  on that card. The card **closes itself after the alert timeout** (default **10 s**,
  allowed range clamped to 3–120 s) unless the user touches the pad (any touch cancels the
  auto-close). With wake off, the card is only added to the list.
- **NOTIF-24** **Tap a notification** → menu: **Dismiss** first; **Reply** (voice) if the
  notification allows free-form and a speech recognizer exists; then each suggested reply.
  Dismiss plays the dismissed sound, removes it locally and tells the phone.
- **NOTIF-25** **Voice reply**: open the dictation prompt ("reply to <sender>"). Cancelled
  or empty → nothing.
- **NOTIF-26** **Sending flow** (voice or suggested): show a "Sending" card with the reply
  text and a **grace-period bar**; swipe down during it cancels (dismissed sound). When the
  bar runs out, send to the phone (if not connected: show "not sent", phone not connected),
  then show an indeterminate bar and wait up to **~15 s** for the result. Show "Sent" with
  success sound, or "Not sent" with the phone's reason and error sound, for ~1.5 s, then
  return to the cards. While sending is in flight, swipe down does nothing. If the
  notification is removed during the grace period, cancel. A new alert must not pull the
  user away from a reply in progress.
- **NOTIF-27** Removal from the phone removes the card (and any timeline card).
- **NOTIF-28** Voice launch from the home screen ("ok glass, …") opens the list. See OQ-2
  for which phrase can work.

### 4.3 Glass timeline integration

- **TL-1** [Glass] When the Glass app has the timeline permission (privileged install,
  PLAT-13/23) **and** the phone's "show in Glass timeline" option is on (default **on**),
  notifications go into Glass's own timeline instead of (in addition to the in-memory list,
  which still backs replies) the app's alert pop-up.
- **TL-2** One timeline card per notification key, with a **stable id derived from the key**
  (e.g. a hash with an X-Glass prefix), so updates replace the same card. All X-Glass cards
  carry an X-Glass source value so the app only ever touches its own.
- **TL-3** Display time = the notification's time if plausible (within the last 7 days and
  not more than 1 h in the future), else now. Apps send nonsense times (0, uptime, future).
- **TL-4** Before inserting, delete any tombstone with that id (PLAT-27). Fill all columns
  (PLAT-24), set "never sync" (PLAT-26), source type "made on device".
- **TL-5** Card content: HTML using the Mirror author layout. Header picture = sender photo
  if present, else app icon (app icons keep their own shape, not the round crop). Header
  name = title, or the app name when there's no title; subtitle = app name (with a small app
  icon when the big picture is the sender's photo). Body = one line per message line,
  escaped; for "Sender: text" lines with a short sender (≤40 chars), grey the sender, and
  drop it when it equals the card title (one-to-one chat); auto-size the text. Also fill a
  plain-text fallback (title on the first line, then body), the title field, speakable text
  (title, then body) and speakable type (app name), and a creator entity (source, package,
  app name).
- **TL-6** Menu, in order: **Dismiss** (delete action with a custom label and the
  dismiss-this voice command, PLAT-32); **Reply** when the notification allows reply (a
  broadcast action to the X-Glass app, with the reply voice command); **Read aloud**.
- **TL-7** **Alerting**: when the notification alerts and wake or sound is enabled, send the
  home-screen notify broadcast (PLAT-28) so Glass chimes and offers the card. Glass decides
  about waking and only alerts while worn (PLAT-29); the spec must tell the user so.
- **TL-8** **Reply from a timeline card**: the broadcast gives the card id; look up the
  notification key (from the stored row, off the main thread), then open the Glass app on
  that notification with its reply menu already open (once the window has focus). The
  broadcast is unprotected: ignore ids that aren't X-Glass's.
- **TL-9** **Dismiss on Glass**: observe the provider; on change, find X-Glass tombstones,
  map ids back to keys, hard-delete the tombstones, remove from the list and tell the phone
  (same as dismissing in the app).
- **TL-10** Removal from the phone hard-deletes the card.
- **TL-11** On service start, and on every new handshake, remove all X-Glass cards (the phone
  resends). When the phone turns the timeline option off, remove all X-Glass cards; turning
  it on makes the phone reconnect so everything is resent.
- **TL-12** The phone's option text must say it needs the privileged install on Glass.

### 4.4 Status and battery

- **STAT-1** [Glass] Report battery percent (level/scale, −1 if unknown) and charging (true
  for charging or full) in the handshake and whenever either changes.
- **STAT-2** [Phone] Show Glass battery and charging in the connected status line (app and
  ongoing notification); if unknown, say notifications are flowing.

### 4.5 Clock and time zone

- **CLOCK-1** [Glass] Set Glass's system time zone to the phone's IANA zone at handshake
  and whenever the phone reports a change, if different and known to Glass (PLAT-18/59).
- **CLOCK-2** [Phone] Send the zone on the system time-zone-changed broadcast.
- **CLOCK-3** Time itself is not synced by the studied implementation (OQ-7).

### 4.6 Location sharing

- **LOC-1** [Phone] Option "share this phone's location with Glass" (default **on**).
  While on **and** connected **and** location permission is granted, request updates every
  **~30 s**, at least ~10 m apart, balanced power, preferring the fused provider, then
  network, then GPS. Stop when any condition goes away.
- **LOC-2** [Phone] On connect, immediately send the most recent last-known fix **if it is
  younger than ~10 minutes** (older fixes would mislabel photos).
- **LOC-3** Each fix carries latitude, longitude, accuracy (default 100 m if unknown),
  **age in ms** rather than a timestamp (clocks differ), and altitude, speed, bearing when
  present.
- **LOC-4** [Glass] Inject each fix into mock "gps" and "network" providers (PLAT-58),
  computing wall time and elapsed-realtime from the age. Register providers at service start
  so apps find them before the first fix. If injection fails (e.g. the mock setting was
  turned off), re-register on the next fix. Log once, without spamming, if it can't work
  (no privileged install / mock setting).
- **LOC-5** Setup must set `mock_location` and the local-GPS Labs flag (PLAT-19/57) so
  Glass's own apps and camera geotags use the phone's position.
- **LOC-6** [Phone][Web] The location row shows a state and one action: off; access needed
  (allow); approximate only, no photo locations (request precise); only while app is open
  (request all the time); or sharing / ready.

### 4.7 Photos and videos

- **MEDIA-1** [Glass] Expose Glass's photos and videos from the media index (external
  storage), skipping entries whose file is missing. Each item has an id that encodes kind
  and media row, a kind, filename, time taken, size, width, height, MIME type (default JPEG
  / MP4) and, for videos, duration. Sorted newest first. Listing supports offset/limit and
  reports the total.
- **MEDIA-2** [Glass] Thumbnails: the system mini thumbnail, else a decoded downsample,
  scaled to at most ~320 px on the long side, JPEG quality ~75.
- **MEDIA-3** [Glass] Delete: delete the file and its media index entry; report which ids
  were deleted and which failed (an id that no longer exists counts as deleted).
- **MEDIA-4** [Glass] Download: report name, size, MIME and either a Wi-Fi URL or start
  Bluetooth chunks (LINK-25/26). The Wi-Fi server serves only token-bearing paths; it uses
  HTTP/1.0 with content type and length and closes after each response; ~15 s socket
  timeout.
- **MEDIA-5** [Phone] The Photos area loads the list when first shown (or when the link
  comes up while it's shown), up to ~1000 items, with a refresh button. Status line shows
  counts ("n photos, m videos"), or that Glass must be connected.
- **MEDIA-6** [Phone] Filters: all / photos / videos; a switch to hide display-overlay
  copies (PLAT-4). Grid grouped by day (today, yesterday, weekday+date, with year if not
  this year) with an item count; 2–5 columns, changed by pinch, default 3; all remembered.
  Video cells show a play badge with duration.
- **MEDIA-7** [Phone] Thumbnails are requested lazily and cached in memory (~24 MB budget),
  with one outstanding request per id.
- **MEDIA-8** [Phone] Selection: long-press toggles; with a selection active, tap toggles;
  each day header has select/clear for that day; "select all". Actions: **Save** to the
  phone gallery (Pictures/<app> or Movies/<app>, keeping time taken), **Share** (system
  share sheet, one or many files through a content provider), **Delete from Glass** (with a
  confirmation saying it's permanent and saved copies on the phone are kept).
- **MEDIA-9** [Phone] Bulk save/share downloads items one at a time with a progress dialog
  showing "i of n over Wi-Fi/Bluetooth" and overall progress, cancellable; reports how many
  were saved and how many failed.
- **MEDIA-10** [Phone] Viewer: full screen, swipe between items in the current filter,
  pinch/double-tap zoom, the thumbnail shown blurred while the full file downloads with a
  progress line naming the transport; videos play inline with controls. Buttons: back, save,
  share, delete (confirm), info (filename, date and time, dimensions, duration, size, and a
  note for display-overlay copies). After a delete, move to the next item or close.
  Decode large photos at most ~2× screen size.
- **MEDIA-11** [Phone] Downloads are cached by filename in the app cache; a cached file of
  the right size completes immediately. Only one download at a time; a new one cancels the
  old. Partial files are written to a temporary name and renamed on completion. Losing the
  link fails the current download with a message. Deleting on Glass also drops cached
  copies and thumbnails.

### 4.8 Screencast (view Glass's screen on the phone)

- **CAST-1** [Phone] A full-screen landscape viewer (screen kept on, immersive) shows Glass's
  display live, **view only**, only while the viewer is visible. A status line shows fps and
  transport, and "tap to close". Tapping closes.
- **CAST-2** [Glass] Requires screen capture (PLAT-43, privileged). If capture fails, stop
  and report an error telling the user the privileged install is needed; the phone shows it
  and does not retry.
- **CAST-3** Preferred transport **Wi-Fi**: Glass returns a stream URL with the token; the
  stream is MJPEG (multipart, each part with its own content length), full 640×360, JPEG
  quality ~70, at most ~12 fps (min ~80 ms between frames), paced by TCP backpressure.
  Requests for the stream are refused unless a cast was started over the link.
- **CAST-4** Fallback **Bluetooth**: frames of ~480×270, JPEG quality ~45, at most ~2.5 fps
  (min ~400 ms apart), **one frame in flight**: Glass waits for the phone's acknowledgement
  of each frame before capturing the next; the phone acks immediately on receipt (even if
  the frame was undecodable). No ack for ~10 s means the viewer is gone; stop. This pacing
  exists because of PLAT-50.
- **CAST-5** Both modes skip frames identical to the previous one and back off while the
  display is off (null capture, ~500 ms) or unchanged (~150 ms).
- **CAST-6** [Phone] If the Wi-Fi stream yields no frame, re-request forcing Bluetooth. If a
  Wi-Fi stream that was working ends, start again. On link loss show "disconnected"; when
  the link returns and the cast hadn't failed, start again. Closing the viewer tells Glass
  to stop. Glass also stops casting when the session ends.

### 4.9 Add-on app management (Apps area)

- **ADDON-1** [Phone] The phone app bundles the Glass add-on APKs (release builds, signed
  with the X-Glass key) and knows each one's name, a one-paragraph description and the
  manual developer-tool command to install it.
- **ADDON-2** [Glass] Report installed X-Glass add-ons: packages under the X-Glass namespace,
  signed with the same key as the Glass app, excluding the Glass app itself, each with
  version name and a **content hash of the installed APK file**; plus whether Glass can
  install/remove (holds both package permissions, PLAT-15). Send after handshake and
  whenever such a package is added, removed or replaced (report once after a replace, not
  for the intermediate remove/add).
- **ADDON-3** [Phone] Keep the last report persistently so the area and the data features
  know what's on Glass while it's away. **Until Glass has reported once, treat every add-on
  as installed** so nothing is withheld by mistake.
- **ADDON-4** [Phone] Status per add-on: not checked yet / not installed / installed (with
  version) / **update available** (installed hash differs from the bundled APK's hash) /
  installing / updating / removing. Cards expand to show details, Install/Update/Remove
  (remove asks for confirmation), errors, and the add-on's settings (Weather, Airports)
  which are hidden when it isn't installed. Buttons are enabled only when Glass can install,
  nothing is busy for that add-on and the link is up.
- **ADDON-5** [Phone] Install sends the whole APK (base64 or binary) in one message;
  must fit the frame limit (LINK-3) or be chunked (OQ-8). Timeout for an answer **~3
  minutes** (PLAT-51). Errors: not connected, not bundled, no answer.
- **ADDON-6** [Glass] Install: require the permissions; require an X-Glass package name
  (restricted character set); decode; write to a private folder; check the archive's package
  name equals the requested one and that it is **signed with the X-Glass key** (PLAT-16);
  make it readable for pm; run `pm install -r`; delete the file afterwards; return pm's
  failure line or a plain reason. Remove: same checks (signer of the installed package), then
  `pm uninstall`; already gone counts as success. Always follow with a fresh report.
- **ADDON-7** [Phone] When Glass lacks the privileged install, the area explains how to do
  it from a PC, and each not-installed add-on shows its manual install command.
- **ADDON-8** [Phone] Data features only fetch/send when their add-on is installed (no
  forecasts without Weather, no METAR downloads without Airports, no steps without
  Navigation, no now-playing without Now Playing; share-to-recipes says Recipes is missing).
  When an add-on newly appears in a report, push its data immediately.

### 4.10 Navigation (Google Maps turn-by-turn on Glass)

- **NAV-1** [Phone] Watch every posted notification (even while disconnected) for the Maps
  navigation notification (PLAT-69). Parse distance and instruction: if the title is
  "<distance> · <instruction>" with a recognised distance (number plus ft/mi/m/km/yd/feet/
  miles/meters/metres), split it; else if the title is only a distance and text exists, use
  text as instruction; else title (or text) as instruction with no distance. ETA = sub-text.
  Route progress and max when present.
- **NAV-2** [Phone] Render the large-icon arrow to ~120 px, **tinted white**, and give it an
  id derived from its pixels; send the image only when the id changed since what Glass has
  (reset on connect and on Glass's request). Send a step only when it differs from the last
  one (Maps reposts constantly).
- **NAV-3** [Phone] When the navigation notification is removed, tell Glass navigation ended.
  Keep the "exit navigation" action (title containing exit/end/stop, else the first action)
  to stop Maps on request from Glass.
- **NAV-4** [Glass] The first step starts a background service and publishes a **live
  card** with **reveal** (jumps to it). Card: arrow, distance (hidden when empty, instruction
  then gets more space and a larger size), instruction, ETA, progress bar (hidden without
  progress).
- **NAV-5** [Glass] **Turn alert**: when the distance to the current instruction drops to
  **≤ ~160 m (~500 ft)** (convert ft/mi/yd/km to metres; accept comma decimals), once per
  instruction and not on the first step: play the success sound, wake the screen ~6 s and
  bring the card to the front.
- **NAV-6** [Glass] Tapping the card opens a menu with **Stop navigation**, which asks the
  phone to exit Maps navigation; the phone's end message then removes the card.
- **NAV-7** [Glass] When woken by a step with the service not running, start it with that
  step; ask the phone to resync (which resends the arrow) whenever the link comes up. An
  "end" with nothing running does nothing.

### 4.11 Recipes and instructions

- **RCP-1** [Phone] Register as a **share target** for plain text ("Send to Glass"),
  without a screen of its own: show a toast and finish. Refuse with a message when Glass
  isn't connected, when Recipes isn't on Glass, or when the text is empty.
- **RCP-2** [Phone or Daemon] If the shared text contains a URL and little else (under ~200
  other characters), unwrap Reader View addresses (PLAT-71) and **fetch the page** (follow
  redirects, browser-like user agent, the phone's language, ~10 s connect / 15 s read, cap
  ~4 MB). Find **schema.org JSON-LD** blocks; search each (arrays, `@graph`, `mainEntity`,
  nested) for an object typed **Recipe** or **HowTo** (type may be a string or a list);
  skip malformed blocks. No match → "no recipe on that page".
- **RCP-3** From the match: title (`name`), source (host without `www.`), time
  (`totalTime`, else `cookTime`, ISO-8601 duration rendered like "1 hr 15 min"), yield
  (`recipeYield`, choosing the longest of a list; a bare number gets "servings"),
  ingredients (`recipeIngredient`, or HowTo `supply` names), steps (`recipeInstructions`, or
  HowTo `step`: a string split into lines, strings, step objects' text or name, sections'
  item lists, recursively), and the image (`image`: string, first of list, or object URL).
  Decode HTML entities/tags and tidy whitespace. No steps → error.
- **RCP-4** The recipe image is fetched, scaled to cover 640×360, centre-cropped to exactly
  640×360 and compressed (JPEG ~60) to keep the message small. Failure just omits it.
- **RCP-5** **Plain text**: non-empty lines; the subject (if shared) is the title, else a
  short first line (≤60 chars, not numbered) becomes the title when there are several lines;
  a single paragraph over ~200 chars is split into sentences; leading step numbers
  ("1.", "Step 2)", …) and bullets are stripped. Default title "Instructions"; no
  ingredients.
- **RCP-6** Result toast: sent "<title>" with the step count, or the reason.
- **RCP-7** [Glass] Receiving a recipe: store it as the **only current recipe** (file), reset
  the position to the start, play success, wake the screen briefly and open the recipe app.
- **RCP-8** [Glass] Cards: title card (with image: title layout if ≤22 characters, else
  caption layout with step count and time; without image: text layout with a summary
  "n ingredients · n steps · yield · source" and time), ingredient cards (**5 per card**,
  bulleted, "Ingredients i of n"), then step cards ("Step i of n"). A step longer than
  **~170 characters** is split across cards, between sentences where possible, else between
  words, in roughly equal parts ("Step i · part/parts").
- **RCP-9** [Glass] The screen stays on. Swipe to move; tap or select opens a menu: next,
  previous (when possible), start a timer for this step's time, stop the timer (when
  running), read aloud, ingredients (when there are any), close. Voice menu (fixed,
  PLAT-47) with the built-in phrases: go forward, go back, show instructions, show
  ingredients, start a timer, stop the timer, read aloud, stop this. Inapplicable commands
  play "disallowed".
- **RCP-10** [Glass] Step timers: detect the **first time mentioned** in a step (number or
  number word up to sixty, optional range "10 to 12" takes the upper value, units
  hours/minutes/seconds and abbreviations). The step card shows "<duration> timer"; while
  running, "<remaining> left" (words, PLAT-39). One timer at a time, kept in the app process
  so it survives leaving the app. When it ends: **three chimes ~1.1 s apart**, wake ~8 s,
  reopen the recipe at that step.
- **RCP-11** [Glass] Read aloud via text-to-speech in the device language: step number then
  text, ingredients as a list, or the card text.
- **RCP-12** [Glass] The position is saved on every move; reopening ("ok glass, show
  recipe", see OQ-2) resumes where the user left off. With no recipe yet, show an empty card
  telling the user to share from the phone.

### 4.12 Airports and METARs

- **APT-1** [Phone][Web] Settings: "show METARs on Glass" (default **off**), the airport list
  typed as codes separated by commas or spaces (cleaned: upper case, 3–4 letters/digits,
  de-duplicated, user order kept, **max 6**), "alert when conditions change" (default **on**).
  Saving an empty list shows an error. Status text shows last update or failure.
- **APT-2** [Phone or Daemon] Data source **aviationweather.gov** (NOAA, free, no key): the
  METAR JSON endpoint for the list of ids (fields used: station id, name, raw text,
  observation time, flight category, report type METAR/SPECI, wind direction (may be
  "VRB"), speed, gust, visibility in statute miles (may be "10+"), altimeter in hPa,
  temperature and dewpoint °C, cover, cloud layers with bases ft AGL, elevation m). An empty
  body means no reports. Airport details from its airport JSON endpoint (elevation, radio
  frequencies, tower flag, beacon flag, runways with id, true alignment, dimensions,
  surface), fetched **once per airport and cached** with a schema version so new fields
  cause a refetch. The tower field "T" and beacon field "B" are undocumented but matched
  towered/beaconed fields in every airport checked. Strip a trailing ", US" from names.
- **APT-3** Freshness: refresh when older than **~10 min** (checked every ~5 min while
  connected); a forced refresh within **~30 s** of the last just resends the cache. Missing
  airports get a placeholder "no recent METAR".
- **APT-4** **Change detection**: compared with the previous fetch, for a station with a
  newer observation: category changed → note "now X, was Y"; else a SPECI → "special
  report". Unchanged observations keep their earlier note. The **first** station with a
  change is flagged as the alert target, only on a fresh fetch (never on cached resends),
  only if alerts are enabled, and never on the first fetch after a settings change.
- **APT-5** When METARs are off or the list is empty, tell Glass explicitly that there are
  none (so it shows "off" rather than stale data).
- **APT-6** [Glass] Airport list: one card per airport with the category in its standard
  colour (VFR green, MVFR blue, IFR red, LIFR magenta, else grey), name, id, a two-line
  summary (wind · visibility / sky · temp/dew · altimeter inHg), "observed n ago", position
  "i / n". Empty states: no airports yet / METARs off on phone. Launch by voice
  ("show airports", OQ-2).
- **APT-7** [Glass] Tap an airport for its cards: **METAR** (raw report without the leading
  type word, monospace), **Conditions** (wind, visibility, ceiling, temp/dew, altimeter,
  density altitude, in a 6-cell grid), **Runway winds** (only with runways and wind),
  **Airport** (elevation, towered/no tower, beacon, up to 3 frequencies ordered ATIS,
  Tower, Ground, CTAF, UNICOM then others; runways with length × width and surface, as many
  as fit with a "+n more" line). Tap there refreshes. If the airport disappears from the data,
  close.
- **APT-8** Decoding rules: wind "ddd° s kt", gust "G", "Variable", "Calm"; visibility
  fractions 1/8, 1/4, 1/2, 3/4, whole numbers, "10+" kept; **ceiling** = lowest BKN/OVC/OVX/VV
  layer with a base (OVX shown as VV), else "none" if sky reported; sky summary "Clear" for
  CLR/SKC/CAVOK; altimeter inHg = hPa / 33.8639; **density altitude** = pressure altitude
  (field elevation ft + (29.92 − altimeter inHg) × 1000) + 118.8 ft × (OAT − ISA temp at that
  pressure altitude, 15 − 1.98 per 1000 ft), rounded to 10 ft; **runway winds**: for each
  runway, the end with the larger headwind; headwind = speed·cos(wind − heading),
  crosswind = |speed·sin|, gust crosswind likewise, side left/right from the sign; sorted by
  least crosswind then most headwind; show up to 4 ("Rwy 30: 6 head, 2 cross from left";
  calm → any runway; variable → none favoured). Units US: knots, statute miles, inHg, feet.
- **APT-9** [Glass] Alerts: when data with an alert target arrives (app open or not), play
  success, wake ~5 s and open that airport (reusing an open airport view). The stored copy
  drops the alert flag. A footer shows the change note in place of the tap hint.
- **APT-10** [Glass] Opening the app asks the phone to sync (send cache, fetch if stale);
  refresh shows "updating" until data arrives or ~20 s pass. Footers redraw every minute.

### 4.13 Weather

- **WX-1** [Phone][Web] Settings: "show weather on Glass" (default **on**), Fahrenheit
  (default by locale: US, Liberia, Myanmar, Bahamas, Belize, Cayman Islands, Palau),
  location = this phone (default) or a searched place, "update now". Status text shows last
  update and place, or the problem (no location yet; service unreachable).
- **WX-2** [Phone or Daemon] Source **open-meteo.com** (free, no key). Forecast request for
  the coordinates **rounded to 2 decimals (~1 km)** before leaving the phone, with: current
  temperature, apparent temperature, weather code, wind speed, day/night flag; hourly
  temperature, weather code, day flag; daily max/min temperature and max precipitation
  probability; 2 forecast days; local time zone; units °F + mph or °C + km/h.
- **WX-3** Place search uses Open-Meteo's geocoding API (up to 6 results in the phone's
  language), shown as name plus region and country. Place name for the phone's own location
  comes from the phone's reverse geocoder (locality, else sub-admin, else admin area).
- **WX-4** Location for the phone option: a fresh fix if allowed now (one-shot, ≤20 s), else
  last known, else the location saved the last time the app was in the foreground
  (PLAT-65; the app explains that "all the time" access keeps it current).
- **WX-5** Message to Glass: place, temperature, feels-like, short description, sky class
  (clear, partly, cloudy, fog, rain, snow, storm) and day flag, today's high/low, rain
  chance, wind and its unit, temperature unit, update time, and **3 upcoming hours two
  hours apart** starting at the next full hour (label in 12/24 h per phone setting,
  temperature, sky, day). WMO code mapping: 0–1 clear, 2 partly, 3 cloudy, 45/48 fog,
  71–77 and 85–86 snow, 95+ storm, 51+ otherwise rain; descriptions for each WMO code
  (drizzle, freezing drizzle, light/heavy rain, freezing rain, snow grains, showers,
  thunderstorm with hail, …).
- **WX-6** Freshness: fetch when older than **~30 min** (checked every ~10 min while
  connected, on connect, on Glass's request); forced fetch within **~60 s** just resends the
  cache; settings changes invalidate the cache and fetch now; failures resend the cache.
- **WX-7** [Glass] Voice trigger: the built-in **"show me the weather"** command (works
  offline). Card: place (or app name), clock, sky icon (day/night variants), temperature,
  description, feels-like, high, low, rain %, wind, the 3 hours, footer "updated n ago, tap to
  refresh" or "updating". Screen kept on. Tap = refresh (tap sound, or disallowed when not
  linked). Opening asks to sync and shows "updating" if the stored forecast is older than
  ~30 min; give up after ~20 s. Redraw every ~30 s. With no forecast yet: an empty-state
  card. Forecasts arriving while the app is closed are stored for next time.

### 4.14 Now Playing (media remote)

- **MUSIC-1** [Phone] Follow the phone's active media sessions (PLAT-62). Pick the session
  that is playing or buffering; else the most recent one with a track loaded (an idle app
  without metadata can't be played). Switch when another session starts playing while the
  followed one paused, or when the followed one is destroyed.
- **MUSIC-2** [Phone] State sent: playing / paused / none (nothing to control), title,
  artist (artist, album artist, display subtitle or author), album, app label, duration,
  position extrapolated to "now" (using playback speed), volume and max (remote playback
  volume for cast sessions, else the music stream). Album art (album art, art or display
  icon) scaled to ~160 px JPEG, sent only when its id changes. Coalesce bursts (~250 ms).
  Don't resend unless state/track/volume/duration changed or position jumped (position
  compared in ~3 s buckets).
- **MUSIC-3** [Phone] Commands from Glass: sync, toggle, play, pause, next, previous,
  volume up/down (through the session for cast; local stream otherwise; then resend). With
  no session, play/toggle sends a **media play key** to wake the last player (like headphone
  buttons), and volume adjusts the music stream.
- **MUSIC-4** [Glass] When the phone reports **playing** and the app isn't running, start
  it and publish a live card **silently** (music starting must not pull the user away). Card:
  album art (or an icon), title, artist, "album · app", progress bar and total time (only
  with a duration), elapsed time counting by itself while playing, a status line ("Paused",
  or the volume level for ~3 s after it changes). Progress redraws every ~5 s while playing.
- **MUSIC-5** [Glass] The card goes away when the phone reports nothing to control, or after
  **15 minutes paused**, unless the user opened it themselves. Pauses and "none" never
  start the card.
- **MUSIC-6** [Glass] Voice trigger: the built-in **"listen to"** command shows the card
  even when nothing plays (reveal; "nothing playing, tap to play on your phone").
- **MUSIC-7** [Glass] Tap menu: Play or Pause, Next track, Previous track, Volume up, Volume
  down, Hide. Success sound when sent, disallowed when not linked. After a volume step the
  menu reopens with the volume items on top so the user can keep tapping.
- **MUSIC-8** [Glass] If the phone references art Glass doesn't have (e.g. after a restart),
  ask for a resync. Sync on every link-up.

### 4.15 Alert settings (phone-chosen, applied on Glass)

- **ALERT-1** Settings pushed to Glass on connect and on change: **wake Glass** (default on),
  **play sound** (default on), **keep alerts on screen** (choices 5, 10, 20, 30 s; default
  10), **show in Glass timeline** (default on). Glass stores them.
- **ALERT-2** Settings applied on the phone: only alert when phone is locked (off), follow
  Do Not Disturb (on), show message text (on), include silent notifications (on). Changing
  "show text" or "include silent" reconnects to resend with the new rule.

### 4.16 Developer and support helpers inside the apps

- **DIAG-1** The Glass service logs the pair code at start (log only) and key events
  (listening, incoming connection address, paired with, rejected code, session ended,
  timeline available, add-on operations). The pair code must not be pasted outside the
  user's terminal.
- **DIAG-2** User-facing troubleshooting text (phone app or docs): Glass not reachable,
  pair code rejected, notification access greyed out, forwarding stops (battery), adb "no
  permissions" (udev rule).

### 4.17 Other observations worth keeping

- **MISC-1** All Glass-side cards should avoid emoji and special glyphs (PLAT-39), keep
  footers short (PLAT-37) and use Glass sounds for feedback (tap, disallowed, dismissed,
  success, error).
- **MISC-2** Every Glass add-on stores its last received data so it shows instantly on
  open, then asks the phone for fresh data.
- **MISC-3** Phone-side work for data add-ons runs on a background executor, never the UI
  thread, and network failures fall back to cached data with a status line on the phone.

### 4.18 Things GlassLink did not do (candidates)

Listed so X-Glass can decide deliberately: setting up Glass's Wi-Fi from the phone
(PLAT-12, PLAT-34); remote touch input and text input from the phone (PLAT-34); syncing the
clock itself; sending photos from Glass to the phone automatically; wallpaper; starting
Glass's built-in navigation; calling or SMS integration beyond notification replies;
multiple phones; iOS.

### 4.19 Daemon placement summary

| Feature | Must be on phone | Could be in daemon |
|---|---|---|
| Notification capture, reply, dismiss | yes | no |
| Media sessions (now playing) | yes | no |
| Maps navigation steps | yes (reads phone notification) | no |
| Location fixes | yes | no |
| Bluetooth link | yes | no |
| Recipe page fetch and parse | no | yes (phone shares the URL/text) |
| METAR fetch, airport cache, change detection | no | yes |
| Weather fetch | location comes from phone | yes, given coordinates |
| Settings UI | — | yes (web page), synced to phone |
| Add-on APK storage and hashes | bundled in phone app | could be served by daemon |

### 4.20 Launcher (context only)

X-Glass adds its own Glass launcher. Facts that constrain it: the stock home is GlassHome,
which owns the timeline UI, the "ok glass" menu, notification alerts and live-card hosting
(PLAT-28/29/36); `TIMELINE_HOST` can't be obtained (PLAT-20), so a replacement launcher
cannot host other apps' live cards through the official path; voice is limited to built-in
hotwords (PLAT-44). A launcher design must decide whether it replaces GlassHome as the home
activity or coexists with it and keeps writing the native timeline.

---

## 5. Developer tooling (needs)

- **TOOL-1** **Setup**: install adb and fastboot if missing (download Android
  platform-tools into a user directory), and add the udev rule for vendor `18d1` (PLAT-7),
  asking for sudo, then ask the user to replug.
- **TOOL-2** **Device selection**: with Glass and phone plugged in together, tell them apart
  by the product model containing "Glass"; allow overriding by serial through environment
  variables.
- **TOOL-3** **Install** the Glass app (`install -r`, then open it and print the pair
  code and address), the phone app (`install -r` and open, which also avoids restricted
  settings, PLAT-61), and each Glass add-on individually.
- **TOOL-4** **Privileged install / uninstall** of the Glass app, automating PLAT-13: check
  adb is root, back up prefs, remove the normal install, push and copy to
  `/system/priv-app`, reboot, wait for boot-completed, restore prefs with the new uid, then
  set `mock_location` and the local-GPS Labs flag (LOC-5) and verify the timeline permission
  was granted. Uninstall removes the system copy and reboots. Re-run after adding any
  privileged permission (PLAT-14).
- **TOOL-5** **Info**: print the Glass Bluetooth address (PLAT-55) and the pair code (read
  from the debug build's private prefs through `run-as`).
- **TOOL-6** **Logs**: follow the app's log tag plus runtime crashes, for Glass or phone.
- **TOOL-7** **Flash XE24** (PLAT-5/6): check the zip name (warn if different), extract boot,
  system and recovery images, get Glass into fastboot (via adb if possible, else print the
  button procedure and wait up to ~2 min), require typing a confirmation word, unlock twice
  (waiting for fastboot to reappear), flash the three images, erase cache and userdata,
  optionally re-lock, reboot, and print next steps (enable debug, install).
- **TOOL-8** **CI**: build all APKs (Glass, phone, add-ons) and run protocol unit tests on
  every push; publish the APKs as artifacts so users without a toolchain can install.
- **TOOL-9** **Signing**: one shared development key signs the Glass app, the phone app (if
  native parts need it) and all add-ons, so builds from any machine and CI update each other
  and the signature-protected hub works. GlassLink committed its dev key; X-Glass must use
  its own key and decide how to keep it (OQ-9).
- **TOOL-10** **Build environment**: JDK 17 and the Android SDK (build tools with `d8`,
  a recent platform for compiling) plus the GDK stubs or add-on; the Glass modules compile
  against API 19 (PLAT-35/74).
- **TOOL-11** **On-device checks**: query the timeline provider (as root) for X-Glass rows
  and their deleted flag; screenshot Glass (PLAT-10); post test notifications on the phone
  (PLAT-73); start/stop a real Maps navigation from adb; remember alerts only fire while
  Glass is worn.
- **TOOL-12** **Inspecting firmware**: pull the GlassSync and GlassHome APKs from
  `/system/priv-app` (full dex, not odexed), decompile outside the repository (decompiled
  Google code must never be committed); proto field numbers are clearest in each message's
  serialization method; to read a class's actual serialVersionUID on device, run a tiny dexed
  program with `app_process` that loads the class from the system APK; or pull
  `timeline.db` with its WAL and SHM files. Raw blobs can be decoded with a schema-less
  protobuf dumper.

---

## 6. Open questions

- **OQ-1** How the stock MyGlass endpoint on Glass connects (RFCOMM UUID, framing,
  handshake) and whether it still checks a Google account on XE24. If reusable, X-Glass
  might get native location, screencast or input features without a privileged install.
- **OQ-2** Whether home-screen triggers with **custom keywords** (e.g. "show notifications",
  "show recipe", "show airports") work offline on XE24. GlassLink's docs advertise them, but
  its own notes say custom phrases don't load in apps and keyword triggers use a separate
  compiled grammar that was not checked. Built-in commands ("show me the weather", "listen
  to") are confirmed. Test on the device before promising any phrase.
- **OQ-3** Swipe direction on some units felt reversed to the original author (forward vs
  back); it may need a setting.
- **OQ-4** Whether head-wake or glance settings can be turned on by X-Glass so timeline
  alerts light the screen (PLAT-29), and what the Labs flags involved are named.
- **OQ-5** The phone app's minimum Android version under X-App/Capacitor, and whether the
  `phone_service` worker can hold a connected-device foreground service and a bound
  notification listener on Android 14+.
- **OQ-6** Whether X-Glass keeps a third-party add-on hub at all, and how it authenticates
  add-ons on the phone side outside Android signature permissions.
- **OQ-7** Glass's clock drifts with no network time when off Wi-Fi; should the phone also
  set the time (needs a privileged permission)?
- **OQ-8** APKs larger than the frame limit cannot be installed with a single message;
  chunking or Wi-Fi transfer for APKs is not designed.
- **OQ-9** Key management for the shared signing key (the studied project committed a dev
  key with a published password, which protects nothing).
- **OQ-10** Glass's foreground service notification and boot start behaviour when the
  launcher replaces the home screen.
- **OQ-11** Multiple phones, or switching phones: Glass serves one session and resets its
  list on each handshake; the effect of two phones fighting is untested.
- **OQ-12** Whether 5 GHz-only networks can be bridged for the Wi-Fi transfer path (Glass is
  2.4 GHz only, so the phone must be on, or route to, the same 2.4 GHz LAN).
