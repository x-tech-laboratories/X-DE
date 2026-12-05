project('wpe-node-shell-module', 'c',
  version: '0.1.0',
  default_options: ['c_std=gnu17', 'warning_level=3', 'werror=true'])

# The host module SDK, from wpe-node-host's dev output; it brings WPE Platform and json-glib.
dependencies = [
  dependency('wpe-node-host-module'),
  dependency('wpe-platform-wayland-2.0'),
  dependency('wayland-client'),
  dependency('gmodule-2.0'),
  dependency('xkbcommon'),
]

scanner = find_program(dependency('wayland-scanner', native: true).get_variable('wayland_scanner'))
protocols_dir = dependency('wayland-protocols').get_variable('pkgdatadir')
protocols = {
  'wlr-layer-shell-unstable-v1': files('protocols/wlr-layer-shell-unstable-v1.xml'),
  'ext-session-lock-v1': protocols_dir / 'staging/ext-session-lock/ext-session-lock-v1.xml',
  # layer-shell's get_popup names xdg_popup, so its interface has to be here too.
  'xdg-shell': protocols_dir / 'stable/xdg-shell/xdg-shell.xml',
}
generated = []
foreach name, xml : protocols
  generated += custom_target(name + '-code', input: xml, output: name + '-protocol.c', command: [scanner, 'private-code', '@INPUT@', '@OUTPUT@'])
  generated += custom_target(name + '-header', input: xml, output: name + '-client-protocol.h', command: [scanner, 'client-header', '@INPUT@', '@OUTPUT@'])
endforeach

shared_module('wpe-node-shell', 'shell_module.c', generated,
  dependencies: dependencies,
  install: true,
  install_dir: get_option('libdir') / 'wpe-node-host')
