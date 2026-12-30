"""Deterministic two-lane track simulator for the V2V dashboard.

The simulator advances vehicles, derives camera/IMU observations from fixed
track hazards, feeds those observations into :class:`VerificationEngine`, and
exposes new packet logs for the FastAPI layer to persist and broadcast.

Modes:
* default live corridor (``scenario is None``): 2–8 cars drive a continuous
  240 cm loop past a Lane 1 pothole and a Lane 1 stalled-vehicle hazard.
  Cars A and B are physical hardware nodes (HW); cars C–H are virtual
  traffic nodes (SIM) when ``car_count > 2``.
* named demo scenarios: cars hold station near one hazard while the engine
  receives a scripted evidence pattern for the selected trust test.
"""

from __future__ import annotations

import math
import time
from dataclasses import dataclass
from typing import Any

from engine import IngestResult, VerificationEngine
from models import CamLabel, CarState, HazardEvent, Lane, PacketLog

SCENARIO_NAMES: tuple[str, ...] = (
    "normal_confirmation",
    "relay_flood",
    "other_lane_disagree",
    "false_stain",
    "camera_stall",
    "multihop_relay_chain",
)

DEFAULT_TICK_HZ = 10.0
DEFAULT_TICK_DT = 0.1
LOOKAHEAD_CM = 56.0
# Centre-to-centre gap between the two live-loop vehicles. Wide enough that
# the car glyphs never overlap on the virtual track, yet tight enough that both
# vehicles still sight each hazard inside the hazard TTL window.
LIVE_CAR_SPACING_CM = 50.0
LIVE_SPEED_CM_S = 36.0
LIVE_LOOP_START_CM = 30.0
LIVE_LOOP_LENGTH_CM = 205.0
LIVE_CAR_OFFSETS_CM = {"A": 36.0, "B": 36.0 + LIVE_CAR_SPACING_CM}
# Short enough that live-loop hazards expire between vehicle passes, long
# enough to stay fresh while either vehicle is still approaching.
HAZARD_TTL_MS = 2500
DRIFT_DURATION_TICKS = 40
DRIFT_OFFSET_CM = 14.0
CAMERA_STALL_FPS_X10 = 4  # 0.4 FPS, below the 1.0 FPS abstain threshold
CAMERA_STALL_TICK = 8  # 0.8 s into a running camera_stall scenario
RELAY_COUNT = 8  # plus the original Car A report = 9 total reports

# Virtual car default parameters (used when car_count > 2 in live mode)
VIRTUAL_CAR_SPEEDS_CM_S = [32.0, 38.0, 34.0, 40.0, 30.0, 36.0]  # C, D, E, F, G, H
VIRTUAL_CAR_START_OFFSETS_CM = [10.0, 40.0, 70.0, 100.0, 130.0, 160.0]  # C–H staggered
VIRTUAL_CAR_LANES = [1, 2, 1, 2, 1, 2]  # Alternating lanes
VIRTUAL_CAR_PHASES = [0.5, 1.2, 1.9, 2.6, 3.3, 4.0]  # Varied phase offsets


def _now_ms() -> int:
    return time.time_ns() // 1_000_000


@dataclass(frozen=True)
class TrackHazard:
    uid: str
    pos_cm: float
    lane: Lane
    label: CamLabel


@dataclass(frozen=True)
class ScenarioCar:
    id: str
    lane: Lane
    base_pos_cm: float
    phase: float = 0.0
    creep_amp_cm: float = 1.4
    creep_rad_s: float = 0.75


@dataclass
class _Drift:
    car_id: str
    until_tick: int
    offset_cm: float


def _clamp_pos(value: float) -> float:
    return min(240.0, max(0.0, value))


class TrackSimulator:
    """Owns vehicle kinematics, scenario scripts, and the verification engine."""

    def __init__(self, *, running: bool = True, tick_hz: float = DEFAULT_TICK_HZ) -> None:
        self.tick_hz = float(tick_hz)
        self.engine = VerificationEngine(stale_after_ms=HAZARD_TTL_MS)
        self.running = False
        self.scenario: str | None = None
        self.tick_count = 0
        self._car_count = 2  # Default to 2 cars (A, B) for hardware parity
        self._cars: dict[str, CarState] = {}
        self._outbox: list[PacketLog] = []
        self._env_hazards: dict[str, TrackHazard] = {}
        self._scenario_cars: dict[str, ScenarioCar] = {}
        self._active_detections: set[tuple[str, str]] = set()
        self._imu_triggered: set[tuple[str, str]] = set()
        self._drift: _Drift | None = None
        self._initialize_default_live()
        self.running = bool(running)

    @property
    def car_count(self) -> int:
        return self._car_count

    def set_car_count(self, n: int) -> None:
        """Adjust the number of active vehicles (2–8). A and B are HW; C–H are SIM."""
        n = max(2, min(8, int(n)))
        if n == self._car_count:
            return
        self._car_count = n
        if self.scenario is None:
            self._initialize_default_live()

    # -- public properties -------------------------------------------------
    @property
    def cars(self) -> dict[str, CarState]:
        return self._cars

    @property
    def hazards(self) -> dict[str, HazardEvent]:
        return self.engine.hazards

    def drain_packets(self) -> list[PacketLog]:
        packets = self._outbox
        self._outbox = []
        return packets

    # -- lifecycle / controls ---------------------------------------------
    def _reset_common(self) -> None:
        self.engine.reset()
        self.scenario = None
        self.tick_count = 0
        self._outbox.clear()
        self._cars.clear()
        self._env_hazards.clear()
        self._scenario_cars.clear()
        self._active_detections.clear()
        self._imu_triggered.clear()
        self._drift = None

    def _initialize_default_live(self) -> None:
        self.scenario = None
        self._scenario_cars.clear()
        self._active_detections.clear()
        self._imu_triggered.clear()
        self._drift = None
        self._env_hazards = {
            "H-0120-L1": TrackHazard("H-0120-L1", 120.0, 1, "POT"),
            "H-0188-L1": TrackHazard("H-0188-L1", 188.0, 1, "FLT"),
        }
        t = self.tick_count * DEFAULT_TICK_DT
        self._cars = {
            "A": self._live_car_state("A", t, is_virtual=False),
            "B": self._live_car_state("B", t, is_virtual=False),
        }
        # Spawn virtual cars C–H if car_count > 2
        if self._car_count > 2:
            for i in range(self._car_count - 2):
                car_id = chr(ord("C") + i)
                self._cars[car_id] = self._live_virtual_car_state(car_id, t, i)

    def reset(self) -> None:
        """Reset the simulator run to the initial default-live grid (paused)."""

        self._reset_common()
        self._initialize_default_live()
        self.running = False

    def clear(self) -> None:
        """Clear all live state (used by Reset Session)."""

        self._reset_common()
        self.running = False

    def start(self) -> None:
        if self.scenario is None and not self._cars:
            self._initialize_default_live()
        self.running = True

    def pause(self) -> None:
        self.running = False

    # -- scenarios ---------------------------------------------------------
    def load_scenario(self, name: str) -> None:
        if name not in SCENARIO_NAMES:
            raise ValueError(f"Unknown scenario: {name}")
        self._reset_common()
        self.running = False
        self.scenario = name
        now = _now_ms()

        if name == "normal_confirmation":
            self._configure_scenario(
                hazard=TrackHazard("H-0120-L1", 120.0, 1, "POT"),
                cars=[
                    ScenarioCar("A", 1, 70.0, phase=0.0),
                    ScenarioCar("B", 1, 112.0, phase=1.7),
                ],
            )
            self._emit(self._claim("H-0120-L1", 120.0, 1, "A", "POT", 1, now + 0, 8.2))
            self._emit(self._claim("H-0120-L1", 120.0, 1, "B", "POT", 1, now + 2, 9.7))
        elif name == "relay_flood":
            hazard = TrackHazard("H-0120-L1", 120.0, 1, "POT")
            self._configure_scenario(
                hazard=hazard,
                cars=[
                    ScenarioCar("A", 1, 92.0, phase=0.0),
                    ScenarioCar("B", 2, 34.0, phase=1.1),
                ],
            )
            self._emit(self._claim(hazard.uid, hazard.pos_cm, hazard.lane, "A", "POT", 1, now + 0, 8.0))
            for index in range(RELAY_COUNT):
                result = self.engine.submit_camera(
                    uid=hazard.uid,
                    pos_cm=hazard.pos_cm,
                    lane=hazard.lane,
                    origin_id="A",
                    label="POT",
                    source_id=f"RSU-{1 + (index % 3)}",
                    hop=1 + (index % 2),
                    ts_ms=now + 2 + index,
                    latency_ms=round(16.0 + (index % 4) * 2.3, 1),
                    reporter_lane=1,
                    is_relay=True,
                )
                self._emit(result)
        elif name == "other_lane_disagree":
            hazard = TrackHazard("H-0120-L1", 120.0, 1, "POT")
            self._configure_scenario(
                hazard=hazard,
                cars=[
                    ScenarioCar("A", 1, 78.0, phase=0.0),
                    ScenarioCar("B", 2, 112.0, phase=1.3),
                ],
            )
            self._emit(self._claim(hazard.uid, hazard.pos_cm, hazard.lane, "A", "POT", 1, now + 0, 8.4))
            result = self.engine.submit_camera(
                uid=hazard.uid,
                pos_cm=hazard.pos_cm,
                lane=hazard.lane,
                origin_id="B",
                label="CLR",
                source_id="B",
                hop=0,
                ts_ms=now + 2,
                latency_ms=10.3,
                reporter_lane=2,
            )
            self._emit(result)
        elif name == "false_stain":
            hazard = TrackHazard("H-0120-L1", 120.0, 1, "POT")
            self._configure_scenario(
                hazard=hazard,
                cars=[
                    ScenarioCar("A", 1, 90.0, phase=0.0),
                    ScenarioCar("B", 2, 42.0, phase=1.9),
                ],
            )
            self._emit(self._claim(hazard.uid, hazard.pos_cm, hazard.lane, "A", "POT", 1, now + 0, 8.1))
            self._outbox.append(self.engine.inject_fake(ts_ms=now + 4))
        elif name == "camera_stall":
            hazard = TrackHazard("H-0120-L1", 120.0, 1, "POT")
            self._configure_scenario(
                hazard=hazard,
                cars=[
                    ScenarioCar("A", 1, 70.0, phase=0.0),
                    ScenarioCar("B", 1, 112.0, phase=1.5),
                ],
            )
            self._emit(self._claim(hazard.uid, hazard.pos_cm, hazard.lane, "A", "POT", 1, now + 0, 8.3))
            self._emit(self._claim(hazard.uid, hazard.pos_cm, hazard.lane, "B", "POT", 1, now + 2, 9.5))
        elif name == "multihop_relay_chain":
            hazard = TrackHazard("H-0120-L1", 120.0, 1, "POT")
            # Ensure at least 4 cars (A, B, C, D) for the relay chain
            if self._car_count < 4:
                self._car_count = 4
            self._configure_scenario(
                hazard=hazard,
                cars=[
                    ScenarioCar("A", 1, 70.0, phase=0.0),
                    ScenarioCar("B", 1, 50.0, phase=1.5),  # B positioned before hazard for later independent detection
                    ScenarioCar("C", 1, 90.0, phase=0.8),
                    ScenarioCar("D", 1, 115.0, phase=2.1),
                ],
            )
            # A detects the pothole (origin A, hop 0) -> CANDIDATE
            self._emit(self._claim(hazard.uid, hazard.pos_cm, hazard.lane, "A", "POT", 1, now + 0, 8.0))
            # Relays propagate A -> C (hop 1) -> D (hop 2) -> B (hop 3)
            # All keep origin_id="A", all logged as DEDUPED
            relay_hops = [
                ("C", "RSU-1", 1, now + 2, 16.0),
                ("D", "RSU-2", 2, now + 3, 18.5),
                ("B", "RSU-3", 3, now + 4, 21.0),
            ]
            for src_id, rsu, hop, ts, latency in relay_hops:
                result = self.engine.submit_camera(
                    uid=hazard.uid,
                    pos_cm=hazard.pos_cm,
                    lane=hazard.lane,
                    origin_id="A",
                    label="POT",
                    source_id=rsu,
                    hop=hop,
                    ts_ms=ts,
                    latency_ms=latency,
                    reporter_lane=1,
                    is_relay=True,
                )
                self._emit(result)
            # NOTE: B's independent detection (origin_id="B", hop=0) is NOT emitted here.
            # It will be triggered by the test after starting the simulator, to verify
            # the transition from CANDIDATE (1 source) -> VERIFIED (2 sources).
        else:  # pragma: no cover - guarded above
            raise ValueError(f"Unknown scenario: {name}")

    def _configure_scenario(self, *, hazard: TrackHazard, cars: list[ScenarioCar]) -> None:
        self._env_hazards = {hazard.uid: hazard}
        self._scenario_cars = {car.id: car for car in cars}
        self._recompute_scenario_cars(self.tick_count * DEFAULT_TICK_DT)

    def _claim(
        self,
        uid: str,
        pos_cm: float,
        lane: Lane,
        origin_id: str,
        label: str,
        reporter_lane: int,
        ts_ms: int,
        latency_ms: float,
    ) -> IngestResult:
        return self.engine.submit_camera(
            uid=uid,
            pos_cm=pos_cm,
            lane=lane,
            origin_id=origin_id,
            label=label,
            source_id=origin_id,
            hop=0,
            ts_ms=ts_ms,
            latency_ms=latency_ms,
            reporter_lane=reporter_lane,
        )

    def _emit(self, result: IngestResult) -> None:
        self._outbox.append(result.packet)

    # -- injections --------------------------------------------------------
    def inject_fake(self, *, source_id: str = "UNK-9", origin_id: str = "B") -> PacketLog:
        packet = self.engine.inject_fake(ts_ms=_now_ms(), source_id=source_id, origin_id=origin_id)
        self._outbox.append(packet)
        return packet

    def inject_drift(self) -> dict[str, Any]:
        target = "B" if "B" in self._cars else ("A" if "A" in self._cars else None)
        if target is None:
            return {
                "car": None,
                "offset_cm": 0.0,
                "duration_s": 0.0,
                "until_tick": self.tick_count,
            }
        self._drift = _Drift(
            car_id=target,
            until_tick=self.tick_count + DRIFT_DURATION_TICKS,
            offset_cm=DRIFT_OFFSET_CM,
        )
        self._recompute_cars()
        self._sync_abstains(_now_ms())
        return {
            "car": target,
            "offset_cm": DRIFT_OFFSET_CM,
            "duration_s": DRIFT_DURATION_TICKS / self.tick_hz,
            "until_tick": self._drift.until_tick,
        }

    # -- ticking -----------------------------------------------------------
    def tick(self) -> None:
        self.tick_count += 1
        now = _now_ms()
        if self.scenario is None:
            self._tick_live(now)
        else:
            self._tick_scenario(now)

    def _tick_live(self, now: int) -> None:
        self._expire_drift()
        self._recompute_cars(now)

        for car_id, car in self._cars.items():
            for hazard in self._env_hazards.values():
                key = (car_id, hazard.uid)
                offset = hazard.pos_cm - car.pos_cm
                detecting = (
                    car.lane == hazard.lane
                    and car.abstain_reason is None
                    and 0.0 <= offset <= LOOKAHEAD_CM
                )
                if detecting:
                    if key not in self._active_detections:
                        self._active_detections.add(key)
                        latency = round(7.4 + ((self.tick_count + len(hazard.uid)) % 7) * 0.45, 1)
                        claim = self.engine.submit_camera(
                            uid=hazard.uid,
                            pos_cm=hazard.pos_cm,
                            lane=hazard.lane,
                            origin_id=car_id,
                            label=hazard.label,
                            source_id=car_id,
                            hop=0,
                            ts_ms=now,
                            latency_ms=latency,
                            reporter_lane=car.lane,
                            fps_x10=car.fps_x10,
                            imu_peak_g=car.imu_peak_g,
                        )
                        self._emit(claim)
                        relay = self.engine.submit_camera(
                            uid=hazard.uid,
                            pos_cm=hazard.pos_cm,
                            lane=hazard.lane,
                            origin_id=car_id,
                            label=hazard.label,
                            source_id="RSU-1" if hazard.lane == 1 else "RSU-2",
                            hop=2,
                            ts_ms=now + 1,
                            latency_ms=round(latency + 8.6, 1),
                            reporter_lane=car.lane,
                            is_relay=True,
                        )
                        self._emit(relay)
                    else:
                        self.engine.refresh_hazard(hazard.uid, ts_ms=now)
                else:
                    self._active_detections.discard(key)

                imu_key = (car_id, hazard.uid)
                if (
                    car.lane == hazard.lane
                    and abs(car.pos_cm - hazard.pos_cm) <= 2.5
                    and imu_key not in self._imu_triggered
                ):
                    self._imu_triggered.add(imu_key)
                    self.engine.note_imu(hazard.uid, car_id, ts_ms=now)
                elif imu_key in self._imu_triggered and abs(car.pos_cm - hazard.pos_cm) > 8.0:
                    self._imu_triggered.discard(imu_key)

        self.engine.expire_stale(now_ms=now)
        self._sync_abstains(now)

    def _tick_scenario(self, now: int) -> None:
        self._expire_drift()
        self._recompute_scenario_cars(self.tick_count * DEFAULT_TICK_DT)
        self._sync_abstains(now)
        for uid in self._env_hazards:
            if uid in self.engine.hazards:
                self.engine.refresh_hazard(uid, ts_ms=now)

    def _expire_drift(self) -> None:
        if self._drift is not None and self.tick_count >= self._drift.until_tick:
            self._drift = None

    def _recompute_cars(self, now: int | None = None) -> None:
        if self.scenario is None:
            t = self.tick_count * DEFAULT_TICK_DT
            updated: dict[str, CarState] = {}
            # Hardware cars A and B
            for car_id in ("A", "B"):
                state = self._live_car_state(car_id, t, is_virtual=False)
                if self._drift is not None and self._drift.car_id == car_id:
                    state = state.model_copy(
                        update={
                            "pos_cm": round(_clamp_pos(state.pos_cm + self._drift.offset_cm), 2),
                            "abstain_reason": f"Encoder/GPS drift +{self._drift.offset_cm:.0f} cm",
                        }
                    )
                updated[car_id] = state
            # Virtual cars C–H
            if self._car_count > 2:
                for i in range(self._car_count - 2):
                    car_id = chr(ord("C") + i)
                    state = self._live_virtual_car_state(car_id, t, i)
                    if self._drift is not None and self._drift.car_id == car_id:
                        state = state.model_copy(
                            update={
                                "pos_cm": round(_clamp_pos(state.pos_cm + self._drift.offset_cm), 2),
                                "abstain_reason": f"Encoder/GPS drift +{self._drift.offset_cm:.0f} cm",
                            }
                        )
                    updated[car_id] = state
            self._cars = updated
        else:
            self._recompute_scenario_cars(self.tick_count * DEFAULT_TICK_DT)

    def _live_car_state(self, car_id: str, t: float, *, is_virtual: bool = False) -> CarState:
        # Both vehicles travel Lane 1 as a spaced platoon, so each independently
        # sights every hazard on the loop and can corroborate it without the
        # cars looking bunched together on the track.
        offset = LIVE_CAR_OFFSETS_CM[car_id]
        pos = LIVE_LOOP_START_CM + (
            (LIVE_SPEED_CM_S * t + offset) % LIVE_LOOP_LENGTH_CM
        )
        return self._make_car_state(
            car_id=car_id,
            pos=_clamp_pos(pos),
            lane=1,
            speed=LIVE_SPEED_CM_S,
            phase=0.0 if car_id == "A" else 1.3,
            t=t,
            is_virtual=is_virtual,
        )

    def _live_virtual_car_state(self, car_id: str, t: float, index: int) -> CarState:
        """Generate state for virtual cars C–H with staggered positions and varied speeds."""
        speed = VIRTUAL_CAR_SPEEDS_CM_S[index % len(VIRTUAL_CAR_SPEEDS_CM_S)]
        start_offset = VIRTUAL_CAR_START_OFFSETS_CM[index % len(VIRTUAL_CAR_START_OFFSETS_CM)]
        lane = VIRTUAL_CAR_LANES[index % len(VIRTUAL_CAR_LANES)]
        phase = VIRTUAL_CAR_PHASES[index % len(VIRTUAL_CAR_PHASES)]
        loop_len = 210.0  # Slightly different loop length for virtual cars
        loop_start = 20.0
        pos = loop_start + ((speed * t + start_offset) % loop_len)
        return self._make_car_state(
            car_id=car_id,
            pos=_clamp_pos(pos),
            lane=lane,
            speed=speed,
            phase=phase,
            t=t,
            is_virtual=True,
        )

    def _make_car_state(
        self,
        *,
        car_id: str,
        pos: float,
        lane: Lane,
        speed: float,
        phase: float,
        t: float = 0.0,
        fps_x10: int | None = None,
        abstain_reason: str | None = None,
        cam_override: tuple[CamLabel, float, float] | None = None,
        is_virtual: bool = False,
    ) -> CarState:
        detected: TrackHazard | None = None
        if cam_override is None:
            for hazard in self._env_hazards.values():
                offset = hazard.pos_cm - pos
                if hazard.lane == lane and 0.0 <= offset <= LOOKAHEAD_CM:
                    detected = hazard
                    break
        if cam_override is not None:
            cam_label, cam_dist, cam_conf = cam_override
        elif detected is not None:
            cam_label = detected.label
            cam_dist = round(max(0.0, min(60.0, detected.pos_cm - pos)), 1)
            cam_conf = round(min(100.0, max(0.0, 92.0 + 2.4 * math.sin(t * 2.3 + phase))), 1)
        else:
            cam_label = "CLR"
            cam_dist = round(42.0 + 1.6 * math.cos(t * 1.1 + phase), 1)
            cam_conf = round(min(100.0, max(0.0, 86.0 + 2.0 * math.sin(t * 1.4 + phase))), 1)

        imu = 0.24 + 0.05 * math.sin(t * 3.1 + phase)
        for hazard in self._env_hazards.values():
            if hazard.lane == lane and abs(pos - hazard.pos_cm) <= 3.0:
                imu = 2.2
                break

        if fps_x10 is None:
            # Use car_id hash for varied FPS pattern across A–H
            seed = sum(ord(c) for c in car_id)
            fps_x10 = 300 if (int(t * 10) + seed) % 19 != 0 else 288

        return CarState(
            id=car_id,
            pos_cm=round(_clamp_pos(pos), 2),
            lane=lane,
            speed_cm_s=round(max(0.0, speed), 2),
            cam_label=cam_label,
            cam_dist_cm=round(max(0.0, min(60.0, cam_dist)), 1),
            cam_conf=cam_conf,
            fps_x10=int(fps_x10),
            imu_peak_g=round(max(0.0, imu), 2),
            abstain_reason=abstain_reason,
            is_virtual=is_virtual,
        )

    def _recompute_scenario_cars(self, t: float) -> None:
        updated: dict[str, CarState] = {}
        for cfg in self._scenario_cars.values():
            omega = 2.0 * math.pi * 0.12
            angle = omega * t + cfg.phase
            pos = _clamp_pos(cfg.base_pos_cm + cfg.creep_amp_cm * math.sin(angle))
            speed = abs(cfg.creep_amp_cm * omega * math.cos(angle))
            fps_x10 = 300 if (int(t * 10) + (0 if cfg.id == "A" else 4)) % 23 != 0 else 292
            abstain_reason: str | None = None
            if (
                self.scenario == "camera_stall"
                and cfg.id == "A"
                and self.tick_count >= CAMERA_STALL_TICK
            ):
                fps_x10 = CAMERA_STALL_FPS_X10
                abstain_reason = "Camera stalled (0.4 FPS)"

            state = self._make_car_state(
                car_id=cfg.id,
                pos=pos,
                lane=cfg.lane,
                speed=speed,
                phase=cfg.phase,
                t=t,
                fps_x10=fps_x10,
                abstain_reason=abstain_reason,
            )
            if self._drift is not None and self._drift.car_id == cfg.id:
                state = state.model_copy(
                    update={
                        "pos_cm": round(_clamp_pos(state.pos_cm + self._drift.offset_cm), 2),
                        "abstain_reason": f"Encoder/GPS drift +{self._drift.offset_cm:.0f} cm",
                    }
                )
            updated[cfg.id] = state
        self._cars = updated

    def _sync_abstains(self, now: int) -> None:
        for car_id, car in self._cars.items():
            self.engine.set_car_abstain(car_id, car.abstain_reason, ts_ms=now)
