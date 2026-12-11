"""FastAPI application for the Arduino serial-to-WebSocket bridge."""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import AsyncIterator

from pathlib import Path

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.staticfiles import StaticFiles

from .config import BAUD_RATE, COM_PORT, HOST, PORT
from .serial_manager import SerialManager
from .websocket_manager import WebSocketManager

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logger = logging.getLogger(__name__)

websocket_manager = WebSocketManager()
serial_manager: SerialManager | None = None
backend_started_at: str | None = None
ALLOWED_COMMANDS = {"START_SCAN", "PAUSE_SCAN", "RESUME_SCAN", "STOP_SCAN", "TEST_ON", "TEST_OFF"}


async def broadcast(message: dict) -> None:
    await websocket_manager.broadcast(message)


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    global serial_manager, backend_started_at
    backend_started_at = datetime.now(timezone.utc).isoformat()
    serial_manager = SerialManager(on_message=broadcast, on_status=broadcast)
    await serial_manager.start()
    yield
    await serial_manager.stop()
    serial_manager = None


app = FastAPI(title="Arduino Radar Serial Bridge", version="1.0.0", lifespan=lifespan)


def _serial_status() -> dict:
    manager = serial_manager
    latest = manager.latest_measurement if manager else None
    return {
        "backend_status": "running",
        "arduino_connected": manager.connected if manager else False,
        "com_port": COM_PORT,
        "baud_rate": BAUD_RATE,
        "latest_measurement": latest,
        "latest_measurement_timestamp": (latest or {}).get("timestamp"),
        "latest_scan": manager.latest_scan if manager else None,
        "last_error": manager.last_error if manager else None,
        "serial_lines_read": manager.lines_read if manager else 0,
        "reports_parsed": manager.reports_parsed if manager else 0,
        "scan_points": manager.scan_points if manager else 0,
        "invalid_messages": manager.invalid_messages if manager else 0,
        "serial_bytes_received": manager.serial_bytes_received if manager else 0,
        "valid_messages": manager.valid_messages if manager else 0,
        "last_serial_message": manager.last_serial_message if manager else None,
        "last_parser_error": manager.last_parser_error if manager else None,
        "scanner_state": "SCANNING" if manager and manager.latest_measurement else "STANDBY",
    }


@app.get("/api/health")
async def health() -> dict:
    manager = serial_manager
    return {"status": "ok", "backend_status": "running", "arduino_connected": manager.connected if manager else False}


@app.get("/api/status")
async def status() -> dict:
    return {**_serial_status(), "websocket_clients": websocket_manager.client_count, "started_at": backend_started_at}


@app.get("/api/history")
async def history() -> dict:
    return {"measurements": serial_manager.history if serial_manager else []}


@app.post("/api/command")
async def command(payload: dict) -> dict:
    name = payload.get("command") if isinstance(payload, dict) else None
    if name not in ALLOWED_COMMANDS:
        return {"accepted": False, "error": "unsupported_command"}
    accepted = await serial_manager.send_command(name) if serial_manager else False
    return {"accepted": accepted, "command": name}


@app.websocket("/ws/live")
async def live_socket(websocket: WebSocket) -> None:
    await websocket_manager.connect(websocket)
    manager = serial_manager
    try:
        await websocket.send_json({
            "type": "connection",
            "arduino_connected": manager.connected if manager else False,
            "serial_data_active": bool(manager and manager.latest_measurement),
            "status": "CONNECTED" if manager and manager.connected else "DISCONNECTED",
        })
        if manager:
            for message in manager.history[-100:]:
                await websocket.send_json(message)
            if manager.latest_scan:
                await websocket.send_json(manager.latest_scan)
        while True:
            command_text = await websocket.receive_text()
            if command_text.strip() in ALLOWED_COMMANDS:
                accepted = await manager.send_command(command_text.strip()) if manager else False
                await websocket.send_json({"type": "ack", "command": command_text.strip(), "accepted": accepted})
            else:
                await websocket.send_json({"type": "error", "error": "unsupported_command"})
    except WebSocketDisconnect:
        pass
    finally:
        await websocket_manager.disconnect(websocket)


# Serve the built dashboard from the same server: open http://127.0.0.1:8000
_DIST = Path(__file__).resolve().parents[2] / "dist"
if _DIST.is_dir():
    app.mount("/", StaticFiles(directory=_DIST, html=True), name="dashboard")


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("app.main:app", host=HOST, port=PORT, reload=False)
