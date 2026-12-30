import {
  Activity,
  ChartColumn,
  GitBranch,
  Layers,
  Monitor,
  Pause,
  Play,
  Radar,
  RotateCcw,
  ShieldAlert,
  Terminal,
  type LucideIcon,
} from "lucide-react";
import type {
  CarId,
  ConnectionStatus,
  DashboardState,
  DashboardTab,
  DataSourceMode,
} from "../types";

export interface TopBarProps {
  state: DashboardState;
  connectionStatus: ConnectionStatus;
  activeTab: DashboardTab;
  onTabChange: (tab: DashboardTab) => void;
  onStart: () => void;
  onPause: () => void;
  onReset: () => void;
  onInjectFake: () => void;
  onInjectDrift: () => void;
  onModeChange: (mode: DataSourceMode) => void;
}

interface TabItem {
  id: DashboardTab;
  label: string;
  icon: LucideIcon;
}

export const TAB_ITEMS: readonly TabItem[] = [
  { id: "live", label: "Live Monitor", icon: Monitor },
  { id: "lineage", label: "Lineage Graph", icon: GitBranch },
  { id: "scenarios", label: "Scenarios", icon: Layers },
  { id: "metrics", label: "Metrics", icon: ChartColumn },
  { id: "hardware", label: "Hardware Console", icon: Terminal },
];

const MODES: readonly {
  id: DataSourceMode;
  activeClass: string;
}[] = [
  {
    id: "SIM",
    activeClass:
      "bg-cyan-400/15 text-cyan-200 shadow-[inset_0_0_0_1px_rgba(34,211,238,0.28)]",
  },
  {
    id: "LIVE",
    activeClass:
      "bg-emerald-400/15 text-emerald-200 shadow-[inset_0_0_0_1px_rgba(52,211,153,0.28)]",
  },
  {
    id: "REPLAY",
    activeClass:
      "bg-violet-400/15 text-violet-200 shadow-[inset_0_0_0_1px_rgba(167,139,250,0.28)]",
  },
];

const CONNECTION_META: Record<
  ConnectionStatus,
  { label: string; dotClass: string; textClass: string; ping: boolean }
> = {
  CONNECTED: {
    label: "CONNECTED",
    dotClass: "bg-emerald-400",
    textClass: "text-emerald-300",
    ping: true,
  },
  RECONNECTING: {
    label: "RECONNECTING",
    dotClass: "bg-amber-400 animate-pulse",
    textClass: "text-amber-300",
    ping: false,
  },
  OFFLINE: {
    label: "OFFLINE",
    dotClass: "bg-rose-500",
    textClass: "text-rose-300",
    ping: false,
  },
};

function CarBadge({ id, online }: { id: CarId; online: boolean }) {
  const accentDot = id === "A" ? "bg-cyan-400" : "bg-emerald-400";
  const accentText = id === "A" ? "text-cyan-300" : "text-emerald-300";

  return (
    <div
      className={`inline-flex h-7 items-center gap-1.5 rounded-md border px-2 font-mono text-[9.5px] tracking-[0.06em] transition-colors ${
        online
          ? "border-line bg-[#0d1522] text-slate-200"
          : "border-line/70 bg-transparent text-slate-500"
      }`}
      title={`Car ${id} telemetry link ${online ? "online" : "offline"}`}
    >
      <span className="relative flex h-1.5 w-1.5 items-center justify-center">
        {online ? (
          <span
            className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-50 ${accentDot}`}
          />
        ) : null}
        <span
          className={`relative inline-flex h-1.5 w-1.5 rounded-full ${
            online ? accentDot : "bg-slate-600"
          }`}
        />
      </span>
      <span>CAR {id}</span>
      <span className={online ? accentText : "text-slate-600"}>
        {online ? "ONLINE" : "OFFLINE"}
      </span>
    </div>
  );
}

export function TopBar({
  state,
  connectionStatus,
  activeTab,
  onTabChange,
  onStart,
  onPause,
  onReset,
  onInjectFake,
  onInjectDrift,
  onModeChange,
}: TopBarProps) {
  const connection = CONNECTION_META[connectionStatus];
  const onlineCars = new Set(state.cars.map((car) => car.id));

  return (
    <header className="relative z-30 shrink-0 border-b border-line/90 bg-[#0a101a]/95 shadow-[0_12px_32px_-24px_rgba(0,0,0,0.95)] backdrop-blur-md">
      <div className="flex h-[52px] items-center justify-between gap-3 px-3 sm:px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-cyan-400/25 bg-cyan-400/[0.08] text-cyan-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
            <Radar size={17} strokeWidth={2.1} aria-hidden="true" />
          </div>

          <div className="min-w-0">
            <h1 className="truncate text-[13px] font-semibold tracking-[-0.01em] text-slate-100">
              Trust-Based V2V Hazard Detection{" "}
              <span className="font-normal text-slate-500">&amp;</span>{" "}
              Verification
            </h1>
            <div className="mt-0.5 flex items-center gap-2 whitespace-nowrap font-mono text-[9px] uppercase tracking-[0.18em]">
              <span
                className="inline-flex items-center gap-1.5"
                role="status"
                aria-live="polite"
                aria-label={`WebSocket ${connection.label}`}
              >
                <span className="relative flex h-1.5 w-1.5 items-center justify-center">
                  {connection.ping ? (
                    <span
                      className={`absolute inline-flex h-full w-full animate-status-ping rounded-full ${connection.dotClass}`}
                    />
                  ) : null}
                  <span
                    className={`relative inline-flex h-1.5 w-1.5 rounded-full ${connection.dotClass}`}
                  />
                </span>
                <span className={`font-semibold ${connection.textClass}`}>
                  {connection.label}
                </span>
              </span>
              <span className="hidden text-slate-700 xl:inline">/</span>
              <span className="hidden text-slate-500 xl:inline">
                WebSocket Telemetry
              </span>
              <span className="hidden text-slate-700 xl:inline">/</span>
              <span className="hidden text-slate-600 xl:inline">Phase 1</span>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2.5">
          <div className="flex items-center gap-1.5" aria-label="Vehicle links">
            <CarBadge id="A" online={onlineCars.has("A")} />
            <CarBadge id="B" online={onlineCars.has("B")} />
          </div>

          <div className="hidden h-5 w-px bg-line sm:block" aria-hidden="true" />

          <div
            className="flex items-center rounded-lg border border-line bg-[#0b111c] p-0.5"
            role="group"
            aria-label="Data source mode"
          >
            {MODES.map((mode) => {
              const isActive = state.mode === mode.id;
              return (
                <button
                  key={mode.id}
                  type="button"
                  aria-pressed={isActive}
                  title={`Switch data source to ${mode.id}`}
                  onClick={() => {
                    if (!isActive) onModeChange(mode.id);
                  }}
                  className={`mode-btn ${
                    isActive
                      ? mode.activeClass
                      : "text-slate-500 hover:text-slate-200"
                  }`}
                >
                  {mode.id}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="border-t border-line/70">
        <div className="flex h-[46px] items-center justify-between gap-3 px-3 sm:px-4">
          <div className="flex min-w-0 shrink-0 items-center gap-1.5">
            <button
              type="button"
              className="control-btn control-btn-cyan"
              onClick={onStart}
              title="Start simulator loop"
            >
              <Play size={11} strokeWidth={2.5} className="fill-current" />
              Start
            </button>
            <button
              type="button"
              className="control-btn control-btn-neutral"
              onClick={onPause}
              title="Pause simulator loop"
            >
              <Pause size={11} strokeWidth={2.5} />
              Pause
            </button>
            <button
              type="button"
              className="control-btn control-btn-neutral"
              onClick={onReset}
              title="Reset simulator run"
            >
              <RotateCcw size={11} strokeWidth={2.4} />
              Reset
            </button>

            <div
              className="mx-1 h-5 w-px shrink-0 bg-line"
              aria-hidden="true"
            />

            <button
              type="button"
              className="control-btn control-btn-amber"
              onClick={onInjectFake}
              title="Inject a fabricated alert with a bad integrity tag"
            >
              <ShieldAlert size={12} strokeWidth={2.2} />
              Inject Fake Alert
            </button>
            <button
              type="button"
              className="control-btn control-btn-rose"
              onClick={onInjectDrift}
              title="Trigger temporary encoder/GPS drift on a vehicle"
            >
              <Activity size={12} strokeWidth={2.2} />
              Simulate Drift
            </button>
          </div>

          <nav
            aria-label="Dashboard sections"
            className="flex shrink-0 items-center gap-0.5 rounded-lg border border-line/80 bg-[#0b111c]/80 p-0.5"
          >
            {TAB_ITEMS.map(({ id, label, icon: Icon }) => {
              const isActive = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => onTabChange(id)}
                  aria-current={isActive ? "page" : undefined}
                  aria-label={label}
                  title={label}
                  className={`top-tab ${isActive ? "top-tab-active" : ""}`}
                >
                  <Icon
                    size={13}
                    strokeWidth={isActive ? 2.2 : 1.8}
                    className={isActive ? "text-cyan-300" : "text-slate-500"}
                    aria-hidden="true"
                  />
                  <span className="hidden xl:inline">{label}</span>
                </button>
              );
            })}
          </nav>
        </div>
      </div>
    </header>
  );
}
