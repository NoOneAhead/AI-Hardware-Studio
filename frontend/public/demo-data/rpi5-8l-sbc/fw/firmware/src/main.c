/*
 * Board Boot & Power-On Self-Test (POST) Entry Module.
 * Freestanding C11 — compiles cleanly with `-ffreestanding -Wall -Wextra -Werror`.
 */

#include "board_firmware.h"
#include "board_contract.h"
#include "board_hal.h"

static bool contract_str_eq(const char *a, const char *b) {
    if (a == NULL || b == NULL) {
        return false;
    }
    uint8_t diff = 0U;
    size_t i = 0U;
    for (; i < 64U; ++i) {
        if (a[i] == '\0' || b[i] == '\0') {
            return false;
        }
        diff |= (uint8_t)(a[i] ^ b[i]);
    }
    return (diff == 0U) && (a[64] == '\0') && (b[64] == '\0');
}

bool board_contract_verify(void) {
    return contract_str_eq(BOARD_CONTRACT_SHA256, hal_board_contract_sha256());
}

void board_firmware_init(board_runtime_t *rt, uint32_t now_ms) {
    rt->post.contract_hash_ok = false;
    rt->post.power_seq_ok = false;
    rt->post.uarts_ok = false;
    rt->post.eeprom_ok = false;
    rt->post.rtc_ok = false;
    rt->post.eth_phy_ok = false;
    rt->post.fan_init_ok = false;
    rt->post.overall_pass = false;
    rt->post.post_mask = 0U;

    power_seq_init(&rt->pwr, now_ms);
    (void)thermal_fan_init(&rt->fan, now_ms);
}

bool board_run_post(board_runtime_t *rt, void (*advance_ms_cb)(uint32_t step_ms)) {
    uint32_t now = hal_millis();
    board_firmware_init(rt, now);

    /* 1. Verify runtime SHA256 contract lock before touching hardware */
    rt->post.contract_hash_ok = board_contract_verify();
    if (!rt->post.contract_hash_ok) {
        power_seq_force_fault(&rt->pwr, PWR_FAULT_CONTRACT_MISMATCH, hal_millis());
        return false;
    }
    rt->post.post_mask |= POST_BIT_CONTRACT;

    /* 2. Power rail bring-up sequence */
    power_seq_start(&rt->pwr, hal_millis());
    for (uint32_t i = 0U; i < 100U; ++i) {
        power_seq_step(&rt->pwr, hal_millis());
        if (rt->pwr.state == PWR_STATE_RUNNING ||
            rt->pwr.state == PWR_STATE_FAULT_TIMEOUT ||
            rt->pwr.state == PWR_STATE_FAULT_BROWNOUT) {
            break;
        }
        if (advance_ms_cb != NULL) {
            advance_ms_cb(2U);
        }
    }
    rt->post.power_seq_ok = (rt->pwr.state == PWR_STATE_RUNNING);
    if (!rt->post.power_seq_ok) {
        return false;
    }
    rt->post.post_mask |= POST_BIT_POWER_SEQ;

    /* 3. UART0 & Debug UART console */
    rt->post.uarts_ok = board_uarts_init();
    if (rt->post.uarts_ok) {
        rt->post.post_mask |= POST_BIT_UARTS;
        board_dbg_puts("[POST] AI-FW Boot: ");
        board_dbg_puts(BOARD_CONTRACT_NAME);
        board_dbg_puts(" MCU=");
        board_dbg_puts(BOARD_MCU_MPN);
        board_dbg_puts("\n");
    }

    /* 4. W25Q128 SPI NOR EEPROM probe */
    rt->post.eeprom_ok = eeprom_probe_and_verify(&rt->post.eeprom);
    if (rt->post.eeprom_ok) {
        rt->post.post_mask |= POST_BIT_EEPROM;
        board_dbg_puts("[POST] EEPROM JEDEC=");
        board_dbg_put_hex32(rt->post.eeprom.jedec_id);
        board_dbg_puts(" OK\n");
    }

    /* 5. PCF85063AT I2C RTC probe */
    rt->post.rtc_ok = rtc_probe_and_verify(&rt->post.rtc);
    if (rt->post.rtc_ok) {
        rt->post.post_mask |= POST_BIT_RTC;
        board_dbg_puts("[POST] RTC PCF85063AT YEAR=");
        board_dbg_put_u32(rt->post.rtc.year);
        board_dbg_puts(" OK\n");
    }

    /* 6. DP83848IVV RMII PHY probe */
    rt->post.eth_phy_ok = eth_phy_probe_and_verify(&rt->post.eth_phy);
    if (rt->post.eth_phy_ok) {
        rt->post.post_mask |= POST_BIT_ETH_PHY;
        board_dbg_puts("[POST] ETH PHY ID1=");
        board_dbg_put_hex32(rt->post.eth_phy.phy_id1);
        board_dbg_puts(" SPEED=");
        board_dbg_put_u32(rt->post.eth_phy.speed_mbps);
        board_dbg_puts("M OK\n");
    }

    /* 7. Thermal fan PWM/TACH init */
    rt->post.fan_init_ok = thermal_fan_init(&rt->fan, hal_millis());
    if (rt->post.fan_init_ok) {
        rt->post.post_mask |= POST_BIT_FAN;
        board_dbg_puts("[POST] FAN PWM=");
        board_dbg_put_u32(rt->fan.pwm_freq_hz);
        board_dbg_puts("Hz OK\n");
    }

    rt->post.overall_pass =
        rt->post.contract_hash_ok &&
        rt->post.power_seq_ok &&
        rt->post.uarts_ok &&
        rt->post.eeprom_ok &&
        rt->post.rtc_ok &&
        rt->post.eth_phy_ok &&
        rt->post.fan_init_ok;
    return rt->post.overall_pass;
}

void board_firmware_tick(board_runtime_t *rt, uint32_t now_ms) {
    power_seq_step(&rt->pwr, now_ms);
    if (rt->pwr.state == PWR_STATE_RUNNING) {
        thermal_fan_step(&rt->fan, now_ms);
    }
}
