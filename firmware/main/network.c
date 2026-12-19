#include <stdio.h>
#include "esp_heap_caps.h"
#include "esp_log.h"
#include "esp_random.h"
#include "host/ble_hs.h"
#include "host/util/util.h"
#include "mbedtls/platform_util.h"
#include "nimble/nimble_port.h"
#include "nimble/nimble_port_freertos.h"
#include "services/gap/ble_svc_gap.h"
#include "services/gatt/ble_svc_gatt.h"
#include "store/config/ble_store_config.h"
#include "identity.h"
#include "prompty.h"
#include "wire.h"

enum { COMMAND_SIZE = AUDIO_PACKET_SIZE - HEADER_SIZE, SEND_TIMEOUT_MS = 800, REPLY_TIMEOUT_MS = 35000,
       PAIR_TIMEOUT_MS = 60000, VERIFY_TIMEOUT_MS = 90000 };

static AudioQueue *audio;
static char command[COMMAND_SIZE], pending_id[HANDLE_SIZE];
static Inbox *inbox;
static ble_addr_t owner;
static uint16_t connection = BLE_HS_CONN_HANDLE_NONE, notify_handle;
static bool subscribed;
static enum { AWAIT_PROBE, PROBE_RECEIVED, PROOF_READY } handshake;
static uint8_t nonce[NONCE_BYTES];
static int64_t handshake_deadline;
static struct ble_npl_callout timer;
static struct {
    uint8_t bytes[AUDIO_PACKET_SIZE];
    size_t sent, length;
    int64_t deadline;
} pending;

static void ready(void) {
    memset(audio, 0, sizeof *audio);
    model.voice = READY;
    model.level = 0;
    model.deadline = 0;
    model.utterance[0] = 0;
    model.version++;
}

static void offline(void) {
    if (model.voice == SENDING || model.voice == TRANSCRIBING) notice("Check delivery on computer.");
    else if (model.voice != READY) notice("Disconnected. Nothing sent.");
    model.online = false;
    model.selecting = false;
    memset(&model.snapshot, 0, sizeof model.snapshot);
    model.snapshot.selected = -1;
    memset(model.transcript, 0, sizeof model.transcript);
    command[0] = 0;
    memset(model.code, 0, sizeof model.code);
    ready();
}

static const char *request_blocker(void) {
    if (model.voice != READY) return "Wait for delivery";
    if (!model.online) return "Connect your Mac to talk.";
    if (model.selecting) return "Switching sessions. Hold again.";
    if (command[0]) return "Busy. Release and hold again.";
    return NULL;
}

bool can_start_voice(void) {
    if (model.screen == ASLEEP) return false;
    if (model.screen == IN_MENU) model.screen = SHOW_HOME;
    const char *blocker = request_blocker();
    if (blocker) notice(blocker);
    else if (!selected()) notice(*model.snapshot.message ? model.snapshot.message : "Choose a session first.");
    else if (!selected()->can_talk) notice("Voice unavailable. Check your Mac.");
    else return true;
    return false;
}

void select_session(const char *id) {
    if (request_blocker() || !valid_handle(id) || (selected() && !strcmp(id, selected()->id))) return;
    snprintf(command, sizeof command, "{\"type\":\"select\",\"id\":\"%s\"}", id);
    strlcpy(pending_id, id, sizeof pending_id);
    model.selecting = true;
    model.deadline = now_ms() + CONTROL_TIMEOUT_MS;
    model.version++;
}

void select_companion(bool tuck) {
    if (request_blocker() || tuck == model.snapshot.tuck) return;
    snprintf(command, sizeof command, "{\"type\":\"companion\",\"name\":\"%s\"}", tuck ? "Tuck" : "Pip");
}

bool send_voice(enum Action action, const int16_t *pcm) {
    if (action == BEGIN) {
        audio->max_frames = model.snapshot.max_frames;
        snprintf(model.utterance, sizeof model.utterance, "%08x%08x", (unsigned)esp_random(), (unsigned)esp_random());
        snprintf(command, sizeof command,
                 "{\"type\":\"begin\",\"id\":\"%s\",\"revision\":\"%s\",\"utterance\":\"%s\",\"sampleRate\":%d}",
                 selected()->id, selected()->revision, model.utterance, RATE);
        model.voice = STARTING;
        model.deadline = now_ms() + CONTROL_TIMEOUT_MS;
        model.notice_until = 0;
        memset(model.transcript, 0, sizeof model.transcript);
    } else if (action == FRAME) {
        if (!queue_audio(audio, pcm)) {
            notice(audio->recorded == audio->max_frames ? "Try a shorter prompt."
                                                        : "Connection too slow. Try again.");
            return false;
        }
    } else if (action == END && audio->recorded) {
        model.voice = DRAINING;
        model.deadline = now_ms() + CONTROL_TIMEOUT_MS;
    } else {
        if (command[0]) command[0] = 0;
        else snprintf(command, sizeof command, "{\"type\":\"cancel\",\"utterance\":\"%s\"}", model.utterance);
        ready();
        memset(model.transcript, 0, sizeof model.transcript);
        if (!model.notice_until) notice("Nothing sent.");
    }
    model.version++;
    return true;
}

static bool voice_update(cJSON *root) {
    const char *id = string_field(root, "utterance");
    const char *state = string_field(root, "state");
    const char *text = string_field(root, "text");
    if (!id || !state || !text || strlen(text) >= MESSAGE_SIZE) return false;
    if (model.voice == READY || strcmp(id, model.utterance)) return true;
    if (!strcmp(state, "listening")) {
        audio->listening = true;
        if (model.voice == STARTING) model.voice = RECORDING;
    } else if (!strcmp(state, "partial")) {
        strlcpy(model.transcript, text, sizeof model.transcript);
    } else if (!strcmp(state, "transcribing")) {
        model.voice = TRANSCRIBING;
    } else if (!strcmp(state, "sending")) {
        model.voice = SENDING;
        model.deadline = now_ms() + REPLY_TIMEOUT_MS;
        strlcpy(model.transcript, text, sizeof model.transcript);
    } else {
        if (!strcmp(state, "sent")) notice("Sent");
        else if (!strcmp(state, "queued")) notice("Queued");
        else if (!strcmp(state, "forwarded")) notice("Forwarded");
        else if (!strcmp(state, "error") || !strcmp(state, "canceled")) {
            memset(model.transcript, 0, sizeof model.transcript);
            notice(text);
        } else return false;
        ready();
    }
    model.version++;
    return true;
}

static bool receive_message(cJSON *root) {
    const char *type = string_field(root, "type");
    if (!type) return false;
    if (!strcmp(type, "voice")) return voice_update(root);
    if (!strcmp(type, "error")) {
        const char *message = string_field(root, "message");
        if (!message || strlen(message) >= MESSAGE_SIZE) return false;
        model.selecting = false;
        notice(message);
        return true;
    }
    if (strcmp(type, "snapshot")) return false;
    static Snapshot snapshot;
    if (!decode_snapshot(root, &snapshot)) return false;
    Session *before = selected();
    Session *after = snapshot.selected < 0 ? NULL : &snapshot.sessions[snapshot.selected];
    bool changed = !before || !after || strcmp(before->id, after->id) || strcmp(before->revision, after->revision);
    if (changed) memset(model.transcript, 0, sizeof model.transcript);
    if (model.voice == STARTING || model.voice == RECORDING || model.voice == DRAINING) {
        if (changed || !after->can_talk) {
            notice("Conversation changed. Nothing sent.");
            send_voice(CANCEL, NULL);
        }
    }
    if (model.selecting && after && !strcmp(after->id, pending_id)) model.selecting = false;
    model.snapshot = snapshot;
    if (!model.online) ESP_LOGI("prompty", "Bluetooth session ready");
    model.online = true;
    memset(model.code, 0, sizeof model.code);
    model.version++;
    memset(&snapshot, 0, sizeof snapshot);
    return true;
}

// Only a USB reset can replace the owner, even when NimBLE has spare bond slots.
static int save_bond(int type, const union ble_store_value *value) {
    if (type == BLE_STORE_OBJ_TYPE_OUR_SEC || type == BLE_STORE_OBJ_TYPE_PEER_SEC) {
        if (!value->sec.sc || !value->sec.authenticated ||
            (model.paired && ble_addr_cmp(&value->sec.peer_addr, &owner))) return BLE_HS_EREJECT;
    }
    return ble_store_config_write(type, value);
}

static bool secure_link(bool require_owner) {
    struct ble_gap_conn_desc peer;
    if (ble_gap_conn_find(connection, &peer)) return false;
    struct ble_gap_sec_state state = peer.sec_state;
    if (!state.encrypted || !state.authenticated || state.key_size != BLE_SM_PAIR_KEY_SZ_MAX) return false;
    return !require_owner || (state.bonded && !ble_addr_cmp(&peer.peer_id_addr, &owner));
}

static void clear_link(void) {
    subscribed = false;
    handshake = AWAIT_PROBE;
    memset(nonce, 0, sizeof nonce);
    mbedtls_platform_zeroize(&pending, sizeof pending);
    memset(inbox, 0, sizeof *inbox);
    xSemaphoreTake(model_lock, portMAX_DELAY);
    offline();
    xSemaphoreGive(model_lock);
}

static void disconnect(void) {
    clear_link();
    int rc = ble_gap_terminate(connection, BLE_ERR_REM_USER_CONN_TERM);
    if (rc && rc != BLE_HS_EALREADY && rc != BLE_HS_ENOTCONN) {
        ESP_LOGW("prompty", "Bluetooth disconnect failed (%d)", rc);
    }
}

static void show_code(unsigned code) {
    snprintf(model.code, sizeof model.code, "%06u", code);
    model.notice_until = 0;
    model.version++;
}

static bool answer_probe(void) {
    BoardProof proof;
    if (!board_proof(nonce, &proof)) {
        ESP_LOGE("prompty", "Board signature failed");
        return false;
    }
    xSemaphoreTake(model_lock, portMAX_DELAY);
    show_code(proof.code);
    int length = snprintf(command, sizeof command,
                          "{\"type\":\"ready\",\"key\":\"%s\",\"signature\":\"%s\"}",
                          proof.key, proof.signature);
    xSemaphoreGive(model_lock);
    if (length < 0 || length >= sizeof command) return false;
    handshake_deadline = now_ms() + VERIFY_TIMEOUT_MS;
    handshake = PROOF_READY;
    return true;
}

static int host_write(uint16_t handle, uint16_t attr, struct ble_gatt_access_ctxt *ctxt, void *arg) {
    if (ctxt->op != BLE_GATT_ACCESS_OP_WRITE_CHR) return BLE_ATT_ERR_REQ_NOT_SUPPORTED;
    if (connection != handle || !secure_link(handshake != AWAIT_PROBE)) return BLE_ATT_ERR_INSUFFICIENT_AUTHEN;
    if (!subscribed) return BLE_ATT_ERR_WRITE_NOT_PERMITTED;
    uint8_t chunk[BLE_ATT_ATTR_MAX_LEN];
    uint16_t length;
    if (ble_hs_mbuf_to_flat(ctxt->om, chunk, sizeof chunk, &length)) {
        return BLE_ATT_ERR_INVALID_ATTR_VALUE_LEN;
    }
    enum WriteResult result = append_write(inbox, chunk, length);
    if (result == FRAGMENT) return 0;
    bool valid = false;
    if (result == MESSAGE) {
        cJSON *root = cJSON_ParseWithOpts((char *)inbox->bytes + HEADER_SIZE, NULL, true);
        if (root && handshake == AWAIT_PROBE && decode_probe(root, nonce)) {
            handshake = PROBE_RECEIVED;
            valid = true;
        } else if (root && handshake == PROOF_READY) {
            xSemaphoreTake(model_lock, portMAX_DELAY);
            valid = receive_message(root);
            xSemaphoreGive(model_lock);
        }
        cJSON_Delete(root);
    }
    memset(inbox->bytes, 0, inbox->used);
    inbox->used = 0;
    if (valid) return 0;
    disconnect();
    return BLE_ATT_ERR_VALUE_NOT_ALLOWED;
}

#define PROMPTY_UUID(id) BLE_UUID128_INIT(0xf6, 0x5e, 0xa8, 0x46, 0xda, 0x67, 0x4e, 0x87, \
                                         0x9d, 0x4c, 0xb7, 0x34, id, 0xa4, 0x53, 0xbe)
static const ble_uuid128_t service_uuid = PROMPTY_UUID(0x00);
static const ble_uuid128_t notify_uuid = PROMPTY_UUID(0x01);
static const ble_uuid128_t write_uuid = PROMPTY_UUID(0x02);

static const struct ble_gatt_chr_def characteristics[] = {
    {
        .uuid = &notify_uuid.u, .val_handle = &notify_handle, .access_cb = host_write,
        .flags = BLE_GATT_CHR_F_NOTIFY | BLE_GATT_CHR_F_NOTIFY_INDICATE_ENC |
                 BLE_GATT_CHR_F_NOTIFY_INDICATE_AUTHEN,
    },
    {
        .uuid = &write_uuid.u, .access_cb = host_write,
        .flags = BLE_GATT_CHR_F_WRITE | BLE_GATT_CHR_F_WRITE_ENC | BLE_GATT_CHR_F_WRITE_AUTHEN,
        .min_key_size = BLE_SM_PAIR_KEY_SZ_MAX,
    },
    {0}
};
static const struct ble_gatt_svc_def services[] = {
    {.type = BLE_GATT_SVC_TYPE_PRIMARY, .uuid = &service_uuid.u, .characteristics = characteristics},
    {0}
};

static bool check_deadlines(void) {
    int64_t now = now_ms();
    if (!model.online && now >= handshake_deadline) return false;
    // Frame count limits capture. A release within the limit gets its own transport deadline.
    if ((model.selecting || (model.voice != READY && model.voice != RECORDING)) && now >= model.deadline) {
        if (model.selecting) {
            model.selecting = false;
            notice("Selection timed out.");
        } else if (model.voice == SENDING || model.voice == TRANSCRIBING) {
            return false;
        } else {
            notice("Recording timed out.");
            send_voice(CANCEL, NULL);
        }
    }
    if (model.voice == READY && model.notice_until && now >= model.notice_until) {
        memset(model.transcript, 0, sizeof model.transcript);
        model.notice_until = 0;
        model.version++;
    }
    return true;
}

static void next_packet(void) {
    static uint8_t step_index;
    AudioFrame frame;
    if (model.voice == DRAINING && atomic_load(&capture.cancel)) send_voice(CANCEL, NULL);
    if (!command[0] && next_audio(audio, &frame)) {
        step_index = encode_audio(&frame, frame.index ? step_index : 0, pending.bytes);
        mbedtls_platform_zeroize(&frame, sizeof frame);
        pending.length = AUDIO_PACKET_SIZE;
    } else {
        if (!command[0] && model.voice == DRAINING && audio->listening) {
            snprintf(command, sizeof command, "{\"type\":\"end\",\"utterance\":\"%s\",\"frames\":%u}",
                     model.utterance, audio->sent);
            model.voice = TRANSCRIBING;
            model.deadline = now_ms() + REPLY_TIMEOUT_MS;
            model.version++;
        }
        if (!command[0]) return;
        size_t length = strlen(command);
        write_header(pending.bytes, JSON_MESSAGE, length);
        memcpy(pending.bytes + HEADER_SIZE, command, length);
        pending.length = HEADER_SIZE + length;
        command[0] = 0;
    }
    pending.deadline = now_ms() + SEND_TIMEOUT_MS;
}

// Run in the NimBLE queue so disconnection clears every partial packet before handle reuse.
static bool send_packets(void) {
    enum { ATT_OVERHEAD = 3, PACKETS_PER_TICK = 3 };
    uint16_t mtu = ble_att_mtu(connection);
    if (!subscribed || !secure_link(true) || mtu <= ATT_OVERHEAD) return false;
    for (int i = 0; i < PACKETS_PER_TICK; i++) {
        if (!pending.length) {
            xSemaphoreTake(model_lock, portMAX_DELAY);
            next_packet();
            xSemaphoreGive(model_lock);
            if (!pending.length) return true;
        }
        if (now_ms() >= pending.deadline) return false;
        while (pending.sent < pending.length) {
            size_t length = pending.length - pending.sent;
            if (length > mtu - ATT_OVERHEAD) length = mtu - ATT_OVERHEAD;
            struct os_mbuf *chunk = ble_hs_mbuf_from_flat(pending.bytes + pending.sent, length);
            if (!chunk) return true;
            int rc = ble_gatts_notify_custom(connection, notify_handle, chunk);
            if (rc == BLE_HS_ENOMEM || rc == BLE_HS_EBUSY || rc == BLE_HS_EAGAIN) return true;
            if (rc) return false;
            pending.sent += length;
        }
        mbedtls_platform_zeroize(&pending, sizeof pending);
    }
    return true;
}

static int gap_event(struct ble_gap_event *event, void *arg);

static void schedule_link(unsigned delay_ms) {
    ESP_ERROR_CHECK(ble_npl_callout_reset(&timer, pdMS_TO_TICKS(delay_ms)));
}

static void advertise(void) {
    enum { RETRY_MS = 500 };
    uint8_t address_type;
    ESP_ERROR_CHECK(ble_hs_id_infer_auto(0, &address_type));
    const char *name = ble_svc_gap_device_name();
    struct ble_hs_adv_fields fields = {
        .flags = BLE_HS_ADV_F_DISC_GEN | BLE_HS_ADV_F_BREDR_UNSUP,
        .name = (uint8_t *)name, .name_len = strlen(name), .name_is_complete = 1,
        .uuids128 = &service_uuid, .num_uuids128 = 1, .uuids128_is_complete = 1,
    };
    struct ble_gap_adv_params params = {
        .conn_mode = BLE_GAP_CONN_MODE_UND, .disc_mode = BLE_GAP_DISC_MODE_GEN,
    };
    int rc = ble_gap_adv_set_fields(&fields);
    if (!rc) rc = ble_gap_adv_start(address_type, NULL, BLE_HS_FOREVER, &params, gap_event, NULL);
    if (rc) {
        ESP_LOGW("prompty", "Bluetooth advertising failed (%d)", rc);
        schedule_link(RETRY_MS);
        return;
    }
    ESP_LOGI("prompty", "Bluetooth advertising");
}

static void service_link(struct ble_npl_event *event) {
    enum { IDLE_MS = 40, ACTIVE_MS = FRAME_MS / 2, BACKPRESSURE_MS = 5 };
    if (!ble_hs_synced()) return;
    if (connection == BLE_HS_CONN_HANDLE_NONE) {
        if (!ble_gap_adv_active()) advertise();
        return;
    }
    xSemaphoreTake(model_lock, portMAX_DELAY);
    bool valid = check_deadlines();
    unsigned delay_ms = model.voice == READY ? IDLE_MS : ACTIVE_MS;
    xSemaphoreGive(model_lock);
    // ATT can accept an encrypted challenge before ENC_CHANGE confirms the stored bond.
    if (valid && handshake == PROBE_RECEIVED && secure_link(true)) valid = answer_probe();
    if (!valid || (handshake == PROOF_READY && !send_packets())) disconnect();
    schedule_link(pending.length ? BACKPRESSURE_MS : delay_ms);
}

// NimBLE can restore encryption before CONNECT completes remote feature discovery.
static void link_opened(uint16_t handle) {
    if (connection != BLE_HS_CONN_HANDLE_NONE) return;
    connection = handle;
    handshake_deadline = now_ms() + PAIR_TIMEOUT_MS;
    schedule_link(FRAME_MS);
}

static int gap_event(struct ble_gap_event *event, void *arg) {
    switch (event->type) {
        case BLE_GAP_EVENT_CONNECT: {
            if (event->connect.status) {
                schedule_link(FRAME_MS);
                break;
            }
            link_opened(event->connect.conn_handle);
            enum { MAX_OCTETS = 251, MAX_TX_US = 2120 };
            int rc = ble_gap_set_data_len(connection, MAX_OCTETS, MAX_TX_US);
            if (rc) ESP_LOGW("prompty", "Bluetooth data length request failed (%d)", rc);
            break;
        }
        case BLE_GAP_EVENT_ADV_COMPLETE:
            if (event->adv_complete.reason) schedule_link(FRAME_MS);
            break;
        case BLE_GAP_EVENT_DISCONNECT:
            connection = BLE_HS_CONN_HANDLE_NONE;
            clear_link();
            schedule_link(FRAME_MS);
            ESP_LOGI("prompty", "Bluetooth disconnected (%d)", event->disconnect.reason);
            break;
        case BLE_GAP_EVENT_REPEAT_PAIRING:
            ESP_LOGW("prompty", "Bluetooth bond replacement rejected");
            return BLE_GAP_REPEAT_PAIRING_IGNORE;
        case BLE_GAP_EVENT_PARING_COMPLETE:
            if (event->pairing_complete.status) {
                ESP_LOGW("prompty", "Bluetooth pairing failed (%d)", event->pairing_complete.status);
            }
            break;
        case BLE_GAP_EVENT_PASSKEY_ACTION: {
            link_opened(event->passkey.conn_handle);
            if (model.paired || event->passkey.params.action != BLE_SM_IOACT_DISP) {
                disconnect();
                break;
            }
            xSemaphoreTake(model_lock, portMAX_DELAY);
            struct ble_sm_io io = {.action = BLE_SM_IOACT_DISP, .passkey = esp_random() % CODE_RANGE};
            show_code(io.passkey);
            xSemaphoreGive(model_lock);
            ESP_LOGI("prompty", "Bluetooth passkey requested");
            if (ble_sm_inject_io(connection, &io)) disconnect();
            break;
        }
        case BLE_GAP_EVENT_ENC_CHANGE: {
            link_opened(event->enc_change.conn_handle);
            int count;
            if (event->enc_change.status || ble_store_util_bonded_peers(&owner, &count, 1) ||
                count != 1 || !secure_link(true)) {
                ESP_LOGW("prompty", "Bluetooth owner authentication failed (%d)", event->enc_change.status);
                disconnect();
                break;
            }
            ble_hs_cfg.sm_bonding = 0;
            xSemaphoreTake(model_lock, portMAX_DELAY);
            model.paired = true;
            memset(model.code, 0, sizeof model.code);
            model.version++;
            xSemaphoreGive(model_lock);
            enum { INTERVAL_15_MS = 12, SUPERVISION_4_S = 400 };
            struct ble_gap_upd_params params = {
                .itvl_min = INTERVAL_15_MS, .itvl_max = INTERVAL_15_MS,
                .supervision_timeout = SUPERVISION_4_S,
            };
            int rc = ble_gap_update_params(connection, &params);
            if (rc) ESP_LOGW("prompty", "Bluetooth interval request failed (%d)", rc);
            ESP_LOGI("prompty", "Authenticated Bluetooth link, MTU %u", ble_att_mtu(connection));
            break;
        }
        case BLE_GAP_EVENT_SUBSCRIBE:
            if (event->subscribe.attr_handle == notify_handle) {
                if (event->subscribe.cur_notify) link_opened(event->subscribe.conn_handle);
                subscribed = event->subscribe.cur_notify;
                if (!subscribed && handshake != AWAIT_PROBE) disconnect();
            }
            break;
    }
    return 0;
}

static void synced(void) {
    ESP_ERROR_CHECK(ble_hs_util_ensure_addr(0));
    int count;
    ESP_ERROR_CHECK(ble_store_util_bonded_peers(&owner, &count, 1));
    ble_hs_cfg.store_write_cb = save_bond;
    ble_hs_cfg.sm_bonding = count == 0;
    xSemaphoreTake(model_lock, portMAX_DELAY);
    model.paired = count == 1;
    model.version++;
    xSemaphoreGive(model_lock);
    advertise();
}

static void reset(int reason) {
    connection = BLE_HS_CONN_HANDLE_NONE;
    clear_link();
    ESP_LOGW("prompty", "Bluetooth reset (%d)", reason);
}

static void host_task(void *arg) {
    nimble_port_run();
    nimble_port_freertos_deinit();
}

void ble_store_config_init(void);

void start_bluetooth(void) {
    audio = heap_caps_calloc(1, sizeof *audio, MALLOC_CAP_SPIRAM);
    inbox = heap_caps_calloc(1, sizeof *inbox, MALLOC_CAP_SPIRAM);
    ESP_ERROR_CHECK(audio && inbox ? ESP_OK : ESP_ERR_NO_MEM);
    ESP_ERROR_CHECK(nimble_port_init());
    ble_hs_cfg.reset_cb = reset;
    ble_hs_cfg.sync_cb = synced;
    ble_hs_cfg.sm_io_cap = BLE_SM_IO_CAP_DISP_ONLY;
    ble_hs_cfg.sm_mitm = 1;
    ble_hs_cfg.sm_sc = 1;
    ble_hs_cfg.sm_our_key_dist = BLE_SM_PAIR_KEY_DIST_ENC | BLE_SM_PAIR_KEY_DIST_ID;
    ble_hs_cfg.sm_their_key_dist = BLE_SM_PAIR_KEY_DIST_ENC | BLE_SM_PAIR_KEY_DIST_ID;
    ble_svc_gap_init();
    ble_svc_gatt_init();
    ESP_ERROR_CHECK(ble_gatts_count_cfg(services));
    ESP_ERROR_CHECK(ble_gatts_add_svcs(services));
    ESP_ERROR_CHECK(ble_svc_gap_device_name_set("Prompty"));
    ble_store_config_init();
    ESP_ERROR_CHECK(ble_npl_callout_init(&timer, nimble_port_get_dflt_eventq(), service_link, NULL));
    nimble_port_freertos_init(host_task);
}
