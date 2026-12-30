import {
  Activity,
  ChartColumn,
  GitBranch,
  Layers,
  Monitor,
  Pause,
  Play,
  Plus,
  Minus,
  Radar,
  RotateCcw,
  ShieldAlert,
  Terminal,
  type LucideIcon,
} from "lucide-react";
import type {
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
  onSetCarCount: (count: number) => void;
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

function CarBadge({ id, online, isVirtual }: { id: string; online: boolean; isVirtual?: boolean }) {
  const isHW = !isVirtual;
  const isA = id === "A";
  const isB = id === "B";
  const accentDot = isA ? "bg-cyan-400" : isB ? "bg-emerald-400" : "bg-slate-400";
  const accentText = isA ? "text-cyan-300" : isB ? "text-emerald-300" : "text-slate-300";
  const tag = isHW ? "HW" : "SIM";
  const tagClass = isHW
    ? "bg-cyan-400/15 text-cyan-300 border-cyan-400/30"
    : "bg-slate-500/15 text-slate-300 border-slate-500/30";

  return (
    <div
      className={`inline-flex h-7 items-center gap-1.5 rounded-md border px-2 font-mono text-[9.5px] tracking-[0.06em] transition-colors ${
        online
          ? "border-line bg-[#0d1522] text-slate-200"
          : "border-line/70 bg-transparent text-slate-500"
      }`}
      title={`Car ${id} (${tag}) telemetry link ${online ? "online" : "offline"}`}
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
      <span
        className={`inline-flex h-4 min-w-[28px] items-center justify-center rounded border px-1 font-mono text-[7px] font-semibold uppercase leading-none tracking-[0.04em] ${tagClass}`}
      >
        {tag}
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
  onSetCarCount,
}: TopBarProps) {
  const connection = CONNECTION_META[connectionStatus];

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
            {state.cars.slice(0, 4).map((car) => (
              <CarBadge
                key={car.id}
                id={car.id}
                online={true}
                isVirtual={car.is_virtual}
              />
            ))}
            {state.cars.length > 4 && (
              <span
                className="inline-flex h-7 items-center gap-1.5 rounded-md border border-line/70 bg-transparent px-2 font-mono text-[9.5px] tracking-[0.06em] text-slate-500"
                title={`${state.cars.length - 4} additional virtual vehicles`}
              >
                <span className="relative flex h-1.5 w-1.5 items-center justify-center">
                  <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-slate-500/50" />
                </span>
                <span>+{state.cars.length - 4} SIM</span>
              </span>
            )}
          </div>

          <div className="hidden h-5 w-px bg-line sm:block" aria-hidden="true" />

          {/* Car count stepper */}
          <div
            className="flex items-center gap-1 rounded-lg border border-line bg-[#0b111c] p-0.5"
            role="group"
            aria-label="Vehicle count"
          >
            <button
              type="button"
              onClick={() => onSetCarCount(Math.max(2, (state.car_count ?? 2) - 1))}
              disabled={state.car_count <= 2}
              className="control-btn p-1.5 w-7 h-7 disabled:opacity-40 disabled:cursor-not-allowed"
              title="Decrease vehicle count"
              aria-label="Decrease vehicle count"
            >
              <Minus size={11} strokeWidth={2.5} />
            </button>
            <span className="w-10 text-center font-mono text-[10px] font-semibold text-slate-100">
              {state.car_count ?? 2}
            </span>
            <button
              type="button"
              onClick={() => onSetCarCount(Math.min(8, (state.car_count ?? 2) + 1))}
              disabled={state.car_count >= 8}
              className="control-btn p-1.5 w-7 h-7 disabled:opacity-40 disabled:cursor-not-allowed"
              title="Increase vehicle count"
              aria-label="Increase vehicle count"
            >
              <Plus size={11} strokeWidth={2.5} />
            </button>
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
