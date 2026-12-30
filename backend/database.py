"""SQLite persistence helpers for the Trust-Based V2V Dashboard.

A fresh connection is opened per operation and guarded by a re-entrant lock,
which keeps access safe when FastAPI runs sync helpers in worker threads.
"""

from __future__ import annotations

import csv
import io
import json
import os
import sqlite3
import threading
import time
from collections.abc import Iterator, Mapping
from contextlib import contextmanager
from pathlib import Path
from typing import Any

from pydantic import BaseModel

from models import CarState, HazardEvent, PacketLog

BASE_DIR = Path(__file__).resolve().parent
DB_PATH = Path(os.getenv("V2V_DB_PATH", str(BASE_DIR / "v2v_logs.db")))

_DB_LOCK = threading.RLock()
_INITIALIZED_PATHS: set[Path] = set()

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS car_telemetry (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts_ms INTEGER NOT NULL,
    car_id TEXT NOT NULL,
    pos_cm REAL NOT NULL,
    lane INTEGER NOT NULL,
    speed_cm_s REAL NOT NULL,
    cam_label TEXT NOT NULL,
    cam_dist_cm REAL NOT NULL,
    cam_conf REAL NOT NULL,
    fps_x10 INTEGER NOT NULL,
    imu_peak_g REAL NOT NULL,
    abstain_reason TEXT
);

CREATE TABLE IF NOT EXISTS hazard_events (
    uid TEXT PRIMARY KEY,
    pos_cm REAL NOT NULL,
    lane INTEGER NOT NULL,
    state TEXT NOT NULL,
    hc_score REAL NOT NULL,
    independent_sources INTEGER NOT NULL,
    total_reports INTEGER NOT NULL,
    contradictions INTEGER NOT NULL,
    lineage_json TEXT NOT NULL,
    explanation TEXT NOT NULL,
    updated_ts_ms INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS packet_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts_ms INTEGER NOT NULL,
    src_id TEXT NOT NULL,
    origin_id TEXT NOT NULL,
    hop INTEGER NOT NULL,
    hazard_uid TEXT NOT NULL,
    pkt_type TEXT NOT NULL,
    status TEXT NOT NULL,
    latency_ms REAL NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_car_telemetry_ts_ms
    ON car_telemetry (ts_ms);
CREATE INDEX IF NOT EXISTS idx_packet_logs_ts_ms
    ON packet_logs (ts_ms);
"""


def now_ms() -> int:
    """Return the current Unix time in milliseconds."""

    return time.time_ns() // 1_000_000


def _resolve_db_path(db_path: str | Path | None) -> Path:
    return Path(db_path if db_path is not None else DB_PATH).expanduser()


def _connect(path: Path) -> sqlite3.Connection:
    path.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(str(path), timeout=30.0)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA busy_timeout = 30000")
    return connection


def init_db(db_path: str | Path | None = None) -> None:
    """Create the database file and any missing tables/indexes."""

    path = _resolve_db_path(db_path)
    with _DB_LOCK:
        connection = _connect(path)
        try:
            connection.execute("PRAGMA journal_mode = WAL")
            connection.executescript(SCHEMA_SQL)
            connection.commit()
        finally:
            connection.close()
        _INITIALIZED_PATHS.add(path.resolve())


def _ensure_db(path: Path) -> None:
    """Initialise a database path once, recreating it if the file vanished."""

    resolved = path.resolve()
    with _DB_LOCK:
        if resolved in _INITIALIZED_PATHS and resolved.exists():
            return
        init_db(resolved)


@contextmanager
def _connection(db_path: str | Path | None = None) -> Iterator[sqlite3.Connection]:
    path = _resolve_db_path(db_path)
    _ensure_db(path)
    with _DB_LOCK:
        connection = _connect(path)
        try:
            yield connection
        finally:
            connection.close()


def _record_to_dict(record: BaseModel | Mapping[str, Any]) -> dict[str, Any]:
    if isinstance(record, BaseModel):
        return record.model_dump()
    return dict(record)


def insert_car_telemetry(
    car: CarState | Mapping[str, Any],
    ts_ms: int | None = None,
    db_path: str | Path | None = None,
) -> int:
    """Insert one telemetry row and return its autoincrement id.

    ``car`` may be a ``CarState`` or a mapping. Mappings may use ``car_id`` or
    ``id`` for the vehicle, and may carry their own ``ts_ms``; an explicit
    ``ts_ms`` argument takes precedence. The timestamp defaults to now.
    """

    data = _record_to_dict(car)
    car_id = data.get("car_id", data.get("id"))
    if car_id is None:
        raise ValueError("car telemetry is missing 'car_id' (or 'id')")

    timestamp = ts_ms if ts_ms is not None else data.get("ts_ms")
    if timestamp is None:
        timestamp = now_ms()

    row = (
        int(timestamp),
        car_id,
        data["pos_cm"],
        data["lane"],
        data["speed_cm_s"],
        data["cam_label"],
        data["cam_dist_cm"],
        data["cam_conf"],
        data["fps_x10"],
        data["imu_peak_g"],
        data.get("abstain_reason"),
    )

    with _connection(db_path) as connection:
        cursor = connection.execute(
            """
            INSERT INTO car_telemetry (
                ts_ms, car_id, pos_cm, lane, speed_cm_s, cam_label,
                cam_dist_cm, cam_conf, fps_x10, imu_peak_g, abstain_reason
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            row,
        )
        connection.commit()
        return int(cursor.lastrowid)


def insert_hazard_event(
    event: HazardEvent | Mapping[str, Any],
    updated_ts_ms: int | None = None,
    db_path: str | Path | None = None,
) -> str:
    """Insert or update a hazard event keyed by ``uid`` and return the uid.

    ``lineage_tree`` is stored as JSON in ``lineage_json``. A mapping that
    already contains ``lineage_json`` (and no ``lineage_tree``) is accepted too.
    """

    data = _record_to_dict(event)
    uid = data["uid"]

    if "lineage_json" in data and "lineage_tree" not in data:
        lineage_json = data["lineage_json"]
        if not isinstance(lineage_json, str):
            lineage_json = json.dumps(lineage_json, ensure_ascii=False, separators=(",", ":"))
    else:
        lineage_json = json.dumps(
            data.get("lineage_tree", []),
            ensure_ascii=False,
            separators=(",", ":"),
        )

    timestamp = updated_ts_ms
    if timestamp is None:
        timestamp = data.get("updated_ts_ms")
    if timestamp is None:
        timestamp = now_ms()

    row = (
        uid,
        data["pos_cm"],
        data["lane"],
        data["state"],
        data["hc_score"],
        data["independent_sources"],
        data["total_reports"],
        data["contradictions"],
        lineage_json,
        data["explanation"],
        int(timestamp),
    )

    with _connection(db_path) as connection:
        connection.execute(
            """
            INSERT INTO hazard_events (
                uid, pos_cm, lane, state, hc_score, independent_sources,
                total_reports, contradictions, lineage_json, explanation,
                updated_ts_ms
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(uid) DO UPDATE SET
                pos_cm = excluded.pos_cm,
                lane = excluded.lane,
                state = excluded.state,
                hc_score = excluded.hc_score,
                independent_sources = excluded.independent_sources,
                total_reports = excluded.total_reports,
                contradictions = excluded.contradictions,
                lineage_json = excluded.lineage_json,
                explanation = excluded.explanation,
                updated_ts_ms = excluded.updated_ts_ms
            """,
            row,
        )
        connection.commit()
        return str(uid)


def insert_packet_log(
    packet: PacketLog | Mapping[str, Any],
    db_path: str | Path | None = None,
) -> int:
    """Insert one packet log row and return its autoincrement id."""

    data = _record_to_dict(packet)
    timestamp = data.get("ts_ms", now_ms())

    row = (
        int(timestamp),
        data["src_id"],
        data["origin_id"],
        data["hop"],
        data["hazard_uid"],
        data["pkt_type"],
        data["status"],
        data["latency_ms"],
    )

    with _connection(db_path) as connection:
        cursor = connection.execute(
            """
            INSERT INTO packet_logs (
                ts_ms, src_id, origin_id, hop, hazard_uid,
                pkt_type, status, latency_ms
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            row,
        )
        connection.commit()
        return int(cursor.lastrowid)


def reset_session(db_path: str | Path | None = None) -> None:
    """Delete all telemetry, hazard and packet data for a fresh session."""

    with _connection(db_path) as connection:
        connection.execute("DELETE FROM car_telemetry")
        connection.execute("DELETE FROM hazard_events")
        connection.execute("DELETE FROM packet_logs")
        try:
            connection.execute(
                "DELETE FROM sqlite_sequence WHERE name IN ('car_telemetry', 'packet_logs')"
            )
        except sqlite3.OperationalError:
            # sqlite_sequence is only present once an AUTOINCREMENT table exists.
            pass
        connection.commit()


# Friendly alias for callers that use "clear" rather than "reset".
clear_session = reset_session


def _table_to_csv(
    table: str,
    order_by: str,
    db_path: str | Path | None = None,
) -> str:
    with _connection(db_path) as connection:
        cursor = connection.execute(f"SELECT * FROM {table} ORDER BY {order_by}")
        buffer = io.StringIO(newline="")
        writer = csv.writer(buffer, lineterminator="\n")
        writer.writerow([column[0] for column in cursor.description])
        for row in cursor:
            writer.writerow(list(row))
        return buffer.getvalue()


def export_packet_logs_csv(db_path: str | Path | None = None) -> str:
    """Return all packet logs as CSV text (header included, oldest first)."""

    return _table_to_csv("packet_logs", "id ASC", db_path)


def export_hazard_events_csv(db_path: str | Path | None = None) -> str:
    """Return all hazard events as CSV text (header included)."""

    return _table_to_csv("hazard_events", "updated_ts_ms ASC, uid ASC", db_path)


def get_metrics(db_path: str | Path | None = None) -> dict[str, Any]:
    """Compute the Phase 1 evaluation metrics from packet and hazard tables.

    * ``duplicate_rejection_rate`` = deduped / (accepted + deduped), as a %.
    * ``false_alert_acceptance_rate`` = distinct bad-tag hazard alerts that
      ended up VERIFIED / distinct bad-tag hazard alerts, as a %.
    * ``avg_packet_latency_ms`` = mean ``latency_ms`` across all packet logs.
    """

    with _connection(db_path) as connection:
        status_rows = connection.execute(
            "SELECT status, COUNT(*) AS count FROM packet_logs GROUP BY status"
        ).fetchall()
        status_counts: dict[str, int] = {
            "ACCEPTED": 0,
            "DEDUPED": 0,
            "REJECTED_STALE": 0,
            "REJECTED_BAD_TAG": 0,
        }
        for row in status_rows:
            status_counts[str(row["status"])] = int(row["count"])

        total_packets_row = connection.execute(
            "SELECT COUNT(*) AS count FROM packet_logs"
        ).fetchone()
        total_logged_packets = (
            int(total_packets_row["count"]) if total_packets_row is not None else 0
        )

        latency_row = connection.execute(
            "SELECT AVG(latency_ms) AS avg_latency FROM packet_logs"
        ).fetchone()
        avg_latency_raw = (
            latency_row["avg_latency"] if latency_row is not None else None
        )
        avg_packet_latency_ms = (
            round(float(avg_latency_raw), 2) if avg_latency_raw is not None else 0.0
        )

        hazard_rows = connection.execute(
            "SELECT uid, state FROM hazard_events"
        ).fetchall()
        hazard_state_by_uid = {
            str(row["uid"]): str(row["state"]) for row in hazard_rows
        }
        total_hazards = len(hazard_rows)
        historical_hazards = sum(
            1 for row in hazard_rows if str(row["state"]) == "EXPIRED"
        )
        active_hazards = total_hazards - historical_hazards

        bad_tag_rows = connection.execute(
            "SELECT DISTINCT hazard_uid FROM packet_logs "
            "WHERE status = 'REJECTED_BAD_TAG'"
        ).fetchall()
        bad_tag_uids = {str(row["hazard_uid"]) for row in bad_tag_rows}
        false_alerts_injected = len(bad_tag_uids)
        false_alerts_verified = sum(
            1
            for uid in bad_tag_uids
            if hazard_state_by_uid.get(uid) == "VERIFIED"
        )

    accepted_packets = status_counts["ACCEPTED"]
    deduped_packets = status_counts["DEDUPED"]
    stale_packets = status_counts["REJECTED_STALE"]
    bad_tag_packets = status_counts["REJECTED_BAD_TAG"]

    eligible_for_dedup = accepted_packets + deduped_packets
    duplicate_rejection_rate = (
        round((deduped_packets / eligible_for_dedup) * 100.0, 2)
        if eligible_for_dedup > 0
        else 0.0
    )
    false_alert_acceptance_rate = (
        round((false_alerts_verified / false_alerts_injected) * 100.0, 2)
        if false_alerts_injected > 0
        else 0.0
    )

    return {
        "total_logged_packets": total_logged_packets,
        "accepted_packets": accepted_packets,
        "deduped_packets": deduped_packets,
        "rejected_stale_packets": stale_packets,
        "rejected_bad_tag_packets": bad_tag_packets,
        "duplicate_rejection_rate": duplicate_rejection_rate,
        "false_alert_acceptance_rate": false_alert_acceptance_rate,
        "false_alerts_injected": false_alerts_injected,
        "false_alerts_verified": false_alerts_verified,
        "avg_packet_latency_ms": avg_packet_latency_ms,
        "total_hazards": total_hazards,
        "active_hazards": active_hazards,
        "historical_hazards": historical_hazards,
        "packet_status_counts": status_counts,
    }
