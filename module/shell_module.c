// A wpe-node-host module for a desktop shell: windows whose `wpeNode.shell` settings ask for it become wlr-layer-shell
// surfaces (panels, docks, backgrounds, overlays) or ext-session-lock surfaces (lock screens), and the shell can lock
// and unlock the session.
//
// Shell settings, BrowserWindow's `wpeNode.shell`:
//   { "role": "layer", "layer": "background" | "bottom" | "top" | "overlay",
//     "anchor": ["top" | "bottom" | "left" | "right", ...], "exclusive_zone": n, "keyboard": "none" | "exclusive" |
//     "on_demand", "margin": [top, right, bottom, left], "namespace": "..." }
//   { "role": "lock", "screen": display id }   a lock screen on one screen, while the session is locked
// Requests, `wpeNode.shellRequest(...)`:
//   { "lock": true }     asks the compositor to lock the session; answers { "state" }
//   { "unlock": true }   unlocks it, or gives up a lock not yet granted; answers { "state" }
//   { "state": true }    answers { "state", "screens": [ids] }
// Events, `wpeNode.on("shell-event", ...)`, to the app that asked for the lock:
//   { "lock": "locked" }     the compositor locked the session: only lock screens show now
//   { "lock": "finished" }   it refused the lock, or ended it itself
//   { "lock": "unlocked" }   the app unlocked it
//   { "screens": [ids] }     screens came or went while locked; each needs a lock screen
//
// A layer surface's state goes out in one commit as its toplevel is made, before the page draws, so surfaces sharing
// a layer claim their exclusive zones in the order the shell shows them. If the shell's process ends while the session
// is locked, it stays locked, as ext-session-lock requires.

#include <gmodule.h>
#include <wayland-client.h>
#include <wpe/wayland/wpe-wayland.h>
#include <wpe-node-host/module.h>

#include "ext-session-lock-v1-client-protocol.h"
// The protocol names an argument namespace, a C++ keyword; harmless in C.
#include "wlr-layer-shell-unstable-v1-client-protocol.h"

#define SURFACE_KEY "wpe-node-shell-surface"

typedef enum { UNLOCKED, LOCKING, LOCKED } LockState;

typedef struct {
    const WpeNodeHostApi *host;
    WPEDisplay *display;
    struct wl_display *wl_display;
    struct zwlr_layer_shell_v1 *layer_shell;
    struct ext_session_lock_manager_v1 *lock_manager;
    struct ext_session_lock_v1 *lock;
    LockState lock_state;
    char *lock_owner;            // the app that asked for the lock, which hears its events
} Shell;

typedef enum { ROLE_LAYER, ROLE_LOCK } Role;

// What a toplevel this module made carries, freed with it.
typedef struct {
    Shell *shell;
    WPEToplevel *toplevel;       // borrowed: this lives as the toplevel's data
    Role role;
    struct zwlr_layer_surface_v1 *layer_surface;
    struct ext_session_lock_surface_v1 *lock_surface;
    guint layer;
    guint32 screen;
} Surface;

// ============================================================================
// Settings
// ============================================================================

static const char *string_of(JsonObject *object, const char *name) {
    JsonNode *node = object ? json_object_get_member(object, name) : NULL;
    return node && JSON_NODE_HOLDS_VALUE(node) && json_node_get_value_type(node) == G_TYPE_STRING ? json_node_get_string(node) : NULL;
}

static gint64 int_of(JsonObject *object, const char *name, gint64 fallback) {
    JsonNode *node = object ? json_object_get_member(object, name) : NULL;
    if (!node || !JSON_NODE_HOLDS_VALUE(node) || json_node_get_value_type(node) == G_TYPE_STRING)
        return fallback;
    return json_node_get_int(node);
}

static gboolean role_of(JsonObject *shell, Role *role) {
    const char *name = string_of(shell, "role");
    if (g_strcmp0(name, "layer") == 0)
        *role = ROLE_LAYER;
    else if (g_strcmp0(name, "lock") == 0)
        *role = ROLE_LOCK;
    else
        return FALSE;
    return TRUE;
}

static guint layer_of(JsonObject *shell) {
    static const char *const layers[] = {"background", "bottom", "top", "overlay"};
    const char *layer = string_of(shell, "layer");
    for (guint index = 0; layer && index < G_N_ELEMENTS(layers); index++)
        if (g_str_equal(layer, layers[index]))
            return index;
    return ZWLR_LAYER_SHELL_V1_LAYER_TOP;
}

static guint32 anchor_of(JsonObject *shell) {
    static const char *const edges[] = {"top", "bottom", "left", "right"};
    JsonNode *node = json_object_get_member(shell, "anchor");
    JsonArray *anchor = node && JSON_NODE_HOLDS_ARRAY(node) ? json_node_get_array(node) : NULL;
    guint32 bits = 0;
    for (guint index = 0; anchor && index < json_array_get_length(anchor); index++) {
        JsonNode *edge = json_array_get_element(anchor, index);
        if (!JSON_NODE_HOLDS_VALUE(edge) || json_node_get_value_type(edge) != G_TYPE_STRING)
            continue;
        for (guint bit = 0; bit < G_N_ELEMENTS(edges); bit++)
            if (g_str_equal(json_node_get_string(edge), edges[bit]))
                bits |= 1u << bit;
    }
    return bits;
}

// Sends a layer surface's whole state and commits it, at the window's size; a side anchored at both ends is
// stretched by the compositor, which a size of zero asks for.
static void apply_layer_state(Surface *surface, JsonObject *shell, int width, int height) {
    struct zwlr_layer_surface_v1 *layer_surface = surface->layer_surface;
    guint32 anchor = anchor_of(shell);
    zwlr_layer_surface_v1_set_anchor(layer_surface, anchor);
    zwlr_layer_surface_v1_set_exclusive_zone(layer_surface, (int32_t)CLAMP(int_of(shell, "exclusive_zone", 0), -1, 16384));

    int margin[4] = {0, 0, 0, 0};
    JsonNode *node = json_object_get_member(shell, "margin");
    JsonArray *margins = node && JSON_NODE_HOLDS_ARRAY(node) ? json_node_get_array(node) : NULL;
    for (guint index = 0; margins && index < 4 && index < json_array_get_length(margins); index++) {
        JsonNode *value = json_array_get_element(margins, index);
        if (JSON_NODE_HOLDS_VALUE(value) && json_node_get_value_type(value) != G_TYPE_STRING)
            margin[index] = (int)CLAMP(json_node_get_int(value), -16384, 16384);
    }
    zwlr_layer_surface_v1_set_margin(layer_surface, margin[0], margin[1], margin[2], margin[3]);

    const char *keyboard = string_of(shell, "keyboard");
    guint32 interactivity = g_strcmp0(keyboard, "exclusive") == 0   ? ZWLR_LAYER_SURFACE_V1_KEYBOARD_INTERACTIVITY_EXCLUSIVE
                            : g_strcmp0(keyboard, "on_demand") == 0 ? ZWLR_LAYER_SURFACE_V1_KEYBOARD_INTERACTIVITY_ON_DEMAND
                                                                    : ZWLR_LAYER_SURFACE_V1_KEYBOARD_INTERACTIVITY_NONE;
    if (interactivity == ZWLR_LAYER_SURFACE_V1_KEYBOARD_INTERACTIVITY_ON_DEMAND &&
        zwlr_layer_surface_v1_get_version(layer_surface) < ZWLR_LAYER_SURFACE_V1_KEYBOARD_INTERACTIVITY_ON_DEMAND_SINCE_VERSION)
        interactivity = ZWLR_LAYER_SURFACE_V1_KEYBOARD_INTERACTIVITY_EXCLUSIVE;
    zwlr_layer_surface_v1_set_keyboard_interactivity(layer_surface, interactivity);

    gboolean fills_width = (anchor & 12) == 12, fills_height = (anchor & 3) == 3;
    zwlr_layer_surface_v1_set_size(layer_surface, fills_width ? 0 : (guint32)MAX(width, 1), fills_height ? 0 : (guint32)MAX(height, 1));
    // WPE holds the page's size until the compositor configures the surface; meanwhile it is the window's.
    wpe_toplevel_resize(surface->toplevel, width, height);
    wl_surface_commit(wpe_toplevel_wayland_get_wl_surface(WPE_TOPLEVEL_WAYLAND(surface->toplevel)));
}

// ============================================================================
// Surfaces
// ============================================================================

static void surface_free(Surface *surface) {
    g_clear_pointer(&surface->layer_surface, zwlr_layer_surface_v1_destroy);
    g_clear_pointer(&surface->lock_surface, ext_session_lock_surface_v1_destroy);
    g_free(surface);
}

static void configured(Surface *surface, guint32 width, guint32 height) {
    if (width && height)
        wpe_toplevel_resize(surface->toplevel, (int)width, (int)height);
    wpe_toplevel_wayland_role_configured(WPE_TOPLEVEL_WAYLAND(surface->toplevel));
}

static void on_layer_configure(void *data, struct zwlr_layer_surface_v1 *layer_surface, uint32_t serial, uint32_t width, uint32_t height) {
    zwlr_layer_surface_v1_ack_configure(layer_surface, serial);
    configured(data, width, height);
}

static void on_layer_closed(void *data, struct zwlr_layer_surface_v1 *layer_surface) {
    (void)layer_surface;
    Surface *surface = data;
    wpe_toplevel_closed(surface->toplevel);
}

static const struct zwlr_layer_surface_v1_listener layer_listener = {
    .configure = on_layer_configure,
    .closed = on_layer_closed,
};

static void on_lock_configure(void *data, struct ext_session_lock_surface_v1 *lock_surface, uint32_t serial, uint32_t width, uint32_t height) {
    ext_session_lock_surface_v1_ack_configure(lock_surface, serial);
    configured(data, width, height);
}

static const struct ext_session_lock_surface_v1_listener lock_surface_listener = {
    .configure = on_lock_configure,
};

static WPEScreen *screen_by_id(Shell *shell, guint32 id) {
    for (guint index = 0; index < wpe_display_get_n_screens(shell->display); index++) {
        WPEScreen *screen = wpe_display_get_screen(shell->display, index);
        if (screen && wpe_screen_get_id(screen) == id)
            return screen;
    }
    return NULL;
}

static WPEToplevel *create_toplevel(WpeNodeHostModule *module, WPEDisplay *display, const char *app_id, JsonObject *settings,
                                    int width, int height) {
    Shell *shell = module->data;
    Role role;
    if (!WPE_IS_DISPLAY_WAYLAND(display) || !role_of(settings, &role))
        return NULL;

    WPEScreen *screen = NULL;
    if (role == ROLE_LAYER && !shell->layer_shell) {
        g_warning("The compositor has no wlr-layer-shell; the shell window is an ordinary window");
        return NULL;
    }
    if (role == ROLE_LOCK) {
        screen = screen_by_id(shell, (guint32)int_of(settings, "screen", 0));
        // A lock screen shows only while the lock is held; without it there is nothing to make.
        if (!shell->lock || !screen || !WPE_IS_SCREEN_WAYLAND(screen)) {
            g_warning("A lock screen needs a session lock and one of the screens; the window is an ordinary window");
            return NULL;
        }
    }

    WPEToplevel *toplevel = WPE_TOPLEVEL(g_object_new(WPE_TYPE_TOPLEVEL_WAYLAND, "display", display, "max-views", 1, "app-id", app_id,
                                                      "external-role", TRUE, NULL));
    Surface *surface = g_new0(Surface, 1);
    surface->shell = shell;
    surface->toplevel = toplevel;
    surface->role = role;
    g_object_set_data_full(G_OBJECT(toplevel), SURFACE_KEY, surface, (GDestroyNotify)surface_free);
    struct wl_surface *wl_surface = wpe_toplevel_wayland_get_wl_surface(WPE_TOPLEVEL_WAYLAND(toplevel));

    if (role == ROLE_LAYER) {
        surface->layer = layer_of(settings);
        const char *name = string_of(settings, "namespace");
        surface->layer_surface = zwlr_layer_shell_v1_get_layer_surface(shell->layer_shell, wl_surface, NULL, surface->layer, name ? name : app_id);
        zwlr_layer_surface_v1_add_listener(surface->layer_surface, &layer_listener, surface);
        apply_layer_state(surface, settings, width, height);
    } else {
        surface->screen = wpe_screen_get_id(screen);
        wpe_toplevel_resize(toplevel, wpe_screen_get_width(screen), wpe_screen_get_height(screen));
        surface->lock_surface = ext_session_lock_v1_get_lock_surface(shell->lock, wl_surface, wpe_screen_wayland_get_wl_output(WPE_SCREEN_WAYLAND(screen)));
        ext_session_lock_surface_v1_add_listener(surface->lock_surface, &lock_surface_listener, surface);
    }
    wl_display_flush(shell->wl_display);
    return toplevel;
}

static gboolean update_toplevel(WpeNodeHostModule *module, WPEToplevel *toplevel, JsonObject *settings, int width, int height) {
    (void)module;
    Surface *surface = g_object_get_data(G_OBJECT(toplevel), SURFACE_KEY);
    Role role;
    if (!surface || !settings || !role_of(settings, &role) || role != surface->role)
        return FALSE;
    if (role == ROLE_LOCK)
        // Always its screen's size; a lock screen on another screen is a new surface.
        return (guint32)int_of(settings, "screen", 0) == surface->screen;

    guint layer = layer_of(settings);
    if (layer != surface->layer) {
        if (zwlr_layer_surface_v1_get_version(surface->layer_surface) < ZWLR_LAYER_SURFACE_V1_SET_LAYER_SINCE_VERSION)
            return FALSE;
        zwlr_layer_surface_v1_set_layer(surface->layer_surface, layer);
        surface->layer = layer;
    }
    apply_layer_state(surface, settings, width, height);
    wl_display_flush(surface->shell->wl_display);
    return TRUE;
}

// The window is hiding or closing: the role ends before WPE takes the page off, which a lock surface does not allow.
static void release_toplevel(WpeNodeHostModule *module, WPEToplevel *toplevel) {
    Shell *shell = module->data;
    Surface *surface = g_object_get_data(G_OBJECT(toplevel), SURFACE_KEY);
    if (!surface)
        return;
    g_clear_pointer(&surface->layer_surface, zwlr_layer_surface_v1_destroy);
    g_clear_pointer(&surface->lock_surface, ext_session_lock_surface_v1_destroy);
    wl_display_flush(shell->wl_display);
}

// ============================================================================
// The session lock
// ============================================================================

static const char *const state_names[] = {"unlocked", "locking", "locked"};

static void send_to_owner(Shell *shell, const char *member, JsonNode *value) {
    if (!shell->lock_owner) {
        json_node_unref(value);
        return;
    }
    JsonObject *event = json_object_new();
    json_object_set_member(event, member, value);
    JsonNode *node = json_node_new(JSON_NODE_OBJECT);
    json_node_take_object(node, event);
    shell->host->send_event(shell->lock_owner, node);
}

static JsonNode *string_node(const char *value) {
    JsonNode *node = json_node_new(JSON_NODE_VALUE);
    json_node_set_string(node, value);
    return node;
}

static JsonNode *screen_ids(Shell *shell) {
    JsonArray *ids = json_array_new();
    for (guint index = 0; index < wpe_display_get_n_screens(shell->display); index++) {
        WPEScreen *screen = wpe_display_get_screen(shell->display, index);
        if (screen)
            json_array_add_int_element(ids, wpe_screen_get_id(screen));
    }
    JsonNode *node = json_node_new(JSON_NODE_ARRAY);
    json_node_take_array(node, ids);
    return node;
}

static void on_locked(void *data, struct ext_session_lock_v1 *lock) {
    (void)lock;
    Shell *shell = data;
    shell->lock_state = LOCKED;
    send_to_owner(shell, "lock", string_node("locked"));
}

static void on_finished(void *data, struct ext_session_lock_v1 *lock) {
    Shell *shell = data;
    // Refused, or ended by the compositor: the object goes the way its state allows.
    if (shell->lock_state == LOCKED)
        ext_session_lock_v1_unlock_and_destroy(lock);
    else
        ext_session_lock_v1_destroy(lock);
    shell->lock = NULL;
    shell->lock_state = UNLOCKED;
    send_to_owner(shell, "lock", string_node("finished"));
    g_clear_pointer(&shell->lock_owner, g_free);
}

static const struct ext_session_lock_v1_listener lock_listener = {
    .locked = on_locked,
    .finished = on_finished,
};

static void on_screens_changed(WPEDisplay *display, WPEScreen *screen, Shell *shell) {
    (void)display;
    (void)screen;
    if (shell->lock)
        send_to_owner(shell, "screens", screen_ids(shell));
}

static JsonNode *state_answer(Shell *shell) {
    JsonObject *answer = json_object_new();
    json_object_set_string_member(answer, "state", state_names[shell->lock_state]);
    json_object_set_member(answer, "screens", screen_ids(shell));
    JsonNode *node = json_node_new(JSON_NODE_OBJECT);
    json_node_take_object(node, answer);
    return node;
}

static JsonNode *request(WpeNodeHostModule *module, const char *app_id, JsonObject *request, GError **error) {
    Shell *shell = module->data;
    if (json_object_has_member(request, "lock")) {
        if (!shell->lock_manager) {
            g_set_error_literal(error, G_IO_ERROR, G_IO_ERROR_NOT_SUPPORTED, "The compositor has no ext-session-lock");
            return NULL;
        }
        if (shell->lock) {
            g_set_error_literal(error, G_IO_ERROR, G_IO_ERROR_EXISTS, "The session is already locked, or being locked");
            return NULL;
        }
        shell->lock = ext_session_lock_manager_v1_lock(shell->lock_manager);
        ext_session_lock_v1_add_listener(shell->lock, &lock_listener, shell);
        shell->lock_state = LOCKING;
        g_free(shell->lock_owner);
        shell->lock_owner = g_strdup(app_id);
        wl_display_flush(shell->wl_display);
    } else if (json_object_has_member(request, "unlock")) {
        if (shell->lock && g_strcmp0(shell->lock_owner, app_id) != 0) {
            g_set_error_literal(error, G_IO_ERROR, G_IO_ERROR_PERMISSION_DENIED, "Another app holds the session lock");
            return NULL;
        }
        if (shell->lock) {
            if (shell->lock_state == LOCKED)
                ext_session_lock_v1_unlock_and_destroy(shell->lock);
            else
                ext_session_lock_v1_destroy(shell->lock);
            shell->lock = NULL;
            shell->lock_state = UNLOCKED;
            wl_display_flush(shell->wl_display);
            send_to_owner(shell, "lock", string_node("unlocked"));
            g_clear_pointer(&shell->lock_owner, g_free);
        }
    } else if (!json_object_has_member(request, "state")) {
        g_set_error_literal(error, G_IO_ERROR, G_IO_ERROR_INVALID_ARGUMENT, "Ask for lock, unlock or state");
        return NULL;
    }
    return state_answer(shell);
}

// ============================================================================
// Starting
// ============================================================================

static void on_global(void *data, struct wl_registry *registry, uint32_t name, const char *interface, uint32_t version) {
    Shell *shell = data;
    if (g_str_equal(interface, zwlr_layer_shell_v1_interface.name))
        shell->layer_shell = wl_registry_bind(registry, name, &zwlr_layer_shell_v1_interface, MIN(version, 4));
    else if (g_str_equal(interface, ext_session_lock_manager_v1_interface.name))
        shell->lock_manager = wl_registry_bind(registry, name, &ext_session_lock_manager_v1_interface, 1);
}

static void on_global_remove(void *data, struct wl_registry *registry, uint32_t name) {
    (void)data;
    (void)registry;
    (void)name;
}

static const struct wl_registry_listener registry_listener = {
    .global = on_global,
    .global_remove = on_global_remove,
};

G_MODULE_EXPORT gboolean wpe_node_host_module_init(WpeNodeHostModule *module, const WpeNodeHostApi *host, GError **error) {
    (void)error;
    Shell *shell = g_new0(Shell, 1);
    shell->host = host;
    module->api_version = WPE_NODE_HOST_MODULE_API_VERSION;
    module->name = "desktop shell";
    module->data = shell;
    module->request = request;

    // Away from Wayland (a headless daemon, say) there are no shell surfaces; requests still answer.
    shell->display = wpe_display_get_default();
    if (!shell->display || !WPE_IS_DISPLAY_WAYLAND(shell->display))
        return TRUE;
    shell->wl_display = wpe_display_wayland_get_wl_display(WPE_DISPLAY_WAYLAND(shell->display));
    struct wl_registry *registry = wl_display_get_registry(shell->wl_display);
    wl_registry_add_listener(registry, &registry_listener, shell);
    wl_display_roundtrip(shell->wl_display);
    g_signal_connect(shell->display, "screen-added", G_CALLBACK(on_screens_changed), shell);
    g_signal_connect(shell->display, "screen-removed", G_CALLBACK(on_screens_changed), shell);
    module->create_toplevel = create_toplevel;
    module->update_toplevel = update_toplevel;
    module->release_toplevel = release_toplevel;
    return TRUE;
}
