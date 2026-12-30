import { useMemo, useState } from "react";
import {
  ChevronDown,
  Download,
  Inbox,
  ListFilter,
  Table2,
} from "lucide-react";
import { API_BASE } from "../lib/api";
import type { PacketLog, PacketStatus } from "../types";

export interface PacketLogDrawerProps {
  packets: PacketLog[];
  open: boolean;
  onToggle: () => void;
}

type PacketFilter = "ALL" | PacketStatus;

const FILTERS: readonly PacketFilter[] = [
  "ALL",
  "ACCEPTED",
  "DEDUPED",
  "REJECTED_STALE",
  "REJECTED_BAD_TAG",
];

const STATUS_BADGE: Record<PacketStatus, string> = {
  ACCEPTED: "border-emerald-400/35 bg-emerald-400/10 text-emerald-300",
  DEDUPED: "border-amber-400/35 bg-amber-400/10 text-amber-300",
  REJECTED_STALE: "border-violet-400/40 bg-violet-400/10 text-violet-300",
  REJECTED_BAD_TAG: "border-rose-400/40 bg-rose-400/10 text-rose-300",
};

const FALLBACK_STATUS_BADGE =
  "border-slate-500/40 bg-slate-500/10 text-slate-400";

const PACKETS_CSV_URL = `${API_BASE}/api/export/packets.csv`;

function formatClockTime(tsMs: number): string {
  if (!Number.isFinite(tsMs)) return "--:--:--.---";
  const date = new Date(tsMs);
  if (Number.isNaN(date.getTime())) return "--:--:--.---";
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  const seconds = String(date.getSeconds()).padStart(2, "0");
  const millis = String(date.getMilliseconds()).padStart(3, "0");
  return `${hours}:${minutes}:${seconds}.${millis}`;
}

function formatTimestampTitle(tsMs: number): string {
  if (!Number.isFinite(tsMs)) return "Invalid timestamp";
  const date = new Date(tsMs);
  return Number.isNaN(date.getTime())
    ? "Invalid timestamp"
    : date.toLocaleString();
}

function nodeAccent(id: string): string {
  const normalized = id.trim().toUpperCase();
  if (normalized === "A" || normalized === "CAR A") return "text-cyan-300";
  if (normalized === "B" || normalized === "CAR B") return "text-emerald-300";
  return "text-slate-300";
}

function formatLatency(latencyMs: number): string {
  if (!Number.isFinite(latencyMs)) return "--";
  return latencyMs.toFixed(1);
}

function emptyMessageFor(filter: PacketFilter): string {
  if (filter === "ALL") return "Awaiting V2V packet stream";
  return `No ${filter.replace(/_/g, " ").toLowerCase()} packets captured yet`;
}

export function PacketLogDrawer({
  packets,
  open,
  onToggle,
}: PacketLogDrawerProps) {
  const [filter, setFilter] = useState<PacketFilter>("ALL");

  const visiblePackets = useMemo(() => {
    const filtered =
      filter === "ALL"
        ? packets
        : packets.filter((packet) => packet.status === filter);
    // Newest packets first, matching a live audit stream.
    return [...filtered].reverse();
  }, [packets, filter]);

  return (
    <section
      className="console-card min-h-0 shrink-0 overflow-hidden"
      aria-label="V2V packet log"
    >
      <div className="flex h-[42px] items-center justify-between gap-3 px-3">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-controls="packet-log-drawer"
          title={open ? "Collapse packet log" : "Expand packet log"}
          className="group flex h-[32px] min-w-0 shrink-0 items-center gap-2 rounded-md px-1 text-left transition-colors hover:bg-slate-800/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/45"
        >
          <Table2
            size={13}
            strokeWidth={2}
            className={`shrink-0 transition-colors ${
              open ? "text-cyan-300" : "text-slate-500"
            }`}
            aria-hidden="true"
          />
          <span className="whitespace-nowrap text-[11.5px] font-medium text-slate-200">
            Packet Log
          </span>
          <span
            className="inline-flex h-[18px] shrink-0 items-center rounded border border-line bg-[#0b111c] px-1.5 font-mono text-[8.5px] font-medium leading-none tabular-nums text-slate-300"
            title={`${packets.length} total packet${packets.length === 1 ? "" : "s"}`}
          >
            {packets.length}
            <span className="ml-1 text-[7.5px] uppercase tracking-[0.08em] text-slate-600">
              pkts
            </span>
          </span>
          <span className="hidden whitespace-nowrap font-mono text-[8px] uppercase tracking-[0.14em] text-slate-600 xl:inline">
            Trust &amp; network audit
          </span>
          <ChevronDown
            size={14}
            strokeWidth={2}
            className={`shrink-0 text-slate-500 transition-transform duration-200 group-hover:text-slate-300 ${
              open ? "rotate-180" : ""
            }`}
            aria-hidden="true"
          />
        </button>

        <div className="flex min-w-0 items-center justify-end gap-2.5">
          <div
            className="flex min-w-0 items-center gap-0.5 overflow-x-auto rounded-md border border-line/80 bg-[#0b111c] p-0.5"
            role="group"
            aria-label="Filter packets by status"
          >
            <ListFilter
              size={11}
              strokeWidth={2}
              className="ml-1 mr-0.5 hidden shrink-0 text-slate-600 sm:block"
              aria-hidden="true"
            />
            {FILTERS.map((item) => {
              const active = filter === item;
              return (
                <button
                  key={item}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setFilter(item)}
                  className={`inline-flex h-[22px] shrink-0 items-center rounded px-1.5 font-mono text-[8px] font-semibold leading-none tracking-[0.04em] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/45 ${
                    active
                      ? "bg-cyan-400/[0.12] text-cyan-200 shadow-[inset_0_0_0_1px_rgba(34,211,238,0.25)]"
                      : "text-slate-500 hover:bg-slate-800/60 hover:text-slate-300"
                  }`}
                >
                  {item}
                </button>
              );
            })}
          </div>

          <a
            href={PACKETS_CSV_URL}
            download="packet_logs.csv"
            target="_blank"
            rel="noreferrer"
            title="Export packet log as CSV"
            className="inline-flex h-[26px] shrink-0 items-center gap-1.5 rounded-md border border-line bg-[#0d1522] px-2 font-mono text-[9px] font-medium uppercase tracking-[0.05em] text-slate-300 transition-colors hover:border-cyan-400/40 hover:bg-cyan-400/10 hover:text-cyan-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/50"
          >
            <Download size={11} strokeWidth={2.1} aria-hidden="true" />
            Export CSV
          </a>
        </div>
      </div>

      <div
        id="packet-log-drawer"
        aria-hidden={!open}
        className={`grid transition-[grid-template-rows] duration-200 ease-out ${
          open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"
        }`}
      >
        <div className="min-h-0 overflow-hidden">
          <div className="max-h-[200px] overflow-auto">
            <table className="w-full table-fixed border-collapse text-left font-mono text-[10px] tabular-nums">
              <caption className="sr-only">
                Recent V2V packets, newest first
              </caption>
              <colgroup>
                <col className="w-[98px]" />
                <col className="w-[104px]" />
                <col className="w-[48px]" />
                <col />
                <col className="w-[128px]" />
                <col className="w-[152px]" />
                <col className="w-[88px]" />
              </colgroup>
              <thead className="sticky top-0 z-10 bg-[#0d1522] text-[8px] uppercase tracking-[0.1em] text-slate-500 shadow-[inset_0_-1px_0_#1f2937]">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Time
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Src → Origin
                  </th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">
                    Hop
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Hazard UID
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Type
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Status
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    Latency
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/50">
                {visiblePackets.length > 0 ? (
                  visiblePackets.map((packet, index) => {
                    const badgeClass =
                      STATUS_BADGE[packet.status] ?? FALLBACK_STATUS_BADGE;
                    return (
                      <tr
                        key={`${packet.ts_ms}-${packet.src_id}-${packet.origin_id}-${packet.pkt_type}-${packet.hazard_uid}-${index}`}
                        className="transition-colors hover:bg-slate-800/30"
                      >
                        <td
                          className="whitespace-nowrap px-3 py-1.5 text-slate-400"
                          title={formatTimestampTitle(packet.ts_ms)}
                        >
                          {formatClockTime(packet.ts_ms)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-1.5">
                          <span className={nodeAccent(packet.src_id)}>
                            {packet.src_id}
                          </span>
                          <span
                            className="mx-1 text-slate-600"
                            aria-hidden="true"
                          >
                            →
                          </span>
                          <span className={nodeAccent(packet.origin_id)}>
                            {packet.origin_id}
                          </span>
                        </td>
                        <td className="px-2 py-1.5 text-right text-slate-300">
                          {Number.isFinite(packet.hop) ? packet.hop : "--"}
                        </td>
                        <td className="px-3 py-1.5">
                          <div
                            className="truncate text-slate-300"
                            title={packet.hazard_uid}
                          >
                            {packet.hazard_uid || "—"}
                          </div>
                        </td>
                        <td className="px-3 py-1.5">
                          <div
                            className="truncate text-slate-400"
                            title={packet.pkt_type}
                          >
                            {packet.pkt_type || "—"}
                          </div>
                        </td>
                        <td className="px-3 py-1.5">
                          <span
                            className={`inline-flex h-[18px] max-w-full items-center truncate rounded border px-1.5 font-mono text-[8px] font-semibold leading-none tracking-[0.035em] ${badgeClass}`}
                            title={packet.status}
                          >
                            {packet.status}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-3 py-1.5 text-right text-slate-300">
                          {formatLatency(packet.latency_ms)}
                          <span className="ml-0.5 text-[8px] text-slate-600">
                            ms
                          </span>
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td colSpan={7} className="px-4 py-7 text-center">
                      <div className="flex flex-col items-center gap-1.5">
                        <Inbox
                          size={16}
                          strokeWidth={1.7}
                          className="text-slate-600"
                          aria-hidden="true"
                        />
                        <span className="font-mono text-[9px] uppercase tracking-[0.12em] text-slate-600">
                          {emptyMessageFor(filter)}
                        </span>
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </section>
  );
}
