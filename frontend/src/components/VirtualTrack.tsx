import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { Route } from "lucide-react";
import type {
  CamLabel,
  CarState,
  ConnectionStatus,
  HazardEvent,
  HazardState,
  Lane,
} from "../types";

export interface VirtualTrackProps {
  cars: CarState[];
  hazards: HazardEvent[];
  selectedHazardUid: string | null;
  onSelectHazard: (uid: string) => void;
  connectionStatus?: ConnectionStatus;
}

/* ---- SVG canvas: 240 cm track mapped across a 920 px road ---- */
const VIEW_WIDTH = 1020;
const VIEW_HEIGHT = 342;
const ROAD_X = 52;
const ROAD_WIDTH = 920;
const PX_PER_CM = ROAD_WIDTH / 240;
const ROAD_Y = 62;
const LANE_HEIGHT = 102;
const ROAD_HEIGHT = LANE_HEIGHT * 2;
const ROAD_BOTTOM = ROAD_Y + ROAD_HEIGHT;
const ROAD_RIGHT = ROAD_X + ROAD_WIDTH;
const LANE_CENTERS: Record<Lane, number> = {
  1: ROAD_Y + LANE_HEIGHT / 2,
  2: ROAD_Y + LANE_HEIGHT * 1.5,
};
const RULER_TICKS = Array.from({ length: 13 }, (_, index) => index * 20);

// Distinct colors for all cars A–H (A/B = HW, C–H = SIM)
const VIRTUAL_CAR_COLORS: Record<string, string> = {
  C: "#f472b6", // pink-400
  D: "#a78bfa", // violet-400
  E: "#60a5fa", // blue-400
  F: "#fb923c", // orange-400
  G: "#4ade80", // green-400
  H: "#fda4af", // rose-300
};

function getCarColor(carId: string): string {
  if (carId === "A") return "#22d3ee"; // cyan-400
  if (carId === "B") return "#34d399"; // emerald-400
  return VIRTUAL_CAR_COLORS[carId] ?? VIRTUAL_CAR_COLORS.C;
}

const CONE_COLORS: Record<CamLabel, string> = {
  POT: "#fbbf24",
  BRK: "#fb923c",
  FLT: "#a78bfa",
  CLR: "#22d3ee",
};

interface HazardMeta {
  color: string;
  label: string;
}

const HAZARD_META: Record<HazardState, HazardMeta> = {
  CANDIDATE: { color: "#fbbf24", label: "Candidate" },
  VERIFIED: { color: "#ef4444", label: "Verified" },
  UNCERTAIN: { color: "#a78bfa", label: "Uncertain" },
  EXPIRED: { color: "#64748b", label: "Expired" },
};

const HAZARD_LEGEND: readonly HazardState[] = [
  "CANDIDATE",
  "VERIFIED",
  "UNCERTAIN",
  "EXPIRED",
];

const MONO_FONT =
  '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

function shadeColor(hex: string, factor: number): string {
  // Darken a hex color by factor (0 = black, 1 = original)
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const dr = Math.round(r * factor);
  const dg = Math.round(g * factor);
  const db = Math.round(b * factor);
  return `#${dr.toString(16).padStart(2, "0")}${dg.toString(16).padStart(2, "0")}${db.toString(16).padStart(2, "0")}`;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function cmToX(posCm: number): number {
  return ROAD_X + clamp(Number.isFinite(posCm) ? posCm : 0, 0, 240) * PX_PER_CM;
}

function laneToY(lane: Lane): number {
  return LANE_CENTERS[lane] ?? LANE_CENTERS[1];
}

function coneColor(car: CarState): string {
  if (car.abstain_reason) return "#64748b";
  if (car.cam_label === "CLR") return getCarColor(car.id);
  return CONE_COLORS[car.cam_label] ?? CONE_COLORS.CLR;
}

function coneOpacity(car: CarState): { near: number; far: number; stroke: number } {
  if (car.abstain_reason) return { near: 0.09, far: 0.01, stroke: 0.58 };
  if (car.cam_label === "CLR") return { near: 0.24, far: 0.03, stroke: 0.32 };
  return { near: 0.4, far: 0.05, stroke: 0.6 };
}

function hazardMeta(state: HazardState): HazardMeta {
  return HAZARD_META[state] ?? HAZARD_META.EXPIRED;
}

function CameraCone({ car }: { car: CarState }) {
  const x = cmToX(car.pos_cm);
  const y = laneToY(car.lane);
  const color = coneColor(car);
  const opacity = coneOpacity(car);
  const abstained = Boolean(car.abstain_reason);

  const lookaheadCm = clamp(
    Number.isFinite(car.cam_dist_cm) ? car.cam_dist_cm : 15,
    15,
    60,
  );
  const farX = x + lookaheadCm * PX_PER_CM;
  const startX = x + 27;
  const visibleLength = Math.max(farX - startX, 0);
  const spread = Math.min(
    LANE_HEIGHT / 2 - 9,
    13 + visibleLength * 0.135,
  );

  return (
    <g
      clipPath="url(#track-road-clip)"
      aria-hidden="true"
      className="pointer-events-none"
    >
      <path
        d={`M ${startX} ${y} L ${farX} ${y - spread} L ${farX} ${y + spread} Z`}
        fill={`url(#cone-grad-${car.id})`}
        stroke={color}
        strokeWidth={1.3}
        strokeOpacity={opacity.stroke}
        strokeLinejoin="round"
        strokeDasharray={abstained ? "6 6" : undefined}
      />
      {!abstained ? (
        <>
          <line
            x1={startX + 8}
            y1={y}
            x2={farX - 3}
            y2={y}
            stroke={color}
            strokeOpacity={0.3}
            strokeWidth={1}
            strokeDasharray="2 7"
          />
          <line
            x1={farX}
            y1={y - spread}
            x2={farX}
            y2={y + spread}
            stroke={color}
            strokeOpacity={0.5}
            strokeWidth={1.4}
          />
        </>
      ) : (
        <line
          x1={farX}
          y1={y - spread}
          x2={farX}
          y2={y + spread}
          stroke={color}
          strokeOpacity={0.5}
          strokeWidth={1.2}
          strokeDasharray="5 5"
        />
      )}
    </g>
  );
}

function VehicleGlyph({ car }: { car: CarState }) {
  const x = cmToX(car.pos_cm);
  const y = laneToY(car.lane);
  const color = getCarColor(car.id);
  const posLabel = Math.round(car.pos_cm);
  const isVirtual = car.is_virtual === true;
  const hwSimLabel = isVirtual ? "SIM" : "HW";
  const hwSimColor = isVirtual ? "#64748b" : color; // slate for SIM, car color for HW

  return (
    <g
      className="car-motion pointer-events-none"
      style={{ transform: `translate(${x}px, ${y}px)` }}
      role="img"
      aria-label={`Car ${car.id} (${hwSimLabel}) at ${posLabel} centimeters, lane ${car.lane}`}
    >
      <title>
        Car {car.id} ({hwSimLabel}) · {posLabel} cm · Lane {car.lane}
      </title>

      {/* Ground contact shadow */}
      <ellipse cx={0} cy={3} rx={43} ry={26} fill="#020617" opacity={0.55} />

      {/* Wheels */}
      <rect x={-27} y={-22} width={12} height={5.5} rx={2.2} fill="#020617" stroke="#334155" strokeWidth={0.8} />
      <rect x={13} y={-22} width={12} height={5.5} rx={2.2} fill="#020617" stroke="#334155" strokeWidth={0.8} />
      <rect x={-27} y={16.5} width={12} height={5.5} rx={2.2} fill="#020617" stroke="#334155" strokeWidth={0.8} />
      <rect x={13} y={16.5} width={12} height={5.5} rx={2.2} fill="#020617" stroke="#334155" strokeWidth={0.8} />

      {/* Body */}
      <rect
        x={-34}
        y={-17}
        width={68}
        height={34}
        rx={11}
        fill={`url(#car-grad-${car.id})`}
        stroke={color}
        strokeWidth={2}
      />
      {/* Body highlight */}
      <path
        d="M -25 -13 H 19"
        stroke="#f8fafc"
        strokeOpacity={0.18}
        strokeWidth={1.2}
        strokeLinecap="round"
      />

      {/* Cabin / sensor pod */}
      <rect
        x={-11}
        y={-11.5}
        width={26}
        height={23}
        rx={6}
        fill="#07101c"
        fillOpacity={0.88}
        stroke={color}
        strokeOpacity={0.45}
        strokeWidth={0.9}
      />
      <text
        x={2}
        y={4.5}
        textAnchor="middle"
        fontFamily={MONO_FONT}
        fontSize={14}
        fontWeight={800}
        fill={color}
      >
        {car.id}
      </text>

      {/* HW/SIM tag */}
      <text
        x={2}
        y={17}
        textAnchor="middle"
        fontFamily={MONO_FONT}
        fontSize={7.5}
        fontWeight={700}
        fill={hwSimColor}
      >
        {hwSimLabel}
      </text>

      {/* Headlights + forward sensor */}
      <rect x={28.5} y={-11.5} width={4} height={6} rx={1.7} fill="#fef9c3" />
      <rect x={28.5} y={5.5} width={4} height={6} rx={1.7} fill="#fef9c3" />
      <circle cx={32.2} cy={0} r={1.8} fill={color} />

      {/* Rear marker */}
      <rect x={-33} y={-8} width={2.2} height={16} rx={1.1} fill={color} opacity={0.6} />
    </g>
  );
}

interface HazardMarkerProps {
  hazard: HazardEvent;
  selected: boolean;
  onSelect: (uid: string) => void;
}

function HazardMarker({ hazard, selected, onSelect }: HazardMarkerProps) {
  const x = cmToX(hazard.pos_cm);
  const y = laneToY(hazard.lane);
  const meta = hazardMeta(hazard.state);
  const score = clamp(
    Number.isFinite(hazard.hc_score) ? hazard.hc_score : 0,
    0,
    1,
  ).toFixed(2);
  const counts = `${hazard.independent_sources}/${hazard.total_reports}`;
  const isVerified = hazard.state === "VERIFIED";
  const isExpired = hazard.state === "EXPIRED";

  function handleKeyDown(event: ReactKeyboardEvent<SVGGElement>): void {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onSelect(hazard.uid);
    }
  }

  return (
    <g
      className="hazard-motion hazard-marker pointer-events-auto"
      style={{ transform: `translate(${x}px, ${y}px)` }}
      onClick={() => onSelect(hazard.uid)}
      onKeyDown={handleKeyDown}
      tabIndex={0}
      role="button"
      aria-pressed={selected}
      aria-label={`${meta.label} hazard at ${Math.round(hazard.pos_cm)} centimeters, lane ${hazard.lane}. HC score ${score}, ${hazard.independent_sources} independent sources of ${hazard.total_reports} reports.`}
      opacity={isExpired ? 0.84 : 1}
    >
      <title>
        {meta.label} · {Math.round(hazard.pos_cm)} cm · Lane {hazard.lane} · HC{" "}
        {score} · {counts}
      </title>

      {/* VERIFIED pulse rings */}
      {isVerified ? (
        <>
          <circle r={18} fill="none" stroke={meta.color} strokeWidth={1.8}>
            <animate
              attributeName="r"
              values="18;35;18"
              dur="2.4s"
              repeatCount="indefinite"
            />
            <animate
              attributeName="opacity"
              values="0.72;0;0.72"
              dur="2.4s"
              repeatCount="indefinite"
            />
          </circle>
          <circle r={18} fill="none" stroke={meta.color} strokeWidth={1.2}>
            <animate
              attributeName="r"
              values="18;29;18"
              dur="2.4s"
              begin="0.8s"
              repeatCount="indefinite"
            />
            <animate
              attributeName="opacity"
              values="0.45;0;0.45"
              dur="2.4s"
              begin="0.8s"
              repeatCount="indefinite"
            />
          </circle>
        </>
      ) : null}

      {/* Halo */}
      <circle r={19} fill={meta.color} opacity={0.13} />

      {/* Keyboard focus ring */}
      <circle
        className="hazard-focus-ring"
        r={27}
        fill="none"
        stroke="#f8fafc"
        strokeWidth={1.4}
        strokeDasharray="2 5"
      />

      {/* Selection ring */}
      {selected ? (
        <circle
          r={25}
          fill="none"
          stroke="#f8fafc"
          strokeWidth={1.6}
          strokeDasharray="4 5"
          opacity={0.95}
        >
          <animateTransform
            attributeName="transform"
            type="rotate"
            from="0"
            to="360"
            dur="12s"
            repeatCount="indefinite"
          />
        </circle>
      ) : null}

      {/* Diamond marker at exact road position */}
      <rect
        x={-10}
        y={-10}
        width={20}
        height={20}
        rx={3.5}
        transform="rotate(45)"
        fill={meta.color}
        stroke="#0b0f17"
        strokeWidth={2.4}
      />
      <text
        x={0}
        y={4.3}
        textAnchor="middle"
        fontFamily={MONO_FONT}
        fontSize={13}
        fontWeight={800}
        fill="#0b0f17"
      >
        !
      </text>

      {/* Badge: HC score + independent/total */}
      <g transform="translate(0, -47)">
        <line
          x1={0}
          y1={13}
          x2={0}
          y2={28}
          stroke={meta.color}
          strokeOpacity={0.55}
          strokeWidth={1.2}
        />
        <rect
          x={-58}
          y={-13}
          width={116}
          height={26}
          rx={7.5}
          fill="#0b111c"
          fillOpacity={0.97}
          stroke={meta.color}
          strokeOpacity={selected ? 0.95 : 0.68}
          strokeWidth={1.25}
        />
        <circle cx={-47} cy={0} r={2.5} fill={meta.color} />
        <text
          x={-40}
          y={4}
          fontFamily={MONO_FONT}
          fontSize={11.2}
          fontWeight={700}
          fill="#e2e8f0"
        >
          HC {score}
        </text>
        <text
          x={48}
          y={4}
          textAnchor="end"
          fontFamily={MONO_FONT}
          fontSize={11.2}
          fontWeight={700}
          fill={meta.color}
        >
          {counts}
        </text>
      </g>
    </g>
  );
}

function emptyOverlayText(connectionStatus?: ConnectionStatus): string {
  if (connectionStatus === "OFFLINE") {
    return "BACKEND OFFLINE · RETRYING CONNECTION";
  }
  if (connectionStatus === "RECONNECTING" || !connectionStatus) {
    return "CONNECTING TO LIVE TELEMETRY";
  }
  return "LIVE LINK READY · AWAITING VEHICLE TELEMETRY";
}

export function VirtualTrack({
  cars,
  hazards,
  selectedHazardUid,
  onSelectHazard,
  connectionStatus,
}: VirtualTrackProps) {
  const orderedCars = [...cars].sort((a, b) => a.id.localeCompare(b.id));
  const orderedHazards = selectedHazardUid
    ? [...hazards].sort(
        (a, b) =>
          Number(a.uid === selectedHazardUid) -
          Number(b.uid === selectedHazardUid),
      )
    : hazards;
  const selectedHazard =
    hazards.find((hazard) => hazard.uid === selectedHazardUid) ?? null;

  return (
    <section
      className="console-card flex h-full min-h-0 flex-col overflow-hidden"
      aria-label="Virtual track"
    >
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-line/80 px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-cyan-400/20 bg-cyan-400/[0.07] text-cyan-300">
            <Route size={13} strokeWidth={2.1} aria-hidden="true" />
          </span>
          <div className="flex min-w-0 items-baseline gap-2">
            <h2 className="whitespace-nowrap text-[12.5px] font-semibold tracking-[-0.005em] text-slate-100">
              Virtual Track
            </h2>
            <span className="hidden truncate font-mono text-[9px] uppercase tracking-[0.16em] text-slate-500 xl:inline">
              2-lane corridor
            </span>
          </div>
          <span className="whitespace-nowrap rounded border border-line bg-[#0b111c] px-1.5 py-0.5 font-mono text-[8.5px] uppercase tracking-[0.14em] text-slate-400">
            240 × 40 cm
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2 whitespace-nowrap font-mono text-[9px] uppercase tracking-[0.14em] text-slate-500">
          <span>
            <span className="text-slate-300">{cars.length}</span> vehicles
          </span>
          <span className="text-slate-700">/</span>
          <span>
            <span className="text-slate-300">{hazards.length}</span>{" "}
            {hazards.length === 1 ? "hazard" : "hazards"}
          </span>
        </div>
      </header>

      <div className="track-stage relative flex min-h-0 flex-1 items-center justify-center px-2 py-3 sm:px-3">
        <svg
          className="track-svg relative h-auto max-h-full w-full overflow-visible"
          viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
          role="img"
          aria-label="Two-lane 240 centimeter virtual road with live vehicle positions, camera cones, and hazard markers"
        >
          <defs>
            <linearGradient id="track-road-bg" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#121d2e" />
              <stop offset="48%" stopColor="#0c1421" />
              <stop offset="100%" stopColor="#101a29" />
            </linearGradient>

            <linearGradient id="track-sheen" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#22d3ee" stopOpacity="0" />
              <stop offset="50%" stopColor="#22d3ee" stopOpacity="0.07" />
              <stop offset="100%" stopColor="#34d399" stopOpacity="0" />
            </linearGradient>

            {cars.map((car) => {
              const color = getCarColor(car.id);
              // Create gradient stops based on the car color
              const baseColor = color;
              // Darker variants for gradient
              const stops = [
                { offset: "0%", stopColor: shadeColor(baseColor, 0.15) },
                { offset: "55%", stopColor: shadeColor(baseColor, 0.25) },
                { offset: "100%", stopColor: shadeColor(baseColor, 0.4) },
              ];
              return (
                <linearGradient
                  key={car.id}
                  id={`car-grad-${car.id}`}
                  x1="0"
                  y1="0"
                  x2="1"
                  y2="0"
                >
                  {stops.map((stop, idx) => (
                    <stop key={idx} offset={stop.offset} stopColor={stop.stopColor} />
                  ))}
                </linearGradient>
              );
            })}

            {cars.map((car) => {
              const opacity = coneOpacity(car);
              return (
                <linearGradient
                  key={car.id}
                  id={`cone-grad-${car.id}`}
                  x1="0"
                  y1="0"
                  x2="1"
                  y2="0"
                >
                  <stop
                    offset="0%"
                    stopColor={coneColor(car)}
                    stopOpacity={opacity.near}
                  />
                  <stop
                    offset="60%"
                    stopColor={coneColor(car)}
                    stopOpacity={opacity.near * 0.5}
                  />
                  <stop
                    offset="100%"
                    stopColor={coneColor(car)}
                    stopOpacity={opacity.far}
                  />
                </linearGradient>
              );
            })}

            <clipPath id="track-road-clip">
              <rect
                x={ROAD_X}
                y={ROAD_Y}
                width={ROAD_WIDTH}
                height={ROAD_HEIGHT}
                rx={14}
              />
            </clipPath>
          </defs>

          {/* ---- Road surface ---- */}
          <g aria-hidden="true">
            <rect
              x={ROAD_X - 5}
              y={ROAD_Y - 5}
              width={ROAD_WIDTH + 10}
              height={ROAD_HEIGHT + 10}
              rx={18}
              fill="#080d15"
              stroke="#263449"
              strokeWidth={1}
            />
            <rect
              x={ROAD_X}
              y={ROAD_Y}
              width={ROAD_WIDTH}
              height={ROAD_HEIGHT}
              rx={14}
              fill="url(#track-road-bg)"
            />
            <rect
              x={ROAD_X}
              y={ROAD_Y}
              width={ROAD_WIDTH}
              height={ROAD_HEIGHT}
              rx={14}
              fill="url(#track-sheen)"
              opacity={0.55}
            />

            {/* Subtle 20 cm vertical guides */}
            {RULER_TICKS.map((cm) => {
              const x = ROAD_X + cm * PX_PER_CM;
              const edge = cm === 0 || cm === 240;
              return (
                <line
                  key={cm}
                  x1={x}
                  y1={ROAD_Y + 8}
                  x2={x}
                  y2={ROAD_BOTTOM - 8}
                  stroke="#94a3b8"
                  strokeOpacity={edge ? 0 : 0.06}
                  strokeWidth={1.2}
                />
              );
            })}

            {/* Top / bottom road edges */}
            <line
              x1={ROAD_X + 14}
              y1={ROAD_Y + 0.85}
              x2={ROAD_RIGHT - 14}
              y2={ROAD_Y + 0.85}
              stroke="#94a3b8"
              strokeOpacity={0.26}
              strokeWidth={1.2}
            />
            <line
              x1={ROAD_X + 14}
              y1={ROAD_BOTTOM - 0.85}
              x2={ROAD_RIGHT - 14}
              y2={ROAD_BOTTOM - 0.85}
              stroke="#94a3b8"
              strokeOpacity={0.26}
              strokeWidth={1.2}
            />

            {/* Dashed center divider between Lane 1 and Lane 2 */}
            <line
              x1={ROAD_X + 9}
              y1={ROAD_Y + LANE_HEIGHT}
              x2={ROAD_RIGHT - 9}
              y2={ROAD_Y + LANE_HEIGHT}
              stroke="#64748b"
              strokeOpacity={0.7}
              strokeWidth={1.8}
              strokeDasharray="20 13"
              strokeLinecap="round"
            />

            {/* Lane watermarks */}
            <text
              x={ROAD_X + 15}
              y={ROAD_Y + 18}
              fontFamily={MONO_FONT}
              fontSize={10}
              fontWeight={600}
              letterSpacing="0.18em"
              fill="#94a3b8"
              fillOpacity={0.5}
            >
              LANE 1
            </text>
            <text
              x={ROAD_X + 15}
              y={ROAD_Y + LANE_HEIGHT + 18}
              fontFamily={MONO_FONT}
              fontSize={10}
              fontWeight={600}
              letterSpacing="0.18em"
              fill="#94a3b8"
              fillOpacity={0.5}
            >
              LANE 2
            </text>

            {/* Left gutter lane indicators */}
            <text
              x={ROAD_X - 22}
              y={LANE_CENTERS[1] + 4}
              textAnchor="middle"
              fontFamily={MONO_FONT}
              fontSize={11.5}
              fontWeight={700}
              fill="#22d3ee"
              opacity={0.78}
            >
              L1
            </text>
            <text
              x={ROAD_X - 22}
              y={LANE_CENTERS[2] + 4}
              textAnchor="middle"
              fontFamily={MONO_FONT}
              fontSize={11.5}
              fontWeight={700}
              fill="#34d399"
              opacity={0.78}
            >
              L2
            </text>
          </g>

          {/* ---- Ruler: ticks every 20 cm from 0 to 240 ---- */}
          <g aria-hidden="true">
            <line
              x1={ROAD_X}
              y1={ROAD_BOTTOM + 16}
              x2={ROAD_RIGHT}
              y2={ROAD_BOTTOM + 16}
              stroke="#334155"
              strokeWidth={1.2}
            />
            {RULER_TICKS.map((cm) => {
              const x = ROAD_X + cm * PX_PER_CM;
              const isEdge = cm === 0 || cm === 240;
              const isMidpoint = cm === 120;
              const tickBottom = isEdge || isMidpoint ? 25 : 20;
              const isMajor = cm === 0 || cm === 240 || isMidpoint;

              return (
                <g key={cm}>
                  <line
                    x1={x}
                    y1={ROAD_BOTTOM + 6}
                    x2={x}
                    y2={ROAD_BOTTOM + tickBottom}
                    stroke={isMidpoint ? "#22d3ee" : "#475569"}
                    strokeOpacity={isMidpoint ? 0.9 : 0.95}
                    strokeWidth={isMidpoint ? 1.6 : 1.2}
                  />
                  <text
                    x={x}
                    y={ROAD_BOTTOM + 38}
                    textAnchor={
                      cm === 0 ? "start" : cm === 240 ? "end" : "middle"
                    }
                    fontFamily={MONO_FONT}
                    fontSize={11.5}
                    fontWeight={isMajor ? 600 : 500}
                    fill={
                      isMidpoint ? "#22d3ee" : isMajor ? "#94a3b8" : "#64748b"
                    }
                  >
                    {cm}
                  </text>
                </g>
              );
            })}
            <text
              x={ROAD_X}
              y={ROAD_BOTTOM + 54}
              fontFamily={MONO_FONT}
              fontSize={9.5}
              fontWeight={500}
              letterSpacing="0.16em"
              fill="#475569"
            >
              DISTANCE · cm
            </text>
            <text
              x={ROAD_RIGHT}
              y={ROAD_BOTTOM + 54}
              textAnchor="end"
              fontFamily={MONO_FONT}
              fontSize={9.5}
              fontWeight={600}
              letterSpacing="0.16em"
              fill="#64748b"
            >
              TRAVEL DIRECTION →
            </text>
          </g>

          {/* ---- Camera lookahead cones ---- */}
          {orderedCars.map((car) => (
            <CameraCone key={`cone-${car.id}`} car={car} />
          ))}

          {/* ---- Hazard markers ---- */}
          {orderedHazards.map((hazard) => (
            <HazardMarker
              key={hazard.uid}
              hazard={hazard}
              selected={hazard.uid === selectedHazardUid}
              onSelect={onSelectHazard}
            />
          ))}

          {/* ---- Vehicles (drawn on top; pointer-events disabled) ---- */}
          {orderedCars.map((car) => (
            <VehicleGlyph key={`car-${car.id}`} car={car} />
          ))}
        </svg>

        {cars.length === 0 ? (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="flex items-center gap-2 rounded-full border border-line bg-[#0b0f17]/90 px-3.5 py-1.5 font-mono text-[9px] uppercase tracking-[0.18em] text-slate-400 shadow-lg backdrop-blur-sm">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  connectionStatus === "CONNECTED"
                    ? "animate-pulse bg-cyan-400"
                    : connectionStatus === "OFFLINE"
                      ? "bg-rose-500"
                      : "animate-pulse bg-amber-400"
                }`}
              />
              {emptyOverlayText(connectionStatus)}
            </div>
          </div>
        ) : null}
      </div>

      <footer className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-t border-line/70 px-4 py-2">
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
          {HAZARD_LEGEND.map((state) => {
            const meta = hazardMeta(state);
            return (
              <span
                key={state}
                className="inline-flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-[0.12em] text-slate-500"
              >
                <span
                  className="h-1.5 w-1.5 rotate-45 rounded-[1px]"
                  style={{ backgroundColor: meta.color }}
                />
                {meta.label}
              </span>
            );
          })}
        </div>

        <div className="min-w-0 max-w-full font-mono text-[9px] uppercase tracking-[0.14em]">
          {selectedHazard ? (
            <span className="inline-flex min-w-0 max-w-full items-center gap-1.5 text-slate-300">
              <span
                className="h-1.5 w-1.5 shrink-0 rounded-full"
                style={{ backgroundColor: hazardMeta(selectedHazard.state).color }}
              />
              <span className="truncate">Selected · {selectedHazard.uid}</span>
            </span>
          ) : (
            <span className="text-slate-600">
              Click a hazard marker to inspect
            </span>
          )}
        </div>
      </footer>
    </section>
  );
}
