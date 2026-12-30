"""Trust-based evidence verification engine for the V2V dashboard.

The engine is independent from the simulator and from SQLite. It accepts
observations (camera claims, relays, contradictions, IMU notes, bad-tag
alerts), applies the Phase 1 trust gates, and produces ``HazardEvent``
snapshots with an evidence lineage tree.

Trust rules:
* Integrity gate: a bad-tag report is ``REJECTED_BAD_TAG`` and can never
  create, update, or verify a hazard.
* Freshness gate: a stale report is ``REJECTED_STALE`` and is ignored.
* Origin-aware deduplication: only the first counted observation from an
  origin contributes; later copies are ``DEDUPED`` and never raise
  ``independent_sources``.
* Coverage-aware contradiction: only a same-lane CLR observation contradicts.
  Other-lane observations are recorded as no-coverage and ignored.
* Abstain guard: a camera below 1.0 FPS (``fps_x10 < 10``) is recorded but
  not counted, and its abstention lowers confidence.
"""

from __future__ import annotations

import time
from dataclasses import dataclass, field

from models import HazardEvent, HazardState, Lane, PacketLog

ABSTAIN_FPS_X10_THRESHOLD = 10  # below 1.0 FPS
SUPPORT_DECAY = 0.4
CONTRADICTION_PENALTY = 0.25
ABSTAIN_PENALTY = 0.18
DEFAULT_VERIFIED_THRESHOLD = 0.70
DEFAULT_UNCERTAIN_THRESHOLD = 0.50
DEFAULT_STALE_AFTER_MS = 6000
_HEX_LABELS = {"POT", "BRK", "FLT", "CLR"}


def now_ms() -> int:
    """Return the current Unix epoch in milliseconds."""

    return time.time_ns() // 1_000_000


@dataclass
class IngestResult:
    """Outcome of submitting one report to the engine."""

    packet: PacketLog
    hazard: HazardEvent | None = None
    created_hazard: bool = False


@dataclass
class _OriginEvidence:
    origin_id: str
    has_positive_claim: bool = False
    abstained: bool = False
    abstain_reason: str | None = None
    contradiction: bool = False
    other_lane_label: str | None = None
    other_lane_reporter_lane: int | None = None
    positive_no_coverage: bool = False
    positive_no_coverage_reporter_lane: int | None = None
    imu_seen: bool = False
    relayed_count: int = 0
    repeat_count: int = 0
    reports: int = 0


@dataclass
class _HazardRecord:
    uid: str
    pos_cm: float
    lane: Lane
    created_ts_ms: int
    updated_ts_ms: int
    total_reports: int = 0
    expired: bool = False
    origins: dict[str, _OriginEvidence] = field(default_factory=dict)


class VerificationEngine:
    """Apply trust gates to reports and maintain hazard verdicts."""

    def __init__(
        self,
        *,
        stale_after_ms: int = DEFAULT_STALE_AFTER_MS,
        verified_threshold: float = DEFAULT_VERIFIED_THRESHOLD,
        uncertain_threshold: float = DEFAULT_UNCERTAIN_THRESHOLD,
    ) -> None:
        self.stale_after_ms = stale_after_ms
        self.verified_threshold = verified_threshold
        self.uncertain_threshold = uncertain_threshold
        self._records: dict[str, _HazardRecord] = {}
        self.hazards: dict[str, HazardEvent] = {}
        self._fake_counter = 0

    def reset(self) -> None:
        """Clear all hazards, evidence, and fake-alert counters."""

        self._records.clear()
        self.hazards.clear()
        self._fake_counter = 0

    def get_hazard(self, uid: str) -> HazardEvent | None:
        return self.hazards.get(uid)

    def list_hazards(self) -> list[HazardEvent]:
        return list(self.hazards.values())

    def _ensure_record(self, uid: str, pos_cm: float, lane: int, ts_ms: int) -> _HazardRecord:
        record = self._records.get(uid)
        safe_lane: Lane = 2 if int(lane) == 2 else 1
        safe_pos = min(240.0, max(0.0, float(pos_cm)))
        if record is None:
            record = _HazardRecord(
                uid=uid,
                pos_cm=safe_pos,
                lane=safe_lane,
                created_ts_ms=ts_ms,
                updated_ts_ms=ts_ms,
            )
            self._records[uid] = record
        return record

    def _normalize_label(self, label: str) -> str:
        upper = str(label).strip().upper()
        return upper if upper in _HEX_LABELS else "CLR"

    def submit_camera(
        self,
        *,
        uid: str,
        pos_cm: float,
        lane: int,
        origin_id: str,
        label: str = "POT",
        source_id: str | None = None,
        hop: int = 0,
        ts_ms: int | None = None,
        latency_ms: float = 8.0,
        reporter_lane: int | None = None,
        integrity_ok: bool = True,
        stale: bool = False,
        abstain_reason: str | None = None,
        fps_x10: int = 300,
        imu_peak_g: float = 0.0,
        pkt_type: str | None = None,
        is_relay: bool = False,
    ) -> IngestResult:
        """Classify one camera/CLR/relay report and update the hazard."""

        timestamp = now_ms() if ts_ms is None else int(ts_ms)
        src = source_id or origin_id
        normalized_label = self._normalize_label(label)
        is_clr = normalized_label == "CLR"
        if pkt_type is None:
            if hop > 0 or is_relay:
                pkt_type = "CAM_RELAY"
            elif is_clr:
                pkt_type = "CAM_CLR"
            else:
                pkt_type = "CAM_CLAIM"

        latency = round(max(0.0, float(latency_ms)), 1)

        if not integrity_ok:
            packet = PacketLog(
                ts_ms=timestamp, src_id=src, origin_id=origin_id,
                hop=max(0, int(hop)), hazard_uid=uid, pkt_type=pkt_type,
                status="REJECTED_BAD_TAG", latency_ms=latency,
            )
            return IngestResult(packet=packet, hazard=self.hazards.get(uid))

        if stale:
            packet = PacketLog(
                ts_ms=timestamp, src_id=src, origin_id=origin_id,
                hop=max(0, int(hop)), hazard_uid=uid, pkt_type=pkt_type,
                status="REJECTED_STALE", latency_ms=latency,
            )
            return IngestResult(packet=packet, hazard=self.hazards.get(uid))

        created = uid not in self._records
        record = self._ensure_record(uid, pos_cm, lane, timestamp)
        if record.expired:
            # A fresh sighting after expiry starts a new evidence window.
            record.origins.clear()
            record.total_reports = 0
            record.expired = False
        origin = record.origins.setdefault(origin_id, _OriginEvidence(origin_id))
        reporter = int(reporter_lane) if reporter_lane is not None else record.lane
        status = "ACCEPTED"

        already_has_evidence = (
            origin.has_positive_claim
            or origin.contradiction
            or origin.other_lane_label is not None
            or origin.positive_no_coverage
        )
        if already_has_evidence:
            # Same-origin repeat or relayed copy: logged but never counted.
            status = "DEDUPED"
            if hop > 0 or is_relay:
                origin.relayed_count += 1
            else:
                origin.repeat_count += 1
        elif reporter != record.lane:
            if is_clr:
                origin.other_lane_label = "CLR"
                origin.other_lane_reporter_lane = reporter
            else:
                origin.positive_no_coverage = True
                origin.positive_no_coverage_reporter_lane = reporter
        elif is_clr:
            origin.contradiction = True
        else:
            origin.has_positive_claim = True
            if abstain_reason or int(fps_x10) < ABSTAIN_FPS_X10_THRESHOLD:
                origin.abstained = True
                origin.abstain_reason = (
                    abstain_reason
                    or f"Camera stalled at {int(fps_x10) / 10:.1f} FPS (< 1.0 FPS)"
                )
            if imu_peak_g >= 1.2:
                origin.imu_seen = True

        record.total_reports += 1
        origin.reports += 1
        record.updated_ts_ms = timestamp
        record.expired = False

        packet = PacketLog(
            ts_ms=timestamp, src_id=src, origin_id=origin_id,
            hop=max(0, int(hop)), hazard_uid=uid, pkt_type=pkt_type,
            status=status, latency_ms=latency,
        )
        event = self._rebuild(record)
        return IngestResult(packet=packet, hazard=event, created_hazard=created)

    def inject_fake(self, *, ts_ms: int | None = None, source_id: str = "UNK-9", origin_id: str = "B") -> PacketLog:
        """Create a unique forged bad-tag alert packet (never accepted)."""

        self._fake_counter += 1
        timestamp = now_ms() if ts_ms is None else int(ts_ms)
        uid = f"H-FAKE-{timestamp}-{self._fake_counter:02d}"
        return PacketLog(
            ts_ms=timestamp,
            src_id=source_id,
            origin_id=origin_id,
            hop=1,
            hazard_uid=uid,
            pkt_type="CAM_CLAIM",
            status="REJECTED_BAD_TAG",
            latency_ms=round(6.5 + ((self._fake_counter * 37) % 50) / 10.0, 1),
        )

    def set_abstain(self, uid: str, origin_id: str, reason: str | None, *, ts_ms: int | None = None) -> HazardEvent | None:
        """Mark (or clear) a source's abstention for one hazard."""

        record = self._records.get(uid)
        if record is None:
            return None
        origin = record.origins.get(origin_id)
        if origin is None or not origin.has_positive_claim:
            return self.hazards.get(uid)

        desired = reason or None
        if origin.abstained == bool(desired) and origin.abstain_reason == desired:
            return self.hazards.get(uid)
        origin.abstained = bool(desired)
        origin.abstain_reason = desired
        if ts_ms is not None:
            record.updated_ts_ms = int(ts_ms)
        return self._rebuild(record)

    def set_car_abstain(self, origin_id: str, reason: str | None, *, ts_ms: int | None = None) -> list[HazardEvent]:
        """Synchronise a vehicle's abstention across every hazard it supports."""

        changed: list[HazardEvent] = []
        for uid, record in self._records.items():
            origin = record.origins.get(origin_id)
            if origin is None or not origin.has_positive_claim:
                continue
            desired = reason or None
            if origin.abstained == bool(desired) and origin.abstain_reason == desired:
                continue
            origin.abstained = bool(desired)
            origin.abstain_reason = desired
            if ts_ms is not None:
                record.updated_ts_ms = int(ts_ms)
            changed.append(self._rebuild(record))
        return changed

    def note_imu(self, uid: str, origin_id: str, *, ts_ms: int | None = None) -> HazardEvent | None:
        """Attach a same-origin IMU corroboration (deduped lineage entry)."""

        record = self._records.get(uid)
        if record is None:
            return None
        origin = record.origins.get(origin_id)
        if origin is None or not origin.has_positive_claim or origin.imu_seen:
            return self.hazards.get(uid)
        origin.imu_seen = True
        if ts_ms is not None:
            record.updated_ts_ms = int(ts_ms)
        return self._rebuild(record)

    def refresh_hazard(self, uid: str, *, ts_ms: int | None = None) -> HazardEvent | None:
        """Refresh a hazard's freshness timestamp without adding a report."""

        record = self._records.get(uid)
        if record is None:
            return None
        record.updated_ts_ms = now_ms() if ts_ms is None else int(ts_ms)
        record.expired = False
        return self._rebuild(record)

    def expire_stale(self, *, now_ms: int | None = None, ttl_ms: int | None = None) -> list[HazardEvent]:
        """Mark hazards with no fresh evidence within ``ttl_ms`` as EXPIRED."""

        current = globals()["now_ms"]() if now_ms is None else int(now_ms)
        ttl = self.stale_after_ms if ttl_ms is None else int(ttl_ms)
        changed: list[HazardEvent] = []
        for record in self._records.values():
            if record.expired or current - record.updated_ts_ms <= ttl:
                continue
            record.expired = True
            changed.append(self._rebuild(record))
        return changed

    # -- internal builders -------------------------------------------------
    def _rebuild(self, record: _HazardRecord) -> HazardEvent:
        origins = list(record.origins.values())
        support = [o for o in origins if o.has_positive_claim and not o.abstained]
        contradictions = [o for o in origins if o.contradiction]
        abstains = [o for o in origins if o.has_positive_claim and o.abstained]
        support_count = len(support)
        contradiction_count = len(contradictions)
        abstain_count = len(abstains)

        independent_ids = {o.origin_id for o in support} | {o.origin_id for o in contradictions}
        independent_sources = len(independent_ids)

        if support_count > 0:
            score = 1.0 - SUPPORT_DECAY ** support_count
        else:
            score = 0.18
        score -= CONTRADICTION_PENALTY * contradiction_count
        score -= ABSTAIN_PENALTY * abstain_count
        score = round(min(0.98, max(0.05, score)), 3)

        if record.expired:
            state: HazardState = "EXPIRED"
        elif (
            support_count >= 2
            and contradiction_count == 0
            and score >= self.verified_threshold
        ):
            state = "VERIFIED"
        elif score < self.uncertain_threshold or contradiction_count > support_count:
            state = "UNCERTAIN"
        else:
            state = "CANDIDATE"

        lineage: list[dict[str, object]] = []
        for origin_id in sorted(record.origins):
            origin = record.origins[origin_id]
            origin_label = f"Car {origin_id}"
            if origin.has_positive_claim:
                if origin.abstained:
                    lineage.append({
                        "node": f"{origin_id}.cam", "modality": "CAM", "counted": False,
                        "reason": f"Abstain Guard: {origin.abstain_reason or 'sensor abstained'}",
                        "origin": origin_label, "hop": 0,
                    })
                else:
                    lineage.append({
                        "node": f"{origin_id}.cam", "modality": "CAM", "counted": True,
                        "reason": f"Origin {origin_id} camera report",
                        "origin": origin_label, "hop": 0,
                    })
            elif origin.contradiction:
                lineage.append({
                    "node": f"{origin_id}.cam", "modality": "CLR", "counted": True,
                    "reason": f"Coverage-aware contradiction from {origin_label} (same-lane CLR)",
                    "origin": origin_label, "hop": 0,
                })
            elif origin.other_lane_label or origin.positive_no_coverage:
                rep_lane = origin.other_lane_reporter_lane or origin.positive_no_coverage_reporter_lane
                lineage.append({
                    "node": f"{origin_id}.cam", "modality": "CLR", "counted": False,
                    "reason": f"No coverage: {origin_label} was in Lane {rep_lane} while hazard is in Lane {record.lane}",
                    "origin": origin_label, "hop": 0,
                })
            if origin.imu_seen:
                lineage.append({
                    "node": f"{origin_id}.imu", "modality": "IMU", "counted": False,
                    "reason": f"Same origin {origin_label} (IMU)",
                    "origin": origin_label, "hop": 0,
                })
            duplicate_parts: list[str] = []
            if origin.relayed_count > 0:
                word = "copy" if origin.relayed_count == 1 else "copies"
                duplicate_parts.append(f"{origin.relayed_count} relayed {word}")
            if origin.repeat_count > 0:
                word = "repeat" if origin.repeat_count == 1 else "repeats"
                duplicate_parts.append(f"{origin.repeat_count} {word}")
            if duplicate_parts:
                node = "RSU relay" if origin.relayed_count > 0 else f"{origin_id}.cam"
                hop = 2 if origin.relayed_count > 0 else 0
                lineage.append({
                    "node": node, "modality": "CAM", "counted": False,
                    "reason": f"Same origin {origin_label} ({', '.join(duplicate_parts)} deduped)",
                    "origin": origin_label, "hop": hop,
                })

        explanation = self._explain(record, state, support_count, contradiction_count, abstain_count, origins)
        event = HazardEvent(
            uid=record.uid,
            pos_cm=round(record.pos_cm, 2),
            lane=record.lane,
            state=state,
            hc_score=score,
            independent_sources=independent_sources,
            total_reports=record.total_reports,
            contradictions=contradiction_count,
            lineage_tree=lineage,
            explanation=explanation,
        )
        self.hazards[record.uid] = event
        return event

    def _explain(
        self,
        record: _HazardRecord,
        state: HazardState,
        support: int,
        contradictions: int,
        abstains: int,
        origins: list[_OriginEvidence],
    ) -> str:
        pos = f"{record.pos_cm:g}"
        lane = f"Lane {record.lane}"
        if state == "EXPIRED":
            return "No fresh corroboration before the expiry window elapsed."
        if state == "VERIFIED":
            return (
                f"{support} independent vehicles confirm a hazard at {pos} cm in {lane} "
                "with no same-lane contradictions."
            )
        if state == "UNCERTAIN":
            if contradictions > 0:
                c_word = "contradiction" if contradictions == 1 else "contradictions"
                s_word = "source" if support == 1 else "sources"
                return (
                    f"{contradictions} same-lane {c_word} against {support} supporting {s_word}; "
                    "verdict downgraded to UNCERTAIN."
                )
            if abstains > 0:
                a_word = "source" if abstains == 1 else "sources"
                return (
                    f"Abstain Guard tripped on {abstains} {a_word}; without that evidence "
                    "the hazard drops to UNCERTAIN."
                )
            return "Evidence is insufficient to confirm the hazard; verdict is UNCERTAIN."
        # CANDIDATE
        other_lane = sum(
            1 for o in origins if o.other_lane_label is not None or o.positive_no_coverage
        )
        if support == 1 and other_lane > 0:
            o_word = "report" if other_lane == 1 else "reports"
            return (
                f"Single independent source; {other_lane} other-lane {o_word} ignored "
                f"because coverage did not include {lane}."
            )
        if support == 1 and record.total_reports > 1:
            return (
                f"Single independent origin across {record.total_reports} total reports; "
                "relayed or duplicate copies are deduped, awaiting independent corroboration."
            )
        if support == 1:
            return "Single independent source; awaiting corroboration from a second origin."
        if support > 1:
            return f"{support} independent sources support this hazard; awaiting verification."
        return "No independent source currently counts toward this hazard."
