import { Activity, Camera, Gauge, MapPin, TriangleAlert } from "lucide-react";
import type { CamLabel, CarState } from "../types";

export interface CarTelemetryCardProps {
  carId: string;
  car: CarState | null;
  history: number[];
}

interface CarTheme {
  accentHex: string;
  borderClass: string;
  badgeClass: string;
  laneClass: string;
  iconClass: string;
  hwSimBadgeClass: string;
}

// Distinct muted accent colors for virtual cars C–H
const VIRTUAL_CAR_COLORS: Record<string, CarTheme> = {
  C: {
    accentHex: "#f472b6", // pink-400
    borderClass: "border-l-pink-400/70",
    badgeClass:
      "border-pink-400/45 bg-pink-400/10 text-pink-300 shadow-[0_0_14px_-5px_rgba(244,114,182,0.55)]",
    laneClass: "border-pink-400/25 bg-pink-400/[0.06] text-pink-200",
    iconClass: "text-pink-300/80",
    hwSimBadgeClass: "border-slate-500/45 bg-slate-500/10 text-slate-300",
  },
  D: {
    accentHex: "#a78bfa", // violet-400
    borderClass: "border-l-violet-400/70",
    badgeClass:
      "border-violet-400/45 bg-violet-400/10 text-violet-300 shadow-[0_0_14px_-5px_rgba(167,139,250,0.55)]",
    laneClass: "border-violet-400/25 bg-violet-400/[0.06] text-violet-200",
    iconClass: "text-violet-300/80",
    hwSimBadgeClass: "border-slate-500/45 bg-slate-500/10 text-slate-300",
  },
  E: {
    accentHex: "#60a5fa", // blue-400
    borderClass: "border-l-blue-400/70",
    badgeClass:
      "border-blue-400/45 bg-blue-400/10 text-blue-300 shadow-[0_0_14px_-5px_rgba(96,165,250,0.55)]",
    laneClass: "border-blue-400/25 bg-blue-400/[0.06] text-blue-200",
    iconClass: "text-blue-300/80",
    hwSimBadgeClass: "border-slate-500/45 bg-slate-500/10 text-slate-300",
  },
  F: {
    accentHex: "#fb923c", // orange-400
    borderClass: "border-l-orange-400/70",
    badgeClass:
      "border-orange-400/45 bg-orange-400/10 text-orange-300 shadow-[0_0_14px_-5px_rgba(251,146,60,0.55)]",
    laneClass: "border-orange-400/25 bg-orange-400/[0.06] text-orange-200",
    iconClass: "text-orange-300/80",
    hwSimBadgeClass: "border-slate-500/45 bg-slate-500/10 text-slate-300",
  },
  G: {
    accentHex: "#4ade80", // green-400
    borderClass: "border-l-green-400/70",
    badgeClass:
      "border-green-400/45 bg-green-400/10 text-green-300 shadow-[0_0_14px_-5px_rgba(74,222,128,0.55)]",
    laneClass: "border-green-400/25 bg-green-400/[0.06] text-green-200",
    iconClass: "text-green-300/80",
    hwSimBadgeClass: "border-slate-500/45 bg-slate-500/10 text-slate-300",
  },
  H: {
    accentHex: "#fda4af", // rose-300
    borderClass: "border-l-rose-300/70",
    badgeClass:
      "border-rose-300/45 bg-rose-300/10 text-rose-300 shadow-[0_0_14px_-5px_rgba(253,164,175,0.55)]",
    laneClass: "border-rose-300/25 bg-rose-300/[0.06] text-rose-200",
    iconClass: "text-rose-300/80",
    hwSimBadgeClass: "border-slate-500/45 bg-slate-500/10 text-slate-300",
  },
};

function getCarTheme(carId: string, _isVirtual: boolean): CarTheme {
  if (carId === "A") {
    return {
      accentHex: "#22d3ee",
      borderClass: "border-l-cyan-400/70",
      badgeClass:
        "border-cyan-400/45 bg-cyan-400/10 text-cyan-300 shadow-[0_0_14px_-5px_rgba(34,211,238,0.65)]",
      laneClass: "border-cyan-400/25 bg-cyan-400/[0.06] text-cyan-200",
      iconClass: "text-cyan-300/80",
      hwSimBadgeClass: "border-cyan-400/45 bg-cyan-400/10 text-cyan-300",
    };
  }
  if (carId === "B") {
    return {
      accentHex: "#34d399",
      borderClass: "border-l-emerald-400/70",
      badgeClass:
        "border-emerald-400/45 bg-emerald-400/10 text-emerald-300 shadow-[0_0_14px_-5px_rgba(52,211,153,0.6)]",
      laneClass: "border-emerald-400/25 bg-emerald-400/[0.06] text-emerald-200",
      iconClass: "text-emerald-300/80",
      hwSimBadgeClass: "border-emerald-400/45 bg-emerald-400/10 text-emerald-300",
    };
  }
  return VIRTUAL_CAR_COLORS[carId] ?? VIRTUAL_CAR_COLORS.C;
}

const CAM_PILL_CLASS: Record<CamLabel, string> = {
  POT: "border-amber-400/40 bg-amber-400/10 text-amber-300",
  BRK: "border-orange-400/40 bg-orange-400/10 text-orange-300",
  FLT: "border-violet-400/40 bg-violet-400/10 text-violet-300",
  CLR: "border-slate-500/45 bg-slate-500/10 text-slate-300",
};

const FALLBACK_PILL_CLASS =
  "border-slate-500/45 bg-slate-500/10 text-slate-400";

const MAX_IMU_SAMPLES = 30;
const IMU_SPIKE_G = 1.5;
const IMU_SEVERE_SPIKE_G = 2.0;

const SPARK_WIDTH = 240;
const SPARK_HEIGHT = 58;
const PLOT_LEFT = 7;
const PLOT_RIGHT = 7;
const PLOT_TOP = 8;
const PLOT_BOTTOM = 50;
const PLOT_WIDTH = SPARK_WIDTH - PLOT_LEFT - PLOT_RIGHT;
const PLOT_HEIGHT = PLOT_BOTTOM - PLOT_TOP;

function finiteOrNull(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function formatNumber(value: number | null, digits = 1): string {
  return value === null ? "--" : value.toFixed(digits);
}

function sanitizeSamples(history: number[]): number[] {
  return history
    .slice(-MAX_IMU_SAMPLES)
    .map((value) =>
      Number.isFinite(value) ? Math.max(0, value) : 0,
    );
}

interface ImuSparklineProps {
  carId: string;
  samples: number[];
  accentHex: string;
}

function ImuSparkline({ carId, samples, accentHex }: ImuSparklineProps) {
  const peak = samples.length > 0 ? Math.max(...samples) : 0;
  const yMax = Math.max(
    2,
    Math.ceil(Math.max(peak, IMU_SPIKE_G + 0.1) * 1.15 * 2) / 2,
  );
  const yFor = (value: number): number =>
    PLOT_BOTTOM - (Math.min(value, yMax) / yMax) * PLOT_HEIGHT;
  const xFor = (index: number): number => {
    const firstSlot = MAX_IMU_SAMPLES - samples.length;
    return (
      PLOT_LEFT +
      ((firstSlot + index) / (MAX_IMU_SAMPLES - 1)) * PLOT_WIDTH
    );
  };

  const points = samples.map((value, index) => ({
    x: xFor(index),
    y: yFor(value),
    value,
  }));
  const pointString = points
    .map((point) => `${point.x.toFixed(2)},${point.y.toFixed(2)}`)
    .join(" ");
  const thresholdY = yFor(1.2);
  const latest = points.length > 0 ? points[points.length - 1] : null;
  const gradientId = `imu-spark-fill-${carId}`;
  const ariaLabel =
    points.length > 0
      ? `IMU Z-axis rolling history for Car ${carId}, ${points.length} of ${MAX_IMU_SAMPLES} samples, latest ${points[points.length - 1].value.toFixed(2)} g, peak ${peak.toFixed(2)} g`
      : `IMU Z-axis rolling history for Car ${carId}, awaiting samples`;

  return (
    <div className="relative mt-1 min-h-[48px] w-full flex-1 overflow-hidden rounded-md border border-line/70 bg-[#0a111c]/85">
      <svg
        className="absolute inset-0 h-full w-full"
        viewBox={`0 0 ${SPARK_WIDTH} ${SPARK_HEIGHT}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={ariaLabel}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={accentHex} stopOpacity="0.26" />
            <stop offset="100%" stopColor={accentHex} stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* Horizontal reference grid */}
        {[0, 0.5, 1].map((ratio) => {
          const y = PLOT_BOTTOM - ratio * PLOT_HEIGHT;
          return (
            <line
              key={ratio}
              x1={0}
              x2={SPARK_WIDTH}
              y1={y}
              y2={y}
              stroke="#1f2937"
              strokeOpacity={ratio === 0 ? 0.95 : 0.55}
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
            />
          );
        })}

        {/* Vertical reference grid */}
        {[0, 1, 2, 3, 4].map((index) => {
          const x = PLOT_LEFT + (index / 4) * PLOT_WIDTH;
          return (
            <line
              key={index}
              x1={x}
              x2={x}
              y1={PLOT_TOP - 2}
              y2={PLOT_BOTTOM}
              stroke="#1f2937"
              strokeOpacity={0.34}
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
            />
          );
        })}

        {/* 1.2 g threshold line */}
        <line
          x1={0}
          x2={SPARK_WIDTH}
          y1={thresholdY}
          y2={thresholdY}
          stroke="#f59e0b"
          strokeOpacity={0.55}
          strokeWidth={1}
          strokeDasharray="4 4"
          vectorEffect="non-scaling-stroke"
        />

        {points.length >= 2 ? (
          <>
            <polygon
              points={`${points[0].x.toFixed(2)},${PLOT_BOTTOM} ${pointString} ${points[points.length - 1].x.toFixed(2)},${PLOT_BOTTOM}`}
              fill={`url(#${gradientId})`}
            />
            <polyline
              points={pointString}
              fill="none"
              stroke={accentHex}
              strokeWidth={1.45}
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeOpacity={0.92}
              vectorEffect="non-scaling-stroke"
            />
            {/* Re-color segments at/above the spike threshold */}
            {points.slice(1).map((point, index) => {
              const previous = points[index];
              if (
                Math.max(previous.value, point.value) < IMU_SPIKE_G
              ) {
                return null;
              }
              const severe =
                Math.max(previous.value, point.value) >=
                IMU_SEVERE_SPIKE_G;
              return (
                <line
                  key={`spike-seg-${index}`}
                  x1={previous.x}
                  y1={previous.y}
                  x2={point.x}
                  y2={point.y}
                  stroke={severe ? "#fb7185" : "#f59e0b"}
                  strokeWidth={2}
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                />
              );
            })}
          </>
        ) : null}

        {/* Highlight individual spike samples */}
        {points
          .filter((point) => point.value >= IMU_SPIKE_G)
          .map((point) => {
            const color =
              point.value >= IMU_SEVERE_SPIKE_G ? "#fb7185" : "#fbbf24";
            return (
              <g key={`spike-${point.x.toFixed(2)}`}>
                <line
                  x1={point.x}
                  x2={point.x}
                  y1={Math.max(PLOT_TOP, point.y - 3)}
                  y2={Math.min(PLOT_BOTTOM, point.y + 3)}
                  stroke={color}
                  strokeWidth={2.4}
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                />
                <line
                  x1={point.x - 2.3}
                  x2={point.x + 2.3}
                  y1={point.y}
                  y2={point.y}
                  stroke={color}
                  strokeWidth={1.6}
                  strokeLinecap="round"
                  strokeOpacity={0.92}
                  vectorEffect="non-scaling-stroke"
                />
              </g>
            );
          })}

        {/* Latest sample marker when it is not already a spike */}
        {latest && latest.value < IMU_SPIKE_G ? (
          <line
            x1={latest.x}
            x2={latest.x}
            y1={latest.y - 2.6}
            y2={latest.y + 2.6}
            stroke={accentHex}
            strokeWidth={2}
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        ) : null}
      </svg>

      <span
        className="pointer-events-none absolute right-1.5 font-mono text-[7.5px] leading-none text-amber-300/80"
        style={{
          top: `${(thresholdY / SPARK_HEIGHT) * 100}%`,
          transform: "translateY(-135%)",
        }}
        aria-hidden="true"
      >
        1.2g
      </span>

      {points.length === 0 ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center font-mono text-[8px] uppercase tracking-[0.14em] text-slate-600">
          Awaiting IMU samples
        </div>
      ) : null}
    </div>
  );
}

export function CarTelemetryCard({
  carId,
  car,
  history,
}: CarTelemetryCardProps) {
  const isVirtual = car?.is_virtual ?? false;
  const theme = getCarTheme(carId, isVirtual);

  const posCm = car ? finiteOrNull(car.pos_cm) : null;
  const speed = car ? finiteOrNull(car.speed_cm_s) : null;
  const fpsX10 = car ? finiteOrNull(car.fps_x10) : null;
  const fps = fpsX10 === null ? null : fpsX10 / 10;
  const lowFps = fps !== null && fps < 1.0;
  const camDist = car ? finiteOrNull(car.cam_dist_cm) : null;
  const camConf = car ? finiteOrNull(car.cam_conf) : null;
  const camLabel: CamLabel | null = car ? car.cam_label : null;
  const camPillClass = camLabel
    ? (CAM_PILL_CLASS[camLabel] ?? FALLBACK_PILL_CLASS)
    : "border-line bg-[#0b111c] text-slate-600";

  const sanitizedHistory = sanitizeSamples(history);
  const samples = car
    ? sanitizedHistory.length > 0
      ? sanitizedHistory
      : [Math.max(0, finiteOrNull(car.imu_peak_g) ?? 0)]
    : [];
  const latestImu = samples.length > 0 ? samples[samples.length - 1] : null;
  const latestIsSpike = latestImu !== null && latestImu >= IMU_SPIKE_G;
  const latestImuClass =
    latestImu === null
      ? "text-slate-600"
      : latestImu >= IMU_SEVERE_SPIKE_G
        ? "text-rose-300"
        : latestImu >= IMU_SPIKE_G
          ? "text-amber-300"
          : "text-slate-100";

  return (
    <article
      className={`console-card flex min-h-[228px] flex-1 flex-col overflow-hidden border-l-2 ${theme.borderClass}`}
      aria-label={`Car ${carId} telemetry`}
    >
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-line/70 px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border font-mono text-[12px] font-bold leading-none ${theme.badgeClass}`}
          >
            {carId}
          </span>
          <span className="whitespace-nowrap text-[11px] font-semibold tracking-[0.01em] text-slate-200">
            Car {carId}
          </span>
          <span
            className={`inline-flex h-5 shrink-0 items-center rounded border px-1.5 font-mono text-[9px] font-semibold leading-none tracking-[0.04em] ${
              car
                ? theme.laneClass
                : "border-line bg-[#0b111c] text-slate-600"
            }`}
            title="Current lane"
          >
            {car ? `L${car.lane}` : "--"}
          </span>
          {car && (
            <span
              className={`inline-flex h-5 shrink-0 items-center rounded border px-1.5 font-mono text-[7.5px] font-semibold uppercase leading-none tracking-[0.05em] ${theme.hwSimBadgeClass}`}
              title={isVirtual ? "Simulated traffic node" : "Physical hardware node"}
            >
              {isVirtual ? "SIM" : "HW"}
            </span>
          )}
        </div>

        <div
          className="flex shrink-0 items-baseline gap-1 font-mono text-[11px] font-semibold tabular-nums text-slate-100"
          title="Track position"
        >
          <MapPin
            size={11}
            strokeWidth={2}
            className="translate-y-0.5 shrink-0 text-slate-500"
            aria-hidden="true"
          />
          <span>{formatNumber(posCm, 1)}</span>
          <span className="text-[8.5px] font-normal uppercase tracking-[0.08em] text-slate-500">
            cm
          </span>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-1 px-2.5 py-1.5">
        {car?.abstain_reason ? (
          <div
            className="flex min-h-[22px] shrink-0 items-center gap-1.5 rounded-md border border-amber-400/35 bg-amber-400/[0.08] px-2 py-0.5"
            role="status"
          >
            <TriangleAlert
              size={11}
              strokeWidth={2.2}
              className="shrink-0 text-amber-300"
              aria-hidden="true"
            />
            <span className="shrink-0 font-mono text-[8px] font-semibold uppercase leading-none tracking-[0.1em] text-amber-300/90">
              Abstain Guard
            </span>
            <span
              className="ml-auto min-w-0 truncate font-mono text-[9px] font-semibold uppercase leading-none tracking-[0.03em] text-amber-100"
              title={car.abstain_reason}
            >
              {car.abstain_reason}
            </span>
          </div>
        ) : null}

        <div className="grid grid-cols-2 gap-1.5">
          <div className="rounded-lg border border-line/80 bg-[#0b111c]/70 px-2 py-1.5">
            <div className="flex items-center gap-1">
              <Gauge
                size={10}
                strokeWidth={2}
                className="shrink-0 text-slate-500"
                aria-hidden="true"
              />
              <span className="truncate font-mono text-[8px] font-medium uppercase leading-none tracking-[0.08em] text-slate-500">
                Encoder Speed
              </span>
            </div>
            <div className="mt-1.5 flex items-baseline gap-1 font-mono tabular-nums">
              <span className="text-[18px] font-semibold leading-none text-slate-100">
                {formatNumber(speed, 1)}
              </span>
              <span className="text-[8.5px] uppercase tracking-[0.05em] text-slate-500">
                cm/s
              </span>
            </div>
          </div>

          <div
            className={`rounded-lg border px-2 py-1.5 ${
              lowFps
                ? "border-amber-400/35 bg-amber-400/[0.06]"
                : "border-line/80 bg-[#0b111c]/70"
            }`}
          >
            <div className="flex items-center gap-1">
              <Camera
                size={10}
                strokeWidth={2}
                className={`shrink-0 ${
                  lowFps ? "text-amber-300" : "text-slate-500"
                }`}
                aria-hidden="true"
              />
              <span
                className={`truncate font-mono text-[8px] font-medium uppercase leading-none tracking-[0.08em] ${
                  lowFps ? "text-amber-300/90" : "text-slate-500"
                }`}
              >
                Camera FPS
              </span>
            </div>
            <div className="mt-1.5 flex items-baseline gap-1 font-mono tabular-nums">
              <span
                className={`text-[18px] font-semibold leading-none ${
                  lowFps ? "text-amber-300" : "text-slate-100"
                }`}
              >
                {fps === null ? "--" : fps.toFixed(1)}
              </span>
              <span
                className={`text-[8.5px] uppercase tracking-[0.05em] ${
                  lowFps ? "text-amber-400/80" : "text-slate-500"
                }`}
              >
                FPS
              </span>
              {lowFps ? (
                <TriangleAlert
                  size={9}
                  strokeWidth={2.2}
                  className="mb-px ml-auto shrink-0 self-center text-amber-300"
                  aria-hidden="true"
                />
              ) : null}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 rounded-lg border border-line/80 bg-[#0b111c]/60 px-2 py-1.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="font-mono text-[8px] font-medium uppercase leading-none tracking-[0.08em] text-slate-500">
              $CAM
            </span>
            <span
              className={`inline-flex h-[18px] shrink-0 items-center rounded border px-1.5 font-mono text-[8.5px] font-semibold leading-none tracking-[0.06em] ${camPillClass}`}
              title="Last camera frame label"
            >
              {camLabel ?? "--"}
            </span>
          </div>

          <div className="flex shrink-0 items-baseline gap-1.5 font-mono text-[10px] tabular-nums">
            <span className="text-slate-200">
              {formatNumber(camDist, 1)}
              <span className="ml-0.5 text-[8.5px] text-slate-500">cm</span>
            </span>
            <span className="h-3 w-px self-center bg-line" aria-hidden="true" />
            <span className="text-slate-200">
              {camConf === null ? "--" : `${Math.round(camConf)}%`}
              <span className="ml-1 text-[8.5px] text-slate-500">conf</span>
            </span>
          </div>
        </div>

        <div className="mt-auto flex min-h-0 flex-1 flex-col">
          <div className="flex shrink-0 items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <Activity
                size={11}
                strokeWidth={2.1}
                className={`shrink-0 ${theme.iconClass}`}
                aria-hidden="true"
              />
              <span className="whitespace-nowrap font-mono text-[8px] font-medium uppercase leading-none tracking-[0.1em] text-slate-500">
                IMU Z-Axis
              </span>
              <span className="truncate font-mono text-[8px] leading-none text-slate-600">
                30 samples
              </span>
            </div>
            <span
              className={`shrink-0 font-mono text-[11px] font-semibold leading-none tabular-nums ${latestImuClass}`}
              title={
                latestIsSpike
                  ? `Latest sample is a spike at ${latestImu?.toFixed(2)} g`
                  : "Latest IMU Z-axis peak"
              }
            >
              {latestImu === null ? "--" : latestImu.toFixed(2)}
              <span className="ml-0.5 text-[8.5px] font-normal text-slate-500">
                g
              </span>
            </span>
          </div>

          <ImuSparkline
            carId={carId}
            samples={samples}
            accentHex={theme.accentHex}
          />
        </div>
      </div>
    </article>
  );
}
