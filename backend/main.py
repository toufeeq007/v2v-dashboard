"""FastAPI backend for the Trust-Based V2V Hazard Detection Dashboard.

Wires the verification engine (``engine.py``) and track simulator
(``simulator.py``) to SQLite persistence and the ``/ws`` broadcast channel.
A ~10 Hz lifespan background task advances the simulator while it is running,
logging telemetry, hazard updates, and packet logs before broadcasting a fresh
``state_update`` to every connected dashboard.
"""

from __future__ import annotations

import asyncio
import logging
from collections import deque
from contextlib import asynccontextmanager, suppress
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Response, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from pydantic import BaseModel

import database
from models import CarState, DataSourceMode, HazardEvent, PacketLog
from serial_bridge import parse_cam_frame
from simulator import SCENARIO_NAMES, TrackSimulator

load_dotenv()

logger = logging.getLogger("v2v.backend")

TICK_HZ = 10.0
TICK_INTERVAL_S = 1.0 / TICK_HZ
RECENT_PACKET_LIMIT = 50
ALLOWED_ORIGINS = ["http://localhost:5173", "http://127.0.0.1:5173"]
ALLOWED_MODES: tuple[DataSourceMode, ...] = ("SIM", "LIVE", "REPLAY")
ALLOWED_ACTIONS = ("start", "pause", "reset")

# Built dashboard served by this process in production (Docker image / local
# `npm run build`). During frontend development Vite serves it on port 5173.
FRONTEND_DIST = (Path(__file__).resolve().parent.parent / "frontend" / "dist").resolve()

# Data-source mode and simulator singleton. The simulator starts itself inside
# the FastAPI lifespan as soon as the tick loop is ready.
data_source: DataSourceMode = "SIM"
simulator = TrackSimulator(running=False)

# In-memory state broadcast to connected dashboards (mirrors the simulator).
cars: dict[str, CarState] = {}
hazards: dict[str, HazardEvent] = {}
recent_packets: deque[PacketLog] = deque(maxlen=RECENT_PACKET_LIMIT)

# JSON signatures of the last hazard rows written to SQLite, so unchanged
# verdicts are not upserted on every 10 Hz tick.
_last_persisted_hazards: dict[str, str] = {}


def build_state_update() -> dict[str, Any]:
    """Build the canonical state_update payload used by REST and WebSocket."""

    return {
        "type": "state_update",
        "mode": data_source,
        "car_count": simulator.car_count,
        "cars": [
            car.model_dump(mode="json")
            for _, car in sorted(cars.items(), key=lambda item: item[0])
        ],
        "hazards": [hazard.model_dump(mode="json") for hazard in hazards.values()],
        "recent_packets": [
            packet.model_dump(mode="json") for packet in recent_packets
        ],
    }


def _sync_state_from_simulator(
    *,
    persist: bool = True,
    log_telemetry: bool = False,
) -> list[PacketLog]:
    """Mirror simulator state into the broadcast buffers and SQLite.

    Every step runs synchronously on the event-loop thread, so a tick can never
    interleave halfway through a control request.
    """

    cars.clear()
    cars.update(simulator.cars)
    hazards.clear()
    hazards.update(simulator.engine.hazards)

    new_packets = simulator.drain_packets()
    for packet in new_packets:
        recent_packets.append(packet)
        if persist:
            database.insert_packet_log(packet)

    if persist:
        now = database.now_ms()
        if log_telemetry:
            for car in cars.values():
                database.insert_car_telemetry(car, ts_ms=now)
        for uid, hazard in hazards.items():
            signature = hazard.model_dump_json()
            if _last_persisted_hazards.get(uid) == signature:
                continue
            database.insert_hazard_event(hazard, updated_ts_ms=now)
            _last_persisted_hazards[uid] = signature

    return new_packets


def _clear_runtime_state() -> None:
    cars.clear()
    hazards.clear()
    recent_packets.clear()
    _last_persisted_hazards.clear()


async def _simulator_tick_loop() -> None:
    """Advance the simulator at ~10 Hz while it is running."""

    while True:
        await asyncio.sleep(TICK_INTERVAL_S)
        if not simulator.running:
            continue
        try:
            simulator.tick()
            _sync_state_from_simulator(persist=True, log_telemetry=True)
            await manager.broadcast(build_state_update())
        except asyncio.CancelledError:
            raise
        except Exception:  # pragma: no cover - keep the loop alive on I/O blips
            logger.exception("Simulator tick failed")


class ConnectionManager:
    """Track WebSocket clients and broadcast JSON payloads to all of them."""

    def __init__(self) -> None:
        self.active_connections: list[WebSocket] = []
        self._send_lock = asyncio.Lock()

    async def connect(self, websocket: WebSocket) -> None:
        await websocket.accept()
        self.active_connections.append(websocket)

    def disconnect(self, websocket: WebSocket) -> None:
        if websocket in self.active_connections:
            self.active_connections.remove(websocket)

    async def broadcast(self, message: dict[str, Any]) -> None:
        async with self._send_lock:
            stale: list[WebSocket] = []
            for connection in list(self.active_connections):
                try:
                    await connection.send_json(message)
                except Exception:
                    stale.append(connection)
            for connection in stale:
                self.disconnect(connection)


manager = ConnectionManager()


@asynccontextmanager
async def lifespan(_: FastAPI):
    # Create v2v_logs.db and its tables before the simulator logs anything.
    database.init_db()
    _clear_runtime_state()
    simulator.reset()
    _sync_state_from_simulator(persist=False)
    simulator.start()

    tick_task = asyncio.create_task(_simulator_tick_loop())
    try:
        yield
    finally:
        tick_task.cancel()
        with suppress(asyncio.CancelledError):
            await tick_task


app = FastAPI(
    title="Trust-Based V2V Hazard Detection & Verification Dashboard API",
    version="0.2.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# Populate the initial in-memory grid even before the lifespan starts.
_sync_state_from_simulator(persist=False)


@app.get("/api/health")
async def health() -> dict[str, str]:
    return {"status": "ok", "mode": data_source}


@app.get("/api/state")
async def get_state() -> dict[str, Any]:
    return build_state_update()


@app.get("/api/metrics")
async def get_metrics() -> dict[str, Any]:
    """Return live evaluation metrics computed from logged packets/hazards."""

    return await asyncio.to_thread(database.get_metrics)


class SimControlRequest(BaseModel):
    action: str


@app.post("/api/sim/control")
async def sim_control(payload: SimControlRequest) -> dict[str, Any]:
    """Start, pause, or reset the simulator run."""

    action = payload.action.strip().lower()
    if action not in ALLOWED_ACTIONS:
        raise HTTPException(
            status_code=400,
            detail=f"Unknown simulator action: {payload.action}",
        )

    if action == "start":
        simulator.start()
        _sync_state_from_simulator(persist=False)
    elif action == "pause":
        simulator.pause()
    else:
        simulator.reset()
        recent_packets.clear()
        _last_persisted_hazards.clear()
        _sync_state_from_simulator(persist=False)

    await manager.broadcast(build_state_update())
    return {
        "status": "ok",
        "action": action,
        "running": simulator.running,
        "scenario": simulator.scenario,
    }


@app.post("/api/sim/scenario/{name}")
async def load_scenario(name: str) -> dict[str, Any]:
    """Load one of the scripted trust scenarios (paused until started)."""

    if name not in SCENARIO_NAMES:
        raise HTTPException(status_code=404, detail=f"Unknown scenario: {name}")

    simulator.load_scenario(name)
    recent_packets.clear()
    _last_persisted_hazards.clear()
    _sync_state_from_simulator(persist=True, log_telemetry=True)
    await manager.broadcast(build_state_update())
    return {"status": "ok", "scenario": name, "running": simulator.running}


@app.post("/api/sim/inject/fake")
async def inject_fake_alert() -> dict[str, Any]:
    """Inject a forged alert carrying a bad integrity tag."""

    packet = simulator.inject_fake()
    _sync_state_from_simulator(persist=True)
    await manager.broadcast(build_state_update())
    return {"status": "ok", "packet": packet.model_dump(mode="json")}


@app.post("/api/sim/inject/drift")
async def inject_drift() -> dict[str, Any]:
    """Trigger temporary encoder/GPS drift on a vehicle."""

    info = simulator.inject_drift()
    _sync_state_from_simulator(persist=True)
    await manager.broadcast(build_state_update())
    return {"status": "ok", **info}


class CarCountRequest(BaseModel):
    count: int


@app.post("/api/sim/cars")
async def set_car_count(payload: CarCountRequest) -> dict[str, Any]:
    """Adjust the number of active vehicles (2–8). A and B are HW; C–H are SIM."""

    n = max(2, min(8, int(payload.count)))
    simulator.set_car_count(n)
    _sync_state_from_simulator(persist=False)
    await manager.broadcast(build_state_update())
    return {"status": "ok", "car_count": simulator.car_count}


class ModeRequest(BaseModel):
    mode: str


@app.post("/api/mode")
async def set_mode(payload: ModeRequest) -> dict[str, str]:
    """Switch the dashboard data-source mode."""

    global data_source
    mode = payload.mode.strip().upper()
    if mode not in ALLOWED_MODES:
        raise HTTPException(status_code=400, detail=f"Invalid mode: {payload.mode}")
    data_source = mode  # type: ignore[assignment]
    await manager.broadcast(build_state_update())
    return {"status": "ok", "mode": data_source}


class CamFrameRequest(BaseModel):
    line: str


@app.post("/api/hardware/parse-cam")
async def hardware_parse_cam(payload: CamFrameRequest) -> dict[str, Any]:
    """Validate a ``$CAM`` frame with the same parser used by SerialBridge."""

    raw = payload.line.strip()
    # Decode even when the checksum is wrong so the console can show fields and
    # explain the mismatch; parse_cam_frame still rejects malformed frames.
    frame = parse_cam_frame(raw, require_valid_checksum=False)
    if frame is None:
        return {
            "ok": False,
            "valid": False,
            "checksum_ok": False,
            "frame": None,
            "error": (
                "Frame does not match "
                "$CAM,<seq>,<label>,<dist_cm>,<conf_pct>,<fps_x10>*<xor_hex>"
            ),
            "raw": raw,
        }

    checksum_ok = bool(frame["checksum_ok"])
    error = None
    if not checksum_ok:
        error = (
            "XOR checksum mismatch: expected "
            f"{frame['checksum_expected']}, received {frame['checksum']}"
        )

    return {
        "ok": checksum_ok,
        "valid": checksum_ok,
        "checksum_ok": checksum_ok,
        "frame": frame,
        "error": error,
        "raw": raw,
    }


@app.get("/api/export/packets.csv")
def export_packets_csv() -> Response:
    csv_text = database.export_packet_logs_csv()
    return Response(
        content=csv_text,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="packet_logs.csv"'},
    )


@app.get("/api/export/hazards.csv")
def export_hazards_csv() -> Response:
    csv_text = database.export_hazard_events_csv()
    return Response(
        content=csv_text,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="hazard_events.csv"'},
    )


@app.post("/api/session/reset")
async def reset_session() -> dict[str, str]:
    database.reset_session()
    simulator.clear()
    _clear_runtime_state()
    await manager.broadcast(build_state_update())
    return {"status": "ok", "mode": data_source}


@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket) -> None:
    await manager.connect(websocket)
    try:
        # Give every new client an immediate snapshot, then keep the socket
        # open for subsequent broadcasts triggered by ticks and control calls.
        await websocket.send_json(build_state_update())
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        pass
    finally:
        manager.disconnect(websocket)


@app.get("/{full_path:path}", include_in_schema=False)
async def serve_frontend(full_path: str) -> Any:
    """Serve the built React dashboard (SPA) when ``frontend/dist`` exists."""

    if full_path in ("api", "ws") or full_path.startswith("api/"):
        raise HTTPException(status_code=404, detail="Not found")

    if FRONTEND_DIST.is_dir():
        if full_path:
            candidate = (FRONTEND_DIST / full_path).resolve()
            try:
                candidate.relative_to(FRONTEND_DIST)
            except ValueError:
                raise HTTPException(status_code=404, detail="Not found")
            if candidate.is_file():
                return FileResponse(candidate)
        index = FRONTEND_DIST / "index.html"
        if index.is_file():
            return FileResponse(index)

    if full_path == "":
        return {"status": "ok", "service": "v2v-dashboard", "frontend": "not built"}
    raise HTTPException(status_code=404, detail="Not found")
