/*
 * Structured NetHack engine host for NetHack Companion.
 *
 * This executable links libnh and converts the shim window-port callbacks
 * into newline-delimited JSON. It deliberately uses ordinary stdin/stdout
 * pipes rather than a PTY, so window resizing can never alter NetHack's
 * logical map or input state.
 */

#include "hack.h"
#include "func_tab.h"

#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

int nhmain(int argc, char **argv);
typedef void (*shim_callback_t)(const char *name, void *ret_ptr,
                                const char *fmt, ...);
void shim_graphics_set_callback(shim_callback_t cb);

static int next_window_id = 1;
static int window_types[256];

typedef struct engine_menu_entry {
    anything identifier;
    char accelerator;
    char group_accelerator;
    int attr;
    int color;
    unsigned int flags;
    char *text;
} engine_menu_entry;

typedef struct engine_menu {
    unsigned long behavior;
    char *prompt;
    engine_menu_entry *entries;
    size_t count;
    size_t capacity;
} engine_menu;

static engine_menu menus[256];

static char *
copy_string(const char *value)
{
    size_t size;
    char *copy;

    if (!value)
        value = "";
    size = strlen(value) + 1;
    copy = (char *) malloc(size);
    if (copy)
        memcpy(copy, value, size);
    return copy;
}

static void
clear_menu(int window)
{
    engine_menu *menu;
    size_t index;

    if (window < 0 || window >= (int) (sizeof menus / sizeof menus[0]))
        return;
    menu = &menus[window];
    for (index = 0; index < menu->count; ++index)
        free(menu->entries[index].text);
    free(menu->entries);
    free(menu->prompt);
    memset(menu, 0, sizeof *menu);
}

static engine_menu_entry *
append_menu_entry(int window)
{
    engine_menu *menu;
    engine_menu_entry *resized;
    size_t capacity;

    if (window < 0 || window >= (int) (sizeof menus / sizeof menus[0]))
        return NULL;
    menu = &menus[window];
    if (menu->count == menu->capacity) {
        capacity = menu->capacity ? menu->capacity * 2 : 16;
        resized = (engine_menu_entry *) realloc(
            menu->entries, capacity * sizeof *menu->entries);
        if (!resized)
            return NULL;
        menu->entries = resized;
        menu->capacity = capacity;
    }
    memset(&menu->entries[menu->count], 0, sizeof menu->entries[menu->count]);
    return &menu->entries[menu->count++];
}

static void
json_string(const char *value)
{
    const unsigned char *cursor = (const unsigned char *) (value ? value : "");

    putchar('"');
    while (*cursor) {
        switch (*cursor) {
        case '"':
            fputs("\\\"", stdout);
            break;
        case '\\':
            fputs("\\\\", stdout);
            break;
        case '\b':
            fputs("\\b", stdout);
            break;
        case '\f':
            fputs("\\f", stdout);
            break;
        case '\n':
            fputs("\\n", stdout);
            break;
        case '\r':
            fputs("\\r", stdout);
            break;
        case '\t':
            fputs("\\t", stdout);
            break;
        default:
            if (*cursor < 0x20)
                fprintf(stdout, "\\u%04x", (unsigned) *cursor);
            else
                putchar((int) *cursor);
            break;
        }
        ++cursor;
    }
    putchar('"');
}

static void
event_end(void)
{
    fputs("}\n", stdout);
    fflush(stdout);
}

static int
read_key(void)
{
    int key = fgetc(stdin);

    if (key == EOF)
        return '\033';
    return key;
}

static void
read_line(char *buffer, size_t capacity)
{
    size_t used = 0;
    int ch;

    if (!buffer || capacity == 0)
        return;
    while ((ch = fgetc(stdin)) != EOF) {
        if (ch == '\r' || ch == '\n')
            break;
        if (ch == '\b' || ch == 0x7f) {
            if (used)
                --used;
            continue;
        }
        if (used + 1 < capacity)
            buffer[used++] = (char) ch;
    }
    buffer[used] = '\0';
}

static void
emit_input_request(const char *kind, const char *prompt, const char *choices,
                   int default_key)
{
    fputs("{\"type\":\"input\",\"kind\":", stdout);
    json_string(kind);
    fputs(",\"prompt\":", stdout);
    json_string(prompt);
    fputs(",\"choices\":", stdout);
    json_string(choices);
    fprintf(stdout, ",\"defaultKey\":%d", default_key);
    event_end();
}

static void
bridge_callback(const char *name, void *ret_ptr, const char *fmt, ...)
{
    va_list args;

    (void) fmt;
    va_start(args, fmt);

    if (!strcmp(name, "shim_init_nhwindows")) {
        fputs("{\"type\":\"ready\"", stdout);
        event_end();
    } else if (!strcmp(name, "shim_player_selection")) {
        /* Role/race/gender/alignment are supplied in the player suffix. */
    } else if (!strcmp(name, "shim_askname")) {
        /* The host always supplies a non-generic player name. */
    } else if (!strcmp(name, "shim_create_nhwindow")) {
        int window_type = va_arg(args, int);
        int window = next_window_id++;

        if (window < (int) (sizeof window_types / sizeof window_types[0]))
            window_types[window] = window_type;
        *((int *) ret_ptr) = window;
        fprintf(stdout,
                "{\"type\":\"window\",\"action\":\"create\","
                "\"window\":%d,\"windowType\":%d",
                window, window_type);
        event_end();
    } else if (!strcmp(name, "shim_clear_nhwindow")) {
        int window = va_arg(args, int);

        fprintf(stdout,
                "{\"type\":\"window\",\"action\":\"clear\","
                "\"window\":%d",
                window);
        event_end();
    } else if (!strcmp(name, "shim_display_nhwindow")) {
        int window = va_arg(args, int);
        int blocking = va_arg(args, int);

        fprintf(stdout,
                "{\"type\":\"window\",\"action\":\"display\","
                "\"window\":%d,\"blocking\":%s",
                window, blocking ? "true" : "false");
        event_end();
        if (blocking) {
            emit_input_request("key", "", "", 0);
            (void) read_key();
        }
    } else if (!strcmp(name, "shim_destroy_nhwindow")) {
        int window = va_arg(args, int);

        clear_menu(window);
        fprintf(stdout,
                "{\"type\":\"window\",\"action\":\"destroy\","
                "\"window\":%d",
                window);
        event_end();
    } else if (!strcmp(name, "shim_curs")) {
        int window = va_arg(args, int);
        int x = va_arg(args, int);
        int y = va_arg(args, int);

        fprintf(stdout,
                "{\"type\":\"cursor\",\"window\":%d,\"x\":%d,"
                "\"y\":%d",
                window, x, y);
        event_end();
    } else if (!strcmp(name, "shim_putstr")) {
        int window = va_arg(args, int);
        int attr = va_arg(args, int);
        const char *text = va_arg(args, const char *);

        fprintf(stdout,
                "{\"type\":\"text\",\"window\":%d,\"attr\":%d,"
                "\"text\":",
                window, attr);
        json_string(text);
        event_end();
    } else if (!strcmp(name, "shim_display_file")) {
        const char *filename = va_arg(args, const char *);
        int complain = va_arg(args, int);
        FILE *document = fopen(filename, "r");
        char line[BUFSZ * 4];
        int first = 1;

        if (!document) {
            if (complain) {
                fputs("{\"type\":\"raw\",\"text\":", stdout);
                json_string("Unable to open requested NetHack document.");
                event_end();
            }
        } else {
            int page = 0;
            int key = ' ';

            while (key != '\033') {
                int line_count = 0;

                first = 1;
                fputs("{\"type\":\"document\",\"action\":\"show\","
                      "\"name\":", stdout);
                json_string(filename);
                fprintf(stdout, ",\"page\":%d,\"lines\":[", ++page);
                while (line_count < 18 && fgets(line, sizeof line, document)) {
                    size_t length = strlen(line);
                    while (length && (line[length - 1] == '\n'
                                      || line[length - 1] == '\r'))
                        line[--length] = '\0';
                    if (!first)
                        putchar(',');
                    first = 0;
                    json_string(line);
                    ++line_count;
                }
                fputs("]", stdout);
                event_end();
                if (line_count == 0 || feof(document))
                    break;
                emit_input_request("key", "Space: next page · Esc: close", "", 0);
                key = read_key();
            }
            fclose(document);
            if (key != '\033') {
                emit_input_request("key", "Press any key to close", "", 0);
                (void) read_key();
            }
            fputs("{\"type\":\"document\",\"action\":\"hide\"", stdout);
            event_end();
        }
    } else if (!strcmp(name, "shim_print_glyph")) {
        int window = va_arg(args, int);
        int x = va_arg(args, int);
        int y = va_arg(args, int);
        const glyph_info *glyph = va_arg(args, const glyph_info *);
        const glyph_info *background = va_arg(args, const glyph_info *);

        (void) background;
        fprintf(stdout,
                "{\"type\":\"glyph\",\"window\":%d,\"x\":%d,"
                "\"y\":%d,\"glyph\":%d,\"ttyChar\":%d,"
                "\"color\":%d,\"customColor\":%u,\"tile\":%d,"
                "\"flags\":%u,\"frameColor\":%u",
                window, x, y, glyph ? glyph->glyph : -1,
                glyph ? glyph->ttychar : ' ',
                glyph ? glyph->gm.sym.color : 0,
                glyph ? glyph->gm.customcolor : 0,
                glyph ? glyph->gm.tileidx : -1,
                glyph ? glyph->gm.glyphflags : 0,
                glyph ? glyph->framecolor : 0);
        event_end();
    } else if (!strcmp(name, "shim_raw_print")
               || !strcmp(name, "shim_raw_print_bold")) {
        const char *text = va_arg(args, const char *);

        fputs("{\"type\":\"raw\",\"text\":", stdout);
        json_string(text);
        event_end();
    } else if (!strcmp(name, "shim_start_menu")) {
        int window = va_arg(args, int);
        unsigned long behavior = va_arg(args, unsigned long);

        clear_menu(window);
        if (window >= 0
            && window < (int) (sizeof menus / sizeof menus[0]))
            menus[window].behavior = behavior;
        fprintf(stdout,
                "{\"type\":\"menu\",\"action\":\"start\","
                "\"window\":%d,\"behavior\":%lu",
                window, behavior);
        event_end();
    } else if (!strcmp(name, "shim_add_menu")) {
        int window = va_arg(args, int);
        const glyph_info *glyph = va_arg(args, const glyph_info *);
        const ANY_P *identifier = va_arg(args, const ANY_P *);
        int accelerator = va_arg(args, int);
        int group_accelerator = va_arg(args, int);
        int attr = va_arg(args, int);
        int color = va_arg(args, int);
        const char *text = va_arg(args, const char *);
        unsigned int flags = va_arg(args, unsigned int);
        engine_menu_entry *entry = append_menu_entry(window);

        (void) glyph;
        if (entry) {
            if (identifier)
                entry->identifier = *identifier;
            entry->accelerator = (char) accelerator;
            entry->group_accelerator = (char) group_accelerator;
            entry->attr = attr;
            entry->color = color;
            entry->flags = flags;
            entry->text = copy_string(text);
        }
    } else if (!strcmp(name, "shim_end_menu")) {
        int window = va_arg(args, int);
        const char *prompt = va_arg(args, const char *);
        engine_menu *menu = NULL;
        size_t index;

        if (window >= 0
            && window < (int) (sizeof menus / sizeof menus[0])) {
            menu = &menus[window];
            free(menu->prompt);
            menu->prompt = copy_string(prompt);
        }
        fprintf(stdout,
                "{\"type\":\"menu\",\"action\":\"end\","
                "\"window\":%d,\"prompt\":",
                window);
        json_string(prompt);
        fputs(",\"items\":[", stdout);
        if (menu) {
            for (index = 0; index < menu->count; ++index) {
                engine_menu_entry *entry = &menu->entries[index];
                if (index)
                    putchar(',');
                fprintf(stdout,
                        "{\"index\":%lu,\"selectable\":%s,"
                        "\"accelerator\":%d,\"groupAccelerator\":%d,"
                        "\"attr\":%d,\"color\":%d,\"flags\":%u,"
                        "\"text\":",
                        (unsigned long) index,
                        entry->identifier.a_void ? "true" : "false",
                        (unsigned char) entry->accelerator,
                        (unsigned char) entry->group_accelerator,
                        entry->attr, entry->color, entry->flags);
                json_string(entry->text);
                putchar('}');
            }
        }
        fputs("]", stdout);
        event_end();
    } else if (!strcmp(name, "shim_status_init")) {
        fputs("{\"type\":\"status\",\"action\":\"init\"", stdout);
        event_end();
    } else if (!strcmp(name, "shim_status_enablefield")) {
        int field = va_arg(args, int);
        const char *label = va_arg(args, const char *);
        const char *format = va_arg(args, const char *);
        int enabled = va_arg(args, int);

        fprintf(stdout,
                "{\"type\":\"status\",\"action\":\"enable\","
                "\"field\":%d,\"enabled\":%s,\"label\":",
                field, enabled ? "true" : "false");
        json_string(label);
        fputs(",\"format\":", stdout);
        json_string(format);
        event_end();
    } else if (!strcmp(name, "shim_status_update")) {
        int field = va_arg(args, int);
        void *value = va_arg(args, void *);
        int change = va_arg(args, int);
        int percentage = va_arg(args, int);
        int color = va_arg(args, int);
        unsigned long *masks = va_arg(args, unsigned long *);

        (void) masks;
        fprintf(stdout,
                "{\"type\":\"status\",\"action\":\"update\","
                "\"field\":%d,\"change\":%d,\"percentage\":%d,"
                "\"color\":%d,",
                field, change, percentage, color);
        if (field == BL_CONDITION)
            fprintf(stdout, "\"conditionMask\":%lu", (unsigned long) value);
        else {
            fputs("\"text\":", stdout);
            json_string((const char *) value);
        }
        event_end();
    } else if (!strcmp(name, "shim_nhgetch")) {
        emit_input_request("key", "", "", 0);
        *((int *) ret_ptr) = read_key();
    } else if (!strcmp(name, "shim_nh_poskey")) {
        coordxy *x = va_arg(args, coordxy *);
        coordxy *y = va_arg(args, coordxy *);
        int *modifier = va_arg(args, int *);

        if (x)
            *x = 0;
        if (y)
            *y = 0;
        if (modifier)
            *modifier = 0;
        emit_input_request("key", "", "", 0);
        *((int *) ret_ptr) = read_key();
    } else if (!strcmp(name, "shim_yn_function")) {
        const char *query = va_arg(args, const char *);
        const char *choices = va_arg(args, const char *);
        int default_key = va_arg(args, int);
        int answer;

        emit_input_request("choice", query, choices, default_key);
        answer = read_key();
        if ((answer == '\r' || answer == '\n') && default_key)
            answer = default_key;
        *((char *) ret_ptr) = (char) answer;
    } else if (!strcmp(name, "shim_getlin")) {
        const char *query = va_arg(args, const char *);
        char *buffer = va_arg(args, char *);

        emit_input_request("line", query, "", 0);
        read_line(buffer, BUFSZ);
    } else if (!strcmp(name, "shim_get_ext_cmd")) {
        char command[BUFSZ];
        int *matches = NULL;
        int match_count;

        emit_input_request("line", "Extended command (#)", "", 0);
        read_line(command, sizeof command);
        (void) mungspaces(command);
        match_count = command[0] == '\0' || command[0] == '\033'
                          ? -1
                          : extcmds_match(command,
                                          ECM_IGNOREAC | ECM_EXACTMATCH,
                                          &matches);
        *((int *) ret_ptr) = match_count == 1 ? matches[0] : -1;
        free(matches);
    } else if (!strcmp(name, "shim_doprev_message")) {
        *((int *) ret_ptr) = 0;
    } else if (!strcmp(name, "shim_message_menu")) {
        int letter = va_arg(args, int);
        int how = va_arg(args, int);
        const char *message = va_arg(args, const char *);

        (void) how;
        emit_input_request("choice", message, "", letter);
        *((char *) ret_ptr) = (char) read_key();
    } else if (!strcmp(name, "shim_select_menu")) {
        int window = va_arg(args, int);
        int how = va_arg(args, int);
        MENU_ITEM_P **selected = va_arg(args, MENU_ITEM_P **);
        engine_menu *menu = NULL;
        engine_menu_entry *choice = NULL;
        unsigned char *picked = NULL;
        size_t index;
        int key;

        if (selected)
            *selected = NULL;
        if (window >= 0
            && window < (int) (sizeof menus / sizeof menus[0]))
            menu = &menus[window];
        fprintf(stdout,
                "{\"type\":\"menu\",\"action\":\"select\","
                "\"window\":%d,\"how\":%d,\"prompt\":",
                window, how);
        json_string(menu ? menu->prompt : "");
        event_end();
        emit_input_request("menu", menu ? menu->prompt : "", "", 0);
        key = 0;
        if (how == PICK_ANY && menu) {
            picked = (unsigned char *) calloc(menu->count, sizeof *picked);
            if (picked) {
                for (index = 0; index < menu->count; ++index)
                    picked[index] = (menu->entries[index].flags
                                     & MENU_ITEMFLAGS_SELECTED)
                                        ? 1
                                        : 0;
            }
            while (picked) {
                int matched = 0;

                key = read_key();
                if (key == '\033' || key == '\r' || key == '\n')
                    break;
                for (index = 0; index < menu->count; ++index) {
                    engine_menu_entry *entry = &menu->entries[index];
                    int is_match;

                    if (!entry->identifier.a_void)
                        continue;
                    is_match = entry->accelerator == key
                               || (entry->group_accelerator
                                   && entry->group_accelerator == key);
                    if (!is_match)
                        continue;
                    picked[index] = !picked[index];
                    fprintf(stdout,
                            "{\"type\":\"menu\",\"action\":\"toggle\","
                            "\"window\":%d,\"index\":%lu,"
                            "\"selected\":%s",
                            window, (unsigned long) index,
                            picked[index] ? "true" : "false");
                    event_end();
                    matched = 1;
                    if (entry->accelerator == key)
                        break;
                }
                if (!matched)
                    continue;
            }
        } else {
            key = read_key();
        }
        if (key == '\033') {
            *((int *) ret_ptr) = -1;
        } else if (how == PICK_ANY && menu && picked && selected) {
            int count = 0;
            int output_index = 0;

            for (index = 0; index < menu->count; ++index)
                if (picked[index])
                    ++count;
            if (count > 0) {
                *selected = (MENU_ITEM_P *) malloc(
                    (size_t) count * sizeof **selected);
                if (*selected) {
                    for (index = 0; index < menu->count; ++index) {
                        if (!picked[index])
                            continue;
                        (*selected)[output_index].item =
                            menu->entries[index].identifier;
                        (*selected)[output_index].count = -1L;
                        (*selected)[output_index].itemflags =
                            menu->entries[index].flags;
                        ++output_index;
                    }
                    *((int *) ret_ptr) = count;
                } else {
                    *((int *) ret_ptr) = 0;
                }
            } else {
                *((int *) ret_ptr) = 0;
            }
        } else if (how == PICK_NONE) {
            *((int *) ret_ptr) = 0;
        } else if (menu) {
            for (index = 0; index < menu->count; ++index) {
                engine_menu_entry *entry = &menu->entries[index];
                if (!entry->identifier.a_void)
                    continue;
                if (entry->accelerator == key
                    || (entry->group_accelerator
                        && entry->group_accelerator == key)) {
                    choice = entry;
                    break;
                }
            }
            if (!choice && (key == '\r' || key == '\n')) {
                for (index = 0; index < menu->count; ++index) {
                    if (menu->entries[index].identifier.a_void) {
                        choice = &menu->entries[index];
                        break;
                    }
                }
            }
            if (choice && selected) {
                *selected = (MENU_ITEM_P *) malloc(sizeof **selected);
                if (*selected) {
                    (*selected)[0].item = choice->identifier;
                    (*selected)[0].count = -1L;
                    (*selected)[0].itemflags = choice->flags;
                    *((int *) ret_ptr) = 1;
                } else {
                    *((int *) ret_ptr) = 0;
                }
            } else {
                *((int *) ret_ptr) = 0;
            }
        } else {
            *((int *) ret_ptr) = 0;
        }
        free(picked);
    } else if (!strcmp(name, "shim_getmsghistory")
               || !strcmp(name, "shim_get_color_string")) {
        *((char **) ret_ptr) = NULL;
    } else if (!strcmp(name, "set_shim_font_name")) {
        *((short *) ret_ptr) = 0;
    } else if (!strcmp(name, "shim_ctrl_nhwindow")) {
        *((void **) ret_ptr) = NULL;
    }

    va_end(args);
}

int
main(int argc, char **argv)
{
    char player_arg[512];
    char *game_argv[4];
    const char *player;

    player = argc >= 2 ? argv[1] : "Companion-Wizard-human-male-neutral";
    snprintf(player_arg, sizeof player_arg, "-u%s", player);

    game_argv[0] = "nethack-companion-engine";
    game_argv[1] = player_arg;
    game_argv[2] = "-@";
    game_argv[3] = NULL;

    setvbuf(stdout, NULL, _IONBF, 0);
    shim_graphics_set_callback(bridge_callback);
    return nhmain(3, game_argv);
}
