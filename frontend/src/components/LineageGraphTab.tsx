import { useMemo } from "react";
import { GitBranch, Network } from "lucide-react";
import type { HazardEvent, HazardState, LineageNode } from "../types";

export interface LineageGraphTabProps {
  hazards: HazardEvent[];
  selectedHazardUid: string | null;
  onSelectHazard: (uid: string) => void;
}

type EdgeKind = "counted" | "deduped" | "ignored";

interface EntryNode {
  entry: LineageNode;
  index: number;
  origin: string;
  displayName: string;
  modality: string;
  counted: boolean;
  reason: string;
  kind: EdgeKind;
  statusLabel: string;
}

interface SourceGroup {
  origin: string;
  entries: EntryNode[];
  countedEntries: EntryNode[];
  secondaryEntries: EntryNode[];
  hasCounted: boolean;
  modalities: string[];
  edgeKind: EdgeKind;
}

interface PositionedGroup extends SourceGroup {
  originY: number;
  secondaries: Array<{ entry: EntryNode; y: number }>;
}

interface StatePalette {
  color: string;
  pillFill: string;
  pillText: string;
}

const STATE_PALETTE: Record<HazardState, StatePalette> = {
  CANDIDATE: {
    color: "#fbbf24",
    pillFill: "rgba(251, 191, 36, 0.12)",
    pillText: "#fcd34d",
  },
  VERIFIED: {
    color: "#ef4444",
    pillFill: "rgba(239, 68, 68, 0.13)",
    pillText: "#fca5a5",
  },
  UNCERTAIN: {
    color: "#a78bfa",
    pillFill: "rgba(167, 139, 250, 0.13)",
    pillText: "#c4b5fd",
  },
  EXPIRED: {
    color: "#64748b",
    pillFill: "rgba(100, 116, 139, 0.14)",
    pillText: "#cbd5e1",
  },
};

const EDGE_COLORS: Record<EdgeKind, string> = {
  counted: "#34d399",
  deduped: "#fbbf24",
  ignored: "#64748b",
};

const MONO_FONT =
  "JetBrains Mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";

/* Graph layout constants (viewBox units). */
const CANVAS_W = 1040;
const MIN_CANVAS_H = 468;
const ROW_H = 48;
const ORIGIN_X = 16;
const ORIGIN_W = 182;
const ORIGIN_H = 58;
const SECONDARY_X = 270;
const SECONDARY_W = 232;
const SECONDARY_H = 38;
const HAZARD_X = 730;
const HAZARD_W = 292;
const HAZARD_H = 118;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function safeCount(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.round(value));
}

function formatPosition(value: number): string {
  if (!Number.isFinite(value)) return "--";
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, Math.max(1, max - 1))}…` : value;
}

function truncateMiddle(value: string, max: number): string {
  if (value.length <= max) return value;
  const head = Math.ceil((max - 1) / 2);
  const tail = Math.floor((max - 1) / 2);
  return `${value.slice(0, head)}…${value.slice(value.length - tail)}`;
}

function baseCarName(value: string): string | null {
  const match = value.match(/\bcar\s+([a-z0-9]+)\b/i);
  return match ? `Car ${match[1].toUpperCase()}` : null;
}

function extractOrigin(entry: LineageNode): string {
  const record = entry as Record<string, unknown>;
  for (const key of ["origin", "origin_id", "origin_node", "source", "root"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) {
      return baseCarName(value) ?? value.trim();
    }
  }

  const reason = String(entry.reason ?? "");
  const originFromReason =
    reason.match(/\borigin\s+(?:is\s+)?(Car\s+[A-Za-z0-9]+)/i) ??
    reason.match(/\bfrom\s+(Car\s+[A-Za-z0-9]+)/i) ??
    reason.match(/\b(Car\s+[A-Za-z0-9]+)\s+(?:relayed\s+copy|copy|relay)/i);
  if (originFromReason) {
    return baseCarName(originFromReason[1]) ?? originFromReason[1];
  }

  const nodeName = String(entry.node ?? "").trim();
  return baseCarName(nodeName) ?? (nodeName || "Unknown source");
}

function hasRelayHop(entry: LineageNode): boolean {
  const record = entry as Record<string, unknown>;
  for (const key of ["hop", "hops", "hop_count"]) {
    const value = record[key];
    const numeric =
      typeof value === "number" ? value : Number(value as string | undefined);
    if (Number.isFinite(numeric) && numeric >= 1) return true;
  }
  return false;
}

function classifyNonCounted(
  entry: LineageNode,
  reason: string,
): { kind: "deduped" | "ignored"; statusLabel: string } {
  const dedupLike =
    hasRelayHop(entry) ||
    /dedup|relay|copy|duplicate|same origin|echo|forwarded|repeat/i.test(
      reason,
    );
  if (dedupLike) {
    return { kind: "deduped", statusLabel: "DEDUPED" };
  }

  const modality = String(entry.modality ?? "").trim().toUpperCase();
  const coverageLike =
    /no coverage|other lane|out of (?:lane|range)|not in lane|coverage gap|lane mismatch|lane differ|uncovered/i.test(
      reason,
    ) || modality === "CLR";
  return {
    kind: "ignored",
    statusLabel: coverageLike ? "NO COVERAGE" : "IGNORED",
  };
}

function secondaryDisplayName(entry: LineageNode): string {
  const node = String(entry.node ?? "").trim() || "Unknown source";
  const modality = String(entry.modality ?? "").trim().toUpperCase();
  if (modality && !node.toUpperCase().includes(modality)) {
    return `${node} ${modality}`;
  }
  return node;
}

function buildGroups(lineage: LineageNode[]): SourceGroup[] {
  const groupMap = new Map<string, SourceGroup>();

  lineage.forEach((entry, index) => {
    const origin = extractOrigin(entry);
    const modality = String(entry.modality ?? "").trim().toUpperCase();
    const counted = entry.counted === true;
    const reason = entry.reason?.trim() || "No rationale recorded.";
    const classification = counted
      ? { kind: "counted" as const, statusLabel: "COUNTED" }
      : classifyNonCounted(entry, reason);

    const parsedEntry: EntryNode = {
      entry,
      index,
      origin,
      displayName: secondaryDisplayName(entry),
      modality,
      counted,
      reason,
      kind: classification.kind,
      statusLabel: classification.statusLabel,
    };

    let group = groupMap.get(origin);
    if (!group) {
      group = {
        origin,
        entries: [],
        countedEntries: [],
        secondaryEntries: [],
        hasCounted: false,
        modalities: [],
        edgeKind: "ignored",
      };
      groupMap.set(origin, group);
    }

    group.entries.push(parsedEntry);
    if (counted) {
      group.countedEntries.push(parsedEntry);
    } else {
      group.secondaryEntries.push(parsedEntry);
    }
  });

  return Array.from(groupMap.values()).map((group) => {
    const hasCounted = group.countedEntries.length > 0;
    const modalities = Array.from(
      new Set(
        group.countedEntries
          .map((entry) => entry.modality)
          .filter((value) => value.length > 0),
      ),
    );
    const edgeKind: EdgeKind = hasCounted
      ? "counted"
      : group.secondaryEntries.some((entry) => entry.kind === "deduped")
        ? "deduped"
        : "ignored";
    return { ...group, hasCounted, modalities, edgeKind };
  });
}

function layoutGroups(groups: SourceGroup[]): {
  positioned: PositionedGroup[];
  canvasHeight: number;
  hazardY: number;
} {
  const totalSlots = groups.reduce(
    (sum, group) => sum + Math.max(1, group.secondaryEntries.length),
    0,
  );
  const stackHeight = totalSlots * ROW_H;
  const canvasHeight = Math.max(MIN_CANVAS_H, stackHeight + 88);
  const hazardY = canvasHeight / 2;
  const stackTop = hazardY - stackHeight / 2;

  let cursor = 0;
  const positioned = groups.map<PositionedGroup>((group) => {
    const secondaries = group.secondaryEntries.map((entry, index) => ({
      entry,
      y: stackTop + (cursor + index + 0.5) * ROW_H,
    }));
    const slots = Math.max(1, secondaries.length);
    const originY =
      secondaries.length > 0
        ? (secondaries[0].y + secondaries[secondaries.length - 1].y) / 2
        : stackTop + (cursor + 0.5) * ROW_H;
    cursor += slots;
    return { ...group, originY, secondaries };
  });

  return { positioned, canvasHeight, hazardY };
}

function originBadge(origin: string): {
  label: string;
  color: string;
  fill: string;
} {
  const car = baseCarName(origin);
  if (car) {
    const suffix = car.replace(/^Car\s+/i, "").toUpperCase();
    const isA = suffix === "A";
    const isB = suffix === "B";
    return {
      label: suffix.slice(0, 2),
      color: isA ? "#22d3ee" : isB ? "#34d399" : "#94a3b8",
      fill: isA
        ? "rgba(34, 211, 238, 0.14)"
        : isB
          ? "rgba(52, 211, 153, 0.14)"
          : "rgba(148, 163, 184, 0.14)",
    };
  }
  return {
    label: origin.slice(0, 1).toUpperCase() || "?",
    color: "#94a3b8",
    fill: "rgba(148, 163, 184, 0.14)",
  };
}

function originSubline(group: SourceGroup): string {
  if (group.hasCounted) {
    const modalities = group.modalities.join("+");
    return modalities ? `+1 SOURCE · ${modalities}` : "+1 SOURCE";
  }
  return group.secondaryEntries.some((entry) => entry.kind === "deduped")
    ? "DEDUPED ONLY"
    : "NO COVERAGE";
}

function EdgeDefs() {
  return (
    <defs>
      <marker
        id="lg-arrow-counted"
        viewBox="0 0 10 10"
        refX="8.5"
        refY="5"
        markerWidth="6.5"
        markerHeight="6.5"
        orient="auto"
      >
        <path d="M 1 1 L 9 5 L 1 9 Z" fill={EDGE_COLORS.counted} />
      </marker>
      <marker
        id="lg-arrow-deduped"
        viewBox="0 0 10 10"
        refX="8.5"
        refY="5"
        markerWidth="6.5"
        markerHeight="6.5"
        orient="auto"
      >
        <path d="M 1 1 L 9 5 L 1 9 Z" fill={EDGE_COLORS.deduped} />
      </marker>
      <marker
        id="lg-arrow-ignored"
        viewBox="0 0 10 10"
        refX="8.5"
        refY="5"
        markerWidth="6.5"
        markerHeight="6.5"
        orient="auto"
      >
        <path d="M 1 1 L 9 5 L 1 9 Z" fill={EDGE_COLORS.ignored} />
      </marker>
    </defs>
  );
}

interface GraphSceneProps {
  hazard: HazardEvent;
  groups: SourceGroup[];
}

function GraphScene({ hazard, groups }: GraphSceneProps) {
  const { positioned, canvasHeight, hazardY } = layoutGroups(groups);
  const palette = STATE_PALETTE[hazard.state] ?? STATE_PALETTE.EXPIRED;
  const hc = clamp01(hazard.hc_score);
  const independent = safeCount(hazard.independent_sources);
  const totalReports = safeCount(hazard.total_reports);
  const stateLabel = hazard.state ?? "EXPIRED";
  const stateBadgeWidth = stateLabel.length * 6.2 + 22;
  const uidLabel = truncateMiddle(hazard.uid || "unknown-hazard", 28);

  const edges: React.ReactNode[] = [];
  const nodes: React.ReactNode[] = [];

  for (const group of positioned) {
    const dot = originBadge(group.origin);
    const accent = EDGE_COLORS[group.edgeKind];
    const counted = group.hasCounted;
    const originLeft = ORIGIN_X;
    const originTop = group.originY - ORIGIN_H / 2;
    const originRight = originLeft + ORIGIN_W;
    const originCenterY = group.originY;

    // Branches from origin -> secondary / relayed / ignored evidence nodes.
    group.secondaries.forEach(({ entry, y }, secondaryIndex) => {
      const branchColor = EDGE_COLORS[entry.kind];
      const startX = originRight + 2;
      const endX = SECONDARY_X - 4;
      edges.push(
        <path
          key={`branch-${group.origin}-${entry.index}-${secondaryIndex}`}
          d={`M ${startX} ${originCenterY} C ${startX + 40} ${originCenterY}, ${
            SECONDARY_X - 40
          } ${y}, ${endX} ${y}`}
          fill="none"
          stroke={branchColor}
          strokeWidth={1.7}
          strokeDasharray="5 4"
          strokeOpacity={0.82}
          markerEnd={`url(#lg-arrow-${entry.kind})`}
        />,
      );
    });

    // Origin -> hazard edge.
    const startX = originRight + 2;
    const endX = HAZARD_X - 5;
    edges.push(
      <path
        key={`main-${group.origin}`}
        d={`M ${startX} ${originCenterY} C 420 ${originCenterY}, 520 ${hazardY}, ${endX} ${hazardY}`}
        fill="none"
        stroke={accent}
        strokeWidth={counted ? 2.3 : 1.9}
        strokeDasharray={counted ? undefined : "7 6"}
        strokeOpacity={counted ? 0.95 : 0.78}
        strokeLinecap="round"
        markerEnd={`url(#lg-arrow-${group.edgeKind})`}
      />,
    );

    nodes.push(
      <g
        key={`origin-${group.origin}`}
        transform={`translate(${originLeft}, ${originTop})`}
      >
        <title>
          {`${group.origin} — ${originSubline(group)} (${group.entries.length} lineage ${
            group.entries.length === 1 ? "entry" : "entries"
          })`}
        </title>
        <rect
          width={ORIGIN_W}
          height={ORIGIN_H}
          rx={11}
          fill={counted ? "#0c1a1e" : "#0c1420"}
          stroke={accent}
          strokeWidth={1.4}
          strokeDasharray={counted ? undefined : "5 4"}
          strokeOpacity={counted ? 0.85 : 0.7}
        />
        <circle
          cx={26}
          cy={ORIGIN_H / 2}
          r={13}
          fill={dot.fill}
          stroke={dot.color}
          strokeOpacity={0.45}
          strokeWidth={1}
        />
        <text
          x={26}
          y={ORIGIN_H / 2 + 4}
          textAnchor="middle"
          fontFamily={MONO_FONT}
          fontSize={11}
          fontWeight={800}
          fill={dot.color}
        >
          {dot.label}
        </text>
        <text
          x={46}
          y={24}
          fontFamily={MONO_FONT}
          fontSize={12.5}
          fontWeight={700}
          fill="#e2e8f0"
        >
          {truncate(group.origin, 15)}
        </text>
        <text
          x={46}
          y={41}
          fontFamily={MONO_FONT}
          fontSize={8}
          fontWeight={600}
          letterSpacing="0.055em"
          fill={accent}
        >
          {originSubline(group)}
        </text>
      </g>,
    );

    group.secondaries.forEach(({ entry, y }, secondaryIndex) => {
      const color = EDGE_COLORS[entry.kind];
      const name = truncate(entry.displayName, 17);
      const status = entry.statusLabel;
      const reasonShort = truncate(entry.reason, 39);
      const secondaryTop = y - SECONDARY_H / 2;
      nodes.push(
        <g
          key={`secondary-${group.origin}-${entry.index}-${secondaryIndex}`}
          transform={`translate(${SECONDARY_X}, ${secondaryTop})`}
        >
          <title>
            {`${entry.displayName} — ${entry.statusLabel}: ${entry.reason}`}
          </title>
          <rect
            width={SECONDARY_W}
            height={SECONDARY_H}
            rx={9}
            fill="#0a111c"
            stroke={color}
            strokeOpacity={0.45}
            strokeWidth={1.1}
          />
          <circle cx={11} cy={13} r={2.4} fill={color} opacity={0.9} />
          <text
            x={18}
            y={16}
            fontFamily={MONO_FONT}
            fontSize={10}
            fontWeight={700}
            fill="#e2e8f0"
          >
            {name}
          </text>
          <text
            x={SECONDARY_W - 9}
            y={15.5}
            textAnchor="end"
            fontFamily={MONO_FONT}
            fontSize={7.2}
            fontWeight={700}
            letterSpacing="0.05em"
            fill={color}
          >
            {status}
          </text>
          <text
            x={11}
            y={30}
            fontFamily={MONO_FONT}
            fontSize={8}
            fill="#7c8ca3"
          >
            {reasonShort}
          </text>
        </g>,
      );
    });
  }

  const hazardTop = hazardY - HAZARD_H / 2;
  const badgeX = HAZARD_W - 16 - stateBadgeWidth;

  return (
    <svg
      className="h-full w-full"
      viewBox={`0 0 ${CANVAS_W} ${canvasHeight}`}
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label={`Evidence lineage graph for hazard ${hazard.uid}: ${independent} independent source${
        independent === 1 ? "" : "s"
      }, ${groups.length} origin node${groups.length === 1 ? "" : "s"}, ${
        groups.reduce((sum, group) => sum + group.secondaryEntries.length, 0)
      } secondary evidence nodes, state ${stateLabel}, HC score ${hc.toFixed(
        2,
      )}.`}
    >
      <EdgeDefs />

      {/* Faint column captions */}
      <g aria-hidden="true">
        <text
          x={ORIGIN_X + 2}
          y={20}
          fontFamily={MONO_FONT}
          fontSize={7.5}
          fontWeight={600}
          letterSpacing="0.16em"
          fill="#475569"
        >
          ORIGIN SOURCES
        </text>
        <text
          x={SECONDARY_X + 2}
          y={20}
          fontFamily={MONO_FONT}
          fontSize={7.5}
          fontWeight={600}
          letterSpacing="0.16em"
          fill="#475569"
        >
          SECONDARY / RELAYED EVIDENCE
        </text>
        <text
          x={HAZARD_X + 2}
          y={20}
          fontFamily={MONO_FONT}
          fontSize={7.5}
          fontWeight={600}
          letterSpacing="0.16em"
          fill="#475569"
        >
          HAZARD EVENT
        </text>
      </g>

      {/* Edges render underneath all nodes */}
      <g aria-hidden="true">{edges}</g>

      {/* Empty-lineage note */}
      {groups.length === 0 ? (
        <text
          x={HAZARD_X - 34}
          y={hazardY}
          textAnchor="end"
          fontFamily={MONO_FONT}
          fontSize={9.5}
          fill="#64748b"
        >
          No source nodes in lineage_tree
        </text>
      ) : null}

      {/* Origin + secondary nodes */}
      {nodes}

      {/* Center / terminal hazard node */}
      <g transform={`translate(${HAZARD_X}, ${hazardTop})`}>
        <title>
          {`Hazard ${hazard.uid} · ${stateLabel} · HC ${hc.toFixed(2)} · ${independent}/${totalReports} sources`}
        </title>
        <rect
          x={-5}
          y={-5}
          width={HAZARD_W + 10}
          height={HAZARD_H + 10}
          rx={17}
          fill={palette.color}
          opacity={0.07}
        />
        <rect
          width={HAZARD_W}
          height={HAZARD_H}
          rx={14}
          fill="#0d1624"
          stroke={palette.color}
          strokeOpacity={0.62}
          strokeWidth={1.5}
        />

        <text
          x={18}
          y={24}
          fontFamily={MONO_FONT}
          fontSize={8}
          fontWeight={600}
          letterSpacing="0.16em"
          fill="#64748b"
        >
          HAZARD EVENT
        </text>

        {/* State badge */}
        <g transform={`translate(${badgeX}, 10)`}>
          <rect
            width={stateBadgeWidth}
            height={21}
            rx={6}
            fill={palette.pillFill}
            stroke={palette.color}
            strokeOpacity={0.5}
            strokeWidth={1}
          />
          <circle cx={10} cy={10.5} r={2.6} fill={palette.color} />
          <text
            x={17}
            y={13.6}
            fontFamily={MONO_FONT}
            fontSize={8.5}
            fontWeight={700}
            letterSpacing="0.06em"
            fill={palette.pillText}
          >
            {stateLabel}
          </text>
        </g>

        <text
          x={18}
          y={51}
          fontFamily={MONO_FONT}
          fontSize={15}
          fontWeight={700}
          fill="#f1f5f9"
        >
          {uidLabel}
        </text>
        <text
          x={18}
          y={69}
          fontFamily={MONO_FONT}
          fontSize={9.5}
          fill="#94a3b8"
        >
          {`${formatPosition(hazard.pos_cm)} cm · Lane ${hazard.lane}`}
        </text>

        <line
          x1={18}
          y1={81}
          x2={HAZARD_W - 18}
          y2={81}
          stroke="#1f2937"
          strokeWidth={1}
        />

        <text
          x={18}
          y={101}
          fontFamily={MONO_FONT}
          fontSize={8.5}
          fontWeight={600}
          letterSpacing="0.08em"
          fill="#64748b"
        >
          HC
        </text>
        <text
          x={40}
          y={103}
          fontFamily={MONO_FONT}
          fontSize={23}
          fontWeight={800}
          fill={palette.color}
        >
          {hc.toFixed(2)}
        </text>
        <text
          x={HAZARD_W - 18}
          y={101}
          textAnchor="end"
          fontFamily={MONO_FONT}
          fontSize={9.5}
          fontWeight={600}
          fill="#cbd5e1"
        >
          {`${independent} / ${totalReports}`}
        </text>
        <text
          x={HAZARD_W - 18}
          y={103}
          textAnchor="end"
          fontFamily={MONO_FONT}
          fontSize={7}
          letterSpacing="0.1em"
          fill="#64748b"
          transform={`translate(0, -12)`}
        >
          SOURCES / REPORTS
        </text>
      </g>
    </svg>
  );
}

function LegendItem({
  kind,
  label,
}: {
  kind: EdgeKind;
  label: string;
}) {
  const color = EDGE_COLORS[kind];
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap font-mono text-[8.5px] font-medium uppercase tracking-[0.07em] text-slate-400">
      <svg
        width="34"
        height="10"
        viewBox="0 0 34 10"
        aria-hidden="true"
        className="shrink-0"
      >
        <line
          x1="1"
          y1="5"
          x2="25"
          y2="5"
          stroke={color}
          strokeWidth={kind === "counted" ? 2.2 : 1.8}
          strokeDasharray={kind === "counted" ? undefined : "5 4"}
          strokeLinecap="round"
        />
        <path d="M 25 1.5 L 32 5 L 25 8.5 Z" fill={color} />
      </svg>
      {label}
    </span>
  );
}

function EmptyGraph() {
  return (
    <div className="relative flex min-h-0 flex-1 flex-col items-center justify-center px-6 py-8 text-center">
      <div
        className="pointer-events-none absolute inset-0 opacity-40"
        style={{
          backgroundImage:
            "radial-gradient(circle, rgba(148,163,184,0.16) 1px, transparent 1px)",
          backgroundSize: "22px 22px",
          maskImage:
            "radial-gradient(ellipse at center, black 0%, transparent 70%)",
          WebkitMaskImage:
            "radial-gradient(ellipse at center, black 0%, transparent 70%)",
        }}
        aria-hidden="true"
      />
      <div className="relative flex h-12 w-12 items-center justify-center rounded-xl border border-dashed border-cyan-400/25 bg-cyan-400/[0.05] text-cyan-300/80">
        <Network size={21} strokeWidth={1.8} aria-hidden="true" />
      </div>
      <p className="relative mt-3 text-[13px] font-medium text-slate-300">
        No hazards to map yet
      </p>
      <p className="relative mt-1.5 max-w-[300px] text-[11px] leading-relaxed text-slate-500">
        Load a scenario or start the simulator to inspect how independent
        sources, relays, and coverage checks shape each hazard verdict.
      </p>
    </div>
  );
}

export function LineageGraphTab({
  hazards,
  selectedHazardUid,
  onSelectHazard,
}: LineageGraphTabProps) {
  const selectedHazard = useMemo(() => {
    if (hazards.length === 0) return null;
    return (
      hazards.find((hazard) => hazard.uid === selectedHazardUid) ??
      [...hazards].reverse().find((hazard) => hazard.state !== "EXPIRED") ??
      hazards[hazards.length - 1]
    );
  }, [hazards, selectedHazardUid]);

  const groups = useMemo(() => {
    if (!selectedHazard) return [];
    const lineage = Array.isArray(selectedHazard.lineage_tree)
      ? selectedHazard.lineage_tree
      : [];
    return buildGroups(lineage);
  }, [selectedHazard]);

  const activeHazards = useMemo(
    () => hazards.filter((hazard) => hazard.state !== "EXPIRED"),
    [hazards],
  );
  const historicalHazards = useMemo(
    () => hazards.filter((hazard) => hazard.state === "EXPIRED"),
    [hazards],
  );

  const countedOrigins = groups.filter((group) => group.hasCounted).length;
  const secondaryCount = groups.reduce(
    (sum, group) => sum + group.secondaryEntries.length,
    0,
  );
  const dedupedCount = groups.reduce(
    (sum, group) =>
      sum +
      group.secondaryEntries.filter((entry) => entry.kind === "deduped").length,
    0,
  );

  const orderedHazards = useMemo(() => {
    const active = hazards.filter((hazard) => hazard.state !== "EXPIRED");
    const historical = hazards.filter((hazard) => hazard.state === "EXPIRED");
    return { active, historical };
  }, [hazards]);

  return (
    <section
      className="console-card flex min-h-0 flex-1 flex-col overflow-hidden"
      aria-label="Evidence lineage graph"
    >
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-line/80 px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-cyan-400/20 bg-cyan-400/[0.07] text-cyan-300">
            <GitBranch size={13} strokeWidth={2.1} aria-hidden="true" />
          </span>
          <div className="flex min-w-0 items-baseline gap-2.5">
            <h2 className="whitespace-nowrap text-[12.5px] font-semibold tracking-[-0.005em] text-slate-100">
              Lineage Graph
            </h2>
            <span className="hidden font-mono text-[9px] uppercase tracking-[0.16em] text-slate-500 md:inline">
              Evidence topology · solid = counted · dashed = excluded
            </span>
          </div>
        </div>

        <div className="flex min-w-0 items-center gap-2">
          <label
            htmlFor="lineage-hazard-select"
            className="whitespace-nowrap font-mono text-[8.5px] font-medium uppercase tracking-[0.14em] text-slate-500"
          >
            Hazard
          </label>
          <div className="relative min-w-0">
            <select
              id="lineage-hazard-select"
              aria-label="Select hazard to inspect in the lineage graph"
              value={selectedHazard?.uid ?? ""}
              disabled={hazards.length === 0}
              onChange={(event) => {
                if (event.target.value) onSelectHazard(event.target.value);
              }}
              className="h-8 w-[330px] max-w-[52vw] appearance-none rounded-md border border-line bg-[#0b111c] pl-2.5 pr-7 font-mono text-[10px] text-slate-200 outline-none transition-colors hover:border-slate-600 focus:border-cyan-400/60 focus:ring-2 focus:ring-cyan-400/25 disabled:cursor-not-allowed disabled:text-slate-600"
            >
              {hazards.length === 0 ? (
                <option value="">No hazards yet</option>
              ) : null}
              {orderedHazards.active.length > 0 ? (
                <optgroup label={`Active hazards (${orderedHazards.active.length})`}>
                  {orderedHazards.active.map((hazard) => (
                    <option key={hazard.uid} value={hazard.uid}>
                      {`${truncateMiddle(hazard.uid, 22)} · ${hazard.state} · HC ${clamp01(
                        hazard.hc_score,
                      ).toFixed(2)}`}
                    </option>
                  ))}
                </optgroup>
              ) : null}
              {orderedHazards.historical.length > 0 ? (
                <optgroup
                  label={`Historical hazards (${orderedHazards.historical.length})`}
                >
                  {orderedHazards.historical.map((hazard) => (
                    <option key={hazard.uid} value={hazard.uid}>
                      {`${truncateMiddle(hazard.uid, 22)} · ${hazard.state} · HC ${clamp01(
                        hazard.hc_score,
                      ).toFixed(2)}`}
                    </option>
                  ))}
                </optgroup>
              ) : null}
            </select>
            <span
              className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500"
              aria-hidden="true"
            >
              ▾
            </span>
          </div>
        </div>
      </header>

      {selectedHazard ? (
        <>
          <div className="relative min-h-0 flex-1 overflow-hidden">
            <div
              className="pointer-events-none absolute inset-0 opacity-50"
              style={{
                backgroundImage:
                  "radial-gradient(circle, rgba(148,163,184,0.11) 1px, transparent 1px)",
                backgroundSize: "22px 22px",
                maskImage:
                  "radial-gradient(ellipse at 50% 50%, black 20%, transparent 82%)",
                WebkitMaskImage:
                  "radial-gradient(ellipse at 50% 50%, black 20%, transparent 82%)",
              }}
              aria-hidden="true"
            />
            <div className="absolute inset-0 flex items-center justify-center p-2">
              <GraphScene hazard={selectedHazard} groups={groups} />
            </div>
          </div>

          <footer className="flex shrink-0 flex-wrap items-center justify-between gap-x-5 gap-y-1.5 border-t border-line/70 px-4 py-2.5">
            <div
              className="flex flex-wrap items-center gap-x-5 gap-y-1.5"
              aria-label="Lineage edge legend"
            >
              <LegendItem kind="counted" label="+1 Independent Source" />
              <LegendItem kind="deduped" label="DEDUPED / Same Origin" />
              <LegendItem kind="ignored" label="Ignored / No Coverage" />
            </div>
            <div className="flex items-center gap-2 whitespace-nowrap font-mono text-[8px] uppercase tracking-[0.1em] text-slate-600">
              <span>
                <span className="text-emerald-300/85">{countedOrigins}</span>{" "}
                independent
              </span>
              <span className="text-slate-800">/</span>
              <span>
                <span className="text-amber-300/80">{dedupedCount}</span> deduped
              </span>
              <span className="text-slate-800">/</span>
              <span>
                <span className="text-slate-400">{secondaryCount}</span> secondary
              </span>
              {activeHazards.length + historicalHazards.length > 1 ? (
                <>
                  <span className="text-slate-800">/</span>
                  <span>
                    {activeHazards.length} active · {historicalHazards.length} hist.
                  </span>
                </>
              ) : null}
            </div>
          </footer>
        </>
      ) : (
        <EmptyGraph />
      )}
    </section>
  );
}
