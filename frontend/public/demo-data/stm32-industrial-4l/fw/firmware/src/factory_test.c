/*
 * AI-FW Immutable Flash Contract Manifest (.aifw_manifest) & Factory Self-Test.
 * Freestanding C11 — compiles cleanly with `-ffreestanding -Wall -Wextra -Werror`.
 */

#include "factory_test.h"
#include "board_contract.h"
#include "board_hal.h"

__attribute__((section(".aifw_manifest"), used))
const aifw_firmware_manifest_t g_aifw_firmware_manifest = {
    AIFW_MANIFEST_MAGIC,
    AIFW_MANIFEST_VERSION,
    BOARD_CONTRACT_NAME,
    BOARD_MCU_MPN,
    BOARD_DESIGN_SHA256,
    BOARD_SCHEMATIC_SHA256,
    BOARD_CONTRACT_SHA256
};

static bool ft_sha_eq(const char *a, const char *b) {
    if (a == NULL || b == NULL) {
        return false;
    }
    uint8_t diff = 0U;
    for (size_t i = 0U; i < 64U; ++i) {
        if (a[i] == '\0' || b[i] == '\0') {
            return false;
        }
        diff |= (uint8_t)(a[i] ^ b[i]);
    }
    return (diff == 0U) && (a[64] == '\0') && (b[64] == '\0');
}

static bool ft_str_eq_optional(const char *a, const char *b) {
    if (a == NULL || b == NULL) {
        return false;
    }
    if (b[0] == '\0') {
        return a[0] == '\0';
    }
    return ft_sha_eq(a, b);
}

const aifw_firmware_manifest_t *aifw_get_firmware_manifest(void) {
    return &g_aifw_firmware_manifest;
}

aifw_factory_status_t aifw_run_factory_self_test(
    const board_runtime_t *rt,
    bool watchdog_armed,
    aifw_factory_test_result_t *out
) {
    aifw_factory_test_result_t local;
    local.status = AIFW_FT_PASS;
    local.manifest_magic_ok = (g_aifw_firmware_manifest.magic == AIFW_MANIFEST_MAGIC) &&
                              (g_aifw_firmware_manifest.version == AIFW_MANIFEST_VERSION);
    local.contract_sha_ok =
        ft_sha_eq(g_aifw_firmware_manifest.contract_sha256, BOARD_CONTRACT_SHA256) &&
        ft_sha_eq(g_aifw_firmware_manifest.contract_sha256, hal_board_contract_sha256());
    local.design_sha_ok = ft_sha_eq(g_aifw_firmware_manifest.design_sha256, BOARD_DESIGN_SHA256);
    local.schematic_sha_ok = ft_str_eq_optional(
        g_aifw_firmware_manifest.schematic_sha256, BOARD_SCHEMATIC_SHA256
    );
    local.post_ok = (rt != NULL) && rt->post.overall_pass;
    local.watchdog_armed = watchdog_armed;
    local.power_rail_count = BOARD_POWER_RAIL_COUNT;
    local.active_bus_count = BOARD_ACTIVE_BUS_COUNT;
    local.bound_pin_count = BOARD_MCU_BOUND_PINS;

    if (!local.manifest_magic_ok) {
        local.status = AIFW_FT_ERR_MANIFEST_MAGIC;
    } else if (!local.contract_sha_ok) {
        local.status = AIFW_FT_ERR_CONTRACT_HASH;
    } else if (!local.design_sha_ok) {
        local.status = AIFW_FT_ERR_DESIGN_HASH;
    } else if (!local.schematic_sha_ok) {
        local.status = AIFW_FT_ERR_SCHEMATIC_HASH;
    } else if (local.power_rail_count == 0U) {
        local.status = AIFW_FT_ERR_RAILS;
    } else if (local.active_bus_count == 0U) {
        local.status = AIFW_FT_ERR_BUSES;
    } else if (!local.post_ok) {
        local.status = AIFW_FT_ERR_POST;
    } else if (!local.watchdog_armed) {
        local.status = AIFW_FT_ERR_WATCHDOG;
    } else {
        local.status = AIFW_FT_PASS;
    }

    if (out != NULL) {
        *out = local;
    }
    return local.status;
}

const char *aifw_factory_status_name(aifw_factory_status_t status) {
    switch (status) {
        case AIFW_FT_PASS: return "PASS";
        case AIFW_FT_ERR_MANIFEST_MAGIC: return "ERR_MANIFEST_MAGIC";
        case AIFW_FT_ERR_CONTRACT_HASH: return "ERR_CONTRACT_HASH";
        case AIFW_FT_ERR_DESIGN_HASH: return "ERR_DESIGN_HASH";
        case AIFW_FT_ERR_SCHEMATIC_HASH: return "ERR_SCHEMATIC_HASH";
        case AIFW_FT_ERR_RAILS: return "ERR_RAILS";
        case AIFW_FT_ERR_BUSES: return "ERR_BUSES";
        case AIFW_FT_ERR_POST: return "ERR_POST";
        case AIFW_FT_ERR_WATCHDOG: return "ERR_WATCHDOG";
    }
    return "ERR_UNKNOWN";
}
