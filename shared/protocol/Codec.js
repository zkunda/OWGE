/**
 * 前后端同构二进制协议编解码器（纯 JS 原生 ESM，无平台依赖）。
 * 所有多字节整数与浮点数统一采用 Little-Endian（小端序）。
 */

export const PROTOCOL_VERSION = 1;

export const MsgType = Object.freeze({
  HELLO: 1,
  WELCOME: 2,
  PING: 3,
  PONG: 4,
  PLAYER_EVENT: 5,
});

export const ClientType = Object.freeze({
  WEB: 1,
  PIE: 2,
  TEST: 3,
});

export const PlayerEventType = Object.freeze({
  JOIN: 1,
  LEAVE: 2,
});

/**
 * 将 ArrayBuffer / ArrayBufferView（含 Node Buffer）统一转为 DataView。
 * @param {ArrayBuffer | ArrayBufferView} data
 * @returns {DataView}
 */
export function toDataView(data) {
  if (data instanceof DataView) return data;
  if (data instanceof ArrayBuffer) return new DataView(data);
  if (ArrayBuffer.isView(data)) {
    return new DataView(data.buffer, data.byteOffset, data.byteLength);
  }
  throw new TypeError('[Codec] Expected ArrayBuffer or ArrayBufferView');
}

/**
 * 读取二进制消息头中的 msgType（首字节 Uint8）。
 * @param {ArrayBuffer | ArrayBufferView} data
 * @returns {number}
 */
export function peekMsgType(data) {
  const view = toDataView(data);
  if (view.byteLength < 1) return 0;
  return view.getUint8(0);
}

/**
 * Client -> Server: HELLO (4 bytes)
 * [0] u8  msgType = HELLO
 * [1] u8  protocolVersion
 * [2] u8  clientType
 * [3] u8  reserved
 * @param {number} [clientType=ClientType.WEB]
 * @returns {ArrayBuffer}
 */
export function encodeHello(clientType = ClientType.WEB) {
  const buf = new ArrayBuffer(4);
  const view = new DataView(buf);
  view.setUint8(0, MsgType.HELLO);
  view.setUint8(1, PROTOCOL_VERSION);
  view.setUint8(2, clientType & 0xff);
  view.setUint8(3, 0);
  return buf;
}

/**
 * @param {ArrayBuffer | ArrayBufferView} data
 * @returns {{ protocolVersion: number, clientType: number }}
 */
export function decodeHello(data) {
  const view = toDataView(data);
  if (view.byteLength < 4 || view.getUint8(0) !== MsgType.HELLO) {
    throw new Error('[Codec] Invalid HELLO packet');
  }
  return {
    protocolVersion: view.getUint8(1),
    clientType: view.getUint8(2),
  };
}

/**
 * Server -> Client: WELCOME (20 bytes)
 * [0]     u8   msgType = WELCOME
 * [1]     u8   protocolVersion
 * [2..3]  u16  playerId
 * [4..5]  u16  onlineCount
 * [6..7]  u16  tickRate (Hz)
 * [8..11] u32  serverTick
 * [12..19] f64 serverTimeMs
 * @param {{ playerId: number, onlineCount: number, tickRate?: number, serverTick: number, serverTimeMs: number }} payload
 * @returns {ArrayBuffer}
 */
export function encodeWelcome({ playerId, onlineCount, tickRate = 30, serverTick, serverTimeMs }) {
  const buf = new ArrayBuffer(20);
  const view = new DataView(buf);
  view.setUint8(0, MsgType.WELCOME);
  view.setUint8(1, PROTOCOL_VERSION);
  view.setUint16(2, playerId & 0xffff, true);
  view.setUint16(4, onlineCount & 0xffff, true);
  view.setUint16(6, tickRate & 0xffff, true);
  view.setUint32(8, serverTick >>> 0, true);
  view.setFloat64(12, serverTimeMs, true);
  return buf;
}

/**
 * @param {ArrayBuffer | ArrayBufferView} data
 * @returns {{ protocolVersion: number, playerId: number, onlineCount: number, tickRate: number, serverTick: number, serverTimeMs: number }}
 */
export function decodeWelcome(data) {
  const view = toDataView(data);
  if (view.byteLength < 20 || view.getUint8(0) !== MsgType.WELCOME) {
    throw new Error('[Codec] Invalid WELCOME packet');
  }
  return {
    protocolVersion: view.getUint8(1),
    playerId: view.getUint16(2, true),
    onlineCount: view.getUint16(4, true),
    tickRate: view.getUint16(6, true),
    serverTick: view.getUint32(8, true),
    serverTimeMs: view.getFloat64(12, true),
  };
}

/**
 * Client -> Server: PING (12 bytes)
 * [0]     u8  msgType = PING
 * [1]     u8  reserved
 * [2..3]  u16 seq
 * [4..11] f64 clientTimeMs
 * @param {number} seq
 * @param {number} clientTimeMs
 * @returns {ArrayBuffer}
 */
export function encodePing(seq, clientTimeMs) {
  const buf = new ArrayBuffer(12);
  const view = new DataView(buf);
  view.setUint8(0, MsgType.PING);
  view.setUint8(1, 0);
  view.setUint16(2, seq & 0xffff, true);
  view.setFloat64(4, clientTimeMs, true);
  return buf;
}

/**
 * @param {ArrayBuffer | ArrayBufferView} data
 * @returns {{ seq: number, clientTimeMs: number }}
 */
export function decodePing(data) {
  const view = toDataView(data);
  if (view.byteLength < 12 || view.getUint8(0) !== MsgType.PING) {
    throw new Error('[Codec] Invalid PING packet');
  }
  return {
    seq: view.getUint16(2, true),
    clientTimeMs: view.getFloat64(4, true),
  };
}

/**
 * Server -> Client: PONG (24 bytes)
 * [0]      u8  msgType = PONG
 * [1]      u8  reserved
 * [2..3]   u16 seq
 * [4..11]  f64 clientTimeMs
 * [12..19] f64 serverTimeMs
 * [20..23] u32 serverTick
 * @param {{ seq: number, clientTimeMs: number, serverTimeMs: number, serverTick: number }} payload
 * @returns {ArrayBuffer}
 */
export function encodePong({ seq, clientTimeMs, serverTimeMs, serverTick }) {
  const buf = new ArrayBuffer(24);
  const view = new DataView(buf);
  view.setUint8(0, MsgType.PONG);
  view.setUint8(1, 0);
  view.setUint16(2, seq & 0xffff, true);
  view.setFloat64(4, clientTimeMs, true);
  view.setFloat64(12, serverTimeMs, true);
  view.setUint32(20, serverTick >>> 0, true);
  return buf;
}

/**
 * @param {ArrayBuffer | ArrayBufferView} data
 * @returns {{ seq: number, clientTimeMs: number, serverTimeMs: number, serverTick: number }}
 */
export function decodePong(data) {
  const view = toDataView(data);
  if (view.byteLength < 24 || view.getUint8(0) !== MsgType.PONG) {
    throw new Error('[Codec] Invalid PONG packet');
  }
  return {
    seq: view.getUint16(2, true),
    clientTimeMs: view.getFloat64(4, true),
    serverTimeMs: view.getFloat64(12, true),
    serverTick: view.getUint32(20, true),
  };
}

/**
 * Server -> Client: PLAYER_EVENT (6 bytes)
 * [0]    u8  msgType = PLAYER_EVENT
 * [1]    u8  eventType (JOIN=1, LEAVE=2)
 * [2..3] u16 playerId
 * [4..5] u16 onlineCount
 * @param {{ eventType: number, playerId: number, onlineCount: number }} payload
 * @returns {ArrayBuffer}
 */
export function encodePlayerEvent({ eventType, playerId, onlineCount }) {
  const buf = new ArrayBuffer(6);
  const view = new DataView(buf);
  view.setUint8(0, MsgType.PLAYER_EVENT);
  view.setUint8(1, eventType & 0xff);
  view.setUint16(2, playerId & 0xffff, true);
  view.setUint16(4, onlineCount & 0xffff, true);
  return buf;
}

/**
 * @param {ArrayBuffer | ArrayBufferView} data
 * @returns {{ eventType: number, playerId: number, onlineCount: number }}
 */
export function decodePlayerEvent(data) {
  const view = toDataView(data);
  if (view.byteLength < 6 || view.getUint8(0) !== MsgType.PLAYER_EVENT) {
    throw new Error('[Codec] Invalid PLAYER_EVENT packet');
  }
  return {
    eventType: view.getUint8(1),
    playerId: view.getUint16(2, true),
    onlineCount: view.getUint16(4, true),
  };
}
