#include <stdint.h>

typedef struct {
    float e44;
    float ad0;
    float ac4;
    uint32_t request_exit;
} TimerResult;

_Static_assert(sizeof(TimerResult) == 16, "expected four words");

static int valid_time(float seconds) {
    return __builtin_isfinite(seconds) && seconds >= 0.0f;
}

__attribute__((export_name("gf3044_a36180")))
const TimerResult *gf3044_a36180(float dt, float e44, float ad0, float ac4, uint32_t phase) {
    static TimerResult result;
    if (!valid_time(dt) || !valid_time(e44) || !valid_time(ad0) || !valid_time(ac4) || phase > 255)
        return 0;

    if (dt > 0.002f)
        e44 = dt;
    if (ad0 > 0.0f) {
        ad0 -= dt;
        ad0 = ad0 > 0.0f ? ad0 : 0.0f;
    }
    uint32_t request_exit = 0;
    if (ac4 > 0.0f || phase == 2) {
        ac4 -= dt;
        if (ac4 <= 0.0f) {
            ac4 = 0.0f;
            request_exit = phase == 2;
        }
    }
    result = (TimerResult){e44, ad0, ac4, request_exit};
    return &result;
}
