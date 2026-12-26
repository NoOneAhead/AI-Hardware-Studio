/*
 * 25 kHz PWM + TACH Closed-Loop Thermal Fan Controller & Stall Detector.
 * Freestanding C11 — zero floating point, zero libc, zero hardcoded pins.
 */

#include "thermal_fan.h"
#include "board_contract.h"
#include "board_hal.h"

uint16_t thermal_fan_compute_duty(int32_t temp_mc, uint16_t prev_duty) {
    if (temp_mc >= FAN_TEMP_ZONE4_MC) {
        return FAN_DUTY_FULL;
    }
    if (temp_mc >= FAN_TEMP_ZONE3_MC) {
        return FAN_DUTY_ZONE3;
    }
    if (temp_mc >= FAN_TEMP_ZONE2_MC) {
        return FAN_DUTY_ZONE2;
    }
    if (temp_mc >= FAN_TEMP_ZONE1_MC) {
        return FAN_DUTY_ZONE1;
    }
    /* Hysteresis band between 42 C and 45 C to avoid hunting */
    if (prev_duty > FAN_DUTY_OFF && temp_mc >= FAN_TEMP_OFF_HYST_MC) {
        return FAN_DUTY_ZONE1;
    }
    return FAN_DUTY_OFF;
}

bool thermal_fan_init(thermal_fan_ctx_t *ctx, uint32_t now_ms) {
    ctx->state = FAN_STATE_OFF;
    ctx->fault = FAN_FAULT_NONE;
#if BOARD_HAS_FAN && (BOARD_THERMAL_PROFILE_DEFAULT == BOARD_THERMAL_PROFILE_PASSIVE_ARMOR)
    ctx->profile = THERMAL_PROFILE_PASSIVE_ARMOR;
#else
    ctx->profile = THERMAL_PROFILE_ACTIVE_PWM;
#endif
    ctx->last_temp_mc = 0;
    ctx->duty_permille = 0U;
    ctx->measured_rpm = 0U;
    ctx->state_enter_ms = now_ms;
    ctx->stall_consecutive = 0U;
    ctx->kick_retries = 0U;
    ctx->soft_throttle = false;
    ctx->thermal_throttle = false;
    ctx->overtemp_critical = false;
    ctx->initialized = false;

#if BOARD_HAS_FAN
    ctx->pwm_freq_hz = BOARD_FAN_PWM_FREQ_HZ;
    hal_gpio_config_input(BOARD_ROLE_FAN_TACH, true);
    if (hal_pwm_init(BOARD_ROLE_FAN_PWM, BOARD_FAN_PWM_FREQ_HZ) != HAL_OK) {
        return false;
    }
    if (hal_pwm_set_duty_permille(BOARD_ROLE_FAN_PWM, FAN_DUTY_OFF) != HAL_OK) {
        return false;
    }
    ctx->initialized = true;
    return true;
#else
    ctx->pwm_freq_hz = 0U;
    return true;
#endif
}

void thermal_fan_set_profile(thermal_fan_ctx_t *ctx, thermal_profile_t profile, uint32_t now_ms) {
    ctx->profile = profile;
    ctx->state = FAN_STATE_OFF;
    ctx->fault = FAN_FAULT_NONE;
    ctx->stall_consecutive = 0U;
    ctx->kick_retries = 0U;
    ctx->duty_permille = FAN_DUTY_OFF;
    ctx->state_enter_ms = now_ms;
#if BOARD_HAS_FAN
    if (ctx->initialized) {
        (void)hal_pwm_set_duty_permille(BOARD_ROLE_FAN_PWM, FAN_DUTY_OFF);
    }
#endif
}

void thermal_fan_step(thermal_fan_ctx_t *ctx, uint32_t now_ms) {
#if !BOARD_HAS_FAN
    (void)ctx;
    (void)now_ms;
    return;
#else
    if (!ctx->initialized) {
        return;
    }

    int32_t temp_mc = 0;
    if (hal_thermal_read_millicelsius(&temp_mc) != HAL_OK) {
        ctx->fault = FAN_FAULT_SENSOR_IO;
        if (ctx->profile == THERMAL_PROFILE_ACTIVE_PWM) {
            /* Fail-safe: drive fan at 100% on thermal sensor failure */
            ctx->duty_permille = FAN_DUTY_FULL;
            (void)hal_pwm_set_duty_permille(BOARD_ROLE_FAN_PWM, ctx->duty_permille);
        } else {
            ctx->soft_throttle = true;
            ctx->thermal_throttle = true;
        }
        return;
    }

    ctx->last_temp_mc = temp_mc;

    /* SKU B: Passive CNC aluminum thermal armor (no fan populated -> never latch stall) */
    if (ctx->profile == THERMAL_PROFILE_PASSIVE_ARMOR) {
        ctx->state = FAN_STATE_OFF;
        ctx->fault = FAN_FAULT_NONE;
        ctx->duty_permille = FAN_DUTY_OFF;
        ctx->measured_rpm = 0U;
        ctx->stall_consecutive = 0U;
        ctx->kick_retries = 0U;
        (void)hal_pwm_set_duty_permille(BOARD_ROLE_FAN_PWM, FAN_DUTY_OFF);
        ctx->soft_throttle = (temp_mc >= BOARD_THERMAL_PASSIVE_SOFT_MC);
        ctx->thermal_throttle = ctx->soft_throttle;
        ctx->overtemp_critical = (temp_mc >= BOARD_THERMAL_CRITICAL_MC);
        return;
    }

    ctx->soft_throttle = (temp_mc >= FAN_TEMP_ZONE4_MC);
    ctx->thermal_throttle = ctx->soft_throttle;
    ctx->overtemp_critical = (temp_mc >= BOARD_THERMAL_CRITICAL_MC);

    /* Sample TACH RPM */
    uint32_t pulses = 0U;
    uint32_t window_ms = 0U;
    if (hal_tach_read_pulses(BOARD_ROLE_FAN_TACH, &pulses, &window_ms) == HAL_OK && window_ms > 0U) {
        uint64_t num = (uint64_t)pulses * 60000ULL;
        uint64_t den = (uint64_t)window_ms * (uint64_t)BOARD_FAN_TACH_PPR;
        ctx->measured_rpm = (uint32_t)(num / den);
    } else {
        ctx->measured_rpm = 0U;
    }

    if (ctx->measured_rpm > FAN_OVERSPEED_RPM_MAX) {
        ctx->fault = FAN_FAULT_TACH_OVERSPEED;
    }

    uint16_t target_duty = thermal_fan_compute_duty(temp_mc, ctx->duty_permille);
    uint32_t elapsed = now_ms - ctx->state_enter_ms;

    switch (ctx->state) {
        case FAN_STATE_OFF: {
            ctx->stall_consecutive = 0U;
            ctx->kick_retries = 0U;
            if (target_duty > FAN_DUTY_OFF) {
                ctx->duty_permille = target_duty;
                (void)hal_pwm_set_duty_permille(BOARD_ROLE_FAN_PWM, ctx->duty_permille);
                ctx->state = FAN_STATE_SPINUP;
                ctx->state_enter_ms = now_ms;
            } else {
                ctx->duty_permille = FAN_DUTY_OFF;
                (void)hal_pwm_set_duty_permille(BOARD_ROLE_FAN_PWM, FAN_DUTY_OFF);
            }
            break;
        }

        case FAN_STATE_SPINUP: {
            ctx->duty_permille = target_duty;
            (void)hal_pwm_set_duty_permille(BOARD_ROLE_FAN_PWM, ctx->duty_permille);
            if (target_duty == FAN_DUTY_OFF) {
                ctx->state = FAN_STATE_OFF;
                ctx->state_enter_ms = now_ms;
            } else if (elapsed >= FAN_SPINUP_GRACE_MS) {
                ctx->state = FAN_STATE_RUNNING;
                ctx->state_enter_ms = now_ms;
                ctx->stall_consecutive = 0U;
            }
            break;
        }

        case FAN_STATE_RUNNING: {
            if (target_duty == FAN_DUTY_OFF) {
                ctx->duty_permille = FAN_DUTY_OFF;
                (void)hal_pwm_set_duty_permille(BOARD_ROLE_FAN_PWM, FAN_DUTY_OFF);
                ctx->stall_consecutive = 0U;
                ctx->state = FAN_STATE_OFF;
                ctx->state_enter_ms = now_ms;
                break;
            }

            ctx->duty_permille = target_duty;
            (void)hal_pwm_set_duty_permille(BOARD_ROLE_FAN_PWM, ctx->duty_permille);

            if (ctx->duty_permille >= 250U && ctx->measured_rpm < FAN_STALL_RPM_MIN) {
                ctx->stall_consecutive++;
                if (ctx->stall_consecutive >= FAN_STALL_SAMPLES_TRIP) {
                    ctx->fault = FAN_FAULT_STALL_DETECTED;
                    ctx->stall_consecutive = 0U;
                    if (ctx->kick_retries < FAN_MAX_KICK_RETRIES) {
                        ctx->kick_retries++;
                        ctx->duty_permille = FAN_DUTY_FULL;
                        (void)hal_pwm_set_duty_permille(BOARD_ROLE_FAN_PWM, FAN_DUTY_FULL);
                        ctx->state = FAN_STATE_KICK_RETRY;
                        ctx->state_enter_ms = now_ms;
                    } else {
                        ctx->fault = FAN_FAULT_STALL_LATCHED;
                        ctx->state = FAN_STATE_FAULT_STALL;
                        ctx->state_enter_ms = now_ms;
                    }
                }
            } else {
                ctx->stall_consecutive = 0U;
                if (ctx->fault == FAN_FAULT_STALL_DETECTED) {
                    ctx->fault = FAN_FAULT_NONE;
                }
            }
            break;
        }

        case FAN_STATE_KICK_RETRY: {
            ctx->duty_permille = FAN_DUTY_FULL;
            (void)hal_pwm_set_duty_permille(BOARD_ROLE_FAN_PWM, FAN_DUTY_FULL);
            if (ctx->measured_rpm >= FAN_RECOVER_RPM_MIN) {
                ctx->fault = FAN_FAULT_NONE;
                ctx->stall_consecutive = 0U;
                ctx->state = FAN_STATE_RUNNING;
                ctx->state_enter_ms = now_ms;
            } else if (elapsed >= FAN_KICK_DURATION_MS) {
                ctx->fault = FAN_FAULT_STALL_LATCHED;
                ctx->state = FAN_STATE_FAULT_STALL;
                ctx->state_enter_ms = now_ms;
            }
            break;
        }

        case FAN_STATE_FAULT_STALL: {
            /* Keep thermal throttle alert raised; require explicit clear/power-cycle */
            ctx->thermal_throttle = true;
            if (ctx->measured_rpm >= FAN_RECOVER_RPM_MIN && target_duty == FAN_DUTY_OFF) {
                ctx->state = FAN_STATE_OFF;
                ctx->state_enter_ms = now_ms;
            }
            break;
        }
    }
#endif
}

const char *thermal_fan_state_name(fan_state_t state) {
    switch (state) {
        case FAN_STATE_OFF: return "OFF";
        case FAN_STATE_SPINUP: return "SPINUP";
        case FAN_STATE_RUNNING: return "RUNNING";
        case FAN_STATE_KICK_RETRY: return "KICK_RETRY";
        case FAN_STATE_FAULT_STALL: return "FAULT_STALL";
    }
    return "UNKNOWN";
}

const char *thermal_fan_fault_name(fan_fault_t fault) {
    switch (fault) {
        case FAN_FAULT_NONE: return "NONE";
        case FAN_FAULT_STALL_DETECTED: return "STALL_DETECTED";
        case FAN_FAULT_STALL_LATCHED: return "STALL_LATCHED";
        case FAN_FAULT_TACH_OVERSPEED: return "TACH_OVERSPEED";
        case FAN_FAULT_SENSOR_IO: return "SENSOR_IO";
    }
    return "UNKNOWN";
}

const char *thermal_fan_profile_name(thermal_profile_t profile) {
    switch (profile) {
        case THERMAL_PROFILE_ACTIVE_PWM: return "ACTIVE_PWM";
        case THERMAL_PROFILE_PASSIVE_ARMOR: return "PASSIVE_ARMOR";
    }
    return "UNKNOWN";
}
