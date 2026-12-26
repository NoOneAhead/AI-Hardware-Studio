/*
 * Power Sequencing, Brownout Protection & Long-Press Shutdown State Machine.
 * Freestanding C11 — zero libc dependencies, zero hardcoded pin numbers.
 */

#include "power_seq.h"
#include "board_contract.h"
#include "board_hal.h"

static void power_seq_safe_teardown(pwr_seq_ctx_t *ctx) {
#if BOARD_HAS_PCIE_PERST
    hal_gpio_write(BOARD_SIG_PCIE_PERST_N, false);
#endif
#if BOARD_HAS_WIFI_RST
    hal_gpio_write(BOARD_SIG_WIFI_RST_N, false);
#endif
    ctx->resets_released = false;

#if BOARD_HAS_EN_1V8
    hal_gpio_write(BOARD_SIG_EN_1V8, false);
#endif
    ctx->en_1v8_asserted = false;

#if BOARD_HAS_LED_ACT
    hal_gpio_write(BOARD_SIG_LED_ACT_SIG, false);
#endif
    ctx->led_act_on = false;
}

void power_seq_init(pwr_seq_ctx_t *ctx, uint32_t now_ms) {
    ctx->state = PWR_STATE_OFF;
    ctx->fault = PWR_FAULT_NONE;
    ctx->state_enter_ms = now_ms;
    ctx->t_3v3_ok_ms = 0U;
    ctx->t_1v8_en_ms = 0U;
    ctx->t_1v1_ok_ms = 0U;
    ctx->t_running_ms = 0U;
    ctx->t_shutdown_ms = 0U;
    ctx->btn_press_start_ms = 0U;
    ctx->btn_last_hold_ms = 0U;
    ctx->short_press_count = 0U;
    ctx->pg_debounce_cnt = 0U;
    ctx->btn_pressed = false;
    ctx->en_1v8_asserted = false;
    ctx->resets_released = false;
    ctx->led_act_on = false;

#if BOARD_HAS_PG_3V3
    hal_gpio_config_input(BOARD_SIG_PG_3V3, false);
#endif
#if BOARD_HAS_PG_1V1
    hal_gpio_config_input(BOARD_SIG_PG_1V1, false);
#endif
#if BOARD_HAS_PWR_BTN
    hal_gpio_config_input(BOARD_SIG_PWR_BTN_N, true);
#endif
#if BOARD_HAS_EN_1V8
    hal_gpio_config_output(BOARD_SIG_EN_1V8, false);
#endif
#if BOARD_HAS_PCIE_PERST
    hal_gpio_config_output(BOARD_SIG_PCIE_PERST_N, false);
#endif
#if BOARD_HAS_WIFI_RST
    hal_gpio_config_output(BOARD_SIG_WIFI_RST_N, false);
#endif
#if BOARD_HAS_LED_ACT
    hal_gpio_config_output(BOARD_SIG_LED_ACT_SIG, false);
#endif
}

void power_seq_start(pwr_seq_ctx_t *ctx, uint32_t now_ms) {
    ctx->fault = PWR_FAULT_NONE;
    ctx->pg_debounce_cnt = 0U;
    ctx->state_enter_ms = now_ms;
#if BOARD_HAS_POWER_SEQ
    ctx->state = PWR_STATE_WAIT_3V3_PG;
#else
    ctx->t_running_ms = now_ms;
    ctx->state = PWR_STATE_RUNNING;
#endif
}

void power_seq_force_fault(pwr_seq_ctx_t *ctx, pwr_fault_t fault, uint32_t now_ms) {
    power_seq_safe_teardown(ctx);
    ctx->fault = fault;
    ctx->state = PWR_STATE_FAULT_BROWNOUT;
    ctx->state_enter_ms = now_ms;
    ctx->t_shutdown_ms = now_ms;
}

void power_seq_step(pwr_seq_ctx_t *ctx, uint32_t now_ms) {
    uint32_t elapsed = now_ms - ctx->state_enter_ms;

    switch (ctx->state) {
        case PWR_STATE_OFF:
        case PWR_STATE_SHUTDOWN_DONE:
        case PWR_STATE_FAULT_TIMEOUT:
        case PWR_STATE_FAULT_BROWNOUT:
            break;

        case PWR_STATE_WAIT_3V3_PG: {
#if BOARD_HAS_PG_3V3
            bool pg3v3 = hal_gpio_read(BOARD_SIG_PG_3V3);
#else
            bool pg3v3 = true;
#endif
            if (pg3v3) {
                ctx->pg_debounce_cnt++;
                if (ctx->pg_debounce_cnt >= PWR_PG_DEBOUNCE_TICKS) {
                    ctx->t_3v3_ok_ms = now_ms;
                    ctx->pg_debounce_cnt = 0U;
                    ctx->state = PWR_STATE_ENABLE_1V8;
                    ctx->state_enter_ms = now_ms;
                }
            } else {
                ctx->pg_debounce_cnt = 0U;
                if (elapsed >= PWR_PG_TIMEOUT_MS) {
                    power_seq_safe_teardown(ctx);
                    ctx->fault = PWR_FAULT_3V3_TIMEOUT;
                    ctx->state = PWR_STATE_FAULT_TIMEOUT;
                    ctx->state_enter_ms = now_ms;
                }
            }
            break;
        }

        case PWR_STATE_ENABLE_1V8: {
#if BOARD_HAS_EN_1V8
            hal_gpio_write(BOARD_SIG_EN_1V8, true);
#endif
            ctx->en_1v8_asserted = true;
            ctx->t_1v8_en_ms = now_ms;
            ctx->pg_debounce_cnt = 0U;
            ctx->state = PWR_STATE_WAIT_1V1_PG;
            ctx->state_enter_ms = now_ms;
            break;
        }

        case PWR_STATE_WAIT_1V1_PG: {
#if BOARD_HAS_PG_3V3
            if (!hal_gpio_read(BOARD_SIG_PG_3V3)) {
                power_seq_force_fault(ctx, PWR_FAULT_3V3_BROWNOUT, now_ms);
                break;
            }
#endif
#if BOARD_HAS_PG_1V1
            bool pg1v1 = hal_gpio_read(BOARD_SIG_PG_1V1);
#else
            bool pg1v1 = true;
#endif
            if (pg1v1) {
                ctx->pg_debounce_cnt++;
                if (ctx->pg_debounce_cnt >= PWR_PG_DEBOUNCE_TICKS) {
                    ctx->t_1v1_ok_ms = now_ms;
                    ctx->pg_debounce_cnt = 0U;
                    ctx->state = PWR_STATE_RELEASE_RESETS;
                    ctx->state_enter_ms = now_ms;
                }
            } else {
                ctx->pg_debounce_cnt = 0U;
                if (elapsed >= PWR_PG_TIMEOUT_MS) {
                    power_seq_safe_teardown(ctx);
                    ctx->fault = PWR_FAULT_1V1_TIMEOUT;
                    ctx->state = PWR_STATE_FAULT_TIMEOUT;
                    ctx->state_enter_ms = now_ms;
                }
            }
            break;
        }

        case PWR_STATE_RELEASE_RESETS: {
#if BOARD_HAS_PG_3V3
            if (!hal_gpio_read(BOARD_SIG_PG_3V3)) {
                power_seq_force_fault(ctx, PWR_FAULT_3V3_BROWNOUT, now_ms);
                break;
            }
#endif
#if BOARD_HAS_PG_1V1
            if (!hal_gpio_read(BOARD_SIG_PG_1V1)) {
                power_seq_force_fault(ctx, PWR_FAULT_1V1_BROWNOUT, now_ms);
                break;
            }
#endif
            if (elapsed >= PWR_RESET_SETTLE_MS) {
#if BOARD_HAS_PCIE_PERST
                hal_gpio_write(BOARD_SIG_PCIE_PERST_N, true);
#endif
#if BOARD_HAS_WIFI_RST
                hal_gpio_write(BOARD_SIG_WIFI_RST_N, true);
#endif
                ctx->resets_released = true;
#if BOARD_HAS_LED_ACT
                hal_gpio_write(BOARD_SIG_LED_ACT_SIG, true);
#endif
                ctx->led_act_on = true;
                ctx->t_running_ms = now_ms;
                ctx->state = PWR_STATE_RUNNING;
                ctx->state_enter_ms = now_ms;
            }
            break;
        }

        case PWR_STATE_RUNNING: {
#if BOARD_HAS_PG_3V3
            if (!hal_gpio_read(BOARD_SIG_PG_3V3)) {
                power_seq_force_fault(ctx, PWR_FAULT_3V3_BROWNOUT, now_ms);
                break;
            }
#endif
#if BOARD_HAS_PG_1V1
            if (!hal_gpio_read(BOARD_SIG_PG_1V1)) {
                power_seq_force_fault(ctx, PWR_FAULT_1V1_BROWNOUT, now_ms);
                break;
            }
#endif
#if BOARD_HAS_PWR_BTN
            /* Active-low tactile switch with pull-up resistor R_PWR_PU */
            bool btn_down = !hal_gpio_read(BOARD_SIG_PWR_BTN_N);
            if (btn_down) {
                if (!ctx->btn_pressed) {
                    ctx->btn_pressed = true;
                    ctx->btn_press_start_ms = now_ms;
                } else {
                    uint32_t hold_ms = now_ms - ctx->btn_press_start_ms;
                    ctx->btn_last_hold_ms = hold_ms;
                    if (hold_ms >= PWR_BTN_LONG_PRESS_MS) {
                        ctx->state = PWR_STATE_SHUTDOWN_SEQ;
                        ctx->state_enter_ms = now_ms;
                    }
                }
            } else if (ctx->btn_pressed) {
                uint32_t hold_ms = now_ms - ctx->btn_press_start_ms;
                ctx->btn_last_hold_ms = hold_ms;
                ctx->btn_pressed = false;
                if (hold_ms >= PWR_BTN_SHORT_MIN_MS && hold_ms < PWR_BTN_LONG_PRESS_MS) {
                    ctx->short_press_count++;
                }
            }
#endif
            break;
        }

        case PWR_STATE_SHUTDOWN_SEQ: {
            power_seq_safe_teardown(ctx);
            ctx->t_shutdown_ms = now_ms;
            ctx->state = PWR_STATE_SHUTDOWN_DONE;
            ctx->state_enter_ms = now_ms;
            break;
        }
    }
}

const char *power_seq_state_name(pwr_state_t state) {
    switch (state) {
        case PWR_STATE_OFF: return "OFF";
        case PWR_STATE_WAIT_3V3_PG: return "WAIT_3V3_PG";
        case PWR_STATE_ENABLE_1V8: return "ENABLE_1V8";
        case PWR_STATE_WAIT_1V1_PG: return "WAIT_1V1_PG";
        case PWR_STATE_RELEASE_RESETS: return "RELEASE_RESETS";
        case PWR_STATE_RUNNING: return "RUNNING";
        case PWR_STATE_SHUTDOWN_SEQ: return "SHUTDOWN_SEQ";
        case PWR_STATE_SHUTDOWN_DONE: return "SHUTDOWN_DONE";
        case PWR_STATE_FAULT_TIMEOUT: return "FAULT_TIMEOUT";
        case PWR_STATE_FAULT_BROWNOUT: return "FAULT_BROWNOUT";
    }
    return "UNKNOWN";
}

const char *power_seq_fault_name(pwr_fault_t fault) {
    switch (fault) {
        case PWR_FAULT_NONE: return "NONE";
        case PWR_FAULT_3V3_TIMEOUT: return "3V3_TIMEOUT";
        case PWR_FAULT_1V1_TIMEOUT: return "1V1_TIMEOUT";
        case PWR_FAULT_3V3_BROWNOUT: return "3V3_BROWNOUT";
        case PWR_FAULT_1V1_BROWNOUT: return "1V1_BROWNOUT";
        case PWR_FAULT_CONTRACT_MISMATCH: return "CONTRACT_MISMATCH";
    }
    return "UNKNOWN";
}
