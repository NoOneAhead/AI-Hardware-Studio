/*
 * Board Peripheral Drivers:
 *   - W25Q128JVSIQ SPI NOR Flash (JEDEC 0x9F, SR1 0x05, Read 0x03 + CRC16)
 *   - PCF85063AT I2C RTC (OS flag clear, RAM 0x03 R/W scratchpad, BCD time decode)
 *   - DP83848IVV RMII PHY (MDIO PHYIDR1/2, BMSR, PHYSTS, RBR RMII check)
 *   - UART0 & DBG_UART freestanding console
 */

#include "peripherals.h"
#include "board_contract.h"
#include "board_hal.h"

/* W25Q128 commands */
#define W25Q_CMD_READ_DATA       0x03U
#define W25Q_CMD_READ_SR1        0x05U
#define W25Q_CMD_READ_JEDEC_ID   0x9FU
#define W25Q_SR1_WIP_MASK        0x01U

/* DP83848 MDIO register addresses */
#define DP83848_REG_BMCR         0x00U
#define DP83848_REG_BMSR         0x01U
#define DP83848_REG_PHYIDR1      0x02U
#define DP83848_REG_PHYIDR2      0x03U
#define DP83848_REG_PHYSTS       0x10U
#define DP83848_REG_RBR          0x17U

#define DP83848_BMSR_LINK_MASK   0x0004U
#define DP83848_PHYSTS_LINK_MASK 0x0001U
#define DP83848_PHYSTS_SPD10     0x0002U
#define DP83848_PHYSTS_FDUP      0x0004U
#define DP83848_RBR_RMII_MODE    0x0020U

#if BOARD_HAS_RTC
static uint8_t bcd_to_bin(uint8_t bcd) {
    return (uint8_t)(((bcd >> 4U) * 10U) + (bcd & 0x0FU));
}
#endif

uint16_t crc16_ccitt(const uint8_t *data, size_t len) {
    uint16_t crc = 0xFFFFU;
    for (size_t i = 0U; i < len; ++i) {
        crc ^= (uint16_t)((uint16_t)data[i] << 8U);
        for (uint8_t b = 0U; b < 8U; ++b) {
            if ((crc & 0x8000U) != 0U) {
                crc = (uint16_t)((crc << 1U) ^ 0x1021U);
            } else {
                crc = (uint16_t)(crc << 1U);
            }
        }
    }
    return crc;
}

bool eeprom_probe_and_verify(eeprom_info_t *out) {
    out->present = false;
    out->ok = false;
    out->jedec_id = 0U;
    out->status_reg1 = 0xFFU;
    out->boot_header_crc_ok = false;
    out->boot_header_crc = 0U;

#if !BOARD_HAS_EEPROM
    return true;
#else
    out->present = true;
    hal_gpio_config_output(BOARD_ROLE_EEPROM_CS, true);

    /* 1. Read JEDEC ID (0x9F) */
    uint8_t tx_id[4] = { W25Q_CMD_READ_JEDEC_ID, 0x00U, 0x00U, 0x00U };
    uint8_t rx_id[4] = { 0U, 0U, 0U, 0U };
    if (hal_spi_transfer(BOARD_SPI_BUS_EEPROM, BOARD_ROLE_EEPROM_CS, tx_id, rx_id, 4U) != HAL_OK) {
        return false;
    }
    out->jedec_id = ((uint32_t)rx_id[1] << 16U) | ((uint32_t)rx_id[2] << 8U) | (uint32_t)rx_id[3];
    if (out->jedec_id != BOARD_EEPROM_JEDEC_ID) {
        return false;
    }

    /* 2. Read Status Register-1 (0x05), ensure not busy */
    uint8_t tx_sr[2] = { W25Q_CMD_READ_SR1, 0x00U };
    uint8_t rx_sr[2] = { 0U, 0U };
    if (hal_spi_transfer(BOARD_SPI_BUS_EEPROM, BOARD_ROLE_EEPROM_CS, tx_sr, rx_sr, 2U) != HAL_OK) {
        return false;
    }
    out->status_reg1 = rx_sr[1];
    if ((out->status_reg1 & W25Q_SR1_WIP_MASK) != 0U) {
        return false;
    }

    /* 3. Read 16-byte boot configuration record at address 0x000000 (14B payload + 2B CRC16) */
    uint8_t tx_rd[20];
    uint8_t rx_rd[20];
    for (size_t i = 0U; i < 20U; ++i) {
        tx_rd[i] = 0x00U;
        rx_rd[i] = 0x00U;
    }
    tx_rd[0] = W25Q_CMD_READ_DATA;
    tx_rd[1] = 0x00U;
    tx_rd[2] = 0x00U;
    tx_rd[3] = 0x00U;
    if (hal_spi_transfer(BOARD_SPI_BUS_EEPROM, BOARD_ROLE_EEPROM_CS, tx_rd, rx_rd, 20U) != HAL_OK) {
        return false;
    }

    const uint8_t *hdr = &rx_rd[4];
    uint16_t stored_crc = (uint16_t)(((uint16_t)hdr[14] << 8U) | (uint16_t)hdr[15]);
    uint16_t calc_crc = crc16_ccitt(hdr, 14U);
    out->boot_header_crc = calc_crc;
    out->boot_header_crc_ok = (stored_crc == calc_crc);
    out->ok = out->boot_header_crc_ok;
    return out->ok;
#endif
}

bool rtc_probe_and_verify(rtc_info_t *out) {
    out->present = false;
    out->ok = false;
    out->osc_stop_seen = false;
    out->osc_stop_cleared = false;
    out->ram_rw_ok = false;
    out->irq_asserted = false;
    out->year = 0U;
    out->month = 0U;
    out->day = 0U;
    out->hour = 0U;
    out->minute = 0U;
    out->second = 0U;

#if !BOARD_HAS_RTC
    return true;
#else
    out->present = true;
#if BOARD_HAS_RTC_INT
    hal_gpio_config_input(BOARD_ROLE_RTC_INT, true);
    out->irq_asserted = !hal_gpio_read(BOARD_ROLE_RTC_INT);
#endif

    /* 1. Read Control + RAM + Time registers (0x00..0x0A, 11 bytes) */
    uint8_t reg_addr = BOARD_RTC_REG_CTRL1;
    uint8_t regs[11];
    for (size_t i = 0U; i < 11U; ++i) {
        regs[i] = 0U;
    }
    if (hal_i2c_transfer(BOARD_I2C_BUS_RTC, BOARD_RTC_I2C_ADDR, &reg_addr, 1U, regs, 11U) != HAL_OK) {
        return false;
    }

    /* 2. Check & clear Oscillator Stop (OS) flag on Seconds register bit 7 */
    uint8_t sec_reg = regs[BOARD_RTC_REG_SECONDS];
    if ((sec_reg & 0x80U) != 0U) {
        out->osc_stop_seen = true;
        uint8_t clr_cmd[2] = { BOARD_RTC_REG_SECONDS, (uint8_t)(sec_reg & 0x7FU) };
        if (hal_i2c_transfer(BOARD_I2C_BUS_RTC, BOARD_RTC_I2C_ADDR, clr_cmd, 2U, NULL, 0U) != HAL_OK) {
            return false;
        }
        uint8_t sec_rd_addr = BOARD_RTC_REG_SECONDS;
        uint8_t sec_after = 0x80U;
        if (hal_i2c_transfer(BOARD_I2C_BUS_RTC, BOARD_RTC_I2C_ADDR, &sec_rd_addr, 1U, &sec_after, 1U) != HAL_OK) {
            return false;
        }
        out->osc_stop_cleared = ((sec_after & 0x80U) == 0U);
        sec_reg = sec_after;
    } else {
        out->osc_stop_cleared = true;
    }

    /* 3. RAM scratchpad byte R/W integrity check (reg 0x03) */
    uint8_t orig_ram = regs[BOARD_RTC_REG_RAM];
    uint8_t test_pattern = (uint8_t)(orig_ram ^ 0xA5U);
    if (test_pattern == 0x00U) {
        test_pattern = 0x5AU;
    }
    uint8_t wr_ram[2] = { BOARD_RTC_REG_RAM, test_pattern };
    uint8_t ram_addr = BOARD_RTC_REG_RAM;
    uint8_t rd_ram = 0U;
    if (hal_i2c_transfer(BOARD_I2C_BUS_RTC, BOARD_RTC_I2C_ADDR, wr_ram, 2U, NULL, 0U) != HAL_OK) {
        return false;
    }
    if (hal_i2c_transfer(BOARD_I2C_BUS_RTC, BOARD_RTC_I2C_ADDR, &ram_addr, 1U, &rd_ram, 1U) != HAL_OK) {
        return false;
    }
    out->ram_rw_ok = (rd_ram == test_pattern);
    /* Restore original RAM value */
    uint8_t restore_ram[2] = { BOARD_RTC_REG_RAM, orig_ram };
    (void)hal_i2c_transfer(BOARD_I2C_BUS_RTC, BOARD_RTC_I2C_ADDR, restore_ram, 2U, NULL, 0U);

    /* 4. Decode BCD calendar fields */
    out->second = bcd_to_bin((uint8_t)(sec_reg & 0x7FU));
    out->minute = bcd_to_bin((uint8_t)(regs[5] & 0x7FU));
    out->hour   = bcd_to_bin((uint8_t)(regs[6] & 0x3FU));
    out->day    = bcd_to_bin((uint8_t)(regs[7] & 0x3FU));
    out->month  = bcd_to_bin((uint8_t)(regs[9] & 0x1FU));
    out->year   = (uint16_t)(2000U + (uint16_t)bcd_to_bin(regs[10]));

    out->ok = out->osc_stop_cleared && out->ram_rw_ok &&
              (out->month >= 1U && out->month <= 12U) &&
              (out->day >= 1U && out->day <= 31U) &&
              (out->second < 60U && out->minute < 60U && out->hour < 24U);
    return out->ok;
#endif
}

bool eth_phy_probe_and_verify(eth_phy_info_t *out) {
    out->present = false;
    out->ok = false;
    out->phy_id1 = 0U;
    out->phy_id2 = 0U;
    out->bmsr = 0U;
    out->physts = 0U;
    out->rbr = 0U;
    out->rmii_mode_ok = false;
    out->link_up = false;
    out->full_duplex = false;
    out->speed_mbps = 0U;

#if !BOARD_HAS_ETH_PHY
    return true;
#else
    out->present = true;
    if (hal_mdio_read(BOARD_ETH_PHY_ADDR, DP83848_REG_PHYIDR1, &out->phy_id1) != HAL_OK) {
        return false;
    }
    if (hal_mdio_read(BOARD_ETH_PHY_ADDR, DP83848_REG_PHYIDR2, &out->phy_id2) != HAL_OK) {
        return false;
    }
    if (out->phy_id1 != BOARD_ETH_PHY_ID1 ||
        (out->phy_id2 & BOARD_ETH_PHY_ID2_MASK) != BOARD_ETH_PHY_ID2) {
        return false;
    }

    if (hal_mdio_read(BOARD_ETH_PHY_ADDR, DP83848_REG_BMSR, &out->bmsr) != HAL_OK) {
        return false;
    }
    if (hal_mdio_read(BOARD_ETH_PHY_ADDR, DP83848_REG_PHYSTS, &out->physts) != HAL_OK) {
        return false;
    }
    if (hal_mdio_read(BOARD_ETH_PHY_ADDR, DP83848_REG_RBR, &out->rbr) != HAL_OK) {
        return false;
    }

    out->rmii_mode_ok = ((out->rbr & DP83848_RBR_RMII_MODE) != 0U);
    out->link_up = ((out->bmsr & DP83848_BMSR_LINK_MASK) != 0U) &&
                   ((out->physts & DP83848_PHYSTS_LINK_MASK) != 0U);
    out->full_duplex = ((out->physts & DP83848_PHYSTS_FDUP) != 0U);
    out->speed_mbps = ((out->physts & DP83848_PHYSTS_SPD10) != 0U) ? 10U : 100U;
    out->ok = out->rmii_mode_ok;
    return out->ok;
#endif
}

bool board_uarts_init(void) {
    bool ok = true;
#if BOARD_HAS_UART0
    if (hal_uart_init(BOARD_UART_ID_UART0, BOARD_UART_DEFAULT_BAUD, BOARD_PRIMARY_CLK_HZ) != HAL_OK) {
        ok = false;
    }
#endif
#if BOARD_HAS_DBG_UART
    if (hal_uart_init(BOARD_UART_ID_DBG, BOARD_UART_DEFAULT_BAUD, BOARD_PRIMARY_CLK_HZ) != HAL_OK) {
        ok = false;
    }
#endif
    return ok;
}

void board_dbg_puts(const char *s) {
#if BOARD_HAS_DBG_UART
    if (s == NULL) {
        return;
    }
    size_t len = 0U;
    while (s[len] != '\0') {
        len++;
    }
    (void)hal_uart_write(BOARD_UART_ID_DBG, (const uint8_t *)s, len);
#else
    (void)s;
#endif
}

void board_dbg_put_hex32(uint32_t val) {
    static const char hex[] = "0123456789ABCDEF";
    char buf[11];
    buf[0] = '0';
    buf[1] = 'x';
    for (int i = 0; i < 8; ++i) {
        buf[2 + i] = hex[(val >> ((7 - i) * 4)) & 0x0FU];
    }
    buf[10] = '\0';
    board_dbg_puts(buf);
}

void board_dbg_put_u32(uint32_t val) {
    char tmp[12];
    char out[12];
    size_t n = 0U;
    if (val == 0U) {
        board_dbg_puts("0");
        return;
    }
    while (val > 0U && n < 10U) {
        tmp[n++] = (char)('0' + (val % 10U));
        val /= 10U;
    }
    for (size_t i = 0U; i < n; ++i) {
        out[i] = tmp[n - 1U - i];
    }
    out[n] = '\0';
    board_dbg_puts(out);
}
