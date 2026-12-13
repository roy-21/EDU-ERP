"use client";

import { useEffect, useEffectEvent } from "react";

// One shared WebSocket to core-api for live notifications and messages. It signs in with the
// first message (the access token), reconnects with a growing pause when the line drops, and
// stops for good if the server refuses the sign-in (close code 4001). After every (re)connect
// listeners get a "ready" event: refetch then, because events sent while offline were missed.

const WS_URL = `${(process.env.NEXT_PUBLIC_CORE_API_URL || "http://localhost:4000/api/v1").replace(/^http/, "ws")}/ws`;
const listeners = new Set();
let socket = null;
let retry = 0;
let retryTimer = null;
let closeTimer = null;

const open = () => {
  if (typeof window === "undefined" || typeof WebSocket === "undefined") return;
  const token = localStorage.getItem("erp_access_token");
  if (!token || (socket && socket.readyState <= 1)) return;
  const ws = new WebSocket(WS_URL);
  socket = ws;
  ws.onopen = () => ws.send(JSON.stringify({ type: "auth", token }));
  ws.onmessage = (event) => {
    let message;
    try {
      message = JSON.parse(event.data);
    } catch {
      return;
    }
    if (message.type === "ready") retry = 0;
    for (const listener of listeners) listener(message);
  };
  ws.onclose = (event) => {
    if (socket === ws) socket = null;
    if (event.code === 4001 || listeners.size === 0) return;
    clearTimeout(retryTimer);
    retryTimer = setTimeout(open, Math.min(30_000, 1000 * 2 ** retry));
    retry += 1;
  };
};

export const subscribeRealtime = (listener) => {
  listeners.add(listener);
  clearTimeout(closeTimer);
  open();
  return () => {
    listeners.delete(listener);
    // Wait a moment: a page that re-subscribes at once keeps the same socket.
    if (listeners.size === 0) {
      clearTimeout(closeTimer);
      closeTimer = setTimeout(() => {
        if (listeners.size > 0) return;
        clearTimeout(retryTimer);
        if (socket?.readyState === 1) socket.close(1000);
        socket = null;
      }, 2000);
    }
  };
};

export const sendTyping = (threadId) => {
  if (threadId && socket?.readyState === 1) socket.send(JSON.stringify({ type: "typing", threadId }));
};

// Calls handler(event) for every live event while the component is shown.
export function useRealtime(handler) {
  const onEvent = useEffectEvent(handler);
  useEffect(() => subscribeRealtime((event) => onEvent(event)), []);
}
