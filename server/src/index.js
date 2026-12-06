import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { WsServer } from './net/WsServer.js';
import {
  ClientType,
  MsgType,
  PROTOCOL_VERSION,
  PlayerEventType,
  decodeHello,
  decodePing,
  encodePlayerEvent,
  encodePong,
  encodeWelcome,
  peekMsgType,
} from '../../shared/protocol/Codec.js';

const CLIENT_TYPE_LABEL = {
  [ClientType.WEB]: 'Web',
  [ClientType.PIE]: 'PIE',
  [ClientType.TEST]: 'Test',
};

/**
 * 创建 OWGE 权威战斗服务器实例（Milestone 1：连接握手、心跳 RTT、在线状态广播）。
 * @param {{ host?: string, port?: number, tickRate?: number, quiet?: boolean }} [options]
 */
export function createBattleServer(options = {}) {
  const host = options.host ?? process.env.HOST ?? '0.0.0.0';
  const port = options.port ?? Number(process.env.PORT || 9001);
  const tickRate = options.tickRate ?? 30;
  const quiet = options.quiet ?? false;

  const startMs = performance.now();
  let nextPlayerId = 1;
  /** @type {Map<import('./net/WsServer.js').WsConnection, { playerId: number, clientType: number }>} */
  const sessions = new Map();

  const getServerTimeMs = () => performance.now() - startMs;
  const getServerTick = () => Math.floor((getServerTimeMs() * tickRate) / 1000);

  const log = (...args) => {
    if (!quiet) console.log('[BattleServer]', ...args);
  };

  const broadcast = (buf, excludeConn = null) => {
    for (const conn of sessions.keys()) {
      if (conn !== excludeConn) {
        conn.sendBinary(buf);
      }
    }
  };

  const wsServer = new WsServer({
    host,
    port,
    getHealth: () => ({
      status: 'ok',
      protocolVersion: PROTOCOL_VERSION,
      tickRate,
      serverTick: getServerTick(),
      onlinePlayers: sessions.size,
    }),
  });

  wsServer.on('connection', (conn) => {
    conn.on('message', (payload, isBinary) => {
      if (!isBinary) return;
      const type = peekMsgType(payload);

      if (type === MsgType.HELLO) {
        if (sessions.has(conn)) return;
        let hello;
        try {
          hello = decodeHello(payload);
        } catch {
          conn.close(1002, 'Invalid HELLO');
          return;
        }
        if (hello.protocolVersion !== PROTOCOL_VERSION) {
          conn.close(1002, `Protocol version mismatch: ${hello.protocolVersion}`);
          return;
        }

        const playerId = nextPlayerId++;
        sessions.set(conn, { playerId, clientType: hello.clientType });

        conn.sendBinary(
          encodeWelcome({
            playerId,
            onlineCount: sessions.size,
            tickRate,
            serverTick: getServerTick(),
            serverTimeMs: getServerTimeMs(),
          })
        );

        broadcast(
          encodePlayerEvent({
            eventType: PlayerEventType.JOIN,
            playerId,
            onlineCount: sessions.size,
          }),
          conn
        );

        const label = CLIENT_TYPE_LABEL[hello.clientType] || `Type(${hello.clientType})`;
        log(`Player #${playerId} (${label}) joined. Online: ${sessions.size}`);
        return;
      }

      if (type === MsgType.PING) {
        if (!sessions.has(conn)) return;
        let ping;
        try {
          ping = decodePing(payload);
        } catch {
          return;
        }
        conn.sendBinary(
          encodePong({
            seq: ping.seq,
            clientTimeMs: ping.clientTimeMs,
            serverTimeMs: getServerTimeMs(),
            serverTick: getServerTick(),
          })
        );
      }
    });

    conn.on('close', () => {
      const session = sessions.get(conn);
      if (!session) return;
      sessions.delete(conn);
      broadcast(
        encodePlayerEvent({
          eventType: PlayerEventType.LEAVE,
          playerId: session.playerId,
          onlineCount: sessions.size,
        })
      );
      log(`Player #${session.playerId} left. Online: ${sessions.size}`);
    });
  });

  return {
    wsServer,
    sessions,
    getServerTimeMs,
    getServerTick,
    async start() {
      const addr = await wsServer.listen();
      log(`Listening on ws://${addr.host}:${addr.port} (tickRate=${tickRate}Hz)`);
      return addr;
    },
    async stop() {
      await wsServer.close();
      sessions.clear();
      log('Stopped.');
    },
  };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const server = createBattleServer();
  server.start().catch((err) => {
    console.error('[BattleServer] Failed to start:', err);
    process.exit(1);
  });

  const shutdown = async () => {
    await server.stop();
    process.exit(0);
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}
