#include <assert.h>
#include "controls.h"

int main(void) {
    Button button = {0};
    assert(button_event(&button, true, true, false) == NONE);
    assert(button_event(&button, false, true, false) == NONE);
    assert(button_event(&button, true, true, false) == BEGIN);
    assert(button_event(&button, true, true, true) == CANCEL);
    assert(button_event(&button, true, true, false) == NONE);
    assert(button_event(&button, false, true, false) == NONE);
    assert(button_event(&button, true, true, false) == BEGIN);
    assert(button_event(&button, false, false, false) == CANCEL);
    assert(button_event(&button, true, false, false) == NONE);
    assert(button_event(&button, true, true, false) == NONE);
    assert(button_event(&button, false, true, false) == NONE);
    assert(button_event(&button, true, true, false) == BEGIN);
    assert(button_event(&button, true, true, false) == FRAME);
    assert(button_event(&button, true, true, false) == FRAME);
    assert(button_event(&button, false, true, false) == END);
    assert(navigate(HOME, 1, 4, 0, -80, 220) == PICKER);
    assert(navigate(HOME, 1, 4, -80, 5, 220) == 2);
    assert(navigate(HOME, 3, 4, -80, 5, 220) == 0);
    assert(navigate(HOME, 0, 4, 80, 5, 220) == 3);
    assert(navigate(HOME, 0, 4, 1, 2, 220) == DETAIL);
    assert(navigate(DETAIL, 1, 4, 1, 80, 220) == HOME);
    assert(navigate(PICKER, 0, 4, 1, 2, 220) == 1);
    assert(navigate(PICKER, 3, 4, 1, 2, 220) == PICKER);
    assert(navigate(PICKER, 0, 4, 1, -80, 220) == MORE);
    assert(navigate(HOME, -1, 0, 80, 5, 220) == HOME);
    assert(navigate(HOME, -1, 0, 0, 0, 220) == HOME);
    assert(navigate(HOME, -1, 2, 0, 0, 220) == PICKER);
    assert(navigate(DETAIL, -1, 0, 0, 0, 220) == HOME);
}
