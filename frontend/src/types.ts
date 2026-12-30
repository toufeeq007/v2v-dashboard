export type CarId = string; // Supports "A" through "H" (A/B = HW, C-H = SIM)

export type Lane = 1 | 2;

export type CamLabel = "POT" | "BRK" | "FLT" | "CLR";

export type HazardState = "CANDIDATE" | "VERIFIED" | "UNCERTAIN" | "EXPIRED";

export type PacketStatus =
  | "ACCEPTED"
  | "DEDUPED"
  | "REJECTED_STALE"
  | "REJECTED_BAD_TAG";

export type DataSourceMode = "SIM" | "LIVE" | "REPLAY";

export type ConnectionStatus = "CONNECTED" | "RECONNECTING" | "OFFLINE";

export type DashboardTab =
  | "live"
  | "lineage"
  | "scenarios"
  | "metrics"
  | "hardware";

export interface CarState {
  id: CarId;
  pos_cm: number;
  lane: Lane;
  speed_cm_s: number;
  cam_label: CamLabel;
  cam_dist_cm: number;
  cam_conf: number;
  fps_x10: number;
  imu_peak_g: number;
  abstain_reason: string | null;
  is_virtual?: boolean; // False for A/B (HW), True for C-H (SIM)
}

export interface LineageNode {
  node: string;
  modality: string;
  counted: boolean;
  reason: string;
  [key: string]: unknown;
}

export interface HazardEvent {
  uid: string;
  pos_cm: number;
  lane: Lane;
  state: HazardState;
  hc_score: number;
  independent_sources: number;
  total_reports: number;
  contradictions: number;
  lineage_tree: LineageNode[];
  explanation: string;
}

export interface PacketLog {
  ts_ms: number;
  src_id: string;
  origin_id: string;
  hop: number;
  hazard_uid: string;
  pkt_type: string;
  status: PacketStatus;
  latency_ms: number;
}

export interface DashboardState {
  type: "state_update";
  mode: DataSourceMode;
  car_count: number;
  cars: CarState[];
  hazards: HazardEvent[];
  recent_packets: PacketLog[];
}

export interface MetricsSummary {
  total_logged_packets: number;
  accepted_packets: number;
  deduped_packets: number;
  rejected_stale_packets: number;
  rejected_bad_tag_packets: number;
  duplicate_rejection_rate: number;
  false_alert_acceptance_rate: number;
  false_alerts_injected: number;
  false_alerts_verified: number;
  avg_packet_latency_ms: number;
  total_hazards: number;
  active_hazards: number;
  historical_hazards: number;
  packet_status_counts: Record<PacketStatus, number>;
}

export interface CamFrame {
  seq: number;
  label: CamLabel | string;
  dist_cm: number;
  conf_pct: number;
  fps_x10: number;
  fps: number;
  checksum: string;
  checksum_expected: string;
  checksum_ok: boolean;
  raw: string;
}

export interface CamParseResponse {
  ok: boolean;
  valid: boolean;
  checksum_ok: boolean;
  frame: CamFrame | null;
  error: string | null;
  raw: string;
}
