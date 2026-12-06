import http from 'node:http';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';

const WS_MAGIC_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const OPCODE_CONT = 0x0;
const OPCODE_TEXT = 0x1;
const OPCODE_BINARY = 0x2;
const OPCODE_CLOSE = 0x8;
const OPCODE_PING = 0x9;
const OPCODE_PONG = 0xa;

const MAX_PAYLOAD_BYTES = 1024 * 1024; // 1 MB 单帧上限防异常包

/**
 * 将 ArrayBuffer / TypedArray / Buffer 转为 Node Buffer（零拷贝视图）。
 * @param {ArrayBuffer | ArrayBufferView} data
 * @returns {Buffer}
 */
function toNodeBuffer(data) {
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  if (ArrayBuffer.isView(data)) {
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  }
  throw new TypeError('[WsServer] Expected Buffer, ArrayBuffer, or ArrayBufferView');
}

/**
 * 编码服务端 -> 客户端的未掩码 RFC 6455 帧。
 * @param {number} opcode
 * @param {Buffer} payload
 * @returns {Buffer}
 */
function encodeFrame(opcode, payload) {
  const len = payload.length;
  let headerLen = 2;
  if (len >= 126 && len <= 0xffff) headerLen = 4;
  else if (len > 0xffff) headerLen = 10;

  const frame = Buffer.allocUnsafe(headerLen + len);
  frame[0] = 0x80 | (opcode & 0x0f);
  if (len < 126) {
    frame[1] = len;
  } else if (len <= 0xffff) {
    frame[1] = 126;
    frame.writeUInt16BE(len, 2);
  } else {
    frame[1] = 127;
    frame.writeBigUInt64BE(BigInt(len), 2);
  }
  payload.copy(frame, headerLen);
  return frame;
}

export class WsConnection extends EventEmitter {
  /**
   * @param {number} id
   * @param {import('node:net').Socket} socket
   * @param {string} remoteAddress
   */
  constructor(id, socket, remoteAddress) {
    super();
    this.id = id;
    this.socket = socket;
    this.remoteAddress = remoteAddress;
    this.closed = false;

    /** @type {Buffer} */
    this._recvBuf = Buffer.alloc(0);
    /** @type {Buffer[]} */
    this._fragChunks = [];
    this._fragOpcode = 0;

    socket.setNoDelay(true);
    socket.on('data', (chunk) => this._onData(chunk));
    socket.on('error', (err) => {
      if (!this.closed) this.emit('error', err);
      this._markClosed(1006, err.message);
    });
    socket.on('close', () => this._markClosed(1006, ''));
  }

  /**
   * 发送二进制消息（核心热路径）。
   * @param {ArrayBuffer | ArrayBufferView} data
   */
  sendBinary(data) {
    if (this.closed || this.socket.destroyed) return;
    const payload = toNodeBuffer(data);
    this.socket.write(encodeFrame(OPCODE_BINARY, payload));
  }

  /**
   * 主动关闭连接。
   * @param {number} [code=1000]
   * @param {string} [reason='']
   */
  close(code = 1000, reason = '') {
    if (this.closed) return;
    if (!this.socket.destroyed) {
      const reasonBuf = Buffer.from(reason, 'utf8');
      const payload = Buffer.allocUnsafe(2 + reasonBuf.length);
      payload.writeUInt16BE(code, 0);
      reasonBuf.copy(payload, 2);
      try {
        this.socket.write(encodeFrame(OPCODE_CLOSE, payload));
      } catch {
        // ignore write errors during close
      }
      this.socket.end();
    }
    this._markClosed(code, reason);
  }

  _markClosed(code, reason) {
    if (this.closed) return;
    this.closed = true;
    this._recvBuf = Buffer.alloc(0);
    this._fragChunks.length = 0;
    this.emit('close', code, reason);
  }

  /**
   * @param {Buffer} chunk
   */
  _onData(chunk) {
    if (this.closed) return;
    this._recvBuf = this._recvBuf.length === 0 ? chunk : Buffer.concat([this._recvBuf, chunk]);

    while (this._recvBuf.length >= 2) {
      const b0 = this._recvBuf[0];
      const b1 = this._recvBuf[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (this._recvBuf.length < offset + 2) return;
        payloadLen = this._recvBuf.readUInt16BE(offset);
        offset += 2;
      } else if (payloadLen === 127) {
        if (this._recvBuf.length < offset + 8) return;
        const bigLen = this._recvBuf.readBigUInt64BE(offset);
        if (bigLen > BigInt(MAX_PAYLOAD_BYTES)) {
          this.close(1009, 'Payload too large');
          return;
        }
        payloadLen = Number(bigLen);
        offset += 8;
      }

      if (payloadLen > MAX_PAYLOAD_BYTES) {
        this.close(1009, 'Payload too large');
        return;
      }

      const maskLen = masked ? 4 : 0;
      const totalLen = offset + maskLen + payloadLen;
      if (this._recvBuf.length < totalLen) return;

      let payload;
      if (masked) {
        const maskKey = this._recvBuf.subarray(offset, offset + 4);
        offset += 4;
        payload = Buffer.allocUnsafe(payloadLen);
        for (let i = 0; i < payloadLen; i++) {
          payload[i] = this._recvBuf[offset + i] ^ maskKey[i & 3];
        }
      } else {
        payload = Buffer.from(this._recvBuf.subarray(offset, offset + payloadLen));
      }

      this._recvBuf =
        totalLen === this._recvBuf.length ? Buffer.alloc(0) : this._recvBuf.subarray(totalLen);

      this._handleFrame(fin, opcode, payload);
      if (this.closed) return;
    }
  }

  _handleFrame(fin, opcode, payload) {
    if (opcode === OPCODE_CLOSE) {
      const code = payload.length >= 2 ? payload.readUInt16BE(0) : 1000;
      const reason = payload.length > 2 ? payload.subarray(2).toString('utf8') : '';
      this.close(code, reason);
      return;
    }
    if (opcode === OPCODE_PING) {
      if (!this.socket.destroyed) {
        this.socket.write(encodeFrame(OPCODE_PONG, payload));
      }
      return;
    }
    if (opcode === OPCODE_PONG) {
      return;
    }

    if (opcode === OPCODE_BINARY || opcode === OPCODE_TEXT) {
      if (fin) {
        this.emit('message', payload, opcode === OPCODE_BINARY);
      } else {
        this._fragOpcode = opcode;
        this._fragChunks = [payload];
      }
      return;
    }

    if (opcode === OPCODE_CONT && this._fragOpcode !== 0) {
      this._fragChunks.push(payload);
      if (fin) {
        const full = Buffer.concat(this._fragChunks);
        const isBinary = this._fragOpcode === OPCODE_BINARY;
        this._fragOpcode = 0;
        this._fragChunks = [];
        this.emit('message', full, isBinary);
      }
    }
  }
}

/**
 * 零外部依赖的轻量 RFC 6455 WebSocket 服务器（支持 /health HTTP 探活）。
 */
export class WsServer extends EventEmitter {
  /**
   * @param {{ host?: string, port?: number, getHealth?: () => object }} [options]
   */
  constructor(options = {}) {
    super();
    this.host = options.host ?? '0.0.0.0';
    this.port = options.port ?? 9001;
    this.getHealth = options.getHealth ?? (() => ({ status: 'ok', connections: this.connections.size }));

    this._nextConnId = 1;
    /** @type {Set<WsConnection>} */
    this.connections = new Set();

    this.httpServer = http.createServer((req, res) => {
      if (req.url === '/health') {
        const body = JSON.stringify(this.getHealth());
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Access-Control-Allow-Origin': '*',
        });
        res.end(body);
        return;
      }
      res.writeHead(426, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Upgrade Required (WebSocket)');
    });

    this.httpServer.on('upgrade', (req, socket, head) => this._onUpgrade(req, socket, head));
  }

  _onUpgrade(req, socket, head) {
    const upgrade = String(req.headers.upgrade || '').toLowerCase();
    const key = req.headers['sec-websocket-key'];
    if (upgrade !== 'websocket' || typeof key !== 'string' || !key) {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }

    const accept = crypto
      .createHash('sha1')
      .update(key + WS_MAGIC_GUID)
      .digest('base64');

    const responseHeaders = [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
      '\r\n',
    ].join('\r\n');

    socket.write(responseHeaders);

    const conn = new WsConnection(this._nextConnId++, socket, req.socket.remoteAddress || '');
    this.connections.add(conn);
    conn.on('close', () => {
      this.connections.delete(conn);
    });
    this.emit('connection', conn, req);
    if (head && head.length > 0) {
      conn._onData(head);
    }
  }

  /**
   * @returns {Promise<{ host: string, port: number }>}
   */
  listen() {
    return new Promise((resolve, reject) => {
      const onError = (err) => {
        this.httpServer.off('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        this.httpServer.off('error', onError);
        const addr = this.httpServer.address();
        const actualPort = typeof addr === 'object' && addr ? addr.port : this.port;
        this.port = actualPort;
        resolve({ host: this.host, port: actualPort });
      };
      this.httpServer.once('error', onError);
      this.httpServer.once('listening', onListening);
      this.httpServer.listen(this.port, this.host);
    });
  }

  /**
   * @returns {Promise<void>}
   */
  close() {
    for (const conn of this.connections) {
      conn.close(1001, 'Server shutting down');
    }
    this.connections.clear();
    return new Promise((resolve) => {
      this.httpServer.close(() => resolve());
    });
  }
}
