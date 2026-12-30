import {
  CheckCircle2,
  CircleSlash,
  MapPin,
  MessageSquareQuote,
  MousePointerClick,
  OctagonAlert,
  Workflow,
} from "lucide-react";
import type { HazardEvent, HazardState, LineageNode } from "../types";

export interface LineagePanelProps {
  hazard: HazardEvent | null;
}

interface StateTheme {
  color: string;
  badgeClass: string;
  dotClass: string;
  iconClass: string;
}

const STATE_THEME: Record<HazardState, StateTheme> = {
  CANDIDATE: {
    color: "#fbbf24",
    badgeClass: "border-amber-400/40 bg-amber-400/10 text-amber-300",
    dotClass: "bg-amber-400",
    iconClass: "text-amber-300",
  },
  VERIFIED: {
    color: "#ef4444",
    badgeClass: "border-red-400/45 bg-red-400/10 text-red-300",
    dotClass: "bg-red-400",
    iconClass: "text-red-400",
  },
  UNCERTAIN: {
    color: "#a78bfa",
    badgeClass: "border-violet-400/45 bg-violet-400/10 text-violet-300",
    dotClass: "bg-violet-400",
    iconClass: "text-violet-300",
  },
  EXPIRED: {
    color: "#64748b",
    badgeClass: "border-slate-500/40 bg-slate-500/10 text-slate-400",
    dotClass: "bg-slate-500",
    iconClass: "text-slate-400",
  },
};

const MODALITY_PILL: Record<string, string> = {
  CAM: "border-cyan-400/35 bg-cyan-400/[0.08] text-cyan-300",
  IMU: "border-amber-400/35 bg-amber-400/[0.08] text-amber-300",
  CLR: "border-violet-400/35 bg-violet-400/[0.08] text-violet-300",
};

const FALLBACK_MODALITY_PILL =
  "border-slate-500/35 bg-slate-500/10 text-slate-400";

function stateTheme(state: HazardState): StateTheme {
  return STATE_THEME[state] ?? STATE_THEME.EXPIRED;
}

function clampScore(value: number): number {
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

function skippedLabel(reason: string): string {
  return /dedup|relay|copy|duplicate|same origin/i.test(reason)
    ? "deduped"
    : "ignored";
}

function LineageRow({ entry }: { entry: LineageNode }) {
  const counted = entry.counted === true;
  const modality = String(entry.modality ?? "").trim().toUpperCase();
  const modalityPill = MODALITY_PILL[modality] ?? FALLBACK_MODALITY_PILL;
  const nodeName = entry.node || "Unknown source";
  const reason = entry.reason || "No rationale recorded.";
  const skipReason = skippedLabel(reason);

  return (
    <li
      className={`flex items-start gap-1.5 px-2 py-1.5 ${
        counted ? "bg-emerald-400/[0.025]" : ""
      }`}
    >
      <span
        className="mt-px shrink-0"
        title={
          counted
            ? "Counted as an independent source"
            : "Not counted (deduped or ignored)"
        }
      >
        {counted ? (
          <CheckCircle2
            size={12}
            strokeWidth={2.2}
            className="text-emerald-400"
            aria-label="Counted as an independent source"
          />
        ) : (
          <CircleSlash
            size={12}
            strokeWidth={2}
            className="text-slate-600"
            aria-label="Not counted, deduped or ignored"
          />
        )}
      </span>

      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate font-mono text-[10px] font-semibold leading-none text-slate-200">
              {nodeName}
            </span>
            <span
              className={`inline-flex h-[14px] shrink-0 items-center rounded border px-1 font-mono text-[7.5px] font-semibold uppercase leading-none tracking-[0.05em] ${modalityPill}`}
            >
              {modality || "—"}
            </span>
          </div>
          <span
            className={`shrink-0 font-mono text-[7.5px] font-medium uppercase leading-none tracking-[0.04em] ${
              counted ? "text-emerald-300/90" : "text-slate-600"
            }`}
          >
            {counted ? "+1 source" : skipReason}
          </span>
        </div>
        <p className="mt-0.5 text-[9px] leading-[1.35] text-slate-500">
          {reason}
        </p>
      </div>
    </li>
  );
}

function HazardDetail({ hazard }: { hazard: HazardEvent }) {
  const theme = stateTheme(hazard.state);
  const hc = clampScore(hazard.hc_score);
  const hcPct = hc * 100;
  const independent = safeCount(hazard.independent_sources);
  const total = safeCount(hazard.total_reports);
  const contradictions = safeCount(hazard.contradictions);
  const hasContradictions = contradictions > 0;
  const lineage = Array.isArray(hazard.lineage_tree) ? hazard.lineage_tree : [];
  const countedSources = lineage.filter((entry) => entry.counted === true).length;
  const explanation =
    hazard.explanation?.trim() || "No rationale recorded for this verdict.";

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      {/* Selected hazard identity */}
      <section
        className="shrink-0 border-b border-line/70 px-3.5 py-2"
        aria-label="Selected hazard"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-[8px] font-medium uppercase tracking-[0.16em] text-slate-500">
            Selected Hazard
          </span>
          <span
            className={`inline-flex h-[19px] shrink-0 items-center gap-1 rounded border px-1.5 font-mono text-[8px] font-semibold leading-none tracking-[0.06em] ${theme.badgeClass}`}
          >
            <span
              className={`h-1 w-1 rounded-full ${theme.dotClass}`}
              aria-hidden="true"
            />
            {hazard.state}
          </span>
        </div>

        <div className="mt-1.5 flex items-center gap-1.5">
          <OctagonAlert
            size={13}
            strokeWidth={2.2}
            className={`shrink-0 ${theme.iconClass}`}
            aria-hidden="true"
          />
          <span
            className="min-w-0 truncate font-mono text-[12px] font-semibold leading-none tracking-[0.01em] text-slate-100"
            title={hazard.uid}
          >
            {hazard.uid}
          </span>
        </div>

        <div className="mt-1.5 flex items-center gap-1.5 font-mono text-[9.5px] leading-none tabular-nums text-slate-400">
          <MapPin
            size={10}
            strokeWidth={2}
            className="shrink-0 text-slate-500"
            aria-hidden="true"
          />
          <span>{formatPosition(hazard.pos_cm)} cm</span>
          <span className="text-slate-700" aria-hidden="true">
            ·
          </span>
          <span>Lane {hazard.lane}</span>
        </div>
      </section>

      {/* HC confidence bar */}
      <section
        className="shrink-0 border-b border-line/70 px-3.5 py-2"
        aria-label="HC confidence score"
      >
        <div className="flex items-baseline justify-between gap-2">
          <span className="font-mono text-[8.5px] font-medium uppercase tracking-[0.12em] text-slate-500">
            HC Confidence
          </span>
          <span
            className="font-mono text-[15px] font-semibold leading-none tabular-nums"
            style={{ color: theme.color }}
          >
            {hc.toFixed(2)}
          </span>
        </div>

        <div
          className="relative mt-2 h-2.5 rounded-full border border-line bg-[#080e17]"
          role="progressbar"
          aria-label="HC confidence"
          aria-valuemin={0}
          aria-valuemax={1}
          aria-valuenow={hc}
          aria-valuetext={`${hc.toFixed(2)} of 1.00`}
        >
          <div
            className="h-full rounded-full transition-[width] duration-300 ease-out"
            style={{
              width: `${hcPct}%`,
              backgroundColor: theme.color,
              opacity: 0.92,
            }}
          />
          <span
            className="pointer-events-none absolute -bottom-[3px] -top-[3px] w-px bg-slate-100/40"
            style={{ left: "50%" }}
            title="UNCERTAIN threshold · 0.50"
            aria-hidden="true"
          />
          <span
            className="pointer-events-none absolute -bottom-[3px] -top-[3px] w-px bg-slate-100/40"
            style={{ left: "70%" }}
            title="VERIFIED threshold · 0.70"
            aria-hidden="true"
          />
        </div>

        <div className="relative mt-1 h-[9px] font-mono text-[7px] leading-none">
          <span className="absolute right-[calc(50%+2px)] top-0 whitespace-nowrap uppercase tracking-[0.03em] text-slate-600">
            <span className="text-slate-500">0.50</span> UNCERTAIN
          </span>
          <span className="absolute left-[calc(70%+2px)] top-0 whitespace-nowrap uppercase tracking-[0.03em] text-slate-600">
            <span className="text-slate-500">0.70</span> VERIFIED
          </span>
        </div>
      </section>

      {/* Independence vs total + contradictions */}
      <section
        className="shrink-0 border-b border-line/70 px-3.5 py-2"
        aria-label="Source counters"
      >
        <div className="grid grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] gap-2">
          <div
            className="rounded-lg border border-line/80 bg-[#0b111c]/70 px-2 py-1.5"
            title={`${independent} independent source${independent === 1 ? "" : "s"} counted from ${total} total report${total === 1 ? "" : "s"}`}
          >
            <div className="flex items-end justify-between gap-1">
              <div className="min-w-0">
                <div className="font-mono text-[7px] font-medium uppercase leading-[1.35] tracking-[0.06em] text-slate-500">
                  <span className="block whitespace-nowrap">Independent</span>
                  <span className="block whitespace-nowrap">Sources</span>
                </div>
                <div className="mt-1 font-mono text-[22px] font-bold leading-none tabular-nums text-cyan-200">
                  {independent}
                </div>
              </div>
              <span
                className="pb-[3px] font-mono text-[8px] uppercase leading-none tracking-[0.04em] text-slate-600"
                aria-hidden="true"
              >
                vs
              </span>
              <div className="min-w-0 text-right">
                <div className="font-mono text-[7px] font-medium uppercase leading-[1.35] tracking-[0.06em] text-slate-500">
                  <span className="block whitespace-nowrap">Total</span>
                  <span className="block whitespace-nowrap">Reports</span>
                </div>
                <div className="mt-1 font-mono text-[18px] font-semibold leading-none tabular-nums text-slate-200">
                  {total}
                </div>
              </div>
            </div>
          </div>

          <div
            className={`rounded-lg border px-2 py-1.5 ${
              hasContradictions
                ? "border-amber-400/40 bg-amber-400/[0.07]"
                : "border-line/80 bg-[#0b111c]/70"
            }`}
            title="Contradiction count (same-lane coverage only)"
          >
            <div className="font-mono text-[7px] font-medium uppercase leading-none tracking-[0.06em] text-slate-500">
              Contradictions
            </div>
            <div
              className={`mt-1 font-mono text-[22px] font-bold leading-none tabular-nums ${
                hasContradictions ? "text-amber-300" : "text-slate-400"
              }`}
            >
              {contradictions}
            </div>
            <div
              className={`mt-1 font-mono text-[7px] leading-[1.3] ${
                hasContradictions ? "text-amber-200/70" : "text-slate-600"
              }`}
            >
              Same-lane coverage only
            </div>
          </div>
        </div>
      </section>

      {/* Evidence lineage list */}
      <section className="px-3.5 pt-2" aria-label="Lineage breakdown">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-mono text-[8.5px] font-medium uppercase tracking-[0.12em] text-slate-500">
            Lineage Breakdown
          </h3>
          <span className="font-mono text-[7.5px] uppercase tracking-[0.06em] text-slate-600">
            <span className="text-emerald-300/85">{countedSources}</span>
            {" / "}
            {lineage.length} counted
          </span>
        </div>

        {lineage.length > 0 ? (
          <ul className="mt-1.5 divide-y divide-line/60 overflow-hidden rounded-lg border border-line/80 bg-[#0b111c]/55">
            {lineage.map((entry, index) => (
              <LineageRow
                key={`${entry.node}-${entry.modality}-${index}`}
                entry={entry}
              />
            ))}
          </ul>
        ) : (
          <p className="mt-1.5 rounded-lg border border-dashed border-line bg-[#0b111c]/40 px-2.5 py-2.5 text-center font-mono text-[8.5px] uppercase tracking-[0.08em] text-slate-600">
            No lineage records attached yet
          </p>
        )}
      </section>

      {/* Why verdict callout */}
      <div className="mt-auto shrink-0 px-3.5 pb-2.5 pt-2.5">
        <div className="rounded-lg border border-violet-400/20 bg-violet-400/[0.045] px-2.5 py-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.02)]">
          <div className="flex items-center gap-1.5">
            <MessageSquareQuote
              size={11}
              strokeWidth={2}
              className="shrink-0 text-violet-300"
              aria-hidden="true"
            />
            <span className="font-mono text-[8.5px] font-semibold uppercase tracking-[0.1em] text-violet-300">
              Why this verdict?
            </span>
          </div>
          <p className="mt-1 text-[9.5px] leading-[1.45] text-slate-300">
            {explanation}
          </p>
        </div>
      </div>
    </div>
  );
}

function EmptyLineage() {
  return (
    <div className="relative flex min-h-0 flex-1 flex-col items-center justify-center px-5 py-6 text-center">
      <div
        className="pointer-events-none absolute inset-x-5 top-0 h-px bg-gradient-to-r from-transparent via-slate-700/40 to-transparent"
        aria-hidden="true"
      />
      <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-dashed border-violet-400/25 bg-violet-400/[0.05] text-violet-300/80">
        <MousePointerClick size={19} strokeWidth={1.8} aria-hidden="true" />
      </div>
      <p className="mt-3 text-[12px] font-medium text-slate-300">
        No hazard selected
      </p>
      <p className="mt-1.5 max-w-[195px] text-[10.5px] leading-relaxed text-slate-500">
        Click any hazard marker on the virtual track to inspect its evidence
        lineage and verification verdict.
      </p>
    </div>
  );
}

export function LineagePanel({ hazard }: LineagePanelProps) {
  return (
    <aside
      className="console-card flex h-full min-h-0 flex-col overflow-hidden"
      aria-label="Evidence lineage and why panel"
    >
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-line/80 px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-violet-400/20 bg-violet-400/[0.07] text-violet-300">
            <Workflow size={13} strokeWidth={2.1} aria-hidden="true" />
          </span>
          <h2 className="truncate whitespace-nowrap text-[12.5px] font-semibold tracking-[-0.005em] text-slate-100">
            Evidence &amp; Why
          </h2>
        </div>
        <span className="shrink-0 rounded border border-line bg-[#0b111c] px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-[0.14em] text-slate-500">
          Lineage
        </span>
      </header>

      {hazard ? <HazardDetail hazard={hazard} /> : <EmptyLineage />}
    </aside>
  );
}
