import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  Braces,
  Check,
  CircleCheck,
  CircleX,
  Code2,
  Cpu,
  RefreshCw,
  Terminal,
  Usb,
  X,
} from "lucide-react";
import { fetchJson } from "../lib/api";
import type {
  CamLabel,
  CamParseResponse,
  DashboardState,
  PacketLog,
} from "../types";

export interface HardwareConsoleTabProps {
  state: DashboardState;
}

const EXAMPLE_FRAME = "$CAM,42,POT,38,87,45*1A";
const VALID_SAMPLE_FRAME = "$CAM,42,POT,38,87,45*2B";
const MAX_TERMINAL_LINES = 140;
const MAX_SEEN_PACKETS = 500;
const CAM_LABELS: readonly CamLabel[] = ["POT", "BRK", "FLT", "CLR"];

interface TerminalLine {
  id: number;
  ts: number;
  kind: "cam" | "lora";
  source: string;
  text: string;
  status?: string;
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function formatClock(ts: number): string {
  const date = new Date(ts);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(
    date.getSeconds(),
  )}.${String(date.getMilliseconds()).padStart(3, "0")}`;
}

function formatShortClock(ts: number): string {
  const date = new Date(ts);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(
    date.getSeconds(),
  )}`;
}

function clampNumber(value: unknown, min: number, max: number): number {
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric)) return min;
  return Math.min(max, Math.max(min, numeric));
}

function xorChecksum(payload: string): number {
  let checksum = 0;
  for (let index = 0; index < payload.length; index += 1) {
    checksum = (checksum ^ (payload.charCodeAt(index) & 0xff)) & 0xff;
  }
  return checksum;
}

function buildCamFrame(
  label: string,
  distCm: number,
  confPct: number,
  fpsX10: number,
  seq: number,
): string {
  const payload = `CAM,${seq},${label},${distCm},${confPct},${fpsX10}`;
  const checksum = xorChecksum(payload).toString(16).toUpperCase().padStart(2, "0");
  return `$${payload}*${checksum}`;
}

function packetSignature(packet: PacketLog): string {
  return [
    packet.ts_ms,
    packet.src_id,
    packet.origin_id,
    packet.hop,
    packet.hazard_uid,
    packet.pkt_type,
    packet.status,
    packet.latency_ms,
  ].join("|");
}

function formatLoraLine(packet: PacketLog): string {
  const latency = Number.isFinite(packet.latency_ms)
    ? packet.latency_ms.toFixed(1)
    : "--";
  return `[LoRa] RX  src=${packet.src_id} -> origin=${packet.origin_id}  hop=${packet.hop}  type=${packet.pkt_type}  uid=${packet.hazard_uid}  status=${packet.status}  latency=${latency}ms`;
}

function sourceBadgeClass(line: TerminalLine): string {
  if (line.kind === "cam") {
    return line.source === "A" ? "text-cyan-400" : "text-emerald-400";
  }
  return "text-amber-400";
}

function loraTextClass(status?: string): string {
  switch (status) {
    case "ACCEPTED":
      return "text-emerald-200/85";
    case "DEDUPED":
      return "text-amber-200/85";
    case "REJECTED_STALE":
      return "text-slate-400";
    case "REJECTED_BAD_TAG":
      return "text-rose-300/90";
    default:
      return "text-slate-300/90";
  }
}

function formatFieldNumber(value: unknown): string {
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric)) return "--";
  return Number.isInteger(numeric) ? String(numeric) : numeric.toFixed(1);
}

function ModeBadge({ mode }: { mode: DashboardState["mode"] }) {
  const tone =
    mode === "SIM"
      ? "border-cyan-400/25 bg-cyan-400/[0.07] text-cyan-200"
      : mode === "LIVE"
        ? "border-emerald-400/25 bg-emerald-400/[0.07] text-emerald-200"
        : "border-violet-400/25 bg-violet-400/[0.07] text-violet-200";

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 font-mono text-[8.5px] font-semibold uppercase tracking-[0.1em] ${tone}`}
      title={`Current data source mode: ${mode}`}
    >
      <Cpu size={10} strokeWidth={2.2} aria-hidden="true" />
      Mode · {mode}
    </span>
  );
}

export function HardwareConsoleTab({ state }: HardwareConsoleTabProps) {
  const [lines, setLines] = useState<TerminalLine[]>([]);
  const [autoScroll, setAutoScroll] = useState(true);
  const [input, setInput] = useState(EXAMPLE_FRAME);
  const [parsing, setParsing] = useState(false);
  const [result, setResult] = useState<CamParseResponse | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [parsedAt, setParsedAt] = useState<number | null>(null);

  const terminalRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);
  const nextLineIdRef = useRef(1);
  const carSeqRef = useRef<Record<string, number>>({});
  const lastCarSignatureRef = useRef<Record<string, string>>({});
  const seenPacketsRef = useRef<Set<string>>(new Set());

  // Synthesize $CAM frames from live SIM car state and append LoRa RX debug
  // lines from the packet bus. Uses change-signatures so repeated broadcasts
  // do not duplicate lines.
  useEffect(() => {
    const now = Date.now();
    const batch: TerminalLine[] = [];

    if (state.mode === "SIM") {
      for (const car of state.cars) {
        if (car.id !== "A" && car.id !== "B") continue;

        const label = CAM_LABELS.includes(car.cam_label)
          ? car.cam_label
          : "CLR";
        const distCm = Math.round(clampNumber(car.cam_dist_cm, 0, 60));
        const confPct = Math.round(clampNumber(car.cam_conf, 0, 100));
        const fpsX10 = Math.round(clampNumber(car.fps_x10, 0, 600));
        const signature = `${label}|${distCm}|${confPct}|${fpsX10}`;

        if (lastCarSignatureRef.current[car.id] === signature) continue;
        lastCarSignatureRef.current[car.id] = signature;

        const nextSeq = ((carSeqRef.current[car.id] ?? 0) + 1) % 10000;
        carSeqRef.current[car.id] = nextSeq;

        batch.push({
          id: nextLineIdRef.current++,
          ts: now,
          kind: "cam",
          source: car.id,
          text: buildCamFrame(label, distCm, confPct, fpsX10, nextSeq),
        });
      }
    } else {
      lastCarSignatureRef.current = {};
    }

    for (const packet of state.recent_packets) {
      const key = packetSignature(packet);
      if (seenPacketsRef.current.has(key)) continue;
      seenPacketsRef.current.add(key);
      batch.push({
        id: nextLineIdRef.current++,
        ts: now,
        kind: "lora",
        source: "LORA",
        text: formatLoraLine(packet),
        status: packet.status,
      });
    }

    if (seenPacketsRef.current.size > MAX_SEEN_PACKETS) {
      let excess = seenPacketsRef.current.size - MAX_SEEN_PACKETS;
      for (const oldKey of seenPacketsRef.current) {
        if (excess <= 0) break;
        seenPacketsRef.current.delete(oldKey);
        excess -= 1;
      }
    }

    if (batch.length > 0) {
      setLines((previous) =>
        [...previous, ...batch].slice(-MAX_TERMINAL_LINES),
      );
    }
  }, [state]);

  useEffect(() => {
    const element = terminalRef.current;
    if (!element || !stickToBottomRef.current) return;
    element.scrollTop = element.scrollHeight;
  }, [lines]);

  const handleTerminalScroll = useCallback(() => {
    const element = terminalRef.current;
    if (!element) return;
    const nearBottom =
      element.scrollHeight - element.scrollTop - element.clientHeight < 28;
    stickToBottomRef.current = nearBottom;
    setAutoScroll(nearBottom);
  }, []);

  const jumpToLatest = useCallback(() => {
    stickToBottomRef.current = true;
    setAutoScroll(true);
    const element = terminalRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, []);

  const clearTerminal = useCallback(() => {
    setLines([]);
  }, []);

  const loadSample = useCallback((sample: string) => {
    setInput(sample);
    setResult(null);
    setParseError(null);
    setParsedAt(null);
  }, []);

  async function handleParseSubmit(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    const line = input.trim();
    if (!line) {
      setResult(null);
      setParseError("Enter a $CAM frame to validate.");
      return;
    }

    setParsing(true);
    setParseError(null);
    try {
      const payload = await fetchJson<CamParseResponse>(
        "/api/hardware/parse-cam",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ line }),
        },
      );
      setResult(payload);
      setParsedAt(Date.now());
    } catch (error) {
      setResult(null);
      setParsedAt(Date.now());
      setParseError(
        error instanceof Error && error.message
          ? error.message
          : "Parse request failed.",
      );
    } finally {
      setParsing(false);
    }
  }

  const bridgeLabel =
    state.mode === "SIM"
      ? "Serial Bridge: Ready (unplugged)"
      : state.mode === "LIVE"
        ? "Serial Bridge: Hardware Stream"
        : "Serial Bridge: Replay Input";
  const bridgeTone =
    state.mode === "SIM"
      ? "border-amber-400/25 bg-amber-400/[0.06] text-amber-200/90"
      : state.mode === "LIVE"
        ? "border-emerald-400/25 bg-emerald-400/[0.07] text-emerald-200"
        : "border-violet-400/25 bg-violet-400/[0.07] text-violet-200";

  const frame = result?.frame ?? null;
  const terminalFooterNote =
    state.mode === "SIM"
      ? "Synthesizing $CAM frames from live SIM CarState · LoRa RX from packet bus"
      : `Awaiting external ${state.mode} source · LoRa RX from packet bus`;

  return (
    <section
      className="console-card flex min-h-0 flex-1 flex-col overflow-hidden"
      aria-label="Hardware console"
    >
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line/80 px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-amber-400/20 bg-amber-400/[0.07] text-amber-300">
            <Terminal size={13} strokeWidth={2.1} aria-hidden="true" />
          </span>
          <div className="flex min-w-0 items-baseline gap-2.5">
            <h2 className="whitespace-nowrap text-[12.5px] font-semibold tracking-[-0.005em] text-slate-100">
              Hardware Console
            </h2>
            <span className="hidden truncate font-mono text-[9px] uppercase tracking-[0.16em] text-slate-500 md:inline">
              Serial bridge · $CAM parser · XOR validator
            </span>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <ModeBadge mode={state.mode} />
          <span
            className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 font-mono text-[8.5px] font-semibold uppercase tracking-[0.08em] ${bridgeTone}`}
            title={
              state.mode === "SIM"
                ? "Optional pyserial bridge is idle; SIM frames are synthesized from live CarState telemetry."
                : "Physical serial ingestion is wired through backend/serial_bridge.py"
            }
          >
            <Usb size={10} strokeWidth={2.2} aria-hidden="true" />
            {bridgeLabel}
          </span>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto p-3.5">
        <div className="grid min-h-[420px] gap-3 lg:h-full lg:min-h-0 lg:grid-cols-[minmax(0,1fr)_368px]">
          <div className="flex min-h-[320px] flex-col overflow-hidden rounded-xl border border-line/80 bg-[#0a1019] lg:min-h-0">
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line/70 px-3 py-2">
              <div className="flex min-w-0 items-center gap-2">
                <Terminal
                  size={13}
                  className="shrink-0 text-cyan-300"
                  aria-hidden="true"
                />
                <h3 className="whitespace-nowrap text-[11px] font-semibold text-slate-100">
                  Serial / LoRa Stream
                </h3>
                <span className="hidden truncate font-mono text-[8.5px] uppercase tracking-[0.1em] text-slate-600 sm:inline">
                  $CAM + LoRa RX
                </span>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <span className="font-mono text-[8.5px] tabular-nums text-slate-600">
                  {lines.length} lines
                </span>
                {!autoScroll && lines.length > 0 ? (
                  <button
                    type="button"
                    onClick={jumpToLatest}
                    className="inline-flex h-6 items-center rounded border border-cyan-400/30 bg-cyan-400/[0.07] px-2 font-mono text-[8px] font-semibold uppercase tracking-[0.06em] text-cyan-200 transition-colors hover:bg-cyan-400/15"
                  >
                    Jump to latest
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={clearTerminal}
                  disabled={lines.length === 0}
                  className="inline-flex h-6 items-center gap-1 rounded border border-line bg-[#0d1522] px-2 font-mono text-[8px] font-semibold uppercase tracking-[0.06em] text-slate-400 transition-colors hover:border-slate-600 hover:text-slate-200 disabled:cursor-not-allowed disabled:opacity-40"
                  title="Clear terminal buffer"
                >
                  <X size={9} strokeWidth={2.4} aria-hidden="true" />
                  Clear
                </button>
              </div>
            </div>

            <div
              ref={terminalRef}
              onScroll={handleTerminalScroll}
              className="min-h-0 flex-1 overflow-y-auto bg-[#070b12] px-3 py-2 font-mono text-[10px] leading-[1.65]"
              role="log"
              aria-live="off"
              aria-label="Serial and LoRa terminal output"
            >
              {lines.length === 0 ? (
                <div className="flex h-full min-h-[150px] flex-col items-center justify-center gap-2 px-4 text-center">
                  <Terminal
                    size={20}
                    strokeWidth={1.6}
                    className="text-slate-700"
                    aria-hidden="true"
                  />
                  <p className="text-[10px] text-slate-500">
                    Waiting for telemetry frames...
                  </p>
                  <p className="max-w-[330px] text-[9px] leading-relaxed text-slate-700">
                    In SIM mode, $CAM lines are synthesized from each live
                    CarState update and LoRa RX lines mirror the packet bus.
                  </p>
                </div>
              ) : (
                lines.map((line) => (
                  <div
                    key={line.id}
                    className="flex items-start gap-2 whitespace-pre-wrap break-all rounded px-1 py-[1px] hover:bg-white/[0.025]"
                  >
                    <span className="shrink-0 select-none tabular-nums text-slate-600">
                      {formatClock(line.ts)}
                    </span>
                    <span
                      className={`w-[30px] shrink-0 select-none text-center text-[8.5px] font-bold leading-[1.9] ${sourceBadgeClass(
                        line,
                      )}`}
                    >
                      {line.source}
                    </span>
                    <span
                      className={
                        line.kind === "cam"
                          ? "text-cyan-100/90"
                          : loraTextClass(line.status)
                      }
                    >
                      {line.text}
                    </span>
                  </div>
                ))
              )}
            </div>

            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-line/70 bg-[#0a1019] px-3 py-1.5 font-mono text-[8px] uppercase tracking-[0.07em] text-slate-600">
              <span className="min-w-0 truncate">{terminalFooterNote}</span>
              <span className="inline-flex shrink-0 items-center gap-1.5">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    autoScroll ? "bg-emerald-400" : "bg-slate-600"
                  }`}
                  aria-hidden="true"
                />
                {autoScroll ? "Follow tail" : "Scroll paused"}
              </span>
            </div>
          </div>

          <div className="flex min-h-0 flex-col gap-3 overflow-y-auto">
            <form
              onSubmit={(event) => {
                void handleParseSubmit(event);
              }}
              className="rounded-xl border border-line/80 bg-[#0d1420]/75 p-3.5"
              aria-label="$CAM frame validator"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-cyan-400/20 bg-cyan-400/[0.07] text-cyan-300">
                    <Braces size={12} strokeWidth={2.1} aria-hidden="true" />
                  </span>
                  <h3 className="truncate text-[11.5px] font-semibold text-slate-100">
                    $CAM Frame Validator
                  </h3>
                </div>
                {parsedAt ? (
                  <span className="shrink-0 font-mono text-[8px] tabular-nums text-slate-600">
                    {formatShortClock(parsedAt)}
                  </span>
                ) : null}
              </div>

              <label
                htmlFor="cam-frame-input"
                className="mt-3 block font-mono text-[8px] font-semibold uppercase tracking-[0.12em] text-slate-500"
              >
                Frame Line
              </label>
              <input
                id="cam-frame-input"
                type="text"
                value={input}
                onChange={(event) => setInput(event.target.value)}
                spellCheck={false}
                autoComplete="off"
                autoCapitalize="off"
                placeholder="$CAM,42,POT,38,87,45*1A"
                className="mt-1.5 h-9 w-full rounded-md border border-line bg-[#070b12] px-2.5 font-mono text-[10px] text-cyan-100 outline-none transition-colors placeholder:text-slate-700 hover:border-slate-600 focus:border-cyan-400/60 focus:ring-2 focus:ring-cyan-400/25"
              />

              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => loadSample(VALID_SAMPLE_FRAME)}
                    className="inline-flex h-6 items-center rounded border border-emerald-400/25 bg-emerald-400/[0.05] px-1.5 font-mono text-[8px] font-medium tracking-[0.02em] text-emerald-300/85 transition-colors hover:border-emerald-400/50 hover:bg-emerald-400/10"
                    title="Load a frame with a valid XOR checksum"
                  >
                    Valid sample
                  </button>
                  <button
                    type="button"
                    onClick={() => loadSample(EXAMPLE_FRAME)}
                    className="inline-flex h-6 items-center rounded border border-rose-400/25 bg-rose-400/[0.05] px-1.5 font-mono text-[8px] font-medium tracking-[0.02em] text-rose-300/85 transition-colors hover:border-rose-400/50 hover:bg-rose-400/10"
                    title="Load a frame with a mismatched XOR checksum"
                  >
                    Bad XOR
                  </button>
                </div>

                <button
                  type="submit"
                  disabled={parsing}
                  className="control-btn control-btn-cyan h-7"
                  title="POST the frame to /api/hardware/parse-cam"
                >
                  {parsing ? (
                    <RefreshCw
                      size={11}
                      strokeWidth={2.2}
                      className="animate-spin"
                      aria-hidden="true"
                    />
                  ) : (
                    <Braces size={11} strokeWidth={2.2} aria-hidden="true" />
                  )}
                  {parsing ? "Parsing..." : "Parse"}
                </button>
              </div>

              <div className="mt-3 min-h-[132px] rounded-lg border border-line/70 bg-[#0a111b] p-2.5">
                {parseError ? (
                  <div className="flex items-start gap-2 rounded-md border border-rose-400/25 bg-rose-400/[0.05] px-2.5 py-2">
                    <CircleX
                      size={13}
                      className="mt-[1px] shrink-0 text-rose-300"
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div className="font-mono text-[8.5px] font-bold uppercase tracking-[0.1em] text-rose-300">
                        INVALID
                      </div>
                      <p className="mt-1 break-words text-[9.5px] leading-relaxed text-rose-200/80">
                        {parseError}
                      </p>
                    </div>
                  </div>
                ) : result ? (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[8px] font-semibold uppercase tracking-[0.12em] text-slate-500">
                        XOR Checksum
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[8.5px] font-bold uppercase tracking-[0.08em] ${
                          result.valid
                            ? "border-emerald-400/40 bg-emerald-400/10 text-emerald-300"
                            : "border-rose-400/45 bg-rose-400/10 text-rose-300"
                        }`}
                      >
                        {result.valid ? (
                          <CircleCheck
                            size={10}
                            strokeWidth={2.4}
                            aria-hidden="true"
                          />
                        ) : (
                          <CircleX
                            size={10}
                            strokeWidth={2.4}
                            aria-hidden="true"
                          />
                        )}
                        {result.valid ? "VALID" : "INVALID"}
                      </span>
                    </div>

                    {frame ? (
                      <>
                        <div className="mt-2 grid grid-cols-3 gap-1.5">
                          <div className="rounded-md border border-line/60 bg-[#070b12]/70 px-2 py-1.5">
                            <div className="font-mono text-[7px] uppercase tracking-[0.1em] text-slate-600">
                              SEQ
                            </div>
                            <div className="mt-0.5 font-mono text-[10.5px] font-semibold text-slate-100">
                              {frame.seq}
                            </div>
                          </div>
                          <div className="rounded-md border border-line/60 bg-[#070b12]/70 px-2 py-1.5">
                            <div className="font-mono text-[7px] uppercase tracking-[0.1em] text-slate-600">
                              LABEL
                            </div>
                            <div className="mt-0.5 font-mono text-[10.5px] font-semibold text-cyan-200">
                              {frame.label}
                            </div>
                          </div>
                          <div className="rounded-md border border-line/60 bg-[#070b12]/70 px-2 py-1.5">
                            <div className="font-mono text-[7px] uppercase tracking-[0.1em] text-slate-600">
                              DIST_CM
                            </div>
                            <div className="mt-0.5 font-mono text-[10.5px] font-semibold text-slate-100">
                              {formatFieldNumber(frame.dist_cm)}
                            </div>
                          </div>
                          <div className="rounded-md border border-line/60 bg-[#070b12]/70 px-2 py-1.5">
                            <div className="font-mono text-[7px] uppercase tracking-[0.1em] text-slate-600">
                              CONF_PCT
                            </div>
                            <div className="mt-0.5 font-mono text-[10.5px] font-semibold text-slate-100">
                              {formatFieldNumber(frame.conf_pct)}
                            </div>
                          </div>
                          <div className="rounded-md border border-line/60 bg-[#070b12]/70 px-2 py-1.5">
                            <div className="font-mono text-[7px] uppercase tracking-[0.1em] text-slate-600">
                              FPS_X10
                            </div>
                            <div className="mt-0.5 font-mono text-[10.5px] font-semibold text-slate-100">
                              {frame.fps_x10}
                            </div>
                            <div className="font-mono text-[7.5px] text-slate-600">
                              {Number.isFinite(frame.fps)
                                ? `${frame.fps.toFixed(1)} fps`
                                : "-- fps"}
                            </div>
                          </div>
                          <div className="rounded-md border border-line/60 bg-[#070b12]/70 px-2 py-1.5">
                            <div className="font-mono text-[7px] uppercase tracking-[0.1em] text-slate-600">
                              XOR
                            </div>
                            <div
                              className={`mt-0.5 font-mono text-[10.5px] font-semibold ${
                                frame.checksum_ok
                                  ? "text-emerald-300"
                                  : "text-rose-300"
                              }`}
                            >
                              {frame.checksum}
                            </div>
                            <div className="font-mono text-[7.5px] text-slate-600">
                              exp {frame.checksum_expected}
                            </div>
                          </div>
                        </div>

                        <div
                          className={`mt-2 flex items-center gap-1.5 font-mono text-[8.5px] ${
                            frame.checksum_ok
                              ? "text-emerald-300/75"
                              : "text-rose-300/85"
                          }`}
                        >
                          {frame.checksum_ok ? (
                            <Check
                              size={10}
                              strokeWidth={2.6}
                              aria-hidden="true"
                            />
                          ) : (
                            <CircleX
                              size={10}
                              strokeWidth={2.4}
                              aria-hidden="true"
                            />
                          )}
                          <span>
                            {frame.checksum_ok
                              ? `XOR ${frame.checksum} matches payload`
                              : `XOR mismatch: expected ${frame.checksum_expected}, received ${frame.checksum}`}
                          </span>
                        </div>
                      </>
                    ) : null}

                    {result.error && !result.frame ? (
                      <p className="mt-2 break-words text-[9px] leading-relaxed text-rose-300/85">
                        {result.error}
                      </p>
                    ) : null}
                  </>
                ) : (
                  <div className="flex h-full min-h-[108px] flex-col items-center justify-center gap-1.5 text-center">
                    <Braces
                      size={17}
                      strokeWidth={1.6}
                      className="text-slate-700"
                      aria-hidden="true"
                    />
                    <p className="text-[9.5px] text-slate-500">
                      Enter a frame and press Parse
                    </p>
                    <p className="font-mono text-[8px] text-slate-700">
                      Decoded fields and XOR status appear here
                    </p>
                  </div>
                )}
              </div>
            </form>

            <div className="rounded-xl border border-line/80 bg-[#0d1420]/75 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-slate-500/25 bg-slate-500/[0.07] text-slate-300">
                    <Code2 size={12} strokeWidth={2.1} aria-hidden="true" />
                  </span>
                  <h3 className="truncate text-[11.5px] font-semibold text-slate-100">
                    Frame Protocol
                  </h3>
                </div>
                <span className="shrink-0 font-mono text-[8px] uppercase tracking-[0.08em] text-slate-600">
                  115200 baud
                </span>
              </div>

              <code className="mt-2.5 block break-all rounded-md border border-line/70 bg-[#070b12] px-2.5 py-2 font-mono text-[9px] leading-relaxed text-cyan-200/85">
                $CAM,&lt;seq&gt;,&lt;label&gt;,&lt;dist_cm&gt;,&lt;conf_pct&gt;,&lt;fps_x10&gt;*&lt;xor_hex&gt;
              </code>

              <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                {CAM_LABELS.map((label) => (
                  <span
                    key={label}
                    className="inline-flex items-center rounded border border-line bg-[#0b111c] px-1.5 py-0.5 font-mono text-[8px] font-semibold tracking-[0.08em] text-slate-300"
                  >
                    {label}
                  </span>
                ))}
                <span className="font-mono text-[8px] uppercase tracking-[0.08em] text-slate-600">
                  labels
                </span>
              </div>

              <p className="mt-2.5 text-[9.5px] leading-relaxed text-slate-500">
                Checksum is an 8-bit XOR over the ASCII payload between{" "}
                <code className="font-mono text-slate-400">$</code> and{" "}
                <code className="font-mono text-slate-400">*</code>. Frames
                failing XOR are dropped by the serial bridge before reaching
                the verifier.
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
