import { useCallback, useEffect, useRef, useState } from "react";
import { Gauge } from "lucide-react";
import { CarTelemetryCard } from "./components/CarTelemetryCard";
import { HardwareConsoleTab } from "./components/HardwareConsoleTab";
import { LineageGraphTab } from "./components/LineageGraphTab";
import { LineagePanel } from "./components/LineagePanel";
import { MetricsTab } from "./components/MetricsTab";
import { PacketLogDrawer } from "./components/PacketLogDrawer";
import { ScenariosTab, type ScenarioName } from "./components/ScenariosTab";
import { TopBar } from "./components/TopBar";
import { VirtualTrack } from "./components/VirtualTrack";
import { useV2VSocket } from "./hooks/useV2VSocket";
import type {
  CarState,
  DashboardTab,
  DataSourceMode,
} from "./types";

interface Feedback {
  tone: "success" | "error";
  message: string;
}

const IMU_HISTORY_LENGTH = 30;

function TelemetrySidebar({
  cars,
  histories,
}: {
  cars: CarState[];
  histories: Record<string, number[]>;
}) {
  const sortedCars = [...cars].sort((a, b) => a.id.localeCompare(b.id));

  return (
    <aside
      className="console-card flex h-full min-h-0 flex-col overflow-hidden"
      aria-label="Car telemetry"
    >
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-line/80 px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-cyan-400/20 bg-cyan-400/[0.07] text-cyan-300">
            <Gauge size={13} strokeWidth={2.1} aria-hidden="true" />
          </span>
          <h2 className="truncate whitespace-nowrap text-[12.5px] font-semibold tracking-[-0.005em] text-slate-100">
            Car Telemetry
          </h2>
        </div>
        <span className="shrink-0 whitespace-nowrap rounded border border-line bg-[#0b111c] px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-[0.12em] text-slate-500">
          <span className="text-slate-300">{cars.length}</span> online
        </span>
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2">
        {sortedCars.map((car) => (
          <CarTelemetryCard
            key={car.id}
            carId={car.id}
            car={car}
            history={histories[car.id] ?? []}
          />
        ))}
      </div>
    </aside>
  );
}

function errorDetail(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

export default function App() {
  const {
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
  } = useV2VSocket();

  const [activeTab, setActiveTab] = useState<DashboardTab>("live");
  const [selectedHazardUid, setSelectedHazardUid] = useState<string | null>(
    null,
  );
  const [packetLogOpen, setPacketLogOpen] = useState(false);
  const [imuHistory, setImuHistory] = useState<Record<string, number[]>>(() => ({}));
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const feedbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const pushFeedback = useCallback((next: Feedback) => {
    if (feedbackTimer.current) clearTimeout(feedbackTimer.current);
    setFeedback(next);
    feedbackTimer.current = setTimeout(
      () => setFeedback(null),
      next.tone === "error" ? 5000 : 2400,
    );
  }, []);

  useEffect(
    () => () => {
      if (feedbackTimer.current) clearTimeout(feedbackTimer.current);
    },
    [],
  );

  // Keep 30 IMU Z-axis readings per car, appending once per incoming frame.
  useEffect(() => {
    if (state.cars.length === 0) {
      setImuHistory((previous) =>
        Object.keys(previous).length === 0 ? previous : {},
      );
      return;
    }

    setImuHistory((previous) => {
      const next: Record<string, number[]> = { ...previous };
      let changed = false;

      for (const car of state.cars) {
        const carId = car.id;
        const reading = Number.isFinite(car.imu_peak_g)
          ? Math.max(0, car.imu_peak_g)
          : 0;
        const history = previous[carId] ?? [];
        next[carId] = [...history, reading].slice(-IMU_HISTORY_LENGTH);
        changed = true;
      }

      // Remove history for cars that are no longer present
      for (const carId of Object.keys(previous)) {
        if (!state.cars.some((c) => c.id === carId)) {
          delete next[carId];
          changed = true;
        }
      }

      return changed ? next : previous;
    });
  }, [state]);

  // Keep a valid selection: retain the clicked hazard while it exists, then
  // fall back to the most recent active hazard (or most recent hazard).
  useEffect(() => {
    setSelectedHazardUid((current) => {
      if (
        current &&
        state.hazards.some((hazard) => hazard.uid === current)
      ) {
        return current;
      }

      for (let index = state.hazards.length - 1; index >= 0; index -= 1) {
        const candidate = state.hazards[index];
        if (candidate.state !== "EXPIRED") return candidate.uid;
      }

      return state.hazards.length > 0
        ? state.hazards[state.hazards.length - 1].uid
        : null;
    });
  }, [state.hazards]);

  const selectedHazard =
    state.hazards.find((hazard) => hazard.uid === selectedHazardUid) ?? null;

  const runCommand = useCallback(
    async (
      action: () => Promise<void>,
      successMessage: string,
      failurePrefix: string,
    ) => {
      try {
        await action();
        pushFeedback({ tone: "success", message: successMessage });
      } catch (error) {
        const detail =
          error instanceof Error && error.message
            ? error.message
            : "Request failed";
        pushFeedback({
          tone: "error",
          message: `${failurePrefix}: ${detail}`,
        });
      }
    },
    [pushFeedback],
  );

  const handleModeChange = useCallback(
    (mode: DataSourceMode) => {
      void runCommand(
        () => setMode(mode),
        `Mode set to ${mode}`,
        "Could not switch mode",
      );
    },
    [runCommand, setMode],
  );

  const handleStart = useCallback(() => {
    void runCommand(startSim, "Simulation started", "Could not start simulation");
  }, [runCommand, startSim]);

  const handlePause = useCallback(() => {
    void runCommand(pauseSim, "Simulation paused", "Could not pause simulation");
  }, [pauseSim, runCommand]);

  const handleReset = useCallback(() => {
    void runCommand(resetSim, "Simulation reset", "Could not reset simulation");
  }, [resetSim, runCommand]);

  const handleInjectFake = useCallback(() => {
    void runCommand(
      injectFake,
      "Fake alert injected",
      "Fake alert injection failed",
    );
  }, [injectFake, runCommand]);

  const handleInjectDrift = useCallback(() => {
    void runCommand(
      injectDrift,
      "Drift injection triggered",
      "Drift injection failed",
    );
  }, [injectDrift, runCommand]);

  const handleRunScenario = useCallback(
    async (name: ScenarioName): Promise<boolean> => {
      try {
        await loadScenario(name);
      } catch (error) {
        pushFeedback({
          tone: "error",
          message: `Could not load ${name}: ${errorDetail(error, "Request failed")}`,
        });
        return false;
      }

      setSelectedHazardUid(null);

      try {
        await startSim();
      } catch (error) {
        pushFeedback({
          tone: "error",
          message: `${name} loaded, but start failed: ${errorDetail(
            error,
            "Request failed",
          )}`,
        });
        return false;
      }

      setActiveTab("live");
      pushFeedback({
        tone: "success",
        message: `Scenario loaded and running: ${name}`,
      });
      return true;
    },
    [loadScenario, pushFeedback, startSim],
  );

  const handleResetSession = useCallback(async (): Promise<void> => {
    try {
      await resetSession();
      setSelectedHazardUid(null);
      setPacketLogOpen(false);
      setImuHistory({ A: [], B: [] });
      pushFeedback({ tone: "success", message: "Session reset" });
    } catch (error) {
      pushFeedback({
        tone: "error",
        message: `Could not reset session: ${errorDetail(error, "Request failed")}`,
      });
      throw error;
    }
  }, [pushFeedback, resetSession]);

  const handleSelectHazard = useCallback((uid: string) => {
    setSelectedHazardUid(uid);
  }, []);

  const handleTogglePacketLog = useCallback(() => {
    setPacketLogOpen((current) => !current);
  }, []);

  return (
    <div className="flex h-screen min-h-0 w-full flex-col overflow-hidden bg-canvas text-slate-200">
      <TopBar
        state={state}
        connectionStatus={connectionStatus}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        onStart={handleStart}
        onPause={handlePause}
        onReset={handleReset}
        onInjectFake={handleInjectFake}
        onInjectDrift={handleInjectDrift}
        onModeChange={handleModeChange}
        onSetCarCount={setCarCount}
      />

      <main className="flex min-h-0 flex-1 flex-col px-3 pb-3 pt-3 sm:px-4 sm:pb-4 sm:pt-3.5">
        {activeTab === "live" ? (
          <div className="flex min-h-0 flex-1 flex-col gap-3">
            <div className="grid min-h-0 flex-1 grid-cols-[minmax(180px,0.82fr)_minmax(0,2.55fr)_minmax(220px,0.95fr)] gap-3">
              <div className="min-h-0 min-w-0">
                <TelemetrySidebar cars={state.cars} histories={imuHistory} />
              </div>

              <div className="min-h-0 min-w-0">
                <VirtualTrack
                  cars={state.cars}
                  hazards={state.hazards}
                  selectedHazardUid={selectedHazardUid}
                  onSelectHazard={handleSelectHazard}
                  connectionStatus={connectionStatus}
                />
              </div>

              <div className="min-h-0 min-w-0">
                <LineagePanel hazard={selectedHazard} />
              </div>
            </div>

            <PacketLogDrawer
              packets={state.recent_packets}
              open={packetLogOpen}
              onToggle={handleTogglePacketLog}
            />
          </div>
        ) : activeTab === "lineage" ? (
          <LineageGraphTab
            hazards={state.hazards}
            selectedHazardUid={selectedHazardUid}
            onSelectHazard={handleSelectHazard}
          />
        ) : activeTab === "scenarios" ? (
          <ScenariosTab
            onRunScenario={handleRunScenario}
            onInjectFake={handleInjectFake}
            onInjectDrift={handleInjectDrift}
            onResetSession={handleResetSession}
          />
        ) : activeTab === "metrics" ? (
          <MetricsTab state={state} />
        ) : (
          <HardwareConsoleTab state={state} />
        )}
      </main>

      {feedback ? (
        <div
          role="status"
          aria-live="polite"
          className={`pointer-events-none fixed bottom-5 right-5 z-50 flex max-w-sm animate-toast-in items-center gap-2 rounded-lg border px-3.5 py-2.5 font-mono text-[10px] tracking-[0.02em] shadow-2xl backdrop-blur-md ${
            feedback.tone === "error"
              ? "border-rose-400/35 bg-[#1b1016]/95 text-rose-200"
              : "border-cyan-400/30 bg-[#0b1823]/95 text-cyan-100"
          }`}
        >
          <span
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${
              feedback.tone === "error" ? "bg-rose-400" : "bg-cyan-300"
            }`}
          />
          <span>{feedback.message}</span>
        </div>
      ) : null}
    </div>
  );
}
