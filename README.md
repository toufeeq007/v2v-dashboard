# Trust-Based V2V Hazard Detection Dashboard

A real-time dashboard and FastAPI backend for a trust-based Vehicle-to-Vehicle (V2V) hazard detection and verification system. Simulated connected vehicles report road hazards from camera and IMU evidence; the verification engine deduplicates relayed copies by origin, rejects untrusted frames, guards against stale or abstaining sensors, and explains every verdict.

**Live demo:** https://v2v-dashboard.onrender.com
_(Render free tier — the first request after inactivity may take 30–60 seconds to wake the service.)_

![Live Monitor](docs/live-monitor.png)

## What it demonstrates

- **Origin-aware deduplication** — relays and repeats never inflate independent support (`relay_flood`: 9 reports from 1 source stays a `CANDIDATE`).
- **Integrity-gated trust** — forged or corrupted alerts fail the tag check and are logged as `REJECTED_BAD_TAG` without ever creating or touching a hazard.
- **Coverage-aware contradictions** — an other-lane `CLR` (clear) report is treated as missing coverage, not as a same-lane contradiction.
- **Abstain Guard** — degraded camera FPS or sensor drift makes a vehicle abstain instead of polluting evidence; the hazard's confidence drops.
- **Evidence lineage & explainability** — every origin, relay, repeat, and ignored report is shown as a graph, with a one-line human-readable explanation per hazard.
- **Live evaluation metrics** — duplicate rejection rate, false-alert acceptance rate, average packet latency, packet status breakdown, and CSV exports computed from SQLite.
- **Hardware console** — serial/LoRa terminal fed by live simulator state plus a `$CAM` NMEA-style frame validator using standard XOR checksums (`$CAM,42,POT,38,87,45*1A` → invalid, expected `2B`; `*2B` → valid).

![Evidence Lineage](docs/lineage-graph.png)

## Architecture

| Path | Purpose |
| --- | --- |
| `backend/main.py` | FastAPI app: REST API, `/ws` broadcast, 10 Hz simulator tick loop, built SPA hosting |
| `backend/engine.py` | `VerificationEngine`: trust gates, origin dedup, abstain guard, HC scoring, lineage, explanations |
| `backend/simulator.py` | `TrackSimulator`: live two-car corridor, five scripted scenarios, fake/drift injection |
| `backend/database.py` | SQLite persistence (packets, telemetry, hazard history) and metrics aggregation |
| `backend/models.py` | Pydantic models shared by the API, simulator, and engine |
| `backend/serial_bridge.py` | `$CAM` frame parser / XOR validator |
| `backend/test_v2v_backend.py` | Backend smoke tests (relay flood, fake alert metrics, scenarios, controls, WebSocket) |
| `frontend/` | React 19 + TypeScript + Vite + Tailwind dashboard (Live Monitor, Lineage Graph, Scenarios, Metrics, Hardware Console) |
| `Dockerfile` | Multi-stage build: Vite frontend → FastAPI runtime serving API, WebSocket, and SPA |
| `render.yaml` | Render Blueprint for the single Docker web service |

In production a single Render web service runs FastAPI and serves the built frontend from the same origin (`/api/*`, `/ws`, and static SPA assets). During local frontend development Vite runs on port 5173 and proxies nothing — the app talks to the backend on `http://localhost:8000` by default.

## Scenarios

| Scenario | Proves | Expected outcome |
| --- | --- | --- |
| `normal_confirmation` | Evidence lineage | Two origins confirm → `CANDIDATE → VERIFIED` |
| `relay_flood` | Origin-aware deduplication | 1 origin / 9 reports, stays `CANDIDATE` |
| `other_lane_disagree` | Coverage-aware contradiction | Other-lane `CLR` adds 0 contradictions |
| `false_stain` | Integrity-gated trust | Forged alert `REJECTED_BAD_TAG`, honest hazard survives |
| `camera_stall` | Abstain guard | Camera FPS drops, hazard verdict drops to `UNCERTAIN` |

## Verification model

- **Trust gates (per packet):** bad tag → `REJECTED_BAD_TAG`; stale timestamp → `REJECTED_STALE`; duplicates/relays from an already-counted origin → `DEDUPED`.
- **Abstain guard:** `fps_x10 < 10` or an explicit `abstain_reason` marks the observation as abstained (not counted) and applies a `-0.18` score penalty.
- **Confidence score:** `1 - 0.4^support - 0.25*contradictions - 0.18*abstains`.
- **Verdict:** `VERIFIED` needs ≥ 2 independent origins, 0 contradictions, and score ≥ 0.70; `UNCERTAIN` when score < 0.50 or contradictions exceed support; otherwise `CANDIDATE`. Hazards expire after their TTL and can be re-verified on a fresh sighting.

## Local development

Backend (Python 3.12):

```bash
cd backend
python -m venv .venv
# Windows: .venv\Scripts\activate    macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
uvicorn main:app --host 127.0.0.1 --port 8000
```

Frontend (Node 20.19+ / 22.12+; developed on Node 24):

```bash
cd frontend
npm ci
npm run dev
```

Open http://localhost:5173. The backend auto-starts the default live corridor loop on startup.

**Production-style single server:**

```bash
cd frontend && npm ci && npm run build
cd ../backend && uvicorn main:app --host 127.0.0.1 --port 8000
```

Open http://localhost:8000 — FastAPI serves the built SPA alongside the API and WebSocket.

**Run the backend smoke tests:**

```bash
cd backend
python test_v2v_backend.py
```

### Frontend environment overrides

The production build defaults to same-origin API/WebSocket URLs. If the API is hosted separately, set at build time:

- `VITE_API_BASE` — e.g. `https://api.example.com`
- `VITE_WS_URL` — e.g. `wss://api.example.com/ws`

## API

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Health check and active mode |
| `GET` | `/api/state` | Current cars, hazards, recent packets, mode |
| `GET` | `/api/metrics` | Evaluation metrics computed from SQLite |
| `POST` | `/api/sim/control` | `{"action": "start" \| "pause" \| "reset"}` |
| `POST` | `/api/sim/scenario/{name}` | Load a scripted scenario (paused at its initial state) |
| `POST` | `/api/sim/inject/fake` | Inject a forged bad-tag alert |
| `POST` | `/api/sim/inject/drift` | Inject temporary sensor drift on Car B |
| `POST` | `/api/mode` | `{"mode": "SIM" \| "LIVE" \| "REPLAY"}` |
| `POST` | `/api/session/reset` | Clear simulator, in-memory state, and SQLite logs |
| `POST` | `/api/hardware/parse-cam` | Validate a `$CAM` frame (`{"line": "..."}`) |
| `GET` | `/api/export/packets.csv` | Download packet logs |
| `GET` | `/api/export/hazards.csv` | Download hazard history |
| `WS` | `/ws` | Live `state_update` snapshots and broadcasts |

## Deployment

The repo includes a `render.yaml` Blueprint and a multi-stage `Dockerfile`. On Render, a single free Docker web service builds the frontend, then runs:

```bash
uvicorn main:app --host 0.0.0.0 --port ${PORT:-8000}
```

Render performs HTTP health checks against `/api/health`. SQLite data lives on the ephemeral container filesystem (`V2V_DB_PATH=/tmp/v2v_logs.db`), so logs reset whenever the free instance restarts or redeploys.
