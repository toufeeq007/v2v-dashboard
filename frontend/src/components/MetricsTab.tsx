import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Activity,
  ChartColumn,
  Clock,
  FileDown,
  Info,
  Network,
  ShieldAlert,
  type LucideIcon,
} from "lucide-react";
import { apiUrl, fetchJson } from "../lib/api";
import type {
  DashboardState,
  MetricsSummary,
  PacketStatus,
} from "../types";

export interface MetricsTabProps {
  state: DashboardState;
}

interface StatusRow {
  status: PacketStatus;
  color: string;
  trackClass: string;
}

const STATUS_ROWS: readonly StatusRow[] = [
  { status: "ACCEPTED", color: "#34d399", trackClass: "bg-emerald-400" },
  { status: "DEDUPED", color: "#fbbf24", trackClass: "bg-amber-400" },
  { status: "REJECTED_STALE", color: "#60a5fa", trackClass: "bg-blue-400" },
  {
    status: "REJECTED_BAD_TAG",
    color: "#fb7185",
    trackClass: "bg-rose-400",
  },
];

const METRICS_POLL_MS = 2000;
const METRICS_TIMEOUT_MS = 3500;

function toNumber(value: unknown): number {
  const numeric = typeof value === "number" ? value : Number(value);
  return Number.isFinite(numeric) ? numeric : 0;
}

function nonNegative(value: unknown): number {
  return Math.max(0, toNumber(value));
}

function formatCount(value: unknown): string {
  return Math.round(nonNegative(value)).toLocaleString("en-US");
}

function formatPercent(value: unknown): string {
  return `${nonNegative(value).toFixed(1)}%`;
}

function formatLatency(value: unknown): string {
  return nonNegative(value).toFixed(1);
}

function formatClock(ts: number): string {
  const date = new Date(ts);
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(
    date.getSeconds(),
  )}`;
}

function isMetricsSummary(value: unknown): value is MetricsSummary {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.total_logged_packets === "number" &&
    typeof record.duplicate_rejection_rate === "number" &&
    typeof record.false_alert_acceptance_rate === "number" &&
    typeof record.avg_packet_latency_ms === "number" &&
    typeof record.total_hazards === "number" &&
    typeof record.active_hazards === "number" &&
    typeof record.historical_hazards === "number" &&
    typeof record.packet_status_counts === "object" &&
    record.packet_status_counts !== null
  );
}

function computeSnapshotMetrics(state: DashboardState): MetricsSummary {
  const counts: Record<PacketStatus, number> = {
    ACCEPTED: 0,
    DEDUPED: 0,
    REJECTED_STALE: 0,
    REJECTED_BAD_TAG: 0,
  };

  const badTagUids = new Set<string>();
  let latencySum = 0;
  let latencySamples = 0;

  for (const packet of state.recent_packets) {
    if (packet.status in counts) {
      counts[packet.status] += 1;
    }
    if (Number.isFinite(packet.latency_ms)) {
      latencySum += packet.latency_ms;
      latencySamples += 1;
    }
    if (packet.status === "REJECTED_BAD_TAG") {
      badTagUids.add(packet.hazard_uid);
    }
  }

  const hazardStates = new Map(
    state.hazards.map((hazard) => [hazard.uid, hazard.state]),
  );
  let verifiedBadTags = 0;
  for (const uid of badTagUids) {
    if (hazardStates.get(uid) === "VERIFIED") verifiedBadTags += 1;
  }

  const totalHazards = state.hazards.length;
  const historicalHazards = state.hazards.filter(
    (hazard) => hazard.state === "EXPIRED",
  ).length;
  const activeHazards = totalHazards - historicalHazards;
  const eligibleForDedup = counts.ACCEPTED + counts.DEDUPED;

  return {
    total_logged_packets: state.recent_packets.length,
    accepted_packets: counts.ACCEPTED,
    deduped_packets: counts.DEDUPED,
    rejected_stale_packets: counts.REJECTED_STALE,
    rejected_bad_tag_packets: counts.REJECTED_BAD_TAG,
    duplicate_rejection_rate:
      eligibleForDedup > 0
        ? Number(((counts.DEDUPED / eligibleForDedup) * 100).toFixed(2))
        : 0,
    false_alert_acceptance_rate:
      badTagUids.size > 0
        ? Number(((verifiedBadTags / badTagUids.size) * 100).toFixed(2))
        : 0,
    false_alerts_injected: badTagUids.size,
    false_alerts_verified: verifiedBadTags,
    avg_packet_latency_ms:
      latencySamples > 0
        ? Number((latencySum / latencySamples).toFixed(2))
        : 0,
    total_hazards: totalHazards,
    active_hazards: activeHazards,
    historical_hazards: historicalHazards,
    packet_status_counts: counts,
  };
}

interface KpiTileProps {
  title: string;
  icon: LucideIcon;
  value: string;
  unit?: string;
  valueClass: string;
  iconClass: string;
  children: ReactNode;
}

function KpiTile({
  title,
  icon: Icon,
  value,
  unit,
  valueClass,
  iconClass,
  children,
}: KpiTileProps) {
  return (
    <article className="flex min-h-[138px] flex-col rounded-xl border border-line/80 bg-[#0d1420]/80 p-3.5">
      <div className="flex items-start justify-between gap-2">
        <h3 className="font-mono text-[8.5px] font-semibold uppercase leading-[1.4] tracking-[0.13em] text-slate-500">
          {title}
        </h3>
        <span
          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border ${iconClass}`}
        >
          <Icon size={14} strokeWidth={2} aria-hidden="true" />
        </span>
      </div>

      <div className="mt-2.5 flex items-baseline gap-1.5">
        <span
          className={`font-mono text-[30px] font-bold leading-none tracking-[-0.035em] ${valueClass}`}
        >
          {value}
        </span>
        {unit ? (
          <span className="font-mono text-[11px] font-medium text-slate-500">
            {unit}
          </span>
        ) : null}
      </div>

      <div className="mt-auto flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-line/60 pt-2.5 text-[9.5px] leading-none text-slate-500">
        {children}
      </div>
    </article>
  );
}

function Chip({
  className,
  children,
}: {
  className: string;
  children: ReactNode;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded border px-1.5 py-1 font-mono text-[8px] font-semibold uppercase leading-none tracking-[0.05em] ${className}`}
    >
      {children}
    </span>
  );
}

export function MetricsTab({ state }: MetricsTabProps) {
  const [liveMetrics, setLiveMetrics] = useState<MetricsSummary | null>(null);
  const [source, setSource] = useState<"live" | "snapshot">("snapshot");
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    let activeController: AbortController | null = null;

    async function loadMetrics(): Promise<void> {
      activeController?.abort();
      const controller = new AbortController();
      activeController = controller;
      const timeout = window.setTimeout(
        () => controller.abort(),
        METRICS_TIMEOUT_MS,
      );

      try {
        const payload = await fetchJson<unknown>("/api/metrics", {
          signal: controller.signal,
        });
        if (cancelled) return;

        if (!isMetricsSummary(payload)) {
          throw new Error("Unexpected /api/metrics response shape");
        }

        setLiveMetrics(payload);
        setSource("live");
        setError(null);
        setLastUpdated(Date.now());
      } catch (requestError) {
        if (cancelled) return;

        const aborted =
          requestError instanceof DOMException &&
          requestError.name === "AbortError";
        const message = aborted
          ? "Metrics request timed out"
          : requestError instanceof Error && requestError.message
            ? requestError.message
            : "Metrics request failed";
        setSource("snapshot");
        setError(message);
      } finally {
        window.clearTimeout(timeout);
        if (!cancelled) setLoading(false);
      }
    }

    void loadMetrics();
    const interval = window.setInterval(() => {
      void loadMetrics();
    }, METRICS_POLL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
      activeController?.abort();
    };
  }, []);

  const snapshotMetrics = useMemo(
    () => computeSnapshotMetrics(state),
    [state],
  );

  const metrics =
    source === "live" && liveMetrics ? liveMetrics : snapshotMetrics;
  const isLive = source === "live" && liveMetrics !== null;

  const statusCounts = STATUS_ROWS.map((row) => {
    const count = Math.max(
      0,
      Math.round(toNumber(metrics.packet_status_counts?.[row.status])),
    );
    return { ...row, count };
  });
  const statusTotal = statusCounts.reduce((sum, row) => sum + row.count, 0);
  const acceptedCount = toNumber(metrics.accepted_packets);
  const dedupedCount = toNumber(metrics.deduped_packets);
  const falseAlertsInjected = toNumber(metrics.false_alerts_injected);
  const falseAlertsVerified = toNumber(metrics.false_alerts_verified);
  const falseAlertRate = nonNegative(metrics.false_alert_acceptance_rate);

  const falseAlertTone =
    falseAlertRate <= 0
      ? "text-emerald-300"
      : falseAlertRate <= 20
        ? "text-amber-300"
        : "text-rose-300";
  const falseAlertChipClass =
    falseAlertRate <= 0
      ? "border-emerald-400/30 bg-emerald-400/[0.07] text-emerald-300"
      : "border-amber-400/30 bg-amber-400/[0.07] text-amber-300";

  const lastUpdatedLabel = lastUpdated
    ? formatClock(lastUpdated)
    : isLive
      ? "--:--:--"
      : "local";

  return (
    <section
      className="console-card flex min-h-0 flex-1 flex-col overflow-hidden"
      aria-label="Evaluation metrics"
    >
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line/80 px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-violet-400/20 bg-violet-400/[0.07] text-violet-300">
            <ChartColumn size={13} strokeWidth={2.1} aria-hidden="true" />
          </span>
          <div className="flex min-w-0 items-baseline gap-2.5">
            <h2 className="whitespace-nowrap text-[12.5px] font-semibold tracking-[-0.005em] text-slate-100">
              Metrics
            </h2>
            <span className="hidden truncate font-mono text-[9px] uppercase tracking-[0.16em] text-slate-500 md:inline">
              Phase 1 trust &amp; verification KPIs
            </span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 font-mono text-[8px] font-semibold uppercase tracking-[0.1em] ${
              isLive
                ? "border-emerald-400/30 bg-emerald-400/[0.07] text-emerald-300"
                : "border-amber-400/30 bg-amber-400/[0.07] text-amber-300"
            }`}
            title={
              isLive
                ? "Aggregated from SQLite via GET /api/metrics"
                : error ?? "Showing local snapshot"
            }
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                isLive ? "bg-emerald-400" : "bg-amber-400"
              }`}
            />
            {isLive ? "Live DB" : "Snapshot"}
          </span>
          <span className="whitespace-nowrap font-mono text-[8.5px] uppercase tracking-[0.08em] text-slate-600">
            {isLive ? `Updated ${lastUpdatedLabel}` : "Auto-refresh 2s"}
          </span>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto p-3.5 sm:p-4">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <KpiTile
            title="Duplicate Rejection Rate"
            icon={Network}
            value={formatPercent(metrics.duplicate_rejection_rate)}
            valueClass="text-emerald-300"
            iconClass="border-emerald-400/25 bg-emerald-400/[0.08] text-emerald-300"
          >
            <Chip className="border-emerald-400/25 bg-emerald-400/[0.06] text-emerald-300/90">
              {formatCount(acceptedCount)} accepted
            </Chip>
            <Chip className="border-amber-400/25 bg-amber-400/[0.06] text-amber-300/90">
              {formatCount(dedupedCount)} deduped
            </Chip>
            <span className="font-mono text-[8px] text-slate-600">
              deduped / (accepted + deduped)
            </span>
          </KpiTile>

          <KpiTile
            title="False-Alert Acceptance Rate"
            icon={ShieldAlert}
            value={formatPercent(metrics.false_alert_acceptance_rate)}
            valueClass={falseAlertTone}
            iconClass={
              falseAlertRate <= 0
                ? "border-emerald-400/25 bg-emerald-400/[0.08] text-emerald-300"
                : "border-rose-400/25 bg-rose-400/[0.08] text-rose-300"
            }
          >
            <Chip className={falseAlertChipClass}>
              {formatCount(falseAlertsVerified)} verified
            </Chip>
            <Chip className="border-line bg-[#0b111c] text-slate-400">
              {formatCount(falseAlertsInjected)} bad-tag injected
            </Chip>
          </KpiTile>

          <KpiTile
            title="Avg Packet Latency"
            icon={Clock}
            value={formatLatency(metrics.avg_packet_latency_ms)}
            unit="ms"
            valueClass="text-cyan-300"
            iconClass="border-cyan-400/25 bg-cyan-400/[0.08] text-cyan-300"
          >
            <Chip className="border-cyan-400/25 bg-cyan-400/[0.06] text-cyan-300/90">
              mean latency
            </Chip>
            <span className="font-mono text-[8px] text-slate-600">
              across {formatCount(metrics.total_logged_packets)} logged packets
            </span>
          </KpiTile>

          <KpiTile
            title="Total Logged Packets & Hazards"
            icon={Activity}
            value={formatCount(metrics.total_logged_packets)}
            unit="packets"
            valueClass="text-slate-100"
            iconClass="border-violet-400/25 bg-violet-400/[0.08] text-violet-300"
          >
            <Chip className="border-emerald-400/25 bg-emerald-400/[0.06] text-emerald-300/90">
              {formatCount(metrics.active_hazards)} active
            </Chip>
            <Chip className="border-slate-500/30 bg-slate-500/[0.08] text-slate-400">
              {formatCount(metrics.historical_hazards)} historical
            </Chip>
            <span className="font-mono text-[8px] text-slate-600">
              {formatCount(metrics.total_hazards)} hazards total
            </span>
          </KpiTile>
        </div>

        <div className="mt-3 grid gap-3 lg:grid-cols-[minmax(0,1.55fr)_minmax(300px,0.85fr)]">
          <div className="rounded-xl border border-line/80 bg-[#0d1420]/70 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-[12px] font-semibold tracking-[-0.005em] text-slate-100">
                  Packet Status Breakdown
                </h3>
                <p className="mt-0.5 font-mono text-[8.5px] uppercase tracking-[0.12em] text-slate-600">
                  packet_logs · trust gate outcomes
                </p>
              </div>
              <span className="shrink-0 rounded-md border border-line bg-[#0b111c] px-2 py-1 font-mono text-[8.5px] font-semibold uppercase tracking-[0.08em] text-slate-300">
                {formatCount(statusTotal)} logged
              </span>
            </div>

            <div
              className="mt-3 flex h-2 w-full overflow-hidden rounded-full bg-slate-800/80"
              role="img"
              aria-label={`Packet status distribution across ${formatCount(
                statusTotal,
              )} packets`}
            >
              {statusCounts.map((row) => {
                const width =
                  statusTotal > 0 ? (row.count / statusTotal) * 100 : 0;
                if (width <= 0) return null;
                return (
                  <div
                    key={row.status}
                    className="h-full first:rounded-l-full last:rounded-r-full"
                    style={{
                      width: `${width}%`,
                      backgroundColor: row.color,
                      minWidth: "3px",
                    }}
                    title={`${row.status}: ${formatCount(row.count)} (${width.toFixed(
                      1,
                    )}%)`}
                  />
                );
              })}
            </div>

            <div className="mt-3 space-y-2">
              {statusCounts.map((row) => {
                const percentage =
                  statusTotal > 0 ? (row.count / statusTotal) * 100 : 0;
                return (
                  <div
                    key={row.status}
                    className="grid grid-cols-[140px_minmax(0,1fr)_64px_48px] items-center gap-2.5"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className="h-2 w-2 shrink-0 rounded-sm"
                        style={{ backgroundColor: row.color }}
                        aria-hidden="true"
                      />
                      <span
                        className="truncate font-mono text-[9px] font-semibold tracking-[0.04em] text-slate-300"
                        title={row.status}
                      >
                        {row.status}
                      </span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-slate-800/80">
                      <div
                        className={`h-full rounded-full transition-[width] duration-300 ${row.trackClass}`}
                        style={{
                          width: `${percentage}%`,
                          minWidth: row.count > 0 ? "3px" : 0,
                        }}
                      />
                    </div>
                    <span className="text-right font-mono text-[10px] font-semibold tabular-nums text-slate-200">
                      {formatCount(row.count)}
                    </span>
                    <span className="text-right font-mono text-[9px] tabular-nums text-slate-500">
                      {percentage.toFixed(1)}%
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col rounded-xl border border-line/80 bg-[#0d1420]/70 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-[12px] font-semibold tracking-[-0.005em] text-slate-100">
                  Exports &amp; Provenance
                </h3>
                <p className="mt-0.5 font-mono text-[8.5px] uppercase tracking-[0.12em] text-slate-600">
                  CSV downloads &amp; metric source
                </p>
              </div>
              <FileDown
                size={14}
                className="shrink-0 text-slate-600"
                aria-hidden="true"
              />
            </div>

            <div className="mt-3 grid gap-2">
              <a
                href={apiUrl("/api/export/packets.csv")}
                download
                className="group flex items-center gap-2.5 rounded-lg border border-line bg-[#0b111c]/80 px-2.5 py-2 transition-colors hover:border-cyan-400/40 hover:bg-cyan-400/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/50"
              >
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-cyan-400/20 bg-cyan-400/[0.07] text-cyan-300">
                  <FileDown size={13} strokeWidth={2} aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[10.5px] font-medium text-slate-200 group-hover:text-slate-50">
                    Packet Log CSV
                  </span>
                  <span className="block truncate font-mono text-[8px] text-slate-600">
                    GET /api/export/packets.csv
                  </span>
                </span>
                <span className="shrink-0 font-mono text-[8px] font-semibold uppercase tracking-[0.08em] text-slate-600 group-hover:text-cyan-300">
                  Download
                </span>
              </a>

              <a
                href={apiUrl("/api/export/hazards.csv")}
                download
                className="group flex items-center gap-2.5 rounded-lg border border-line bg-[#0b111c]/80 px-2.5 py-2 transition-colors hover:border-emerald-400/40 hover:bg-emerald-400/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/50"
              >
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-emerald-400/20 bg-emerald-400/[0.07] text-emerald-300">
                  <FileDown size={13} strokeWidth={2} aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[10.5px] font-medium text-slate-200 group-hover:text-slate-50">
                    Hazard Events CSV
                  </span>
                  <span className="block truncate font-mono text-[8px] text-slate-600">
                    GET /api/export/hazards.csv
                  </span>
                </span>
                <span className="shrink-0 font-mono text-[8px] font-semibold uppercase tracking-[0.08em] text-slate-600 group-hover:text-emerald-300">
                  Download
                </span>
              </a>
            </div>

            <div className="mt-3 rounded-lg border border-line/70 bg-[#0b111c]/65 px-2.5 py-2 font-mono text-[8.5px] leading-[1.7] text-slate-500">
              <div className="flex items-center justify-between gap-2">
                <span className="uppercase tracking-[0.08em] text-slate-600">
                  Source
                </span>
                <span className={isLive ? "text-emerald-300/85" : "text-amber-300/85"}>
                  {isLive
                    ? "SQLite aggregate · GET /api/metrics"
                    : "Local recent buffer (latest 50)"}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="uppercase tracking-[0.08em] text-slate-600">
                  Refreshed
                </span>
                <span className="text-slate-400">
                  {isLive
                    ? `Live · ${lastUpdatedLabel}`
                    : loading
                      ? "Connecting..."
                      : "Auto-fallback · 2s poll"}
                </span>
              </div>
            </div>

            {!isLive && error ? (
              <p className="mt-2 rounded-md border border-amber-400/20 bg-amber-400/[0.05] px-2 py-1.5 text-[9px] leading-relaxed text-amber-200/80">
                GET /api/metrics unavailable ({error}). Showing a snapshot from
                the latest 50 simulated packets.
              </p>
            ) : null}
          </div>
        </div>
      </div>

      <footer className="flex shrink-0 items-start gap-2 border-t border-line/70 bg-[#0a1019]/60 px-4 py-2.5 text-[10px] leading-relaxed text-slate-500">
        <Info
          size={12}
          className="mt-[1px] shrink-0 text-slate-600"
          aria-hidden="true"
        />
        <span>
          Phase 1 metrics reflect simulated scenarios. Live hardware
          measurements will populate here in Phase 5.
        </span>
      </footer>
    </section>
  );
}
