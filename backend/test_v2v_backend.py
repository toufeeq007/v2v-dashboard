"""Smoke tests for the wired V2V FastAPI backend.

Runs standalone (``python test_v2v_backend.py``) or under pytest. A temporary
SQLite database is used so the repo's ``v2v_logs.db`` is never touched.
"""

from __future__ import annotations

import os
import sqlite3
import sys
import tempfile
import time
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

_TMPDIR = Path(tempfile.mkdtemp(prefix="v2v-smoke-"))
os.environ["V2V_DB_PATH"] = str(_TMPDIR / "v2v_logs.db")


def _fresh_client():
    from fastapi.testclient import TestClient
    import main

    return TestClient(main.app)


def _reset(client) -> None:
    """Pause the loop and return to an empty simulator + empty database."""

    assert client.post("/api/sim/control", json={"action": "pause"}).status_code == 200
    assert client.post("/api/sim/control", json={"action": "reset"}).status_code == 200
    assert client.post("/api/session/reset").status_code == 200


def test_relay_flood_and_fake_alert_smoke() -> None:
    import database

    with _fresh_client() as client:
        _reset(client)

        # --- relay_flood: many reports, still one independent source --------
        r = client.post("/api/sim/scenario/relay_flood")
        assert r.status_code == 200, r.text

        state = client.get("/api/state").json()
        hazard = next(h for h in state["hazards"] if h["uid"] == "H-0120-L1")
        assert hazard["independent_sources"] == 1, hazard
        assert hazard["total_reports"] > 1, hazard
        assert hazard["total_reports"] == 9, hazard
        assert hazard["contradictions"] == 0, hazard
        assert hazard["state"] == "CANDIDATE", hazard

        accepted = [p for p in state["recent_packets"] if p["status"] == "ACCEPTED"]
        deduped = [p for p in state["recent_packets"] if p["status"] == "DEDUPED"]
        assert len(accepted) == 1, accepted
        assert len(deduped) == 8, deduped

        # Let the 10 Hz tick loop run: relays still must not inflate sources.
        assert client.post("/api/sim/control", json={"action": "start"}).status_code == 200
        time.sleep(0.35)
        assert client.post("/api/sim/control", json={"action": "pause"}).status_code == 200

        state = client.get("/api/state").json()
        hazard = next(h for h in state["hazards"] if h["uid"] == "H-0120-L1")
        assert hazard["independent_sources"] == 1, hazard
        assert hazard["total_reports"] == 9, hazard
        assert len(state["cars"]) == 2

        metrics = client.get("/api/metrics").json()
        assert metrics["total_logged_packets"] == 9, metrics
        assert metrics["accepted_packets"] == 1, metrics
        assert metrics["deduped_packets"] == 8, metrics
        assert metrics["duplicate_rejection_rate"] == round(8 / 9 * 100, 2)
        assert metrics["total_hazards"] == 1, metrics

        # --- inject/fake: bad-tag rejection is logged and shows in metrics --
        assert client.post("/api/session/reset").status_code == 200
        empty = client.get("/api/metrics").json()
        assert empty["total_logged_packets"] == 0
        assert empty["rejected_bad_tag_packets"] == 0
        assert empty["false_alerts_injected"] == 0

        r = client.post("/api/sim/inject/fake")
        assert r.status_code == 200, r.text
        packet = r.json()["packet"]
        assert packet["status"] == "REJECTED_BAD_TAG", packet
        assert packet["hazard_uid"].startswith("H-FAKE-"), packet

        state = client.get("/api/state").json()
        rejected = [
            p for p in state["recent_packets"] if p["status"] == "REJECTED_BAD_TAG"
        ]
        assert len(rejected) == 1, rejected
        assert rejected[0]["hazard_uid"] == packet["hazard_uid"]
        assert state["hazards"] == [], state["hazards"]

        metrics = client.get("/api/metrics").json()
        assert metrics["rejected_bad_tag_packets"] == 1, metrics
        assert metrics["packet_status_counts"]["REJECTED_BAD_TAG"] == 1, metrics
        assert metrics["false_alerts_injected"] == 1, metrics
        assert metrics["false_alerts_verified"] == 0, metrics
        assert metrics["false_alert_acceptance_rate"] == 0.0, metrics
        assert metrics["total_hazards"] == 0, metrics

        conn = sqlite3.connect(database.DB_PATH)
        try:
            rows = conn.execute(
                "SELECT status, hazard_uid FROM packet_logs "
                "WHERE status = 'REJECTED_BAD_TAG'"
            ).fetchall()
        finally:
            conn.close()
        assert rows == [("REJECTED_BAD_TAG", packet["hazard_uid"])], rows


def test_scenarios_and_controls() -> None:
    with _fresh_client() as client:
        # normal_confirmation -> VERIFIED with two origins
        _reset(client)
        assert client.post("/api/sim/scenario/normal_confirmation").status_code == 200
        hazard = next(
            h for h in client.get("/api/state").json()["hazards"]
            if h["uid"] == "H-0120-L1"
        )
        assert hazard["state"] == "VERIFIED", hazard
        assert hazard["independent_sources"] == 2, hazard
        assert hazard["total_reports"] == 2, hazard

        # other_lane_disagree -> other-lane CLR is coverage, not contradiction
        _reset(client)
        assert client.post("/api/sim/scenario/other_lane_disagree").status_code == 200
        hazard = next(
            h for h in client.get("/api/state").json()["hazards"]
            if h["uid"] == "H-0120-L1"
        )
        assert hazard["contradictions"] == 0, hazard
        assert hazard["independent_sources"] == 1, hazard
        assert hazard["state"] == "CANDIDATE", hazard
        assert any(
            entry["counted"] is False and entry["modality"] == "CLR"
            for entry in hazard["lineage_tree"]
        ), hazard["lineage_tree"]

        # false_stain -> forged alert rejected, honest hazard survives
        _reset(client)
        assert client.post("/api/sim/scenario/false_stain").status_code == 200
        state = client.get("/api/state").json()
        assert any(
            p["status"] == "REJECTED_BAD_TAG" for p in state["recent_packets"]
        ), state["recent_packets"]
        hazard = next(h for h in state["hazards"] if h["uid"] == "H-0120-L1")
        assert hazard["state"] == "CANDIDATE", hazard
        metrics = client.get("/api/metrics").json()
        assert metrics["false_alerts_injected"] == 1, metrics
        assert metrics["false_alerts_verified"] == 0, metrics

        # camera_stall -> Abstain Guard trips mid-hazard, verdict drops
        _reset(client)
        assert client.post("/api/sim/scenario/camera_stall").status_code == 200
        assert client.post("/api/sim/control", json={"action": "start"}).status_code == 200
        hazard = None
        car_a = None
        deadline = time.monotonic() + 2.5
        while time.monotonic() < deadline:
            state = client.get("/api/state").json()
            hazard = next(h for h in state["hazards"] if h["uid"] == "H-0120-L1")
            car_a = next(c for c in state["cars"] if c["id"] == "A")
            if hazard["state"] == "UNCERTAIN":
                break
            time.sleep(0.1)
        assert client.post("/api/sim/control", json={"action": "pause"}).status_code == 200
        assert hazard is not None and hazard["state"] == "UNCERTAIN", hazard
        assert hazard["independent_sources"] == 1, hazard
        assert any(
            entry["counted"] is False and "Abstain Guard" in entry["reason"]
            for entry in hazard["lineage_tree"]
        ), hazard["lineage_tree"]
        assert car_a is not None and car_a["fps_x10"] < 10, car_a

        # mode switch broadcasts and persists in /api/state + /api/health
        with client.websocket_connect("/ws") as ws:
            snapshot = ws.receive_json()
            assert snapshot["type"] == "state_update"
            assert client.post("/api/mode", json={"mode": "LIVE"}).status_code == 200
            update = ws.receive_json()
            assert update["type"] == "state_update" and update["mode"] == "LIVE"
        assert client.get("/api/health").json() == {"status": "ok", "mode": "LIVE"}
        assert client.get("/api/state").json()["mode"] == "LIVE"
        assert client.post("/api/mode", json={"mode": "SIM"}).status_code == 200
        assert client.post("/api/mode", json={"mode": "BOGUS"}).status_code == 400
        assert client.post("/api/sim/scenario/unknown").status_code == 404
        assert client.post("/api/sim/control", json={"action": "explode"}).status_code == 400

        # default live loop runs when started, drift injects, reset clears run
        _reset(client)
        assert client.post("/api/sim/control", json={"action": "start"}).status_code == 200
        deadline = time.monotonic() + 2.0
        while time.monotonic() < deadline:
            state = client.get("/api/state").json()
            if state["hazards"] and state["recent_packets"]:
                break
            time.sleep(0.1)
        assert state["hazards"], "default live loop produced no hazards"
        assert [c["id"] for c in state["cars"]] == ["A", "B"]

        assert client.post("/api/sim/inject/drift").status_code == 200
        state = client.get("/api/state").json()
        drifted = next(c for c in state["cars"] if c["id"] == "B")
        assert drifted["abstain_reason"] and "drift" in drifted["abstain_reason"].lower()

        assert client.post("/api/sim/control", json={"action": "pause"}).status_code == 200
        assert client.post("/api/sim/control", json={"action": "reset"}).status_code == 200
        state = client.get("/api/state").json()
        assert state["hazards"] == [] and state["recent_packets"] == []
        assert state["cars"][0]["abstain_reason"] is None


if __name__ == "__main__":
    test_relay_flood_and_fake_alert_smoke()
    test_scenarios_and_controls()
    print("ALL TESTS PASSED")
