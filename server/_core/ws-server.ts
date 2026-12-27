import { createHash } from "node:crypto";
import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const MAX_FRAME_BYTES = 2 * 1024 * 1024; // 2MB حد أقصى لحماية الذاكرة

export class SimpleWsConnection {
  private socket: Duplex;
  private buffer: Buffer = Buffer.alloc(0);
  private fragmentOpcode: number | null = null;
  private fragmentChunks: Buffer[] = [];
  private fragmentBytes = 0;
  private closed = false;
  private messageHandlers: ((text: string) => void)[] = [];
  private closeHandlers: (() => void)[] = [];
  public lastPongAt = Date.now();

  constructor(socket: Duplex) {
    this.socket = socket;
    socket.on("data", (chunk: Buffer) => this.handleChunk(chunk));
    socket.on("close", () => this.triggerClose());
    socket.on("end", () => this.triggerClose());
    socket.on("error", () => this.triggerClose());
  }

  onMessage(handler: (text: string) => void) {
    this.messageHandlers.push(handler);
  }

  onClose(handler: () => void) {
    this.closeHandlers.push(handler);
  }

  get isOpen(): boolean {
    return !this.closed && !this.socket.destroyed;
  }

  sendJson(payload: unknown) {
    this.sendText(JSON.stringify(payload));
  }

  sendText(text: string) {
    if (!this.isOpen) return;
    const data = Buffer.from(text, "utf8");
    this.writeFrame(0x1, data);
  }

  ping() {
    if (!this.isOpen) return;
    this.writeFrame(0x9, Buffer.alloc(0));
  }

  close(code = 1000, reason = "") {
    if (this.closed) return;
    const reasonBuf = Buffer.from(reason, "utf8");
    const payload = Buffer.alloc(2 + reasonBuf.length);
    payload.writeUInt16BE(code, 0);
    reasonBuf.copy(payload, 2);
    try {
      this.writeFrame(0x8, payload);
    } catch {
      // ignore
    }
    this.triggerClose();
    try {
      this.socket.end();
    } catch {
      // ignore
    }
  }

  private writeFrame(opcode: number, payload: Buffer) {
    if (!this.isOpen) return;
    const len = payload.length;
    let header: Buffer;
    if (len < 126) {
      header = Buffer.alloc(2);
      header[0] = 0x80 | opcode;
      header[1] = len;
    } else if (len < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x80 | opcode;
      header[1] = 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x80 | opcode;
      header[1] = 127;
      header.writeUInt32BE(Math.floor(len / 0x100000000), 2);
      header.writeUInt32BE(len >>> 0, 6);
    }
    try {
      this.socket.write(Buffer.concat([header, payload]));
    } catch {
      this.triggerClose();
    }
  }

  private handleChunk(chunk: Buffer) {
    if (this.closed) return;
    this.buffer = Buffer.concat([this.buffer, chunk]);

    while (this.buffer.length >= 2) {
      const byte1 = this.buffer[0];
      const byte2 = this.buffer[1];
      const fin = (byte1 & 0x80) !== 0;
      const opcode = byte1 & 0x0f;
      const masked = (byte2 & 0x80) !== 0;
      let payloadLen = byte2 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (this.buffer.length < 4) return;
        payloadLen = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this.buffer.length < 10) return;
        const high = this.buffer.readUInt32BE(2);
        const low = this.buffer.readUInt32BE(6);
        payloadLen = high * 0x100000000 + low;
        offset = 10;
      }

      if (payloadLen > MAX_FRAME_BYTES) {
        this.close(1009, "Message too big");
        return;
      }

      const maskBytes = masked ? 4 : 0;
      const totalLen = offset + maskBytes + payloadLen;
      if (this.buffer.length < totalLen) return;

      let payload = this.buffer.subarray(offset + maskBytes, totalLen);
      if (masked) {
        const mask = this.buffer.subarray(offset, offset + 4);
        const unmasked = Buffer.alloc(payloadLen);
        for (let i = 0; i < payloadLen; i++) {
          unmasked[i] = payload[i] ^ mask[i % 4];
        }
        payload = unmasked;
      }

      this.buffer = this.buffer.subarray(totalLen);

      // إطارات التحكم (RFC 6455 §5.5) قد تتخلل الرسائل المجزأة ويجب ألا تكون مجزأة
      if (opcode >= 0x8) {
        if (!fin || payloadLen > 125) {
          this.close(1002, "Protocol error");
          return;
        }
        if (opcode === 0x8) {
          this.close(1000);
          return;
        }
        if (opcode === 0x9) {
          this.writeFrame(0xa, payload);
          continue;
        }
        if (opcode === 0xa) {
          this.lastPongAt = Date.now();
          continue;
        }
        this.close(1002, "Unsupported control opcode");
        return;
      }

      // تجميع الإطارات المجزأة وفق RFC 6455 §5.4 (FIN=0 ثم Continuation opcode=0x0 حتى FIN=1)
      if (opcode === 0x0) {
        if (this.fragmentOpcode === null) {
          this.close(1002, "Unexpected continuation frame");
          return;
        }
        if (this.fragmentBytes + payload.length > MAX_FRAME_BYTES) {
          this.fragmentOpcode = null;
          this.fragmentChunks = [];
          this.fragmentBytes = 0;
          this.close(1009, "Message too big");
          return;
        }
        this.fragmentChunks.push(Buffer.from(payload));
        this.fragmentBytes += payload.length;
        if (fin) {
          const origOpcode = this.fragmentOpcode;
          const assembled = Buffer.concat(this.fragmentChunks, this.fragmentBytes);
          this.fragmentOpcode = null;
          this.fragmentChunks = [];
          this.fragmentBytes = 0;
          if (origOpcode === 0x1) {
            this.dispatchText(assembled.toString("utf8"));
          }
        }
        continue;
      }

      if (opcode === 0x1 || opcode === 0x2) {
        if (this.fragmentOpcode !== null) {
          this.close(1002, "Expected continuation frame");
          return;
        }
        if (!fin) {
          this.fragmentOpcode = opcode;
          this.fragmentChunks = [Buffer.from(payload)];
          this.fragmentBytes = payload.length;
          continue;
        }
        if (opcode === 0x1) {
          this.dispatchText(payload.toString("utf8"));
        }
        continue;
      }

      this.close(1002, "Unsupported opcode");
      return;
    }
  }

  private dispatchText(text: string) {
    for (const h of this.messageHandlers) {
      try {
        h(text);
      } catch {
        // keep socket alive on single handler error
      }
    }
  }

  private triggerClose() {
    if (this.closed) return;
    this.closed = true;
    for (const h of this.closeHandlers) {
      try {
        h();
      } catch {
        // ignore
      }
    }
  }
}

export function rejectUpgrade(socket: Duplex, statusCode: number, reason: string) {
  try {
    socket.write(`HTTP/1.1 ${statusCode} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    socket.destroy();
  } catch {
    // ignore
  }
}

export function acceptWebSocketUpgrade(
  req: IncomingMessage,
  socket: Duplex,
): SimpleWsConnection | null {
  const key = req.headers["sec-websocket-key"];
  if (!key || typeof key !== "string") {
    rejectUpgrade(socket, 400, "Bad Request");
    return null;
  }

  const acceptKey = createHash("sha1")
    .update(key.trim() + WS_GUID)
    .digest("base64");

  const headers = [
    "HTTP/1.1 101 Switching Protocols",
    "Upgrade: websocket",
    "Connection: Upgrade",
    `Sec-WebSocket-Accept: ${acceptKey}`,
    "\r\n",
  ].join("\r\n");

  socket.write(headers);
  return new SimpleWsConnection(socket);
}

export function attachWebSocketPath(
  server: Server,
  pathPrefix: string,
  onUpgrade: (req: IncomingMessage, socket: Duplex) => Promise<void>,
) {
  server.on("upgrade", (req, socket) => {
    const reqPath = (req.url ?? "").split("?")[0];
    if (reqPath !== pathPrefix) {
      return;
    }
    void onUpgrade(req, socket).catch(() => {
      rejectUpgrade(socket, 500, "Internal Server Error");
    });
  });
}
