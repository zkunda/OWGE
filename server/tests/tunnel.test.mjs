import test from 'node:test';
import assert from 'node:assert/strict';
import { createBattleServer } from '../src/index.js';
import { NetClient } from '../../LastDance/src/net/NetClient.js';
import {
  ClientType,
  MsgType,
  PROTOCOL_VERSION,
  PlayerEventType,
  decodeHello,
  decodePing,
  decodePlayerEvent,
  decodePong,
  decodeWelcome,
  encodeHello,
  encodePing,
  encodePlayerEvent,
  encodePong,
  encodeWelcome,
  peekMsgType,
} from '../../shared/protocol/Codec.js';

function waitUntil(predicate, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const timer = setInterval(() => {
      if (predicate()) {
        clearInterval(timer);
        resolve();
      } else if (Date.now() - start > timeoutMs) {
        clearInterval(timer);
        reject(new Error('waitUntil timed out'));
      }
    }, 10);
  });
}

test('Codec binary round-trip for HELLO / WELCOME / PING / PONG / PLAYER_EVENT', () => {
  const helloBuf = encodeHello(ClientType.PIE);
  assert.equal(peekMsgType(helloBuf), MsgType.HELLO);
  assert.deepEqual(decodeHello(helloBuf), {
    protocolVersion: PROTOCOL_VERSION,
    clientType: ClientType.PIE,
  });

  const welcomeBuf = encodeWelcome({
    playerId: 42,
    onlineCount: 3,
    tickRate: 30,
    serverTick: 123456,
    serverTimeMs: 9876.5,
  });
  assert.equal(peekMsgType(welcomeBuf), MsgType.WELCOME);
  assert.deepEqual(decodeWelcome(welcomeBuf), {
    protocolVersion: PROTOCOL_VERSION,
    playerId: 42,
    onlineCount: 3,
    tickRate: 30,
    serverTick: 123456,
    serverTimeMs: 9876.5,
  });

  const pingBuf = encodePing(7, 1234.25);
  assert.equal(peekMsgType(pingBuf), MsgType.PING);
  assert.deepEqual(decodePing(pingBuf), { seq: 7, clientTimeMs: 1234.25 });

  const pongBuf = encodePong({ seq: 7, clientTimeMs: 1234.25, serverTimeMs: 5678.75, serverTick: 99 });
  assert.equal(peekMsgType(pongBuf), MsgType.PONG);
  assert.deepEqual(decodePong(pongBuf), {
    seq: 7,
    clientTimeMs: 1234.25,
    serverTimeMs: 5678.75,
    serverTick: 99,
  });

  const evBuf = encodePlayerEvent({
    eventType: PlayerEventType.JOIN,
    playerId: 2,
    onlineCount: 2,
  });
  assert.equal(peekMsgType(evBuf), MsgType.PLAYER_EVENT);
  assert.deepEqual(decodePlayerEvent(evBuf), {
    eventType: PlayerEventType.JOIN,
    playerId: 2,
    onlineCount: 2,
  });
});

test('Milestone 1: PIE + Web NetClient connect, handshake, ping RTT, and clean disconnect', async () => {
  const server = createBattleServer({ host: '127.0.0.1', port: 0, quiet: true });
  const { port } = await server.start();
  const url = `ws://127.0.0.1:${port}`;

  const eventsForA = [];
  const clientA = new NetClient({
    url,
    clientType: ClientType.PIE,
    pingIntervalMs: 50,
    autoReconnect: false,
    onPlayerEvent: (ev) => eventsForA.push(ev),
  });
  const clientB = new NetClient({
    url,
    clientType: ClientType.WEB,
    pingIntervalMs: 50,
    autoReconnect: false,
  });

  try {
    clientA.connect();
    await waitUntil(() => clientA.state === 'connected');
    assert.equal(clientA.playerId, 1);
    assert.equal(clientA.onlineCount, 1);

    clientB.connect();
    await waitUntil(() => clientB.state === 'connected' && clientA.onlineCount === 2);
    assert.equal(clientB.playerId, 2);
    assert.equal(clientB.onlineCount, 2);
    assert.equal(eventsForA.length, 1);
    assert.equal(eventsForA[0].eventType, PlayerEventType.JOIN);
    assert.equal(eventsForA[0].playerId, 2);

    // Wait for at least one PING/PONG RTT sample on both clients
    await waitUntil(() => clientA.rttMs > 0 && clientB.rttMs > 0);
    assert.match(clientA.getStatusText(), /Connected \| Player #1 \| Online: 2 \| RTT:/);

    // Disconnect clientB and verify server broadcasts LEAVE & cleans up session
    clientB.dispose();
    await waitUntil(() => clientA.onlineCount === 1 && server.sessions.size === 1);
    assert.equal(eventsForA.length, 2);
    assert.equal(eventsForA[1].eventType, PlayerEventType.LEAVE);
    assert.equal(eventsForA[1].playerId, 2);

    clientA.dispose();
    await waitUntil(() => server.sessions.size === 0);
  } finally {
    clientA.dispose();
    clientB.dispose();
    await server.stop();
  }
});
