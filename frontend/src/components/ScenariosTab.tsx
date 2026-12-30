import { useState } from "react";
import {
  Activity,
  CameraOff,
  GitBranch,
  Layers,
  Network,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Zap,
  type LucideIcon,
} from "lucide-react";

export type ScenarioName =
  | "normal_confirmation"
  | "relay_flood"
  | "other_lane_disagree"
  | "false_stain"
  | "camera_stall"
  | "multihop_relay_chain";

export interface ScenariosTabProps {
  onRunScenario: (name: ScenarioName) => Promise<boolean>;
  onInjectFake: () => void;
  onInjectDrift: () => void;
  onResetSession: () => Promise<void>;
}

interface ScenarioTone {
  iconBox: string;
  cardAccent: string;
  tag: string;
  outcomeBox: string;
  outcomeText: string;
}

const TONES: Record<
  "emerald" | "amber" | "violet" | "rose" | "orange" | "cyan",
  ScenarioTone
> = {
  emerald: {
    iconBox:
      "border-emerald-400/25 bg-emerald-400/[0.08] text-emerald-300",
    cardAccent: "border-l-emerald-400/70",
    tag: "border-emerald-400/25 bg-emerald-400/[0.07] text-emerald-300/90",
    outcomeBox: "border-emerald-400/25 bg-emerald-400/[0.06]",
    outcomeText: "text-emerald-300",
  },
  amber: {
    iconBox: "border-amber-400/25 bg-amber-400/[0.08] text-amber-300",
    cardAccent: "border-l-amber-400/70",
    tag: "border-amber-400/25 bg-amber-400/[0.07] text-amber-300/90",
    outcomeBox: "border-amber-400/25 bg-amber-400/[0.06]",
    outcomeText: "text-amber-300",
  },
  violet: {
    iconBox: "border-violet-400/25 bg-violet-400/[0.08] text-violet-300",
    cardAccent: "border-l-violet-400/70",
    tag: "border-violet-400/25 bg-violet-400/[0.07] text-violet-300/90",
    outcomeBox: "border-violet-400/25 bg-violet-400/[0.06]",
    outcomeText: "text-violet-300",
  },
  rose: {
    iconBox: "border-rose-400/25 bg-rose-400/[0.08] text-rose-300",
    cardAccent: "border-l-rose-400/70",
    tag: "border-rose-400/25 bg-rose-400/[0.07] text-rose-300/90",
    outcomeBox: "border-rose-400/25 bg-rose-400/[0.06]",
    outcomeText: "text-rose-300",
  },
  orange: {
    iconBox: "border-orange-400/25 bg-orange-400/[0.08] text-orange-300",
    cardAccent: "border-l-orange-400/70",
    tag: "border-orange-400/25 bg-orange-400/[0.07] text-orange-300/90",
    outcomeBox: "border-orange-400/25 bg-orange-400/[0.06]",
    outcomeText: "text-orange-300",
  },
  cyan: {
    iconBox: "border-cyan-400/25 bg-cyan-400/[0.08] text-cyan-300",
    cardAccent: "border-l-cyan-400/70",
    tag: "border-cyan-400/25 bg-cyan-400/[0.07] text-cyan-300/90",
    outcomeBox: "border-cyan-400/25 bg-cyan-400/[0.06]",
    outcomeText: "text-cyan-300",
  },
};

interface ScenarioDefinition {
  id: ScenarioName;
  index: string;
  tag: string;
  description: string;
  proves: string;
  outcome: string;
  tone: ScenarioTone;
  icon: LucideIcon;
}

const SCENARIOS: readonly ScenarioDefinition[] = [
  {
    id: "normal_confirmation",
    index: "01",
    tag: "Baseline",
    description:
      "Car A flags a hazard and Car B independently confirms it from the same lane, so two origins count.",
    proves: "Evidence Lineage",
    outcome: "CANDIDATE → VERIFIED",
    tone: TONES.emerald,
    icon: ShieldCheck,
  },
  {
    id: "relay_flood",
    index: "02",
    tag: "Dedup stress",
    description:
      "Nine relayed copies of Car A's report flood the channel, yet every copy traces back to one origin.",
    proves: "Origin-Aware Deduplication",
    outcome: "Stays 1/9 CANDIDATE",
    tone: TONES.amber,
    icon: Network,
  },
  {
    id: "other_lane_disagree",
    index: "03",
    tag: "Coverage aware",
    description:
      "Car B is in Lane 2 when Car A flags a Lane 1 hazard; the other-lane CLR report is not a contradiction.",
    proves: "Coverage-Aware Contradiction",
    outcome: "0 Contradictions",
    tone: TONES.violet,
    icon: GitBranch,
  },
  {
    id: "false_stain",
    index: "04",
    tag: "Adversarial",
    description:
      "A forged alert with a bad integrity tag tries to frame an honest vehicle and smear its trust score.",
    proves: "Integrity-Gated Trust",
    outcome: "Forged Alert Rejected",
    tone: TONES.rose,
    icon: ShieldAlert,
  },
  {
    id: "camera_stall",
    index: "05",
    tag: "Sensor fault",
    description:
      "Car A's camera stalls below 1 FPS mid-hazard, tripping Abstain Guard so its reports stop counting.",
    proves: "Abstain Guard",
    outcome: "Drops to UNCERTAIN",
    tone: TONES.orange,
    icon: CameraOff,
  },
  {
    id: "multihop_relay_chain",
    index: "06",
    tag: "Multi-hop",
    description:
      "Car A detects a pothole; relays propagate A → C (hop 1) → D (hop 2) → B (hop 3). All 3 relays are deduped (origin A). When B independently sees the pothole, it adds a 2nd source and upgrades to VERIFIED.",
    proves: "Origin Lineage Across Hops",
    outcome: "3 Hops Deduped → Verified by B",
    tone: TONES.cyan,
    icon: GitBranch,
  },
];

export function ScenariosTab({
  onRunScenario,
  onInjectFake,
  onInjectDrift,
  onResetSession,
}: ScenariosTabProps) {
  const [pendingScenario, setPendingScenario] = useState<ScenarioName | null>(
    null,
  );
  const [resetting, setResetting] = useState(false);

  async function handleRunScenario(id: ScenarioName): Promise<void> {
    if (pendingScenario) return;
    setPendingScenario(id);
    try {
      await onRunScenario(id);
    } catch {
      // App.tsx surfaces the failure as a toast; keep the runner interactive.
    } finally {
      setPendingScenario(null);
    }
  }

  async function handleResetSession(): Promise<void> {
    if (resetting) return;
    setResetting(true);
    try {
      await onResetSession();
    } catch {
      // App.tsx surfaces the failure as a toast.
    } finally {
      setResetting(false);
    }
  }

  const busy = pendingScenario !== null || resetting;

  return (
    <section
      className="console-card flex min-h-0 flex-1 flex-col overflow-hidden"
      aria-label="Scenario runner"
    >
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-line/80 px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-amber-400/20 bg-amber-400/[0.07] text-amber-300">
            <Layers size={13} strokeWidth={2.1} aria-hidden="true" />
          </span>
          <div className="flex min-w-0 items-baseline gap-2.5">
            <h2 className="whitespace-nowrap text-[12.5px] font-semibold tracking-[-0.005em] text-slate-100">
              Scenarios
            </h2>
            <span className="hidden truncate font-mono text-[9px] uppercase tracking-[0.16em] text-slate-500 md:inline">
              One-click demo &amp; test runner
            </span>
          </div>
        </div>
        <span className="shrink-0 whitespace-nowrap rounded border border-line bg-[#0b111c] px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-[0.12em] text-slate-500">
          6 core cases
        </span>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto p-3.5">
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {SCENARIOS.map((scenario) => {
            const Icon = scenario.icon;
            const isPending = pendingScenario === scenario.id;
            const tone = scenario.tone;

            return (
              <article
                key={scenario.id}
                className={`flex min-h-[198px] flex-col rounded-xl border border-l-2 border-line/80 ${tone.cardAccent} bg-[#0d1420]/85 p-3.5 transition-colors duration-150 hover:border-slate-600/70 hover:border-l-slate-400/60`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${tone.iconBox}`}
                    >
                      <Icon size={15} strokeWidth={2} aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-[7.5px] font-semibold tracking-[0.12em] text-slate-600">
                          {scenario.index}
                        </span>
                        <span
                          className={`inline-flex h-[15px] items-center rounded border px-1 font-mono text-[7px] font-semibold uppercase leading-none tracking-[0.08em] ${tone.tag}`}
                        >
                          {scenario.tag}
                        </span>
                      </div>
                      <h3
                        className="mt-1 truncate font-mono text-[11.5px] font-semibold leading-none tracking-[-0.01em] text-slate-100"
                        title={scenario.id}
                      >
                        {scenario.id}
                      </h3>
                    </div>
                  </div>
                </div>

                <p className="mt-2.5 text-[10.5px] leading-[1.5] text-slate-400">
                  {scenario.description}
                </p>

                <div className="mt-3 grid grid-cols-2 gap-2">
                  <div className="min-w-0 rounded-md border border-line/70 bg-[#0b111c]/65 px-2 py-1.5">
                    <div className="font-mono text-[7px] font-medium uppercase tracking-[0.1em] text-slate-600">
                      IEEE Improvement
                    </div>
                    <div className="mt-1 text-[9.5px] font-semibold leading-[1.3] text-slate-200">
                      {scenario.proves}
                    </div>
                  </div>
                  <div
                    className={`min-w-0 rounded-md border px-2 py-1.5 ${tone.outcomeBox}`}
                  >
                    <div className="font-mono text-[7px] font-medium uppercase tracking-[0.1em] text-slate-500">
                      Expected Outcome
                    </div>
                    <div
                      className={`mt-1 font-mono text-[9px] font-semibold leading-[1.35] ${tone.outcomeText}`}
                    >
                      {scenario.outcome}
                    </div>
                  </div>
                </div>

                <div className="mt-auto pt-3">
                  <button
                    type="button"
                    onClick={() => {
                      void handleRunScenario(scenario.id);
                    }}
                    disabled={busy}
                    className="control-btn w-full border-cyan-400/35 bg-cyan-400/10 text-cyan-200 hover:border-cyan-300/60 hover:bg-cyan-400/20 hover:text-cyan-50"
                    title={`Load ${scenario.id} and start the simulator`}
                  >
                    {isPending ? (
                      <RefreshCw
                        size={11}
                        strokeWidth={2.2}
                        className="animate-spin"
                        aria-hidden="true"
                      />
                    ) : (
                      <Play
                        size={11}
                        strokeWidth={2.5}
                        className="fill-current"
                        aria-hidden="true"
                      />
                    )}
                    {isPending ? "Loading Scenario..." : "Load & Run Scenario"}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </div>

      <footer className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-line/70 bg-[#0a1019]/65 px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-rose-400/20 bg-rose-400/[0.06] text-rose-300">
            <Zap size={13} strokeWidth={2} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <div className="font-mono text-[9px] font-semibold uppercase tracking-[0.12em] text-slate-300">
              Fault Injection
            </div>
            <div className="mt-0.5 text-[9.5px] text-slate-600">
              Mutate the active run without switching scenarios.
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            className="control-btn control-btn-amber"
            onClick={onInjectFake}
            disabled={pendingScenario !== null}
            title="Inject a fabricated alert with a bad integrity tag"
          >
            <ShieldAlert size={12} strokeWidth={2.2} aria-hidden="true" />
            Inject Fake Alert
          </button>
          <button
            type="button"
            className="control-btn control-btn-rose"
            onClick={onInjectDrift}
            disabled={pendingScenario !== null}
            title="Trigger temporary encoder/GPS drift on a vehicle"
          >
            <Activity size={12} strokeWidth={2.2} aria-hidden="true" />
            Simulate Drift
          </button>
          <button
            type="button"
            className="control-btn control-btn-neutral"
            onClick={() => {
              void handleResetSession();
            }}
            disabled={busy}
            title="Clear telemetry, hazards, packets, and the live session"
          >
            {resetting ? (
              <RefreshCw
                size={11}
                strokeWidth={2.2}
                className="animate-spin"
                aria-hidden="true"
              />
            ) : (
              <RotateCcw size={11} strokeWidth={2.3} aria-hidden="true" />
            )}
            {resetting ? "Resetting..." : "Reset Session"}
          </button>
        </div>
      </footer>
    </section>
  );
}
