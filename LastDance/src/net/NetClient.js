import {
  ClientType,
  MsgType,
  decodePlayerEvent,
  decodePong,
  decodeWelcome,
  encodeHello,
  encodePing,
  peekMsgType,
} from '../../../shared/protocol/Codec.js';

/**
 * 解析默认 Battle Server WebSocket 地址：
 * 1. URL 参数 `?server=ws://...` 优先；
 * 2. HTTPS 页面默认走同源 `/ws` 反向代理（`wss://<host>:<port>/ws`），避免局域网自签名证书跨端口被拒；
 * 3. HTTP 页面跟随当前 hostname（端口 9001），Electron file:// 环境回退到 localhost:9001。
 * @param {string} [overrideUrl]
 * @returns {string}
 */
export function resolveBattleServerUrl(overrideUrl) {
  if (overrideUrl) return overrideUrl;
  if (typeof globalThis.location !== 'undefined') {
    try {
      const params = new URLSearchParams(globalThis.location.search || '');
      const paramUrl = params.get('server');
      if (paramUrl) return paramUrl;
      if (globalThis.location.protocol === 'https:' && globalThis.location.host) {
        return `wss://${globalThis.location.host}/ws`;
      }
      const host = globalThis.location.hostname || 'localhost';
      return `ws://${host}:9001`;
    } catch {
      // fall through
    }
  }
  return 'ws://localhost:9001';
}

/**
 * 轻量级客户端网络隧道（Milestone 1：连接、握手、心跳 RTT、在线状态、优雅断开）。
 */
export class NetClient {
  /**
   * @param {{
   *   url?: string,
   *   clientType?: number,
   *   pingIntervalMs?: number,
   *   reconnectDelayMs?: number,
   *   autoReconnect?: boolean,
   *   onStatusChange?: (client: NetClient) => void,
   *   onWelcome?: (welcome: { protocolVersion: number, playerId: number, onlineCount: number, tickRate: number, serverTick: number, serverTimeMs: number }) => void,
   *   onPlayerEvent?: (ev: { eventType: number, playerId: number, onlineCount: number }) => void,
   *   onMessage?: (msgType: number, data: ArrayBuffer) => void,
   * }} [options]
   */
  constructor(options = {}) {
    this.url = resolveBattleServerUrl(options.url);
    this.clientType = options.clientType ?? ClientType.WEB;
    this.pingIntervalMs = options.pingIntervalMs ?? 1000;
    this.reconnectDelayMs = options.reconnectDelayMs ?? 3000;
    this.autoReconnect = options.autoReconnect ?? true;

    this.onStatusChange = options.onStatusChange ?? null;
    this.onWelcome = options.onWelcome ?? null;
    this.onPlayerEvent = options.onPlayerEvent ?? null;
    this.onMessage = options.onMessage ?? null;

    /** @type {'disconnected' | 'connecting' | 'connected'} */
    this.state = 'disconnected';
    this.playerId = 0;
    this.onlineCount = 0;
    this.tickRate = 30;
    this.serverTick = 0;
    this.rttMs = 0;
    this.serverTimeOffsetMs = 0;

    /** @type {WebSocket | null} */
    this._ws = null;
    this._pingSeq = 1;
    /** @type {ReturnType<typeof setInterval> | null} */
    this._pingTimer = null;
    /** @type {ReturnType<typeof setTimeout> | null} */
    this._reconnectTimer = null;
    this._disposed = false;
  }

  connect() {
    if (this._disposed) return;
    if (this._ws && (this._ws.readyState === WebSocket.CONNECTING || this._ws.readyState === WebSocket.OPEN)) {
      return;
    }
    this._clearTimers();
    this.state = 'connecting';
    this.onStatusChange?.(this);

    let ws;
    try {
      ws = new WebSocket(this.url);
    } catch {
      this.state = 'disconnected';
      this.onStatusChange?.(this);
      this._scheduleReconnect();
      return;
    }

    ws.binaryType = 'arraybuffer';
    this._ws = ws;

    ws.addEventListener('open', () => {
      if (this._ws !== ws || this._disposed) return;
      ws.send(encodeHello(this.clientType));
    });

    ws.addEventListener('message', (event) => {
      if (this._ws !== ws || this._disposed) return;
      if (event.data instanceof ArrayBuffer) {
        this._handleBinary(event.data);
      } else if (typeof Blob !== 'undefined' && event.data instanceof Blob) {
        event.data.arrayBuffer().then((buf) => {
          if (this._ws === ws && !this._disposed) this._handleBinary(buf);
        });
      }
    });

    ws.addEventListener('close', () => {
      if (this._ws !== ws) return;
      this._ws = null;
      this._clearTimers();
      this.state = 'disconnected';
      this.playerId = 0;
      this.onlineCount = 0;
      this.onStatusChange?.(this);
      this._scheduleReconnect();
    });

    ws.addEventListener('error', () => {
      // close 事件会紧接着触发状态清理与重连调度
    });
  }

  /**
   * @param {BufferSource} data
   * @returns {boolean}
   */
  sendBinary(data) {
    if (!this._ws || this._ws.readyState !== WebSocket.OPEN) return false;
    this._ws.send(data);
    return true;
  }

  /**
   * 估算当前权威服务器时间（ms）。
   * @returns {number}
   */
  getEstimatedServerTimeMs() {
    return performance.now() + this.serverTimeOffsetMs;
  }

  /**
   * 供 HUD / Editor 状态栏直接展示的单行状态摘要。
   * @returns {string}
   */
  getStatusText() {
    if (this.state === 'connected') {
      const rtt = this.rttMs > 0 ? `${this.rttMs.toFixed(1)}ms` : '--';
      return `Connected | Player #${this.playerId} | Online: ${this.onlineCount} | RTT: ${rtt}`;
    }
    if (this.state === 'connecting') {
      return `Connecting (${this.url})...`;
    }
    return `Offline (${this.url})`;
  }

  dispose() {
    this._disposed = true;
    this._clearTimers();
    if (this._ws) {
      const ws = this._ws;
      this._ws = null;
      try {
        ws.close(1000, 'Client disposed');
      } catch {
        // ignore
      }
    }
    this.state = 'disconnected';
    this.playerId = 0;
    this.onlineCount = 0;
  }

  _clearTimers() {
    if (this._pingTimer !== null) {
      clearInterval(this._pingTimer);
      this._pingTimer = null;
    }
    if (this._reconnectTimer !== null) {
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
    }
  }

  _scheduleReconnect() {
    if (this._disposed || !this.autoReconnect || this._reconnectTimer !== null) return;
    this._reconnectTimer = setTimeout(() => {
      this._reconnectTimer = null;
      this.connect();
    }, this.reconnectDelayMs);
  }

  _startPingLoop() {
    if (this._pingTimer !== null) clearInterval(this._pingTimer);
    this._sendPing();
    this._pingTimer = setInterval(() => this._sendPing(), this.pingIntervalMs);
  }

  _sendPing() {
    if (this.state !== 'connected') return;
    const seq = this._pingSeq++ & 0xffff;
    this.sendBinary(encodePing(seq, performance.now()));
  }

  /**
   * @param {ArrayBuffer} buf
   */
  _handleBinary(buf) {
    const type = peekMsgType(buf);
    if (type === MsgType.WELCOME) {
      const welcome = decodeWelcome(buf);
      this.state = 'connected';
      this.playerId = welcome.playerId;
      this.onlineCount = welcome.onlineCount;
      this.tickRate = welcome.tickRate;
      this.serverTick = welcome.serverTick;
      this.serverTimeOffsetMs = welcome.serverTimeMs - performance.now();
      this._startPingLoop();
      this.onWelcome?.(welcome);
      this.onStatusChange?.(this);
      return;
    }

    if (type === MsgType.PONG) {
      const pong = decodePong(buf);
      const now = performance.now();
      const sampleRtt = Math.max(0, now - pong.clientTimeMs);
      this.rttMs = this.rttMs === 0 ? sampleRtt : this.rttMs * 0.7 + sampleRtt * 0.3;
      this.serverTick = pong.serverTick;
      const estimatedOffset = pong.serverTimeMs + sampleRtt * 0.5 - now;
      this.serverTimeOffsetMs =
        this.serverTimeOffsetMs === 0
          ? estimatedOffset
          : this.serverTimeOffsetMs * 0.8 + estimatedOffset * 0.2;
      this.onStatusChange?.(this);
      return;
    }

    if (type === MsgType.PLAYER_EVENT) {
      const ev = decodePlayerEvent(buf);
      this.onlineCount = ev.onlineCount;
      this.onPlayerEvent?.(ev);
      this.onStatusChange?.(this);
      return;
    }

    this.onMessage?.(type, buf);
  }
}
