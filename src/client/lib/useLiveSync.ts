import { useEffect, useRef, useState } from "react";
import { CLIENT_ID } from "../api";

export type SyncScope = "schedule" | "timeoff" | "inventory" | "employees" | "settings";

interface SyncMessage {
  type: "sync";
  scope: SyncScope;
  senderId?: string;
  ts: number;
}

export function useLiveSync(enabled: boolean, onSync: (scope: SyncScope) => void) {
  const [connected, setConnected] = useState(false);
  const onSyncRef = useRef(onSync);
  onSyncRef.current = onSync;

  useEffect(() => {
    if (!enabled) {
      setConnected(false);
      return;
    }

    let ws: WebSocket | null = null;
    let closed = false;
    let retryDelay = 1000;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let pingTimer: ReturnType<typeof setInterval> | null = null;

    const cleanupTimers = () => {
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (pingTimer) {
        clearInterval(pingTimer);
        pingTimer = null;
      }
    };

    const connect = () => {
      if (closed) return;
      cleanupTimers();

      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const url = `${protocol}//${window.location.host}/api/sync`;

      try {
        ws = new WebSocket(url);
      } catch {
        scheduleReconnect();
        return;
      }

      ws.onopen = () => {
        if (closed) {
          ws?.close();
          return;
        }
        setConnected(true);
        retryDelay = 1000;
        pingTimer = setInterval(() => {
          if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send("ping");
          }
        }, 25000);
      };

      ws.onmessage = (event) => {
        if (typeof event.data !== "string" || event.data === "pong") return;
        try {
          const msg = JSON.parse(event.data) as SyncMessage;
          if (msg.type === "sync" && msg.scope) {
            // Skip own echo so rapid local edits never race with our own broadcast
            if (msg.senderId && msg.senderId === CLIENT_ID) return;
            onSyncRef.current(msg.scope);
          }
        } catch {
          // Ignore malformed messages
        }
      };

      ws.onclose = () => {
        setConnected(false);
        cleanupTimers();
        if (!closed) scheduleReconnect();
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    const scheduleReconnect = () => {
      if (closed) return;
      reconnectTimer = setTimeout(() => {
        retryDelay = Math.min(retryDelay * 1.8, 15000);
        connect();
      }, retryDelay);
    };

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        // Refresh active data when returning to tab on mobile/desktop
        onSyncRef.current("schedule");
        onSyncRef.current("timeoff");
        onSyncRef.current("inventory");
        if (!ws || ws.readyState === WebSocket.CLOSED) {
          retryDelay = 1000;
          connect();
        }
      }
    };

    connect();
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      closed = true;
      cleanupTimers();
      document.removeEventListener("visibilitychange", handleVisibility);
      if (ws) {
        ws.onclose = null;
        ws.close();
      }
    };
  }, [enabled]);

  return { connected };
}
