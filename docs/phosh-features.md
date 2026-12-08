# Phosh features

Phosh, with its compositor phoc, is the shell most Linux phones run, and the one X-DE replaces on the PinePhone. This
page lists what Phosh does, as of its 0.5x releases, and where each feature goes in X-DE: into the shell, into the
window manager or the compositor, into WPE-Node, or into an app. It is the phone's checklist: X-DE replaces Phosh on a
phone people use every day only when the rows marked as needed for that are done.

States: **Session** is built and runs in `x-de session` on a real compositor; **Preview** is built in the shell's
preview (`npm run shell`) but not yet in the session; **To do** is not started. Rows marked **daily** are needed before
X-DE is a phone's only shell.

## Top bar and status

| Phosh feature | In X-DE | State |
| --- | --- | --- |
| Clock | The phone's status bar | Preview |
| Battery level and charging, with the percentage | Status bar, from X-App's `desktop_controls` | Session (desktop bar); Preview (phone) |
| Wi-Fi, mobile signal and technology (4G, 3G), Bluetooth and VPN icons | Status bar; mobile signal through ModemManager in `desktop_controls` | Wi-Fi and Bluetooth in Session; mobile and VPN to do (**daily**) |
| Location, camera and microphone in use | Status bar privacy icons, from geoclue and PipeWire | To do |
| An ongoing call shown in the bar, tapping back to it | Status bar, from the dialer's call state | To do (**daily**) |
| Docked mode shown | Status bar | To do |

## Quick settings

| Phosh feature | In X-DE | State |
| --- | --- | --- |
| Wi-Fi on and off, and picking a network | Sheet tile; picking a network in Settings | Tile in Session; picking to do (**daily**) |
| Mobile data on and off, and the SIM's PIN prompt | Sheet tile and a system prompt, through ModemManager | To do (**daily**) |
| Bluetooth on and off, and its devices | Sheet tile; devices in Settings | Tile in Session; devices to do |
| Flight mode | Sheet tile: every radio off through rfkill | To do |
| Rotation lock | Sheet tile, read by the window manager's rotation | To do |
| Torch | Sheet tile, on the LED's sysfs brightness | To do |
| Location on and off | Sheet tile, through geoclue | To do |
| Do not disturb | Sheet tile, the shell's own | Session |
| Dark style | Sheet tile, the shell's own | Session |
| Power profiles | Sheet tile, through power-profiles-daemon | To do |
| Feedback: full, quiet or silent (sound and vibration) | Sheet tile, through feedbackd | To do (**daily**) |
| Keep awake (caffeine) | Sheet tile: an idle inhibitor | To do |
| VPN connections | Sheet tile, through NetworkManager | To do |
| Wi-Fi hotspot | Sheet tile, through NetworkManager | To do |
| Docked mode on and off | Sheet tile; see [Hardware](#hardware) | To do |
| Brightness slider, with automatic brightness | Sheet slider; automatic from the light sensor | Slider in Session; automatic to do |
| Volume slider, and picking the output | Sheet slider; the output from PipeWire | Slider in Session; output to do |
| Media player controls (MPRIS) | Sheet and lock screen, through the session bus | To do |
| Notifications in the sheet, swiped away | The sheet's list | Session (desktop); Preview (phone) |
| Power menu: lock, log out, restart, power off | Sheet's Power button, through logind | Session |

## Home and switching apps

| Phosh feature | In X-DE | State |
| --- | --- | --- |
| App grid with search | Launcher as the home screen | Preview (**daily**) |
| Favourites | Pinned apps at the top of the launcher | To do |
| App folders | Launcher folders | To do |
| Only apps marked adaptive shown, with a switch for all | Launcher filter, from the desktop entry's `X-Purism-FormFactor` | To do |
| Home bar: a swipe up opens home | Gesture handle | Preview (**daily**) |
| Overview of running apps as cards, swiped up to close | Window switcher | Preview (**daily**) |
| Apps open full screen | The window manager's phone layout | Session |
| A splash while an app starts | The launcher's own feedback until the window maps | To do |
| Run a command | Launcher search | To do |

## Lock screen

| Phosh feature | In X-DE | State |
| --- | --- | --- |
| Locks on idle, on the power button and from the menu | Lock on idle and from the power button through logind's idle and key handling | Menu and keyboard in Session; idle and power button to do (**daily**) |
| Session lock covering every screen | Lock surface on ext-session-lock | Session |
| Clock and date | Lock screen | Session |
| PIN keypad, optionally shuffled | Phone lock screen: a PIN pad on a swipe up, checked through PAM | Password field in Session; PIN pad to do (**daily**) |
| Notifications while locked, by the user's choice | Lock screen, per the shell's setting | To do |
| Media controls while locked | Lock screen | To do |
| Answering a call while locked | The dialer's own window over the lock, or the lock screen's call card | To do (**daily**) |
| Emergency call | Lock screen button to the dialer | To do (**daily**) |
| Plugins: upcoming events, emergency info, tickets | Lock screen [widgets](shell.md#widgets) from apps | To do |

## Notifications

| Phosh feature | In X-DE | State |
| --- | --- | --- |
| Banners as they arrive | Notification banner under the status bar | Session (desktop popups); phone banner to do |
| Actions and default action | Notification buttons | Session |
| Urgency and do not disturb | The shell's notifications | Session |
| Sound, vibration and the notification LED | Through feedbackd, by event | To do (**daily**) |
| Cell broadcast emergency alerts | A system prompt, from ModemManager's cell broadcast | To do |

## Prompts and system dialogs

| Phosh feature | In X-DE | State |
| --- | --- | --- |
| Polkit authentication | A system prompt, as X-DE's polkit agent | To do (**daily**) |
| Keyring and SSH key prompts (gcr) | A system prompt, as the gcr system prompter | To do |
| Wi-Fi and VPN passwords | A system prompt, as NetworkManager's secret agent | To do (**daily**) |
| SIM PIN and PUK | A system prompt, through ModemManager | To do (**daily**) |
| USSD codes | A system prompt, through ModemManager | To do |
| Location access per app (geoclue agent) | A system prompt, as geoclue's agent | To do |
| Volume and brightness levels shown as they change | OSD surface | To do |
| Log out, restart and power off confirmation | Power menu | Session |
| File chooser, screenshots and screen sharing portals | xdg-desktop-portal backends; the file chooser through WPE-Node's dialogs | To do |

## On-screen keyboard

| Phosh feature | In X-DE | State |
| --- | --- | --- |
| A keyboard shown when a text field is focused (stevia or squeekboard) | An input-method keyboard rising over the navigation; X-DE shows and hides it as text fields take focus | To do (**daily** without a hardware keyboard) |
| Word completion | The keyboard's | To do |
| Layouts and switching between them | The keyboard's, set in Settings | To do |
| Hidden when a hardware keyboard is attached | The shell, from the input devices present | To do |

## Hardware

| Phosh feature | In X-DE | State |
| --- | --- | --- |
| Power button: blank and lock on a press, the power menu on a hold | The shell, from logind's power key handling | To do (**daily**) |
| Volume keys | The shell, setting the volume with the OSD | To do |
| Screen blanked after idle, with a dim first | The shell's idle handling, through the compositor's power management | To do (**daily**) |
| Rotation from the accelerometer | The window manager, from iio-sensor-proxy, turning river's output | To do |
| Proximity sensor blanking the screen in a call | The shell, from iio-sensor-proxy, while a call is active | To do (**daily**) |
| Automatic brightness from the light sensor | The shell, from iio-sensor-proxy | To do |
| Vibration and sounds for events (feedbackd) | The shell's feedback, by event | To do |
| Docked mode: a monitor or keyboard turns apps into windows | The window manager's desktop layout while docked | To do |
| External screens, each with its own scale | river's outputs, set by the window manager | To do |
| Scaling apps that cannot shrink to fit | The window manager, through river's window sizes | To do |
| Panel orientation read at start | The compositor | river's own; to check |
| Suspend with wake-ups for calls and messages | The system's sleep policy, outside the shell | Outside X-DE |

## Settings

| Phosh feature | In X-DE | State |
| --- | --- | --- |
| Mobile settings (phosh-mobile-settings): lock screen plugins, feedback, keyboard, compositor | X-DE's Settings | Navigation choice in Session; the rest to do |
| GNOME Settings' panels: Wi-Fi, mobile network and APNs, Bluetooth, sound, display, power | X-DE's Settings, through `desktop_controls`, or another settings app | To do |
| Wallpaper and accent colour | Settings, through Halon | To do |

## Apps that stay apps

Phosh's phone works with GNOME's mobile apps rather than doing their work itself. They run under X-DE unchanged, as
native Wayland apps: Calls for the dialer and the call screen, Chatty for messages, Contacts, the camera and the
settings apps. X-DE's part is the shell around them: the call in the status bar, answering while locked, and the
proximity sensor during a call.

## Order

The phone runs X-DE as its everyday shell once the **daily** rows are done. The first steps, in order:

1. X-DE's session on river on the phone, on the GPU, with the phone's surfaces: status bar, sheet, launcher, gesture
   handle and window switcher, moved from the preview into the session.
2. Locking: on idle, on the power button, with the phone's PIN pad.
3. The on-screen keyboard.
4. Prompts: polkit, network secrets, the SIM's PIN.
5. Calls: the status bar, answering while locked, the proximity sensor, and feedback for rings and messages.
6. Mobile data and signal, and the rest of the quick settings.
