import {
  WORK_SEAT_LAYOUTS,
  MEETING_CHAIRS,
  DEFAULT_ROOM_CODE,
  DEFAULT_ROOM_NAME,
} from '../constants/officeLayout';
import type {
  AvatarGender,
  AttendanceStatus,
  RoomInfo,
  RoomMember,
  WorkSeat,
  ChatMessage,
  AttendanceRecord,
  PublicDiaryEntry,
  MyDiaryEntry,
} from '../types/office';
import {
  loadRoomCats,
  saveRoomCats,
  loadRoomGiftRequests,
  saveRoomGiftRequests,
  type OfficeCatProfile,
  type CatGiftRequest,
} from '../utils/officeCatsData';
import {
  loadRoomPuzzleState,
  saveRoomPuzzleState,
  type RoomPuzzleState,
} from '../utils/officePuzzleData';
import {
  loadRoomDonationBoxState,
  loadUserWalletState,
  saveRoomDonationBoxState,
  type RoomDonationBoxState,
} from '../utils/officeEconomyData';
import {
  advanceDonationCaseByTime,
  calculateAbbotTheftMeritPenalty,
  calculateStealAmountVnd,
  ensureUserLedger,
  isAbbotNickname,
  isDonationCaseOpen,
  nextDonationCase,
  queueDonationCase,
  resolveSuspectByInput,
  submitDonationCaseVote,
  toPublicDonationCaseView,
  type DonationCaseServerRecord,
  type RoomEconomyLedger,
} from '../utils/donationCaseEngine';
import { getNowInHoChiMinh } from '../utils/dateVn';

interface StoredAccount {
  userId: string;
  sessionToken: string;
  nickname: string;
  password?: string;
  avatarGender: AvatarGender;
  memberTag: string;
  createdAt: string;
}

interface StoredRoomMember {
  roomId: string;
  userId: string;
  nickname: string;
  avatarGender: AvatarGender;
  memberTag: string;
  hasPassword?: boolean;
  joinedAt: string;
  lastSeenAt: string;
}

interface StoredDiaryEntry {
  id: string;
  roomId: string;
  authorId: string;
  mood: 'joy' | 'sadness' | 'pressure' | 'unsaid';
  content: string;
  hiddenUserIds: string[];
  createdAt: string;
  updatedAt: string;
}

interface StaticDatabaseSchema {
  dbVersion: number;
  accounts: Record<string, StoredAccount>;
  rooms: Record<string, RoomInfo>;
  roomMembers: StoredRoomMember[];
  seats: WorkSeat[];
  activeMeetingChairs: Record<string, string>; // key = `${roomId}:${userId}` -> meetingChairId
  activeZenMembers?: Record<string, boolean>; // key = `${roomId}:${userId}` -> đang ở Phòng Tịnh Tâm
  zenResetDoneV2?: boolean;
  messages: ChatMessage[];
  chatClearedAtByRoom?: Record<string, string>;
  attendance: Record<string, AttendanceRecord>;
  diaryEntries: StoredDiaryEntry[];
  roomCats?: Record<string, Record<string, OfficeCatProfile>>;
  roomGiftRequests?: Record<string, CatGiftRequest[]>;
  roomPuzzles?: Record<string, RoomPuzzleState>;
  roomDonationBoxes?: Record<string, RoomDonationBoxState>;
  roomDonationCases?: Record<string, DonationCaseServerRecord>;
  roomEconomyLedgers?: Record<string, RoomEconomyLedger>;
}

const STATIC_DB_KEY = 'van_phong_ao_static_db_v3';
const STATIC_CHANNEL_NAME = 'van_phong_ao_realtime_channel_v3';
const MQTT_TOPIC = 'van_phong_ao_tinhtam_v3/room_sync_bus';
const CURRENT_DB_VERSION = 3;

export type StaticRealtimeEvent = {
  roomId: string;
  roomCode: string;
  hiddenUserIds?: string[];
  payload: Record<string, unknown>;
};

type RealtimeListener = (event: StaticRealtimeEvent) => void;
const listeners = new Set<RealtimeListener>();

function randomHex(bytes = 8): string {
  const arr = new Uint8Array(bytes);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < bytes; i++) {
      arr[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

const PEER_NODE_ID = `peer_${randomHex(6)}`;

let broadcastChannel: BroadcastChannel | null = null;
if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
  try {
    broadcastChannel = new BroadcastChannel(STATIC_CHANNEL_NAME);
    broadcastChannel.onmessage = (evt) => {
      if (evt.data && typeof evt.data === 'object') {
        const event = evt.data as StaticRealtimeEvent;
        for (const listener of listeners) {
          listener(event);
        }
      }
    };
  } catch {
    broadcastChannel = null;
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (evt) => {
    if (evt.key === STATIC_DB_KEY && evt.newValue) {
      try {
        const updatedDb = JSON.parse(evt.newValue) as StaticDatabaseSchema;
        for (const room of Object.values(updatedDb.rooms || {})) {
          const roomState = buildRoomStatePayload(updatedDb, room);
          for (const listener of listeners) {
            listener({
              roomId: room.id,
              roomCode: room.code,
              payload: { type: 'room_state', ...roomState },
            });
          }
        }
      } catch {
        // ignore
      }
    }
  });
}

// ============================================================================
// Đồng bộ đa thiết bị qua MQTT-over-WebSocket công cộng (không cần cài server)
// ============================================================================
let mqttWs: WebSocket | null = null;
let mqttConnected = false;
let mqttPingTimer: number | null = null;

function encodeRemainingLength(length: number): number[] {
  const bytes: number[] = [];
  let x = length;
  do {
    let encodedByte = x % 128;
    x = Math.floor(x / 128);
    if (x > 0) {
      encodedByte = encodedByte | 128;
    }
    bytes.push(encodedByte);
  } while (x > 0);
  return bytes;
}

function encodeUtf8WithLength(str: string): Uint8Array {
  const utf8 = new TextEncoder().encode(str);
  const out = new Uint8Array(2 + utf8.length);
  out[0] = (utf8.length >> 8) & 0xff;
  out[1] = utf8.length & 0xff;
  out.set(utf8, 2);
  return out;
}

function buildMqttConnectPacket(clientId: string): Uint8Array {
  const protoName = encodeUtf8WithLength('MQTT');
  const clientIdBytes = encodeUtf8WithLength(clientId);
  const varHeader = new Uint8Array([
    ...protoName,
    0x04, // Protocol level 4 (MQTT 3.1.1)
    0x02, // Clean session
    0x00,
    0x3c, // Keepalive 60s
  ]);
  const remLen = varHeader.length + clientIdBytes.length;
  const remBytes = encodeRemainingLength(remLen);
  const packet = new Uint8Array(1 + remBytes.length + remLen);
  packet[0] = 0x10;
  packet.set(remBytes, 1);
  packet.set(varHeader, 1 + remBytes.length);
  packet.set(clientIdBytes, 1 + remBytes.length + varHeader.length);
  return packet;
}

function buildMqttSubscribePacket(topic: string): Uint8Array {
  const topicBytes = encodeUtf8WithLength(topic);
  const remLen = 2 + topicBytes.length + 1;
  const remBytes = encodeRemainingLength(remLen);
  const packet = new Uint8Array(1 + remBytes.length + remLen);
  let offset = 0;
  packet[offset++] = 0x82;
  for (const b of remBytes) packet[offset++] = b;
  packet[offset++] = 0x00;
  packet[offset++] = 0x01; // Packet ID 1
  packet.set(topicBytes, offset);
  offset += topicBytes.length;
  packet[offset] = 0x00; // QoS 0
  return packet;
}

function buildMqttPublishPacket(topic: string, payloadStr: string): Uint8Array {
  const topicBytes = encodeUtf8WithLength(topic);
  const payloadBytes = new TextEncoder().encode(payloadStr);
  const remLen = topicBytes.length + payloadBytes.length;
  const remBytes = encodeRemainingLength(remLen);
  const packet = new Uint8Array(1 + remBytes.length + remLen);
  let offset = 0;
  packet[offset++] = 0x30; // PUBLISH QoS 0
  for (const b of remBytes) packet[offset++] = b;
  packet.set(topicBytes, offset);
  offset += topicBytes.length;
  packet.set(payloadBytes, offset);
  return packet;
}

function publishOverMqtt(data: Record<string, unknown>): void {
  if (!mqttWs || !mqttConnected || mqttWs.readyState !== WebSocket.OPEN) return;
  try {
    const json = JSON.stringify({ ...data, senderPeerId: PEER_NODE_ID });
    mqttWs.send(buildMqttPublishPacket(MQTT_TOPIC, json));
  } catch {
    // ignore
  }
}

const PURGED_MEMBER_TAGS = new Set<string>(['#D0D4', '#C864']);
// Mốc xóa toàn bộ lịch sử chat từ đầu tới 2026-11-16T14:16+07:00
const CHAT_RESET_CUTOFF_ISO = '2026-11-16T07:16:00.000Z';

function purgeClearedMessages(db: StaticDatabaseSchema): void {
  const clearedMap = db.chatClearedAtByRoom || {};
  db.messages = (db.messages || []).filter((m) => {
    if (m.createdAt <= CHAT_RESET_CUTOFF_ISO) return false;
    const roomCutoff = clearedMap[m.roomId];
    if (roomCutoff && m.createdAt <= roomCutoff) return false;
    return true;
  });
}

function purgeDeprecatedAccounts(db: StaticDatabaseSchema): void {
  const removedUserIds = new Set<string>();
  for (const m of db.roomMembers || []) {
    if (PURGED_MEMBER_TAGS.has(m.memberTag.toUpperCase())) {
      removedUserIds.add(m.userId);
    }
  }
  for (const [token, acc] of Object.entries(db.accounts || {})) {
    if (PURGED_MEMBER_TAGS.has(acc.memberTag.toUpperCase())) {
      removedUserIds.add(acc.userId);
      delete db.accounts[token];
    }
  }

  // Kiểm tra các tài khoản LeLe: xóa hết các tài khoản trùng, chỉ giữ lại duy nhất Trưởng phòng
  for (const room of Object.values(db.rooms || {})) {
    const leleMembers = (db.roomMembers || []).filter(
      (m) =>
        m.roomId === room.id &&
        !removedUserIds.has(m.userId) &&
        m.nickname.trim().toLowerCase() === 'lele'
    );
    if (leleMembers.length > 0) {
      let keepMember = leleMembers.find((m) => m.userId === room.managerUserId);
      if (!keepMember) {
        keepMember = leleMembers[0];
        room.managerUserId = keepMember.userId;
      }
      for (const m of leleMembers) {
        if (m.userId !== keepMember.userId) {
          removedUserIds.add(m.userId);
        }
      }
    }

    // Chỉ giữ lại duy nhất 1 tài khoản Trụ trì Thanh Ngọc trong mỗi phòng
    const abbotMembers = (db.roomMembers || []).filter(
      (m) =>
        m.roomId === room.id &&
        !removedUserIds.has(m.userId) &&
        m.nickname
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
          .includes('thanh ngoc')
    );
    if (abbotMembers.length > 1) {
      const keepAbbot =
        abbotMembers.find((m) => m.userId === room.managerUserId) ||
        abbotMembers[0];
      for (const m of abbotMembers) {
        if (m.userId !== keepAbbot.userId) {
          removedUserIds.add(m.userId);
        }
      }
    }
  }

  // Dọn thêm trong db.accounts các tài khoản LeLe dư thừa không phải Trưởng phòng nào
  const validLeleUserIds = new Set(
    (db.roomMembers || [])
      .filter((m) => !removedUserIds.has(m.userId) && m.nickname.trim().toLowerCase() === 'lele')
      .map((m) => m.userId)
  );
  for (const [token, acc] of Object.entries(db.accounts || {})) {
    if (
      acc.nickname.trim().toLowerCase() === 'lele' &&
      !validLeleUserIds.has(acc.userId)
    ) {
      removedUserIds.add(acc.userId);
      delete db.accounts[token];
    }
  }

  // Chỉ giữ những tài khoản đã đăng ký có mật khẩu; xóa tài khoản không có mật khẩu khỏi phòng
  const passwordProtectedUserIds = new Set<string>();
  for (const [token, acc] of Object.entries(db.accounts || {})) {
    if (!acc.password || !acc.password.trim()) {
      removedUserIds.add(acc.userId);
      delete db.accounts[token];
    } else {
      passwordProtectedUserIds.add(acc.userId);
    }
  }
  for (const m of db.roomMembers || []) {
    if (m.hasPassword === true) {
      passwordProtectedUserIds.add(m.userId);
    } else if (!passwordProtectedUserIds.has(m.userId)) {
      removedUserIds.add(m.userId);
    }
  }

  // Mỗi phòng chỉ cho phép tên nhân vật duy nhất (xóa các bản ghi trùng tên)
  for (const room of Object.values(db.rooms || {})) {
    const seenNicks = new Set<string>();
    const roomList = (db.roomMembers || []).filter(
      (m) => m.roomId === room.id && !removedUserIds.has(m.userId)
    );
    // Ưu tiên giữ trưởng phòng trước
    roomList.sort((a, b) => {
      if (a.userId === room.managerUserId) return -1;
      if (b.userId === room.managerUserId) return 1;
      return a.joinedAt.localeCompare(b.joinedAt);
    });
    for (const m of roomList) {
      const nickKey = m.nickname.trim().toLowerCase();
      if (seenNicks.has(nickKey)) {
        removedUserIds.add(m.userId);
      } else {
        seenNicks.add(nickKey);
      }
    }
  }

  if (removedUserIds.size === 0) return;

  db.roomMembers = db.roomMembers.filter((m) => !removedUserIds.has(m.userId));
  for (const token of Object.keys(db.accounts || {})) {
    if (removedUserIds.has(db.accounts[token].userId)) {
      delete db.accounts[token];
    }
  }
  for (const s of db.seats || []) {
    if (s.occupiedByUserId && removedUserIds.has(s.occupiedByUserId)) {
      s.occupiedByUserId = null;
      s.claimedAt = null;
    }
  }
  for (const key of Object.keys(db.activeMeetingChairs || {})) {
    const uid = key.split(':')[1];
    if (uid && removedUserIds.has(uid)) {
      delete db.activeMeetingChairs[key];
    }
  }
}

function mergeRemoteDatabase(
  remoteDb: StaticDatabaseSchema,
  kickedUserId?: string,
  kickedRoomId?: string
): StaticDatabaseSchema {
  const local = loadStaticDb();

  // Merge accounts
  for (const [token, acc] of Object.entries(remoteDb.accounts || {})) {
    local.accounts[token] = acc;
  }

  // Merge rooms
  for (const [code, room] of Object.entries(remoteDb.rooms || {})) {
    local.rooms[code] = room;
  }

  // Merge roomMembers
  for (const rm of remoteDb.roomMembers || []) {
    const idx = local.roomMembers.findIndex(
      (m) => m.roomId === rm.roomId && m.userId === rm.userId
    );
    if (idx === -1) {
      local.roomMembers.push(rm);
    } else if (rm.lastSeenAt >= local.roomMembers[idx].lastSeenAt) {
      local.roomMembers[idx] = rm;
    }
  }

  if (kickedUserId && kickedRoomId) {
    local.roomMembers = local.roomMembers.filter(
      (m) => !(m.roomId === kickedRoomId && m.userId === kickedUserId)
    );
    delete local.activeMeetingChairs[`${kickedRoomId}:${kickedUserId}`];
    if (local.activeZenMembers) {
      delete local.activeZenMembers[`${kickedRoomId}:${kickedUserId}`];
    }
  }

  // Merge seats
  for (const rs of remoteDb.seats || []) {
    const idx = local.seats.findIndex(
      (s) => s.roomId === rs.roomId && s.seatId === rs.seatId
    );
    if (idx === -1) {
      local.seats.push(rs);
    } else {
      local.seats[idx] = rs;
    }
  }

  // Merge activeMeetingChairs
  if (remoteDb.activeMeetingChairs) {
    local.activeMeetingChairs = {
      ...local.activeMeetingChairs,
      ...remoteDb.activeMeetingChairs,
    };
  }

  // Merge activeZenMembers (chỉ merge từ peer đã cập nhật zenResetDoneV2 để không bị kẹt cờ cũ)
  if (!local.activeZenMembers) local.activeZenMembers = {};
  if (remoteDb.activeZenMembers && remoteDb.zenResetDoneV2) {
    local.activeZenMembers = {
      ...local.activeZenMembers,
      ...remoteDb.activeZenMembers,
    };
  }

  // Merge messages
  const msgIds = new Set(local.messages.map((m) => m.id));
  for (const msg of remoteDb.messages || []) {
    if (!msgIds.has(msg.id)) {
      local.messages.push(msg);
      msgIds.add(msg.id);
    }
  }
  local.messages.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  if (local.messages.length > 500) {
    local.messages = local.messages.slice(-500);
  }

  // Merge attendance
  for (const [k, rec] of Object.entries(remoteDb.attendance || {})) {
    const cur = local.attendance[k];
    if (!cur || rec.seq >= cur.seq) {
      local.attendance[k] = rec;
    }
  }

  // Merge diaryEntries
  for (const entry of remoteDb.diaryEntries || []) {
    const idx = local.diaryEntries.findIndex((d) => d.id === entry.id);
    if (idx === -1) {
      local.diaryEntries.push(entry);
    } else if (entry.updatedAt >= local.diaryEntries[idx].updatedAt) {
      local.diaryEntries[idx] = entry;
    }
  }

  // Merge roomCats across devices
  if (!local.roomCats) local.roomCats = {};
  if (remoteDb.roomCats) {
    for (const [rCode, catsMap] of Object.entries(remoteDb.roomCats)) {
      if (!local.roomCats[rCode]) {
        local.roomCats[rCode] = loadRoomCats(rCode);
      }
      for (const [uid, remoteCat] of Object.entries(catsMap || {})) {
        const curCat = local.roomCats[rCode][uid];
        if (!curCat || (remoteCat.updatedAt || 0) >= (curCat.updatedAt || 0)) {
          local.roomCats[rCode][uid] = remoteCat;
        }
      }
      saveRoomCats(rCode, local.roomCats[rCode]);
    }
  }

  // Merge roomGiftRequests across devices
  if (!local.roomGiftRequests) local.roomGiftRequests = {};
  if (remoteDb.roomGiftRequests) {
    for (const [rCode, reqList] of Object.entries(remoteDb.roomGiftRequests)) {
      const currentList = local.roomGiftRequests[rCode] || loadRoomGiftRequests(rCode);
      const mapById = new Map<string, CatGiftRequest>();
      for (const item of currentList) {
        mapById.set(item.id, item);
      }
      for (const rItem of reqList || []) {
        const existing = mapById.get(rItem.id);
        if (!existing || rItem.status === 'fulfilled') {
          mapById.set(rItem.id, rItem);
        }
      }
      const mergedList = Array.from(mapById.values()).sort(
        (a, b) => b.createdAt - a.createdAt
      );
      local.roomGiftRequests[rCode] = mergedList;
      saveRoomGiftRequests(rCode, mergedList);
    }
  }

  // Merge roomPuzzles across devices (giữ lượt đặt mảnh đúng đầu tiên)
  if (!local.roomPuzzles) local.roomPuzzles = {};
  if (remoteDb.roomPuzzles) {
    for (const [rCode, remotePuzzle] of Object.entries(remoteDb.roomPuzzles)) {
      if (!remotePuzzle) continue;
      const localPuzzle = local.roomPuzzles[rCode] || loadRoomPuzzleState(rCode);
      if (remotePuzzle.artworkId === localPuzzle.artworkId) {
        const mergedPieces = { ...localPuzzle.placedPieces };
        for (const [idxStr, info] of Object.entries(remotePuzzle.placedPieces || {})) {
          const idx = Number(idxStr);
          const cur = mergedPieces[idx];
          if (!cur || info.placedAt < cur.placedAt) {
            mergedPieces[idx] = info;
          }
        }
        const galMap = new Map(localPuzzle.completedGallery.map((g) => [g.id, g]));
        for (const g of remotePuzzle.completedGallery || []) {
          galMap.set(g.id, g);
        }
        local.roomPuzzles[rCode] = {
          artworkId: localPuzzle.artworkId,
          placedPieces: mergedPieces,
          completedGallery: Array.from(galMap.values()).sort(
            (a, b) => b.completedAt - a.completedAt
          ),
          updatedAt: Math.max(localPuzzle.updatedAt, remotePuzzle.updatedAt),
        };
      } else if (remotePuzzle.updatedAt > localPuzzle.updatedAt) {
        local.roomPuzzles[rCode] = remotePuzzle;
      }
      saveRoomPuzzleState(rCode, local.roomPuzzles[rCode]);
    }
  }

  if (remoteDb.roomDonationBoxes) {
    if (!local.roomDonationBoxes) local.roomDonationBoxes = {};
    for (const [rCode, remoteBox] of Object.entries(remoteDb.roomDonationBoxes)) {
      if (!remoteBox) continue;
      const localBox = local.roomDonationBoxes[rCode];
      if (!localBox) {
        local.roomDonationBoxes[rCode] = remoteBox;
      } else {
        const donMap = new Map(localBox.donations.map((d) => [d.id, d]));
        for (const d of remoteBox.donations || []) {
          donMap.set(d.id, d);
        }
        const mergedDonations = Array.from(donMap.values())
          .sort((a, b) => b.createdAt - a.createdAt)
          .slice(0, 50);
        const latestTotal =
          remoteBox.updatedAt >= localBox.updatedAt
            ? remoteBox.totalVnd
            : localBox.totalVnd;
        local.roomDonationBoxes[rCode] = {
          totalVnd: Math.max(0, latestTotal),
          donations: mergedDonations,
          updatedAt: Math.max(localBox.updatedAt, remoteBox.updatedAt),
        };
      }
      saveRoomDonationBoxState(rCode, local.roomDonationBoxes[rCode]);
    }
  }

  if (remoteDb.roomDonationCases) {
    if (!local.roomDonationCases) local.roomDonationCases = {};
    for (const [rCode, remoteCase] of Object.entries(remoteDb.roomDonationCases)) {
      if (!remoteCase) continue;
      const cur = local.roomDonationCases[rCode];
      if (
        !cur ||
        (remoteCase.id !== cur.id && (
          remoteCase.stealSequenceNumber > cur.stealSequenceNumber ||
          (remoteCase.stealSequenceNumber === cur.stealSequenceNumber && remoteCase.stolenAt > cur.stolenAt)
        )) ||
        (remoteCase.id === cur.id && (
          (remoteCase.revision ?? 0) > (cur.revision ?? 0) ||
          ((remoteCase.revision ?? 0) === (cur.revision ?? 0) && (
            remoteCase.currentPhase > cur.currentPhase ||
            (!isDonationCaseOpen(remoteCase) && isDonationCaseOpen(cur)) ||
            (remoteCase.policeReportedAt && !cur.policeReportedAt)
          ))
        ))
      ) {
        local.roomDonationCases[rCode] = remoteCase;
      }
    }
  }

  if (remoteDb.roomEconomyLedgers) {
    if (!local.roomEconomyLedgers) local.roomEconomyLedgers = {};
    for (const [rCode, remoteLedger] of Object.entries(remoteDb.roomEconomyLedgers)) {
      if (!remoteLedger) continue;
      if (!local.roomEconomyLedgers[rCode]) {
        local.roomEconomyLedgers[rCode] = remoteLedger;
      }
    }
  }

  if (remoteDb.chatClearedAtByRoom) {
    if (!local.chatClearedAtByRoom) local.chatClearedAtByRoom = {};
    for (const [rId, iso] of Object.entries(remoteDb.chatClearedAtByRoom)) {
      if (!iso) continue;
      if (!local.chatClearedAtByRoom[rId] || iso > local.chatClearedAtByRoom[rId]) {
        local.chatClearedAtByRoom[rId] = iso;
      }
    }
  }

  purgeDeprecatedAccounts(local);
  purgeClearedMessages(local);
  saveStaticDb(local);
  return local;
}

function ensureMqttBridge(): void {
  if (typeof window === 'undefined' || typeof WebSocket === 'undefined') return;
  if (mqttWs && (mqttWs.readyState === WebSocket.OPEN || mqttWs.readyState === WebSocket.CONNECTING)) {
    return;
  }

  try {
    const ws = new WebSocket('wss://broker.emqx.io:8084/mqtt', 'mqtt');
    ws.binaryType = 'arraybuffer';
    mqttWs = ws;

    ws.onopen = () => {
      try {
        ws.send(buildMqttConnectPacket(`vpa_${PEER_NODE_ID}`));
      } catch {
        // ignore
      }
    };

    ws.onmessage = (evt) => {
      if (!(evt.data instanceof ArrayBuffer)) return;
      const bytes = new Uint8Array(evt.data);
      if (bytes.length < 2) return;
      const packetType = bytes[0] & 0xf0;

      // CONNACK (0x20)
      if (packetType === 0x20) {
        mqttConnected = true;
        ws.send(buildMqttSubscribePacket(MQTT_TOPIC));
        publishOverMqtt({ type: 'peer_hello' });
        if (mqttPingTimer) window.clearInterval(mqttPingTimer);
        mqttPingTimer = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(new Uint8Array([0xc0, 0x00]));
          }
        }, 25000);
        return;
      }

      // PUBLISH (0x30)
      if (packetType === 0x30) {
        let idx = 1;
        let multiplier = 1;
        let remLen = 0;
        let encodedByte = 0;
        do {
          if (idx >= bytes.length) return;
          encodedByte = bytes[idx++];
          remLen += (encodedByte & 127) * multiplier;
          multiplier *= 128;
        } while ((encodedByte & 128) !== 0);

        if (idx + 2 > bytes.length) return;
        const topicLen = (bytes[idx] << 8) | bytes[idx + 1];
        idx += 2 + topicLen;

        const qos = (bytes[0] & 0x06) >> 1;
        if (qos > 0) idx += 2;

        if (idx >= bytes.length) return;
        const payloadBytes = bytes.subarray(idx, idx + remLen - (2 + topicLen + (qos > 0 ? 2 : 0)));
        const jsonStr = new TextDecoder().decode(payloadBytes);
        try {
          const msg = JSON.parse(jsonStr);
          if (!msg || msg.senderPeerId === PEER_NODE_ID) return;

          if (msg.type === 'peer_hello') {
            const currentDb = loadStaticDb();
            if (!currentDb.roomCats) currentDb.roomCats = {};
            if (!currentDb.roomGiftRequests) currentDb.roomGiftRequests = {};
            for (const r of Object.values(currentDb.rooms || {})) {
              const localCats = loadRoomCats(r.code);
              if (Object.keys(localCats).length > 0) {
                currentDb.roomCats[r.code] = {
                  ...localCats,
                  ...(currentDb.roomCats[r.code] || {}),
                };
              }
              const localGifts = loadRoomGiftRequests(r.code);
              if (localGifts.length > 0 && (!currentDb.roomGiftRequests[r.code] || currentDb.roomGiftRequests[r.code].length === 0)) {
                currentDb.roomGiftRequests[r.code] = localGifts;
              }
            }
            publishOverMqtt({
              type: 'peer_sync',
              db: currentDb,
            });
            return;
          }

          if (msg.type === 'peer_reset') {
            const fresh = createFreshStaticDb();
            saveStaticDb(fresh);
            return;
          }

          if (msg.type === 'peer_sync' && msg.db) {
            const evObj = msg.event as StaticRealtimeEvent | undefined;
            const removedUserId =
              evObj?.payload?.type === 'member_kicked'
                ? String(evObj.payload.kickedUserId || '')
                : evObj?.payload?.type === 'member_left'
                  ? String(evObj.payload.leftUserId || '')
                  : undefined;
            const merged = mergeRemoteDatabase(
              msg.db as StaticDatabaseSchema,
              removedUserId,
              evObj?.roomId
            );
            if (msg.event) {
              const ev = msg.event as StaticRealtimeEvent;
              for (const listener of listeners) {
                listener(ev);
              }
              broadcastChannel?.postMessage(ev);
            } else {
              for (const r of Object.values(merged.rooms)) {
                const st = buildRoomStatePayload(merged, r);
                const ev: StaticRealtimeEvent = {
                  roomId: r.id,
                  roomCode: r.code,
                  payload: { type: 'room_state', ...st },
                };
                for (const listener of listeners) {
                  listener(ev);
                }
              }
            }
          }
        } catch {
          // ignore malformed packet
        }
      }
    };

    ws.onclose = () => {
      mqttConnected = false;
      if (mqttPingTimer) {
        window.clearInterval(mqttPingTimer);
        mqttPingTimer = null;
      }
    };

    ws.onerror = () => {
      mqttConnected = false;
    };
  } catch {
    // ignore WebSocket creation failure
  }
}

export function subscribeStaticRealtime(listener: RealtimeListener): () => void {
  ensureMqttBridge();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function emitRealtimeEvent(
  db: StaticDatabaseSchema,
  room: RoomInfo,
  payload: Record<string, unknown>,
  hiddenUserIds?: string[]
): void {
  const evt: StaticRealtimeEvent = {
    roomId: room.id,
    roomCode: room.code,
    hiddenUserIds,
    payload,
  };
  for (const listener of listeners) {
    listener(evt);
  }
  try {
    broadcastChannel?.postMessage(evt);
  } catch {
    // ignore
  }
  publishOverMqtt({
    type: 'peer_sync',
    db,
    event: evt,
  });
}

function createInitialSeatsForRoom(roomId: string): WorkSeat[] {
  return WORK_SEAT_LAYOUTS.map((layout) => ({
    seatId: layout.seatId,
    roomId,
    label: layout.label,
    zone: layout.zone,
    occupiedByUserId: null,
    claimedAt: null,
  }));
}

function createFreshStaticDb(): StaticDatabaseSchema {
  const defaultRoomId = 'room_tinhtam_default';
  const secondRoomId = 'room_ketnoi_02';
  return {
    dbVersion: CURRENT_DB_VERSION,
    accounts: {},
    rooms: {
      [DEFAULT_ROOM_CODE]: {
        id: defaultRoomId,
        code: DEFAULT_ROOM_CODE,
        name: DEFAULT_ROOM_NAME,
      },
      KETNOI: {
        id: secondRoomId,
        code: 'KETNOI',
        name: 'Văn phòng Kết Nối',
      },
    },
    roomMembers: [],
    seats: [
      ...createInitialSeatsForRoom(defaultRoomId),
      ...createInitialSeatsForRoom(secondRoomId),
    ],
    activeMeetingChairs: {},
    messages: [],
    attendance: {},
    diaryEntries: [],
  };
}

function loadStaticDb(): StaticDatabaseSchema {
  if (typeof window === 'undefined') {
    return createFreshStaticDb();
  }
  try {
    const raw = window.localStorage.getItem(STATIC_DB_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as StaticDatabaseSchema;
      if (parsed && parsed.dbVersion === CURRENT_DB_VERSION && parsed.rooms && parsed.seats) {
        if (!parsed.activeMeetingChairs) parsed.activeMeetingChairs = {};
        purgeDeprecatedAccounts(parsed);
        purgeClearedMessages(parsed);
        if (!parsed.zenResetDoneV2) {
          parsed.activeZenMembers = {};
          parsed.zenResetDoneV2 = true;
          saveStaticDb(parsed);
        }
        return parsed;
      }
    }
  } catch {
    // ignore corrupt storage
  }
  const fresh = createFreshStaticDb();
  saveStaticDb(fresh);
  return fresh;
}

function saveStaticDb(db: StaticDatabaseSchema): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STATIC_DB_KEY, JSON.stringify(db));
  } catch {
    // ignore quota error
  }
}

function buildRoomStatePayload(db: StaticDatabaseSchema, room: RoomInfo) {
  const roomSeats = db.seats.filter((s) => s.roomId === room.id);
  const rawMembers = db.roomMembers.filter((m) => m.roomId === room.id);

  if (
    rawMembers.length > 0 &&
    (!room.managerUserId || !rawMembers.some((m) => m.userId === room.managerUserId))
  ) {
    room.managerUserId = rawMembers[0].userId;
  }

  const memberMap = new Map<string, StoredRoomMember>();
  for (const m of rawMembers) {
    memberMap.set(m.userId, m);
  }

  const enrichedSeats: WorkSeat[] = roomSeats.map((s) => {
    const occ = s.occupiedByUserId ? memberMap.get(s.occupiedByUserId) : undefined;
    return {
      ...s,
      occupiedByNickname: occ ? occ.nickname : null,
      occupiedByTag: occ ? occ.memberTag : null,
    };
  });

  const members: RoomMember[] = rawMembers.map((m) => {
    const mySeat = roomSeats.find((s) => s.occupiedByUserId === m.userId);
    const currentMeetingChair = db.activeMeetingChairs[`${room.id}:${m.userId}`] ?? null;
    return {
      userId: m.userId,
      roomId: m.roomId,
      nickname: m.nickname,
      avatarGender: m.avatarGender,
      memberTag: m.memberTag,
      seatId: mySeat ? mySeat.seatId : null,
      meetingChairId: currentMeetingChair,
      inZenRoom: Boolean(db.activeZenMembers?.[`${room.id}:${m.userId}`]),
      isManager: room.managerUserId === m.userId,
      online: true,
      joinedAt: m.joinedAt,
      lastSeenAt: m.lastSeenAt,
    };
  });

  const roomCatsMap = {
    ...loadRoomCats(room.code),
    ...((db.roomCats && db.roomCats[room.code]) || {}),
  };
  const roomGiftsList =
    (db.roomGiftRequests && db.roomGiftRequests[room.code]) ||
    loadRoomGiftRequests(room.code);

  return {
    room,
    members,
    seats: enrichedSeats,
    roomCats: roomCatsMap,
    giftRequests: roomGiftsList,
  };
}

/**
 * Phát sự kiện đồng bộ Mèo Văn Phòng & Quà Tặng qua MQTT + BroadcastChannel + LocalStorage
 */
export function broadcastCatSyncEvent(params: {
  roomCode: string;
  roomCats: Record<string, OfficeCatProfile>;
  giftRequests: CatGiftRequest[];
  giftTransfer?: {
    reqId: string;
    receiverUserId: string;
    itemId: string;
    giverNickname: string;
  };
}): void {
  const db = loadStaticDb();
  const room =
    db.rooms[params.roomCode] ||
    Object.values(db.rooms).find((r) => r.code === params.roomCode);
  if (!db.roomCats) db.roomCats = {};
  if (!db.roomGiftRequests) db.roomGiftRequests = {};

  db.roomCats[params.roomCode] = params.roomCats;
  db.roomGiftRequests[params.roomCode] = params.giftRequests;
  saveRoomCats(params.roomCode, params.roomCats);
  saveRoomGiftRequests(params.roomCode, params.giftRequests);
  saveStaticDb(db);

  if (room) {
    emitRealtimeEvent(db, room, {
      type: 'cat_state_sync',
      roomCats: params.roomCats,
      giftRequests: params.giftRequests,
      giftTransfer: params.giftTransfer,
    });
  }
}

/**
 * Phát sự kiện đồng bộ Tranh Ghép Cùng Phòng qua MQTT + BroadcastChannel + LocalStorage
 */
export function broadcastPuzzleSyncEvent(params: {
  roomCode: string;
  puzzleState: RoomPuzzleState;
}): void {
  const db = loadStaticDb();
  const room =
    db.rooms[params.roomCode] ||
    Object.values(db.rooms).find((r) => r.code === params.roomCode);
  if (!db.roomPuzzles) db.roomPuzzles = {};

  db.roomPuzzles[params.roomCode] = params.puzzleState;
  saveRoomPuzzleState(params.roomCode, params.puzzleState);
  saveStaticDb(db);

  if (room) {
    emitRealtimeEvent(db, room, {
      type: 'puzzle_state_sync',
      puzzleState: params.puzzleState,
    });
  }
}

/**
 * Phát sự kiện đồng bộ Hòm Công Đức Phòng Tịnh Tâm qua MQTT + BroadcastChannel
 */
export function broadcastDonationBoxSyncEvent(params: {
  roomCode: string;
  donationBox: RoomDonationBoxState;
}): void {
  const db = loadStaticDb();
  const room =
    db.rooms[params.roomCode] ||
    Object.values(db.rooms).find((r) => r.code === params.roomCode);
  if (!db.roomDonationBoxes) db.roomDonationBoxes = {};

  db.roomDonationBoxes[params.roomCode] = params.donationBox;
  saveRoomDonationBoxState(params.roomCode, params.donationBox);
  saveStaticDb(db);

  if (room) {
    emitRealtimeEvent(db, room, {
      type: 'donation_box_sync',
      donationBox: params.donationBox,
    });
  }
}

/**
 * Phát sự kiện nhắc nhở cả phòng chấm công
 */
export function broadcastAttendanceReminderEvent(params: {
  roomCode: string;
  senderNickname: string;
}): void {
  const db = loadStaticDb();
  const room =
    db.rooms[params.roomCode] ||
    Object.values(db.rooms).find((r) => r.code === params.roomCode);
  if (room) {
    emitRealtimeEvent(db, room, {
      type: 'attendance_reminder',
      senderNickname: params.senderNickname,
      sentAt: Date.now(),
    });
  }
}

function sanitizeDiaryEntryForPublic(entry: StoredDiaryEntry): PublicDiaryEntry {
  return {
    id: entry.id,
    roomId: entry.roomId,
    authorLabel: 'Ẩn danh',
    mood: entry.mood,
    content: entry.content,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
  };
}

function toMyDiaryEntry(entry: StoredDiaryEntry): MyDiaryEntry {
  return {
    id: entry.id,
    roomId: entry.roomId,
    mood: entry.mood,
    content: entry.content,
    hiddenUserIds: [...entry.hiddenUserIds],
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
  };
}

function createApiError(status: number, code: string, message: string): Error {
  const err = new Error(message) as Error & { code?: string; status?: number };
  err.code = code;
  err.status = status;
  return err;
}

export async function handleStaticFallbackRequest<T>(
  path: string,
  options: RequestInit = {},
  sessionToken?: string
): Promise<T> {
  ensureMqttBridge();
  const method = (options.method || 'GET').toUpperCase();
  const body: Record<string, unknown> =
    typeof options.body === 'string' && options.body.trim()
      ? JSON.parse(options.body)
      : {};

  const urlObj = new URL(path, 'http://localhost');
  const pathname = urlObj.pathname;
  let db = loadStaticDb();

  if (pathname === '/api/health' && method === 'GET') {
    return { ok: true, mode: 'static_fallback' } as unknown as T;
  }

  if (pathname === '/api/reset' && method === 'POST') {
    db = createFreshStaticDb();
    saveStaticDb(db);
    publishOverMqtt({ type: 'peer_reset' });
    return {
      ok: true,
      message: 'Đã xóa toàn bộ tài khoản cũ để bắt đầu game mới.',
    } as unknown as T;
  }

  if (pathname === '/api/auth/join' && method === 'POST') {
    const rawNickname = typeof body.nickname === 'string' ? body.nickname.trim() : '';
    const rawPassword =
      typeof body.password === 'string' ? body.password.trim().slice(0, 64) : '';
    const rawGender: AvatarGender = body.avatarGender === 'female' ? 'female' : 'male';
    const rawRoomCode =
      typeof body.roomCode === 'string' && body.roomCode.trim()
        ? body.roomCode.trim().toUpperCase()
        : DEFAULT_ROOM_CODE;
    const createIfMissing = Boolean(body.createIfMissing);

    const existingAccount = sessionToken ? db.accounts[sessionToken] ?? null : null;

    if (!rawNickname && !existingAccount) {
      throw createApiError(400, 'INVALID_NICKNAME', 'Vui lòng nhập biệt danh của bạn.');
    }

    let room = db.rooms[rawRoomCode];
    let isRoomCreator = false;
    if (!room) {
      if (createIfMissing && rawRoomCode.length >= 2 && rawRoomCode.length <= 20) {
        const newRoomId = `room_${rawRoomCode.toLowerCase()}_${randomHex(3)}`;
        room = {
          id: newRoomId,
          code: rawRoomCode,
          name: `Văn phòng ${rawRoomCode}`,
          managerUserId: null,
        };
        db.rooms[rawRoomCode] = room;
        db.seats.push(...createInitialSeatsForRoom(newRoomId));
        isRoomCreator = true;
      } else {
        throw createApiError(
          404,
          'ROOM_NOT_FOUND',
          `Mã phòng "${rawRoomCode}" không tồn tại. Hãy dùng mã "${DEFAULT_ROOM_CODE}" hoặc bật tùy chọn tạo phòng mới.`
        );
      }
    }

    let account = existingAccount;
    const nowIso = new Date().toISOString();

    // Kiểm tra trùng tên trong phòng / hệ thống để không tạo nhiều tài khoản trùng tên
    const normalizedNick = rawNickname.toLowerCase();
    const matchedMemberInRoom = normalizedNick
      ? db.roomMembers.find(
          (m) =>
            m.roomId === room!.id &&
            m.nickname.trim().toLowerCase() === normalizedNick
        )
      : undefined;
    const matchedAccountByNick = normalizedNick
      ? (matchedMemberInRoom
          ? Object.values(db.accounts).find(
              (a) => a.userId === matchedMemberInRoom.userId
            )
          : Object.values(db.accounts).find(
              (a) => a.nickname.trim().toLowerCase() === normalizedNick
            ))
      : undefined;

    if (!account) {
      if (matchedAccountByNick) {
        if (matchedAccountByNick.password) {
          if (!rawPassword || rawPassword !== matchedAccountByNick.password) {
            throw createApiError(
              409,
              'DUPLICATE_NICKNAME_WRONG_PASSWORD',
              `Tên "${rawNickname}" đã có người sử dụng. Nếu đây là tài khoản của bạn, vui lòng nhập đúng mật khẩu; nếu không hãy chọn tên khác!`
            );
          }
        } else {
          if (!rawPassword) {
            throw createApiError(
              400,
              'PASSWORD_REQUIRED',
              `Vui lòng nhập mật khẩu riêng cho tài khoản "${rawNickname}"!`
            );
          }
          matchedAccountByNick.password = rawPassword;
        }
        account = matchedAccountByNick;
        if (body.avatarGender === 'male' || body.avatarGender === 'female') {
          account.avatarGender = body.avatarGender;
        }
      } else if (matchedMemberInRoom) {
        // Thành viên này đã có trong phòng (đồng bộ từ máy khác) nhưng chưa có record trong db.accounts máy này -> khôi phục đúng userId & memberTag
        if (!rawPassword) {
          throw createApiError(
            400,
            'PASSWORD_REQUIRED',
            `Vui lòng nhập mật khẩu riêng để khôi phục tài khoản "${rawNickname}"!`
          );
        }
        const restoredToken = sessionToken || `tok_${randomHex(18)}`;
        account = {
          userId: matchedMemberInRoom.userId,
          sessionToken: restoredToken,
          nickname: matchedMemberInRoom.nickname,
          password: rawPassword,
          avatarGender: body.avatarGender === 'female' ? 'female' : matchedMemberInRoom.avatarGender,
          memberTag: matchedMemberInRoom.memberTag,
          createdAt: matchedMemberInRoom.joinedAt || nowIso,
        };
        db.accounts[restoredToken] = account;
      } else {
        if (!rawPassword) {
          throw createApiError(
            400,
            'PASSWORD_REQUIRED',
            'Vui lòng tạo mật khẩu riêng để vào đúng tài khoản của bạn và tránh trùng tên!'
          );
        }
        const userId = `usr_${randomHex(8)}`;
        const newToken = sessionToken || `tok_${randomHex(18)}`;
        const memberTag = `#${userId.slice(4, 8).toUpperCase()}`;
        account = {
          userId,
          sessionToken: newToken,
          nickname: rawNickname || 'Thành viên',
          password: rawPassword,
          avatarGender: rawGender,
          memberTag,
          createdAt: nowIso,
        };
        db.accounts[newToken] = account;
      }
    } else {
      if (
        matchedAccountByNick &&
        matchedAccountByNick.userId !== account.userId
      ) {
        throw createApiError(
          409,
          'DUPLICATE_NICKNAME',
          `Tên "${rawNickname}" đã có người khác dùng trong phòng. Vui lòng chọn tên khác!`
        );
      }
      if (rawNickname) account.nickname = rawNickname;
      if (rawPassword && !account.password) {
        account.password = rawPassword;
      }
      if (body.avatarGender === 'male' || body.avatarGender === 'female') {
        account.avatarGender = body.avatarGender;
      }
    }

    const existingRoomMembers = db.roomMembers.filter((m) => m.roomId === room.id);
    if (
      isRoomCreator ||
      !room.managerUserId ||
      !existingRoomMembers.some((m) => m.userId === room.managerUserId) ||
      account.nickname.trim().toLowerCase() === 'lele'
    ) {
      room.managerUserId = account.userId;
    }

    let member = db.roomMembers.find(
      (m) => m.roomId === room.id && m.userId === account!.userId
    );
    if (!member) {
      member = {
        roomId: room.id,
        userId: account.userId,
        nickname: account.nickname,
        avatarGender: account.avatarGender,
        memberTag: account.memberTag,
        hasPassword: Boolean(account.password?.trim()),
        joinedAt: nowIso,
        lastSeenAt: nowIso,
      };
      db.roomMembers.push(member);
    } else {
      member.nickname = account.nickname;
      member.avatarGender = account.avatarGender;
      member.hasPassword = Boolean(account.password?.trim()) || member.hasPassword;
      member.lastSeenAt = nowIso;
    }

    delete db.activeMeetingChairs[`${room.id}:${account.userId}`];
    saveStaticDb(db);

    const roomState = buildRoomStatePayload(db, room);
    emitRealtimeEvent(db, room, {
      type: 'room_state',
      ...roomState,
    });

    const mySeat = roomState.seats.find((s) => s.occupiedByUserId === account!.userId);

    return {
      session: {
        userId: account.userId,
        sessionToken: account.sessionToken,
        roomCode: room.code,
        nickname: account.nickname,
        avatarGender: account.avatarGender,
        memberTag: account.memberTag,
        hasPassword: Boolean(account.password),
      },
      mySeatId: mySeat ? mySeat.seatId : null,
      ...roomState,
    } as unknown as T;
  }

  if (pathname === '/api/auth/password' && method === 'POST') {
    const newPassword =
      typeof body.password === 'string' ? body.password.trim().slice(0, 64) : '';
    if (!newPassword) {
      throw createApiError(400, 'PASSWORD_REQUIRED', 'Vui lòng nhập mật khẩu mới.');
    }
    const account = sessionToken ? db.accounts[sessionToken] ?? null : null;
    if (!account) {
      throw createApiError(401, 'UNAUTHORIZED', 'Phiên đăng nhập không hợp lệ.');
    }
    account.password = newPassword;
    saveStaticDb(db);

    const roomCode =
      typeof body.roomCode === 'string' ? body.roomCode.trim().toUpperCase() : DEFAULT_ROOM_CODE;
    const room = db.rooms[roomCode] || Object.values(db.rooms)[0];
    if (room) {
      const roomState = buildRoomStatePayload(db, room);
      emitRealtimeEvent(db, room, { type: 'room_state', ...roomState });
    }

    return {
      ok: true,
      hasPassword: true,
    } as unknown as T;
  }

  const roomMatch = pathname.match(/^\/api\/rooms\/([^/]+)(?:\/(.*))?$/);
  if (!roomMatch) {
    throw createApiError(404, 'NOT_FOUND', 'API endpoint không tồn tại.');
  }

  const roomCode = decodeURIComponent(roomMatch[1]).toUpperCase();
  const subPath = roomMatch[2] || '';
  const room = db.rooms[roomCode];

  if (!room) {
    throw createApiError(404, 'ROOM_NOT_FOUND', 'Phòng không tồn tại.');
  }

  const account = sessionToken ? db.accounts[sessionToken] ?? null : null;
  if (!account) {
    throw createApiError(401, 'UNAUTHORIZED', 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.');
  }

  const memberRecord = db.roomMembers.find(
    (m) => m.roomId === room.id && m.userId === account.userId
  );
  if (!memberRecord) {
    throw createApiError(
      403,
      'FORBIDDEN_NOT_ROOM_MEMBER',
      'Bạn không phải là thành viên của văn phòng này.'
    );
  }

  memberRecord.lastSeenAt = new Date().toISOString();

  if (subPath === 'word-chain/vocabulary' && (method === 'GET' || method === 'POST')) {
    const {hydrateVocabulary}=await import('../../server/word-chain/vocabulary/core');await hydrateVocabulary();
    const [{withOfflineVocabulary},{vocabularyAction}]=await Promise.all([import('./vocabularyOffline'),import('../../server/word-chain/vocabulary/service')]);
    if(['sync','learn','schedule','discover'].includes(String(body.action)))throw createApiError(400,'SERVER_REQUIRED','Thu thập và cập nhật theo lịch cần máy chủ Office. Kho có sẵn, đề xuất và kiểm duyệt vẫn dùng được trên thiết bị.');
    return withOfflineVocabulary(room.id,v=>({...vocabularyAction(v,account.userId,true,method,urlObj.searchParams,body),offline:true})) as Promise<T>;
  }

  if (subPath === 'word-chain' && (method === 'GET' || method === 'POST')) {
    const { runWordChain } = await import('../../server/word-chain');
    const {withOfflineVocabulary}=await import('./vocabularyOffline');
    const run = () => withOfflineVocabulary(room.id,v=>{
      const key = 'office-word-chain-state:' + room.id;
      const groups = JSON.parse(localStorage.getItem(key) || '{}');
      try {
        return runWordChain(groups, {id: account.userId, name: memberRecord.nickname}, method, urlObj.searchParams, body,Date.now(),v) as unknown as T;
      } finally {
        localStorage.setItem(key, JSON.stringify(groups));
      }
    });
    return navigator.locks ? navigator.locks.request('word-chain:' + room.id, run) : run();
  }

  if (subPath === 'state' && method === 'GET') {
    const roomState = buildRoomStatePayload(db, room);
    const recentMessages = db.messages.filter((m) => m.roomId === room.id).slice(-60);
    const prefix = `${room.id}:${account.userId}:`;
    const myAttendance: AttendanceRecord[] = [];
    for (const [k, val] of Object.entries(db.attendance)) {
      if (k.startsWith(prefix)) {
        myAttendance.push(val);
      }
    }
    const visibleDiary = db.diaryEntries
      .filter((d) => d.roomId === room.id && !d.hiddenUserIds.includes(account.userId))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(sanitizeDiaryEntryForPublic);
    const myDiary = db.diaryEntries
      .filter((d) => d.roomId === room.id && d.authorId === account.userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(toMyDiaryEntry);

    saveStaticDb(db);
    return {
      ...roomState,
      messages: recentMessages,
      attendance: myAttendance,
      diaryFeed: visibleDiary,
      myDiary,
    } as unknown as T;
  }

  if (subPath === 'code' && method === 'PUT') {
    const newCode =
      typeof body.newRoomCode === 'string' ? body.newRoomCode.trim().toUpperCase() : '';
    const newName =
      typeof body.newRoomName === 'string' && body.newRoomName.trim()
        ? body.newRoomName.trim()
        : `Văn phòng ${newCode}`;

    if (!newCode || newCode.length < 2 || newCode.length > 20) {
      throw createApiError(400, 'INVALID_ROOM_CODE', 'Mã phòng phải từ 2 đến 20 ký tự.');
    }

    if (newCode !== room.code && db.rooms[newCode]) {
      throw createApiError(
        409,
        'ROOM_CODE_EXISTS',
        `Mã phòng "${newCode}" đã tồn tại. Hãy chọn mã khác.`
      );
    }

    const oldCode = room.code;
    delete db.rooms[oldCode];
    room.code = newCode;
    room.name = newName;
    db.rooms[newCode] = room;
    saveStaticDb(db);

    const roomState = buildRoomStatePayload(db, room);
    emitRealtimeEvent(db, room, { type: 'room_state', ...roomState });

    return {
      ...roomState,
      session: {
        userId: account.userId,
        sessionToken: account.sessionToken,
        roomCode: room.code,
        nickname: account.nickname,
        avatarGender: account.avatarGender,
        memberTag: account.memberTag,
      },
    } as unknown as T;
  }

  if (subPath === 'manager/transfer' && method === 'POST') {
    const targetUserId =
      typeof body.targetUserId === 'string' ? body.targetUserId.trim() : '';

    if (room.managerUserId !== account.userId) {
      throw createApiError(
        403,
        'FORBIDDEN_NOT_MANAGER',
        'Chỉ Trưởng phòng mới có quyền chuyển chức vụ Trưởng phòng cho người khác.'
      );
    }

    const targetMember = db.roomMembers.find(
      (m) => m.roomId === room.id && m.userId === targetUserId
    );
    if (!targetMember) {
      throw createApiError(
        404,
        'MEMBER_NOT_FOUND',
        'Thành viên được chọn không còn trong văn phòng này.'
      );
    }

    room.managerUserId = targetMember.userId;
    saveStaticDb(db);

    const roomState = buildRoomStatePayload(db, room);
    emitRealtimeEvent(db, room, { type: 'room_state', ...roomState });

    return {
      managerUserId: room.managerUserId,
      ...roomState,
    } as unknown as T;
  }

  if (subPath === 'members/kick' && method === 'POST') {
    const targetUserId =
      typeof body.targetUserId === 'string' ? body.targetUserId.trim() : '';

    if (room.managerUserId !== account.userId) {
      throw createApiError(
        403,
        'FORBIDDEN_NOT_MANAGER',
        'Chỉ Trưởng phòng mới có quyền xóa người chơi khác ra khỏi phòng.'
      );
    }

    if (!targetUserId || targetUserId === account.userId) {
      throw createApiError(
        400,
        'CANNOT_KICK_SELF',
        'Trưởng phòng không thể tự xóa chính mình khỏi phòng.'
      );
    }

    const targetMember = db.roomMembers.find(
      (m) => m.roomId === room.id && m.userId === targetUserId
    );
    if (!targetMember) {
      throw createApiError(
        404,
        'MEMBER_NOT_FOUND',
        'Người chơi này không còn trong phòng.'
      );
    }

    for (const s of db.seats) {
      if (s.roomId === room.id && s.occupiedByUserId === targetUserId) {
        s.occupiedByUserId = null;
        s.claimedAt = null;
      }
    }
    delete db.activeMeetingChairs[`${room.id}:${targetUserId}`];
    db.roomMembers = db.roomMembers.filter(
      (m) => !(m.roomId === room.id && m.userId === targetUserId)
    );
    saveStaticDb(db);

    const roomState = buildRoomStatePayload(db, room);
    emitRealtimeEvent(db, room, {
      type: 'member_kicked',
      kickedUserId: targetUserId,
      kickedNickname: targetMember.nickname,
      ...roomState,
    });

    return {
      kickedUserId: targetUserId,
      kickedNickname: targetMember.nickname,
      ...roomState,
    } as unknown as T;
  }

  if (subPath === 'zen' && method === 'POST') {
    const active = Boolean(body.active);
    if (!db.activeZenMembers) db.activeZenMembers = {};

    if (active) {
      const currentInZenCount = db.roomMembers.filter(
        (m) =>
          m.roomId === room.id &&
          m.userId !== account.userId &&
          db.activeZenMembers?.[`${room.id}:${m.userId}`]
      ).length;
      if (currentInZenCount >= 10) {
        throw createApiError(
          409,
          'ZEN_ROOM_FULL',
          'Phòng Tịnh Tâm đã đủ tối đa 10 người đang ngồi thiền. Vui lòng đợi một bạn ra ngoài!'
        );
      }
      db.activeZenMembers[`${room.id}:${account.userId}`] = true;
    } else {
      db.activeZenMembers[`${room.id}:${account.userId}`] = false;
    }

    saveStaticDb(db);
    const roomState = buildRoomStatePayload(db, room);
    emitRealtimeEvent(db, room, { type: 'room_state', ...roomState });
    return { ...roomState } as unknown as T;
  }

  if (subPath === 'leave' && method === 'POST') {
    for (const s of db.seats) {
      if (s.roomId === room.id && s.occupiedByUserId === account.userId) {
        s.occupiedByUserId = null;
        s.claimedAt = null;
      }
    }
    delete db.activeMeetingChairs[`${room.id}:${account.userId}`];
    if (db.activeZenMembers) {
      db.activeZenMembers[`${room.id}:${account.userId}`] = false;
    }
    db.roomMembers = db.roomMembers.filter(
      (m) => !(m.roomId === room.id && m.userId === account.userId)
    );
    saveStaticDb(db);

    const roomState = buildRoomStatePayload(db, room);
    emitRealtimeEvent(db, room, {
      type: 'member_left',
      leftUserId: account.userId,
      leftNickname: account.nickname,
      ...roomState,
    });

    return {
      leftUserId: account.userId,
      ...roomState,
    } as unknown as T;
  }

  if (subPath === 'seats/claim' && method === 'POST') {
    const seatId = typeof body.seatId === 'string' ? body.seatId.trim() : '';
    const targetSeat = db.seats.find((s) => s.roomId === room.id && s.seatId === seatId);
    if (!targetSeat) {
      throw createApiError(404, 'SEAT_NOT_FOUND', 'Ghế làm việc không tồn tại.');
    }

    if (
      targetSeat.occupiedByUserId !== null &&
      targetSeat.occupiedByUserId !== account.userId
    ) {
      const occupier = db.roomMembers.find(
        (m) => m.roomId === room.id && m.userId === targetSeat.occupiedByUserId
      );
      throw createApiError(
        409,
        'SEAT_TAKEN',
        `Ghế này đã được ${occupier ? occupier.nickname : 'đồng nghiệp khác'} chọn trước. Vui lòng chọn ghế trống khác hoặc đứng gần cửa!`
      );
    }

    for (const s of db.seats) {
      if (
        s.roomId === room.id &&
        s.occupiedByUserId === account.userId &&
        s.seatId !== seatId
      ) {
        s.occupiedByUserId = null;
        s.claimedAt = null;
      }
    }

    targetSeat.occupiedByUserId = account.userId;
    targetSeat.claimedAt = new Date().toISOString();
    delete db.activeMeetingChairs[`${room.id}:${account.userId}`];
    saveStaticDb(db);

    const roomState = buildRoomStatePayload(db, room);
    emitRealtimeEvent(db, room, { type: 'room_state', ...roomState });

    return {
      claimedSeatId: targetSeat.seatId,
      ...roomState,
    } as unknown as T;
  }

  if (subPath === 'seats/stand' && method === 'POST') {
    for (const s of db.seats) {
      if (s.roomId === room.id && s.occupiedByUserId === account.userId) {
        s.occupiedByUserId = null;
        s.claimedAt = null;
      }
    }
    delete db.activeMeetingChairs[`${room.id}:${account.userId}`];
    saveStaticDb(db);

    const roomState = buildRoomStatePayload(db, room);
    emitRealtimeEvent(db, room, { type: 'room_state', ...roomState });

    return {
      claimedSeatId: null,
      ...roomState,
    } as unknown as T;
  }

  if (subPath === 'meeting/sit' && method === 'POST') {
    const meetingChairId =
      typeof body.meetingChairId === 'string' && body.meetingChairId.trim()
        ? body.meetingChairId.trim()
        : null;
    const key = `${room.id}:${account.userId}`;

    if (!meetingChairId) {
      delete db.activeMeetingChairs[key];
      saveStaticDb(db);
      const roomState = buildRoomStatePayload(db, room);
      emitRealtimeEvent(db, room, { type: 'room_state', ...roomState });
      return { meetingChairId: null, ...roomState } as unknown as T;
    }

    const validChair = MEETING_CHAIRS.find((c) => c.id === meetingChairId);
    if (!validChair) {
      throw createApiError(404, 'MEETING_CHAIR_NOT_FOUND', 'Ghế bàn họp không tồn tại.');
    }

    for (const [k, chairId] of Object.entries(db.activeMeetingChairs)) {
      if (k.startsWith(`${room.id}:`) && k !== key && chairId === meetingChairId) {
        throw createApiError(
          409,
          'MEETING_CHAIR_TAKEN',
          'Ghế bàn họp này đang có đồng nghiệp ngồi. Hãy chọn ghế họp trống bên cạnh!'
        );
      }
    }

    db.activeMeetingChairs[key] = meetingChairId;
    saveStaticDb(db);
    const roomState = buildRoomStatePayload(db, room);
    emitRealtimeEvent(db, room, { type: 'room_state', ...roomState });
    return { meetingChairId, ...roomState } as unknown as T;
  }

  if (subPath === 'messages' && method === 'POST') {
    const content = typeof body.content === 'string' ? body.content.trim() : '';
    const clientMsgId =
      typeof body.clientMsgId === 'string' && body.clientMsgId.trim()
        ? body.clientMsgId.trim()
        : `cmsg_${randomHex(6)}`;

    if (!content) {
      throw createApiError(400, 'EMPTY_MESSAGE', 'Nội dung tin nhắn không được để trống.');
    }

    const existingMsg = db.messages.find(
      (m) =>
        m.roomId === room.id &&
        m.userId === account.userId &&
        m.clientMsgId === clientMsgId
    );
    if (existingMsg) {
      return { message: existingMsg, deduplicated: true } as unknown as T;
    }

    const newMsg: ChatMessage = {
      id: `msg_${randomHex(8)}`,
      roomId: room.id,
      userId: account.userId,
      nickname: memberRecord.nickname,
      memberTag: memberRecord.memberTag,
      clientMsgId,
      content,
      createdAt: new Date().toISOString(),
      status: 'sent',
    };

    db.messages.push(newMsg);
    if (db.messages.length > 500) {
      db.messages = db.messages.slice(-500);
    }
    saveStaticDb(db);

    emitRealtimeEvent(db, room, {
      type: 'chat_message',
      message: newMsg,
    });

    return { message: newMsg, deduplicated: false } as unknown as T;
  }

  if (subPath === 'messages' && method === 'DELETE') {
    const clearedAt = new Date().toISOString();
    if (!db.chatClearedAtByRoom) db.chatClearedAtByRoom = {};
    db.chatClearedAtByRoom[room.id] = clearedAt;
    db.messages = db.messages.filter((m) => m.roomId !== room.id);
    saveStaticDb(db);

    emitRealtimeEvent(db, room, {
      type: 'chat_cleared',
      clearedAt,
    });

    return { ok: true, clearedAt } as unknown as T;
  }

  if (subPath === 'attendance' && method === 'POST') {
    const date = typeof body.date === 'string' ? body.date.trim() : '';
    const status = body.status as AttendanceStatus;
    const seq = typeof body.seq === 'number' ? body.seq : 1;

    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw createApiError(400, 'INVALID_DATE', 'Định dạng ngày không hợp lệ (YYYY-MM-DD).');
    }
    const todayStr = getNowInHoChiMinh().dateStr;
    if (date > todayStr) {
      throw createApiError(
        400,
        'FUTURE_DATE_NOT_ALLOWED',
        'Không được chấm công cho ngày trong tương lai!'
      );
    }
    if (date < todayStr) {
      throw createApiError(
        400,
        'PAST_DATE_LOCKED',
        'Chỉ được chấm công đúng ngày đi làm hôm nay!'
      );
    }
    if (!['none', 'full', 'half', 'off'].includes(status)) {
      throw createApiError(400, 'INVALID_STATUS', 'Trạng thái chấm công không hợp lệ.');
    }

    const key = `${room.id}:${account.userId}:${date}`;
    const current = db.attendance[key];
    if (!current || seq >= current.seq) {
      db.attendance[key] = {
        date,
        status,
        seq,
        updatedAt: new Date().toISOString(),
      };
      saveStaticDb(db);
    }

    return { record: db.attendance[key] } as unknown as T;
  }

  // ==================== VỤ ÁN HÒM CÔNG ĐỨC ====================
  if (subPath.startsWith('donation-case')) {
    if (!db.roomDonationBoxes) db.roomDonationBoxes = {};
    if (!db.roomDonationCases) db.roomDonationCases = {};
    if (!db.roomEconomyLedgers) db.roomEconomyLedgers = {};
    if (!db.roomDonationBoxes[room.code]) {
      db.roomDonationBoxes[room.code] = loadRoomDonationBoxState(room.code);
    }
    if (!db.roomEconomyLedgers[room.code]) {
      db.roomEconomyLedgers[room.code] = { users: {}, abbotStealCount: 0 };
    }

    const ledger = db.roomEconomyLedgers[room.code];
    const getCaseLedger = (userId: string) => {
      if (ledger.users[userId]) return ledger.users[userId];
      const entry = ensureUserLedger(ledger, userId);
      entry.balanceVnd = loadUserWalletState(room.code, userId).balanceVnd;
      return entry;
    };
    const box = db.roomDonationBoxes[room.code];
    const roomMembersList = db.roomMembers
      .filter((m) => m.roomId === room.id)
      .map((m) => ({
        userId: m.userId,
        nickname: m.nickname,
        memberTag: m.memberTag,
        avatarGender: m.avatarGender,
        inZenRoom: Boolean(db.activeZenMembers?.[`${room.id}:${m.userId}`]),
      }));

    const postNpcChat = (content: string, dedupKey?: string) => {
      const msgId = dedupKey || `npc_${randomHex(6)}`;
      if (db.messages.some((m) => m.id === msgId)) return;
      const npcMsg: ChatMessage = {
        id: msgId,
        roomId: room.id,
        userId: 'npc_police',
        nickname: '🚓 Cảnh sát Văn phòng (NPC)',
        memberTag: '#NPC0',
        clientMsgId: msgId,
        content,
        createdAt: new Date().toISOString(),
        status: 'sent',
      };
      db.messages.push(npcMsg);
      if (db.messages.length > 500) {
        db.messages = db.messages.slice(-500);
      }
      emitRealtimeEvent(db, room, {
        type: 'chat_message',
        message: npcMsg,
      });
    };

    const runTick = (): boolean => {
      const curCase = db.roomDonationCases?.[room.code];
      if (!curCase) return false;
      const now = Date.now();
      const nextCase = nextDonationCase(curCase, now);
      db.roomDonationCases![room.code] = nextCase;
      const changed = advanceDonationCaseByTime(nextCase, now, {
        onPostNpcChat: (text) => postNpcChat(text),
        onAdjustDonationBox: (deltaVnd) => {
          box.totalVnd = Math.max(0, box.totalVnd + deltaVnd);
          box.updatedAt = Date.now();
          saveRoomDonationBoxState(room.code, box);
          emitRealtimeEvent(db, room, {
            type: 'donation_box_sync',
            donationBox: box,
          });
        },
        getUserLedger: getCaseLedger,
      });
      if (changed || nextCase !== curCase) {
        saveStaticDb(db);
        emitRealtimeEvent(db, room, {
          type: 'donation_case_sync',
          caseId: nextCase.id,
          status: nextCase.status,
          currentPhase: nextCase.currentPhase,
        });
      }
      return changed || nextCase !== curCase;
    };

    runTick();
    const myLedger = getCaseLedger(account.userId);
    const activeCase = db.roomDonationCases[room.code] || null;

    if (subPath === 'donation-case' && method === 'GET') {
      return {
        caseView: toPublicDonationCaseView(
          activeCase,
          account.userId,
          memberRecord.nickname,
          roomMembersList
        ),
        myLedger,
      } as unknown as T;
    }

    if (subPath === 'donation-case/tick' && method === 'POST') {
      return {
        caseView: toPublicDonationCaseView(
          activeCase,
          account.userId,
          memberRecord.nickname,
          roomMembersList
        ),
        myLedger,
      } as unknown as T;
    }

    if (subPath === 'donation-case/steal' && method === 'POST') {
      const isInZen = Boolean(db.activeZenMembers?.[`${room.id}:${account.userId}`]);
      if (!isInZen) {
        throw createApiError(
          403,
          'NOT_IN_ZEN_ROOM',
          'Bạn phải đang ở trong Phòng Tịnh Tâm mới có thể trộm hòm công đức!'
        );
      }
      if (box.totalVnd <= 0) {
        throw createApiError(400, 'EMPTY_DONATION_BOX', 'Hòm công đức đang trống!');
      }

      const stolenAmountVnd = calculateStealAmountVnd(box.totalVnd);
      box.totalVnd = Math.max(0, box.totalVnd - stolenAmountVnd);
      box.updatedAt = Date.now();
      saveRoomDonationBoxState(room.code, box);

      // Cộng xu vào ví kẻ trộm (khấu trừ nợ trước nếu có)
      const thiefEntry = myLedger;
      if (thiefEntry.pendingDebtVnd > 0) {
        const paid = Math.min(thiefEntry.pendingDebtVnd, stolenAmountVnd);
        thiefEntry.pendingDebtVnd -= paid;
        thiefEntry.balanceVnd += stolenAmountVnd - paid;
      } else {
        thiefEntry.balanceVnd += stolenAmountVnd;
      }

      // Tìm chủ trì của phòng và trừ công đức nhân đôi theo số lần bị trộm
      const abbotMember = roomMembersList.find((m) => isAbbotNickname(m.nickname));
      ledger.abbotStealCount = (ledger.abbotStealCount || 0) + 1;
      const abbotPenalty = calculateAbbotTheftMeritPenalty(ledger.abbotStealCount);
      if (abbotMember) {
        const abbotEntry = getCaseLedger(abbotMember.userId);
        abbotEntry.meritCount = Math.max(0, abbotEntry.meritCount - abbotPenalty);
      }

      const newCase: DonationCaseServerRecord = {
        id: `case_${randomHex(6)}`,
        roomId: room.id,
        roomCode: room.code,
        status: 'stolen_unreported',
        stolenAmountVnd,
        stolenAt: Date.now(),
        thiefSnapshot: {
          userId: account.userId,
          nickname: memberRecord.nickname,
          memberTag: memberRecord.memberTag,
          avatarGender: memberRecord.avatarGender,
        },
        abbotUserId: abbotMember?.userId || null,
        abbotMeritLostOnTheft: abbotPenalty,
        stealSequenceNumber: ledger.abbotStealCount,
        policeReportedAt: null,
        currentPhase: 0,
        publishedClues: [],
        votesByRound: {},
        scopeUserIds: [],
        settlementDone: false,
        settlementSummary: null,
        resolvedAt: null,
      };
      const currentCase = queueDonationCase(activeCase, newCase);
      db.roomDonationCases[room.code] = currentCase;
      saveStaticDb(db);

      postNpcChat(
        `🚨 [VỤ ÁN CÔNG ĐỨC] Hòm công đức vừa bị trộm! Đã mất ${stolenAmountVnd.toLocaleString('vi-VN')} xu Office.`,
        `npc_stolen_${newCase.id}`
      );
      emitRealtimeEvent(db, room, { type: 'donation_box_sync', donationBox: box });
      emitRealtimeEvent(db, room, { type: 'donation_case_sync', caseId: currentCase.id });

      return {
        caseView: toPublicDonationCaseView(
          currentCase,
          account.userId,
          memberRecord.nickname,
          roomMembersList
        ),
        myLedger: thiefEntry,
        stolenAmountVnd,
      } as unknown as T;
    }

    if (subPath === 'donation-case/report' && method === 'POST') {
      if (!isAbbotNickname(memberRecord.nickname)) {
        throw createApiError(
          403,
          'FORBIDDEN_ABBOT_ONLY',
          'Chỉ Chủ trì (Trụ trì Thanh Ngọc) mới có quyền báo cảnh sát!'
        );
      }
      if (!activeCase || activeCase.status !== 'stolen_unreported') {
        throw createApiError(
          409,
          'NO_UNREPORTED_CASE',
          'Không có vụ trộm mới nào đang chờ báo cảnh sát.'
        );
      }

      // Chốt phạm vi những người đang có mặt trong Office lúc chủ trì báo cảnh sát (gồm cả chủ trì)
      const nowMs = Date.now();
      const onlineIds = db.roomMembers
        .filter((m) => m.roomId === room.id && nowMs - Date.parse(m.lastSeenAt) < 120_000)
        .map((m) => m.userId);
      if (!onlineIds.includes(account.userId)) onlineIds.push(account.userId);
      if (activeCase.thiefSnapshot.userId && !onlineIds.includes(activeCase.thiefSnapshot.userId)) {
        onlineIds.push(activeCase.thiefSnapshot.userId);
      }

      activeCase.status = 'investigating';
      activeCase.policeReportedAt = nowMs;
      activeCase.currentPhase = 0;
      activeCase.scopeUserIds = Array.from(new Set(onlineIds));
      saveStaticDb(db);

      postNpcChat(
        `🚔 [VỤ ÁN CÔNG ĐỨC] Cảnh sát NPC đã tiếp nhận trình báo! Manh mối 1 sẽ được công bố sau 5 phút. Mọi người hãy thảo luận tại đây và mở Bảng vụ án để theo dõi.`,
        `npc_reported_${activeCase.id}`
      );
      emitRealtimeEvent(db, room, { type: 'donation_case_sync', caseId: activeCase.id });

      return {
        caseView: toPublicDonationCaseView(
          activeCase,
          account.userId,
          memberRecord.nickname,
          roomMembersList
        ),
        myLedger,
      } as unknown as T;
    }

    if (subPath === 'donation-case/vote' && method === 'POST') {
      if (!activeCase || !isDonationCaseOpen(activeCase) || (body.caseId && body.caseId !== activeCase.id)) {
        throw createApiError(409, 'CASE_NOT_OPEN', 'Vụ án này đã kết thúc hoặc đã chuyển sang vụ khác.');
      }
      const now = Date.now();
      if (typeof body.roundEndsAt === 'number' &&
        (activeCase.quickVote?.endsAt !== body.roundEndsAt || now >= body.roundEndsAt)) {
        throw createApiError(409, 'VOTE_ALREADY_CLOSED', 'Lượt bình chọn này đã hết giờ. Hãy xem kết quả rồi mở lượt mới.');
      }
      const suspectInput = typeof body.suspectName === 'string' ? body.suspectName : '';
      const resolved = resolveSuspectByInput(roomMembersList, suspectInput);
      if (!resolved.ok) {
        throw createApiError(
          resolved.code === 'AMBIGUOUS' ? 409 : 404,
          resolved.code,
          resolved.message
        );
      }

      if (submitDonationCaseVote(activeCase, account.userId, resolved.member.userId, now)) {
        postNpcChat('🗳️ [VỤ ÁN CÔNG ĐỨC] Vừa mở lượt bình chọn 5 giây. Mở Bảng vụ án để bỏ phiếu.');
      }
      saveStaticDb(db);

      emitRealtimeEvent(db, room, {
        type: 'donation_case_sync',
        caseId: activeCase.id,
      });

      return {
        caseView: toPublicDonationCaseView(
          activeCase,
          account.userId,
          memberRecord.nickname,
          roomMembersList
        ),
        myLedger,
      } as unknown as T;
    }
  }

  if (subPath === 'diary' && method === 'GET') {
    const visibleEntries = db.diaryEntries
      .filter((d) => d.roomId === room.id && !d.hiddenUserIds.includes(account.userId))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(sanitizeDiaryEntryForPublic);

    return { entries: visibleEntries } as unknown as T;
  }

  if (subPath === 'diary/mine' && method === 'GET') {
    const myEntries = db.diaryEntries
      .filter((d) => d.roomId === room.id && d.authorId === account.userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(toMyDiaryEntry);

    return { entries: myEntries } as unknown as T;
  }

  if (subPath === 'diary' && method === 'POST') {
    const content = typeof body.content === 'string' ? body.content.trim() : '';
    const mood = ['joy', 'sadness', 'pressure', 'unsaid'].includes(String(body.mood))
      ? (body.mood as 'joy' | 'sadness' | 'pressure' | 'unsaid')
      : 'joy';
    const rawHiddenIds = Array.isArray(body.hiddenUserIds) ? body.hiddenUserIds : [];
    const hiddenUserIds = Array.from(
      new Set(
        rawHiddenIds
          .map((id) => String(id).trim())
          .filter((id) => id && id !== account.userId)
      )
    );

    if (!content) {
      throw createApiError(400, 'EMPTY_DIARY', 'Hãy viết đôi dòng tâm sự trước khi đăng nhé.');
    }

    const nowIso = new Date().toISOString();
    const newEntry: StoredDiaryEntry = {
      id: `diary_${randomHex(8)}`,
      roomId: room.id,
      authorId: account.userId,
      mood,
      content,
      hiddenUserIds,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    db.diaryEntries.push(newEntry);
    saveStaticDb(db);

    emitRealtimeEvent(
      db,
      room,
      {
        type: 'diary_sync',
        timestamp: nowIso,
      },
      hiddenUserIds
    );

    return {
      myEntry: toMyDiaryEntry(newEntry),
      publicEntry: sanitizeDiaryEntryForPublic(newEntry),
    } as unknown as T;
  }

  const diaryIdMatch = subPath.match(/^diary\/([^/]+)$/);
  if (diaryIdMatch) {
    const entryId = decodeURIComponent(diaryIdMatch[1]);
    const entry = db.diaryEntries.find((d) => d.roomId === room.id && d.id === entryId);

    if (method === 'GET') {
      if (!entry || entry.hiddenUserIds.includes(account.userId)) {
        throw createApiError(
          404,
          'DIARY_NOT_FOUND_OR_HIDDEN',
          'Bài nhật ký không tồn tại hoặc không khả dụng với bạn.'
        );
      }
      return { entry: sanitizeDiaryEntryForPublic(entry) } as unknown as T;
    }

    if (method === 'PUT') {
      if (!entry) {
        throw createApiError(404, 'DIARY_NOT_FOUND', 'Không tìm thấy bài nhật ký.');
      }
      if (entry.authorId !== account.userId) {
        throw createApiError(
          403,
          'FORBIDDEN_NOT_AUTHOR',
          'Chỉ người viết mới được chỉnh sửa bài nhật ký của mình.'
        );
      }

      if (typeof body.content === 'string') {
        const trimmed = body.content.trim();
        if (!trimmed) {
          throw createApiError(400, 'EMPTY_DIARY', 'Nội dung bài viết không được để trống.');
        }
        entry.content = trimmed;
      }
      if (['joy', 'sadness', 'pressure', 'unsaid'].includes(String(body.mood))) {
        entry.mood = body.mood as 'joy' | 'sadness' | 'pressure' | 'unsaid';
      }
      if (Array.isArray(body.hiddenUserIds)) {
        entry.hiddenUserIds = Array.from(
          new Set(
            body.hiddenUserIds
              .map((id) => String(id).trim())
              .filter((id) => id && id !== account.userId)
          )
        );
      }
      entry.updatedAt = new Date().toISOString();
      saveStaticDb(db);

      emitRealtimeEvent(db, room, {
        type: 'diary_sync',
        timestamp: entry.updatedAt,
      });

      return {
        myEntry: toMyDiaryEntry(entry),
        publicEntry: sanitizeDiaryEntryForPublic(entry),
      } as unknown as T;
    }
  }

  throw createApiError(404, 'NOT_FOUND', 'Không tìm thấy đường dẫn yêu cầu.');
}
