"""Pydantic v2 models for the V2V dashboard WebSocket JSON contract."""

from __future__ import annotations

from typing import Any, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field

CarId = str  # Supports "A" through "H" (A/B = HW, C-H = SIM)
Lane = Literal[1, 2]
CamLabel = Literal["POT", "BRK", "FLT", "CLR"]
HazardState = Literal["CANDIDATE", "VERIFIED", "UNCERTAIN", "EXPIRED"]
PacketStatus = Literal["ACCEPTED", "DEDUPED", "REJECTED_STALE", "REJECTED_BAD_TAG"]
DataSourceMode = Literal["SIM", "LIVE", "REPLAY"]


class CarState(BaseModel):
    """Latest state reported by one connected vehicle."""

    model_config = ConfigDict(extra="forbid")

    id: CarId
    pos_cm: float = Field(ge=0, le=240)
    lane: Lane
    speed_cm_s: float
    cam_label: CamLabel
    cam_dist_cm: float = Field(ge=0, le=60)
    cam_conf: float = Field(ge=0, le=100)
    fps_x10: int
    imu_peak_g: float
    abstain_reason: Optional[str] = None
    is_virtual: bool = False  # False for A/B (HW), True for C-H (SIM)


class HazardEvent(BaseModel):
    """A hazard candidate or decision produced by the verification layer."""

    model_config = ConfigDict(extra="forbid")

    uid: str
    pos_cm: float = Field(ge=0, le=240)
    lane: Lane
    state: HazardState
    hc_score: float = Field(ge=0.0, le=1.0)
    independent_sources: int = Field(ge=0)
    total_reports: int = Field(ge=0)
    contradictions: int = Field(ge=0)
    lineage_tree: list[dict[str, Any]]
    explanation: str


class PacketLog(BaseModel):
    """One V2V packet observed by the trust/network layer."""

    model_config = ConfigDict(extra="forbid")

    ts_ms: int
    src_id: str
    origin_id: str
    hop: int = Field(ge=0)
    hazard_uid: str
    pkt_type: str
    status: PacketStatus
    latency_ms: float
