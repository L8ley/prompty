#pragma once

#include "controller.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "esp_timer.h"

extern SemaphoreHandle_t model_lock;

void start_bluetooth(void);
void start_screen(void);
void start_usb(void);
void start_microphone(void);
