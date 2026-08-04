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

#define ENGINE_HISTORY_LIMIT 200

static char *message_history[ENGINE_HISTORY_LIMIT];
static size_t message_history_count;
static size_t message_history_cursor;
static char current_message[COLBUFSZ * 2];

typedef struct engine_menu_entry {
    anything identifier;
    glyph_info glyph;
    int has_glyph;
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
remember_message(const char *value)
{
    size_t index;

    if (!value || !*value)
        return;
    if (message_history_count == ENGINE_HISTORY_LIMIT) {
        free(message_history[0]);
        for (index = 1; index < message_history_count; ++index)
            message_history[index - 1] = message_history[index];
        --message_history_count;
    }
    message_history[message_history_count] = copy_string(value);
    if (message_history[message_history_count])
        ++message_history_count;
}

static void
assign_menu_accelerators(engine_menu *menu)
{
    static const char candidates[] =
        "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
    unsigned char used[256] = { 0 };
    size_t index, candidate = 0;

    if (!menu)
        return;
    for (index = 0; index < menu->count; ++index) {
        engine_menu_entry *entry = &menu->entries[index];
        if (entry->identifier.a_void && entry->accelerator)
            used[(unsigned char) entry->accelerator] = 1;
    }
    for (index = 0; index < menu->count; ++index) {
        engine_menu_entry *entry = &menu->entries[index];
        if (!entry->identifier.a_void || entry->accelerator)
            continue;
        while (candidates[candidate]
               && used[(unsigned char) candidates[candidate]])
            ++candidate;
        if (!candidates[candidate])
            break;
        entry->accelerator = candidates[candidate];
        used[(unsigned char) entry->accelerator] = 1;
        ++candidate;
    }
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
    /* Line framing wakes Windows text pipes without leaking the terminator. */
    static unsigned char packet[65536];
    static size_t packet_size, packet_offset;
    char header[32];
    size_t header_size, expected;
    int ch;

    while (packet_offset >= packet_size) {
        header_size = 0;
        while ((ch = fgetc(stdin)) != EOF && ch != ':') {
            if (ch >= '0' && ch <= '9' && header_size + 1 < sizeof header)
                header[header_size++] = (char) ch;
            else if (ch != '\r' && ch != '\n')
                header_size = 0;
        }
        if (ch == EOF || header_size == 0)
            return '\033';
        header[header_size] = '\0';
        expected = (size_t) strtoul(header, NULL, 10);
        if (expected == 0 || expected > sizeof packet)
            return '\033';
        if (fread(packet, 1, expected, stdin) != expected)
            return '\033';
        ch = fgetc(stdin);
        if (ch == '\r')
            (void) fgetc(stdin);
        else if (ch != '\n' && ch != EOF)
            return '\033';
        packet_size = expected;
        packet_offset = 0;
    }
    return (int) packet[packet_offset++];
}

static void
emit_input_update(const char *value)
{
    fputs("{\"type\":\"input\",\"action\":\"update\",\"value\":",
          stdout);
    json_string(value);
    event_end();
}

static void
emit_live_message(const char *value)
{
    fputs("{\"type\":\"message\",\"text\":", stdout);
    json_string(value);
    event_end();
}

static void
read_line(char *buffer, size_t capacity)
{
    size_t used = 0;
    int ch;

    if (!buffer || capacity == 0)
        return;
    for (;;) {
        ch = read_key();
        if (ch == '\r' || ch == '\n')
            break;
        if (ch == '\b') {
            if (used)
                --used;
        } else if (ch == 0x15 || ch == 0x7f) {
            used = 0;
        } else if (ch == '\033') {
            if (used) {
                used = 0;
            } else {
                buffer[0] = '\033';
                used = 1;
                break;
            }
        } else if (ch >= ' ' && ch != 0x7f
                   && used + 1 < capacity && used < COLNO - 1) {
            buffer[used++] = (char) ch;
        }
        buffer[used] = '\0';
        emit_input_update(buffer);
    }
    buffer[used] = '\0';
}

static int
read_extended_command(void)
{
    char typed[BUFSZ];
    char display[BUFSZ];
    size_t used = 0;
    int ch, *matches = NULL, match_count;

    typed[0] = '\0';
    for (;;) {
        ch = read_key();
        if (ch == '\r' || ch == '\n')
            break;
        if (ch == '\b') {
            if (used)
                --used;
        } else if (ch == 0x15 || ch == 0x7f) {
            used = 0;
        } else if (ch == '\033') {
            if (used)
                used = 0;
            else
                return -1;
        } else if (ch >= ' ' && ch != 0x7f
                   && used + 1 < sizeof typed && used < COLNO - 1) {
            typed[used++] = (char) ch;
        }
        typed[used] = '\0';
        Strcpy(display, typed);
        match_count = typed[0]
                          ? extcmds_match(typed, ECM_NOFLAGS, &matches)
                          : 0;
        if (match_count == 1) {
            struct ext_func_tab *entry = extcmds_getentry(matches[0]);
            if (entry && entry->ef_txt)
                Strcpy(display, entry->ef_txt);
        }
        emit_input_update(display);
    }

    if (!typed[0])
        return -1;
    match_count = extcmds_match(typed, ECM_NOFLAGS, &matches);
    if (match_count == 1)
        return matches[0];
    match_count = extcmds_match(typed, ECM_IGNOREAC | ECM_EXACTMATCH,
                                &matches);
    return match_count == 1 ? matches[0] : -1;
}

static void
finish_input(void)
{
    fputs("{\"type\":\"input\",\"action\":\"close\"", stdout);
    event_end();
}

static int
read_dismiss_key(void)
{
    int key;

    do {
        key = read_key();
    } while (key != ' ' && key != '\n' && key != '\r' && key != '\033');
    return key;
}

static int
read_dismiss_or_key(int default_key)
{
    int key;

    for (;;) {
        key = read_key();
        if (key == ' ' || key == '\n' || key == '\r' || key == '\033'
            || (default_key && key == default_key))
            return key;
    }
}

static int
read_choice(const char *choices, int default_key)
{
    int answer, preserve_case = 0;
    const char *choice;

    if (!choices || !*choices) {
        answer = read_key();
        if ((answer == '\r' || answer == '\n' || answer == ' ')
            && default_key)
            return default_key;
        return answer;
    }

    for (choice = choices; *choice; ++choice) {
        if (*choice >= 'A' && *choice <= 'Z') {
            preserve_case = 1;
            break;
        }
    }

    for (;;) {
        answer = read_key();
        if (!preserve_case)
            answer = lowc((char) answer);
        if (answer == '\033') {
            if (strchr(choices, 'q'))
                return 'q';
            if (strchr(choices, 'n'))
                return 'n';
            return default_key;
        }
        if (answer == '\r' || answer == '\n' || answer == ' ') {
            return default_key;
        }
        if (strchr(choices, '#')
            && (answer == '#' || (answer >= '0' && answer <= '9'))) {
            long value = answer == '#' ? 0L : (long) (answer - '0');

            for (;;) {
                answer = read_key();
                if (answer >= '0' && answer <= '9') {
                    value = AppendLongDigit(value, (long) (answer - '0'));
                    if (value < 0)
                        break;
                } else if (answer == '\b' || answer == 0x7f) {
                    value /= 10;
                } else if (answer == '\r' || answer == '\n'
                           || answer == ' ' || lowc((char) answer) == 'y') {
                    if (value > 0) {
                        yn_number = value;
                        return '#';
                    }
                    if (value == 0 && strchr(choices, 'n'))
                        return 'n';
                    break;
                } else {
                    break;
                }
            }
        }
        if (strchr(choices, answer))
            return answer;
    }
}

static int
read_position_or_key(coordxy *x, coordxy *y, int *modifier)
{
    int key = read_key();

    /* 0x1f starts a private host-to-engine pointer packet: x,y,modifier\n. */
    if (key == 0x1f) {
        char packet[64];
        size_t used = 0;
        int pointer_x, pointer_y, pointer_modifier;

        while (used + 1 < sizeof packet) {
            int packet_key = read_key();
            if (packet_key == '\r' || packet_key == '\n'
                || packet_key == '\033')
                break;
            packet[used++] = (char) packet_key;
        }
        packet[used] = '\0';
        if (sscanf(packet, "%d,%d,%d", &pointer_x, &pointer_y,
                   &pointer_modifier) == 3) {
            if (x)
                *x = (coordxy) pointer_x;
            if (y)
                *y = (coordxy) pointer_y;
            if (modifier)
                *modifier = pointer_modifier;
            return 0;
        }
    }
    return key;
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
    fprintf(stdout, ",\"defaultKey\":%d,\"numberPad\":%s", default_key,
            iflags.num_pad ? "true" : "false");
    fputs(",\"directionKeys\":", stdout);
    json_string(gc.Cmd.dirchars ? gc.Cmd.dirchars : "hykulnjb><");
    event_end();
}

static void
bridge_callback(const char *name, void *ret_ptr, const char *fmt, ...)
{
    va_list args;

    (void) fmt;
    va_start(args, fmt);

    if (!strcmp(name, "shim_init_nhwindows")) {
        iflags.window_inited = TRUE;
        fputs("{\"type\":\"ready\"", stdout);
        event_end();
    } else if (!strcmp(name, "shim_exit_nhwindows")) {
        iflags.window_inited = FALSE;
    } else if (!strcmp(name, "shim_player_selection")) {
        if (!genl_player_setup(24))
            nh_terminate(EXIT_SUCCESS);
    } else if (!strcmp(name, "shim_askname")) {
        emit_input_request("line", "Who are you?", "", 0);
        read_line(svp.plname, sizeof svp.plname);
        finish_input();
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

        if (window >= 0
            && window < (int) (sizeof window_types / sizeof window_types[0])
            && window_types[window] == NHW_MESSAGE) {
            current_message[0] = '\0';
            emit_live_message("");
        }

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
        /* Qt text windows are modal even when the core passes block=FALSE. */
        if (window >= 0
            && window < (int) (sizeof window_types / sizeof window_types[0])
            && window_types[window] == NHW_TEXT) {
            emit_input_request("text", "", "", 0);
            (void) read_dismiss_key();
            finish_input();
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
        if (window >= 0
            && window < (int) (sizeof window_types / sizeof window_types[0])
            && window_types[window] == NHW_MESSAGE) {
            size_t current_length = strlen(current_message);
            size_t text_length = text ? strlen(text) : 0;

            remember_message(text);
            if (current_length && text_length
                && current_length + 2 + text_length >= COLNO) {
                emit_live_message(current_message);
                emit_input_request("more", "--More--", "", 0);
                (void) read_dismiss_key();
                finish_input();
                current_message[0] = '\0';
                current_length = 0;
            }
            if (text_length) {
                if (current_length)
                    Strcat(current_message, "  ");
                (void) strncat(current_message, text,
                               sizeof current_message
                                   - strlen(current_message) - 1);
            }
            emit_live_message(current_message);
        }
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
                key = read_dismiss_key();
                finish_input();
            }
            fclose(document);
            if (key != '\033') {
                emit_input_request("key", "Press any key to close", "", 0);
                (void) read_dismiss_key();
                finish_input();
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
                background ? background->framecolor : NO_COLOR);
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

        if (entry) {
            if (identifier)
                entry->identifier = *identifier;
            if (glyph) {
                entry->glyph = *glyph;
                entry->has_glyph = glyph->glyph != NO_GLYPH;
            }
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
            assign_menu_accelerators(menu);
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
                        "\"glyph\":%d,\"ttyChar\":%d,"
                        "\"glyphColor\":%d,\"glyphCustomColor\":%u,"
                        "\"glyphTile\":%d,\"glyphFlags\":%u,"
                        "\"text\":",
                        (unsigned long) index,
                        entry->identifier.a_void ? "true" : "false",
                        (unsigned char) entry->accelerator,
                        (unsigned char) entry->group_accelerator,
                        entry->attr, entry->color, entry->flags,
                        entry->has_glyph ? entry->glyph.glyph : -1,
                        entry->has_glyph ? entry->glyph.ttychar : 0,
                        entry->has_glyph ? entry->glyph.gm.sym.color
                                         : NO_COLOR,
                        entry->has_glyph ? entry->glyph.gm.customcolor : 0,
                        entry->has_glyph ? entry->glyph.gm.tileidx : -1,
                        entry->has_glyph ? entry->glyph.gm.glyphflags : 0);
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

        genl_status_enablefield(field, label, format, enabled);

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

        fprintf(stdout,
                "{\"type\":\"status\",\"action\":\"update\","
                "\"field\":%d,\"change\":%d,\"percentage\":%d,"
                "\"color\":%d,",
                field, change, percentage, color);
        if (field == BL_CONDITION) {
            int index;
            unsigned long condition_mask = value
                                               ? *((unsigned long *) value)
                                               : 0UL;

            fprintf(stdout, "\"conditionMask\":%lu,\"conditionStyles\":[",
                    condition_mask);
            for (index = 0; index < BL_ATTCLR_MAX; ++index) {
                if (index)
                    putchar(',');
                fprintf(stdout, "%lu", masks ? masks[index] : 0UL);
            }
            putchar(']');
        } else {
            fputs("\"text\":", stdout);
            json_string((const char *) value);
        }
        event_end();
    } else if (!strcmp(name, "shim_nhgetch")) {
        emit_input_request("key", "", "", 0);
        *((int *) ret_ptr) = read_key();
        finish_input();
    } else if (!strcmp(name, "shim_nh_poskey")) {
        coordxy *x = va_arg(args, coordxy *);
        coordxy *y = va_arg(args, coordxy *);
        int *modifier = va_arg(args, int *);

        emit_input_request("position", "", "", 0);
        *((int *) ret_ptr) = read_position_or_key(x, y, modifier);
        finish_input();
    } else if (!strcmp(name, "shim_yn_function")) {
        const char *query = va_arg(args, const char *);
        const char *choices = va_arg(args, const char *);
        int default_key = va_arg(args, int);

        emit_input_request("choice", query, choices, default_key);
        *((char *) ret_ptr) = (char) read_choice(choices, default_key);
        finish_input();
    } else if (!strcmp(name, "shim_getlin")) {
        const char *query = va_arg(args, const char *);
        char *buffer = va_arg(args, char *);

        emit_input_request("line", query, "", 0);
        read_line(buffer, BUFSZ);
        finish_input();
    } else if (!strcmp(name, "shim_get_ext_cmd")) {
        emit_input_request("line", "Extended command (#)", "", 0);
        *((int *) ret_ptr) = read_extended_command();
        finish_input();
    } else if (!strcmp(name, "shim_doprev_message")) {
        fputs("{\"type\":\"history\",\"action\":\"show\"", stdout);
        event_end();
        *((int *) ret_ptr) = 0;
    } else if (!strcmp(name, "shim_message_menu")) {
        int letter = va_arg(args, int);
        int how = va_arg(args, int);
        const char *message = va_arg(args, const char *);

        (void) how;
        emit_live_message(message);
        emit_input_request("more", message, "", letter);
        *((char *) ret_ptr) = (char) read_dismiss_or_key(letter);
        finish_input();
    } else if (!strcmp(name, "shim_select_menu")) {
        int window = va_arg(args, int);
        int how = va_arg(args, int);
        MENU_ITEM_P **selected = va_arg(args, MENU_ITEM_P **);
        engine_menu *menu = NULL;
        engine_menu_entry *choice = NULL;
        long *picked = NULL;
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
            picked = (long *) calloc(menu->count, sizeof *picked);
            if (picked) {
                for (index = 0; index < menu->count; ++index)
                    picked[index] = (menu->entries[index].flags
                                     & MENU_ITEMFLAGS_SELECTED)
                                        ? -1L
                                        : 0;
            }
            {
                long pending_count = 0L;
                int counting = 0;
            while (picked) {
                int matched = 0;

                key = read_key();
                if (key == '\033' || key == '\r' || key == '\n')
                    break;
                if (key >= '0' && key <= '9') {
                    counting = 1;
                    pending_count = pending_count * 10L + (long) (key - '0');
                    continue;
                }
                if (key == MENU_SEARCH) {
                    char query[BUFSZ];
                    emit_input_request("line", "Search menu", "", 0);
                    read_line(query, sizeof query);
                    finish_input();
                    if (query[0] && query[0] != '\033') {
                        for (index = 0; index < menu->count; ++index) {
                            engine_menu_entry *entry = &menu->entries[index];
                            if (!entry->identifier.a_void
                                || !strstri(entry->text, query))
                                continue;
                            picked[index] = picked[index] ? 0L : -1L;
                            fprintf(stdout,
                                    "{\"type\":\"menu\","
                                    "\"action\":\"toggle\","
                                    "\"window\":%d,\"index\":%lu,"
                                    "\"selected\":%s,\"count\":%ld",
                                    window, (unsigned long) index,
                                    picked[index] ? "true" : "false",
                                    picked[index]);
                            event_end();
                        }
                    }
                    emit_input_request("menu", menu->prompt, "", 0);
                    continue;
                }
                if (key == MENU_SELECT_ALL || key == MENU_SELECT_PAGE
                    || key == MENU_UNSELECT_ALL
                    || key == MENU_UNSELECT_PAGE
                    || key == MENU_INVERT_ALL || key == MENU_INVERT_PAGE) {
                    for (index = 0; index < menu->count; ++index) {
                        engine_menu_entry *entry = &menu->entries[index];
                        if (!entry->identifier.a_void)
                            continue;
                        if (key == MENU_SELECT_ALL || key == MENU_SELECT_PAGE)
                            picked[index] = -1L;
                        else if (key == MENU_UNSELECT_ALL
                                 || key == MENU_UNSELECT_PAGE)
                            picked[index] = 0L;
                        else
                            picked[index] = picked[index] ? 0L : -1L;
                        fprintf(stdout,
                                "{\"type\":\"menu\",\"action\":\"toggle\","
                                "\"window\":%d,\"index\":%lu,"
                                "\"selected\":%s,\"count\":%ld",
                                window, (unsigned long) index,
                                picked[index] ? "true" : "false",
                                picked[index]);
                        event_end();
                    }
                    counting = 0;
                    pending_count = 0L;
                    continue;
                }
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
                    picked[index] = counting ? pending_count
                                             : picked[index] ? 0L : -1L;
                    fprintf(stdout,
                            "{\"type\":\"menu\",\"action\":\"toggle\","
                            "\"window\":%d,\"index\":%lu,"
                            "\"selected\":%s,\"count\":%ld",
                            window, (unsigned long) index,
                            picked[index] ? "true" : "false",
                            picked[index]);
                    event_end();
                    matched = 1;
                    if (entry->accelerator == key)
                        break;
                }
                counting = 0;
                pending_count = 0L;
                if (!matched)
                    continue;
            }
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
                        (*selected)[output_index].count = picked[index];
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
        finish_input();
    } else if (!strcmp(name, "shim_getmsghistory")) {
        int init = va_arg(args, int);
        if (init)
            message_history_cursor = 0;
        *((char **) ret_ptr) = message_history_cursor < message_history_count
                                   ? message_history[message_history_cursor++]
                                   : NULL;
    } else if (!strcmp(name, "shim_putmsghistory")) {
        const char *message = va_arg(args, const char *);
        int restoring = va_arg(args, int);
        (void) restoring;
        remember_message(message);
    } else if (!strcmp(name, "shim_get_color_string")) {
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
    char *game_argv[3];
    int game_argc = 1;

    game_argv[0] = "nethack-companion-engine";
    if (argc >= 2 && argv[1] && argv[1][0]) {
        snprintf(player_arg, sizeof player_arg, "-u%s", argv[1]);
        game_argv[1] = player_arg;
        game_argv[2] = NULL;
        game_argc = 2;
    } else {
        game_argv[1] = NULL;
    }

    setvbuf(stdout, NULL, _IONBF, 0);
    shim_graphics_set_callback(bridge_callback);
    return nhmain(game_argc, game_argv);
}
