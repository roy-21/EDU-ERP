import { IncomingMessage, Server } from "http";
import { Duplex } from "stream";
import jwt from "jsonwebtoken";
import { WebSocket, WebSocketServer } from "ws";
import { config } from "../config/environment";
import { postgresService } from "../database/postgres";
import { loadPrincipal } from "../modules/identity/identity.service";

// One WebSocket per open browser tab at /api/v1/ws. The first message must be
// {"type":"auth","token":"<access token>"}: browsers cannot set headers on a WebSocket, and a token
// in the URL would end up in logs. The account is checked the same way as an HTTP call, again every
// few minutes, and the socket is closed when the token expires or the account is stopped.
// Events only flow from the server to the browser; the one thing a browser sends is "typing".

export const WS_PATH = "/api/v1/ws";
export const CLOSE_AUTH = 4001;
const AUTH_TIMEOUT_MS = 10_000;
const HEARTBEAT_MS = 30_000;
const RECHECK_MS = 5 * 60_000;

type Client = {
  ws: WebSocket;
  userId?: string;
  institutionId?: string;
  role?: string;
  linkedType?: string | null;
  linkedId?: string | null;
  alive: boolean;
  expiresAt: number;
  issuedAt: number;
  checkedAt: number;
};

type TypingHandler = (client: { userId: string; institutionId: string; role: string; linkedType?: string | null; linkedId?: string | null }, message: any) => Promise<void>;

const byUser = new Map<string, Set<Client>>();
const bySocket = new Map<WebSocket, Client>();
let typingHandler: TypingHandler | null = null;

const sendTo = (client: Client, type: string, payload: unknown) => {
  if (client.ws.readyState === WebSocket.OPEN) client.ws.send(JSON.stringify({ type, ...((payload as object) || {}) }));
};

const forget = (client: Client) => {
  if (!client.userId) return;
  const set = byUser.get(client.userId);
  set?.delete(client);
  if (set && set.size === 0) byUser.delete(client.userId);
};

export const realtime = {
  // Push an event to every open tab of these users. Returns how many tabs got it.
  toUsers(userIds: Iterable<string>, type: string, payload: unknown = {}): number {
    let sent = 0;
    for (const id of new Set(userIds)) {
      for (const client of byUser.get(id) || []) {
        sendTo(client, type, payload);
        sent += 1;
      }
    }
    return sent;
  },
  toUser(userId: string, type: string, payload: unknown = {}) {
    return this.toUsers([userId], type, payload);
  },
  // Signed-in browser tabs open right now.
  openTabs: () => [...byUser.values()].reduce((total, set) => total + set.size, 0),
  isOnline: (userId: string) => (byUser.get(userId)?.size || 0) > 0,
  onTyping(handler: TypingHandler) {
    typingHandler = handler;
  },
};

const authenticate = async (token: unknown) => {
  if (typeof token !== "string" || !token) return { error: "Send your access token first." };
  let decoded: any;
  try {
    decoded = jwt.verify(token, config.jwtSecret);
  } catch {
    return { error: "Invalid or expired access token." };
  }
  if (!postgresService.isLive()) return { error: "The account database is unavailable." };
  const { principal, problem } = await loadPrincipal(String(decoded.userId || ""), Number(decoded.iat || 0));
  if (!principal) return { error: problem!.message };
  if (principal.mustChangePassword) return { error: "Change your temporary password before continuing." };
  return { principal, issuedAt: Number(decoded.iat || 0), expiresAt: Number(decoded.exp || 0) * 1000 };
};

export function attachRealtime(server: Server) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });

  server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    if ((req.url || "").split("?")[0] !== WS_PATH) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
  });

  wss.on("connection", (ws: WebSocket) => {
    const client: Client = { ws, alive: true, expiresAt: 0, issuedAt: 0, checkedAt: 0 };
    bySocket.set(ws, client);
    const timer = setTimeout(() => !client.userId && ws.close(CLOSE_AUTH, "Sign in first."), AUTH_TIMEOUT_MS);
    ws.on("pong", () => {
      client.alive = true;
    });
    ws.on("close", () => {
      clearTimeout(timer);
      bySocket.delete(ws);
      forget(client);
    });
    ws.on("error", () => forget(client));
    ws.on("message", async (raw) => {
      let message: any;
      try {
        message = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (message?.type === "auth" && !client.userId) {
        const result = await authenticate(message.token);
        if (!("principal" in result) || !result.principal) {
          ws.close(CLOSE_AUTH, String(result.error).slice(0, 120));
          return;
        }
        const p = result.principal;
        Object.assign(client, {
          userId: p.userId, institutionId: p.institutionId, role: p.role, linkedType: p.linkedType, linkedId: p.linkedId,
          issuedAt: result.issuedAt, expiresAt: result.expiresAt, checkedAt: Date.now(),
        });
        clearTimeout(timer);
        if (!byUser.has(p.userId)) byUser.set(p.userId, new Set());
        byUser.get(p.userId)!.add(client);
        sendTo(client, "ready", { userId: p.userId });
        return;
      }
      if (!client.userId) return;
      if (message?.type === "ping") sendTo(client, "pong", {});
      else if (message?.type === "typing" && typingHandler) {
        typingHandler({ userId: client.userId, institutionId: client.institutionId!, role: client.role!, linkedType: client.linkedType, linkedId: client.linkedId }, message)
          .catch(() => undefined);
      }
    });
  });

  // Drop dead sockets, expired tokens and accounts that were stopped since they connected.
  const beat = setInterval(() => {
    const now = Date.now();
    for (const client of wss.clients) {
      const known = bySocket.get(client);
      if (known?.userId) {
        if (!known.alive) {
          client.terminate();
          forget(known);
          continue;
        }
        if (known.expiresAt && now >= known.expiresAt) {
          client.close(CLOSE_AUTH, "Your session expired. Sign in again.");
          continue;
        }
        if (now - known.checkedAt > RECHECK_MS) {
          known.checkedAt = now;
          loadPrincipal(known.userId!, known.issuedAt).then(({ principal, problem }) => {
            if (!principal) client.close(CLOSE_AUTH, problem?.message.slice(0, 120) || "Signed out.");
          }).catch(() => undefined);
        }
        known.alive = false;
      }
      client.ping();
    }
  }, HEARTBEAT_MS);
  beat.unref();
  wss.on("close", () => clearInterval(beat));
  return wss;
}
