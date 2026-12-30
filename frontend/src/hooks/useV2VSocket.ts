import { useCallback, useEffect, useState } from "react";
import { API_BASE } from "../lib/api";
import type {
  ConnectionStatus,
  DashboardState,
  DataSourceMode,
} from "../types";

function resolveWsUrl(): string {
  if (import.meta.env.VITE_WS_URL) return import.meta.env.VITE_WS_URL;
  if (import.meta.env.DEV) return "ws://localhost:8000/ws";
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}/ws`;
}

const WS_URL = resolveWsUrl();

const MAX_RECONNECT_DELAY_MS = 5000;
const OFFLINE_AFTER_ATTEMPTS = 3;

const INITIAL_STATE: DashboardState = {
  type: "state_update",
  mode: "SIM",
  car_count: 2,
  cars: [],
  hazards: [],
  recent_packets: [],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isDashboardState(value: unknown): value is DashboardState {
  if (!isRecord(value)) return false;

  return (
    value.type === "state_update" &&
    (value.mode === "SIM" || value.mode === "LIVE" || value.mode === "REPLAY") &&
    Array.isArray(value.cars) &&
    Array.isArray(value.hazards) &&
    Array.isArray(value.recent_packets)
  );
}

async function postJson<T = unknown>(path: string, body?: unknown): Promise<T> {
  let response: Response;

  try {
    response = await fetch(`${API_BASE}${path}`, {
      method: "POST",
      headers:
        body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error("Backend unreachable - is FastAPI running on port 8000?");
  }

  const raw = await response.text();
  let payload: unknown = null;

  if (raw) {
    try {
      payload = JSON.parse(raw);
    } catch {
      payload = raw;
    }
  }

  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    if (isRecord(payload) && typeof payload.detail === "string") {
      message = payload.detail;
    } else if (typeof payload === "string" && payload.trim().length > 0) {
      message = payload.trim();
    }
    throw new Error(message);
  }

  return payload as T;
}

export interface V2VSocketApi {
  state: DashboardState;
  connectionStatus: ConnectionStatus;
  startSim: () => Promise<void>;
  pauseSim: () => Promise<void>;
  resetSim: () => Promise<void>;
  loadScenario: (name: string) => Promise<void>;
  injectFake: () => Promise<void>;
  injectDrift: () => Promise<void>;
  setMode: (mode: DataSourceMode) => Promise<void>;
  resetSession: () => Promise<void>;
  setCarCount: (count: number) => Promise<void>;
}

/**
 * Live WebSocket feed for the V2V dashboard, with exponential reconnect and
 * thin REST helpers for the simulator/control endpoints.
 */
export function useV2VSocket(): V2VSocketApi {
  const [state, setState] = useState<DashboardState>(INITIAL_STATE);
  const [connectionStatus, setConnectionStatus] =
    useState<ConnectionStatus>(() =>
      typeof navigator !== "undefined" && !navigator.onLine
        ? "OFFLINE"
        : "RECONNECTING",
    );

  useEffect(() => {
    let disposed = false;
    let socket: WebSocket | null = null;
    let retryTimer: number | null = null;
    let attempts = 0;

    function clearRetry(): void {
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
        retryTimer = null;
      }
    }

    function scheduleReconnect(): void {
      if (disposed || retryTimer !== null) return;

      attempts += 1;
      const browserOffline =
        typeof navigator !== "undefined" && !navigator.onLine;

      setConnectionStatus(
        browserOffline || attempts > OFFLINE_AFTER_ATTEMPTS
          ? "OFFLINE"
          : "RECONNECTING",
      );

      const delay = browserOffline
        ? MAX_RECONNECT_DELAY_MS
        : Math.min(500 * 2 ** (attempts - 1), MAX_RECONNECT_DELAY_MS);

      retryTimer = window.setTimeout(() => {
        retryTimer = null;
        connect();
      }, delay);
    }

    function connect(): void {
      if (disposed) return;
      if (
        socket &&
        (socket.readyState === WebSocket.OPEN ||
          socket.readyState === WebSocket.CONNECTING)
      ) {
        return;
      }

      clearRetry();

      if (typeof navigator !== "undefined" && !navigator.onLine) {
        setConnectionStatus("OFFLINE");
        scheduleReconnect();
        return;
      }

      setConnectionStatus("RECONNECTING");

      let nextSocket: WebSocket;
      try {
        nextSocket = new WebSocket(WS_URL);
      } catch {
        scheduleReconnect();
        return;
      }
      socket = nextSocket;

      nextSocket.onopen = () => {
        if (disposed || socket !== nextSocket) return;
        attempts = 0;
        setConnectionStatus("CONNECTED");
      };

      nextSocket.onmessage = (event: MessageEvent<string>) => {
        if (disposed || socket !== nextSocket) return;

        try {
          const payload: unknown = JSON.parse(String(event.data));
          if (isDashboardState(payload)) {
            setState(payload);
          }
        } catch {
          // Ignore malformed frames; the next valid state_update wins.
        }
      };

      nextSocket.onerror = () => {
        if (disposed || socket !== nextSocket) return;
        try {
          nextSocket.close();
        } catch {
          // The browser will normally emit close right after error.
        }
      };

      nextSocket.onclose = () => {
        if (socket !== nextSocket) return;
        socket = null;
        if (disposed) return;
        scheduleReconnect();
      };
    }

    function handleOnline(): void {
      attempts = 0;
      clearRetry();
      if (socket && socket.readyState === WebSocket.OPEN) {
        setConnectionStatus("CONNECTED");
        return;
      }
      if (socket) {
        socket.onclose = null;
        socket.onerror = null;
        socket.onopen = null;
        socket.onmessage = null;
        try {
          socket.close();
        } catch {
          // Already closed.
        }
        socket = null;
      }
      connect();
    }

    function handleOffline(): void {
      setConnectionStatus("OFFLINE");
    }

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    connect();

    return () => {
      disposed = true;
      clearRetry();
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);

      if (socket) {
        socket.onopen = null;
        socket.onmessage = null;
        socket.onerror = null;
        socket.onclose = null;
        try {
          socket.close();
        } catch {
          // Already closed.
        }
        socket = null;
      }
    };
  }, []);

  const startSim = useCallback(async (): Promise<void> => {
    await postJson("/api/sim/control", { action: "start" });
  }, []);

  const pauseSim = useCallback(async (): Promise<void> => {
    await postJson("/api/sim/control", { action: "pause" });
  }, []);

  const resetSim = useCallback(async (): Promise<void> => {
    await postJson("/api/sim/control", { action: "reset" });
  }, []);

  const loadScenario = useCallback(async (name: string): Promise<void> => {
    await postJson(`/api/sim/scenario/${encodeURIComponent(name)}`);
  }, []);

  const injectFake = useCallback(async (): Promise<void> => {
    await postJson("/api/sim/inject/fake");
  }, []);

  const injectDrift = useCallback(async (): Promise<void> => {
    await postJson("/api/sim/inject/drift");
  }, []);

  const setMode = useCallback(async (mode: DataSourceMode): Promise<void> => {
    await postJson("/api/mode", { mode });
    setState((previous) =>
      previous.mode === mode ? previous : { ...previous, mode },
    );
  }, []);

  const resetSession = useCallback(async (): Promise<void> => {
    await postJson("/api/session/reset");
  }, []);

  const setCarCount = useCallback(async (count: number): Promise<void> => {
    await postJson("/api/sim/cars", { count });
  }, []);

  return {
    state,
    connectionStatus,
    startSim,
    pauseSim,
    resetSim,
    loadScenario,
    injectFake,
    injectDrift,
    setMode,
    resetSession,
    setCarCount,
  };
}
