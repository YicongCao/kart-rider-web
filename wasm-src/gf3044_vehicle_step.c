#include <stdint.h>

enum { CAPACITY = 250 };

typedef struct {
    uint32_t milliseconds;
    float seconds;
} Step;

typedef struct {
    uint32_t previous_ms;
    uint32_t now_ms;
    uint32_t elapsed_ms;
    uint32_t count;
    Step steps[CAPACITY];
} Frame;

static Frame frame;
_Static_assert(sizeof(Frame) == 2016, "vehicle frame v1");

__attribute__((export_name("version"))) uint32_t version(void) { return 1; }
__attribute__((export_name("offset"))) uintptr_t offset(void) { return (uintptr_t)&frame; }
__attribute__((export_name("size"))) uint32_t size(void) { return sizeof(frame); }
__attribute__((export_name("capacity"))) uint32_t capacity(void) { return CAPACITY; }

__attribute__((export_name("replay"))) uint32_t replay(void) {
    uint32_t elapsed = frame.previous_ms && frame.now_ms > frame.previous_ms
        ? frame.now_ms - frame.previous_ms : 0;
    frame.elapsed_ms = elapsed > 500 ? 500 : elapsed;
    frame.count = 0;
    for (uint32_t remaining = frame.elapsed_ms; remaining;) {
        uint32_t milliseconds = remaining >= 2 ? 2 : remaining;
        frame.steps[frame.count++] = (Step){ milliseconds, milliseconds * 0.001f };
        remaining -= milliseconds;
    }
    return 1;
}
