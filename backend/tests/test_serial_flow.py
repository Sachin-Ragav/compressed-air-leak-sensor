"""Focused simulated serial-to-broadcast flow tests."""

import asyncio
from typing import Any

from app.parser import ScanReportParser
from app.serial_manager import SerialManager
from app.websocket_manager import WebSocketManager

REAL_ARDUINO_OUTPUT = (
    b"Baseline ADC: 425\r\n"
    b"System initialized!\r\n"
    b"----------------------\r\n"
    b"Baseline ADC: 425\r\n"
    b"Strongest ADC: 499\r\n"
    b"Strongest voltage: 2.439 V\r\n"
    b"Estimated direction: 150 degrees\r\n"
    b"Detection status: SIGNAL DETECTED\r\n"
    b"----------------------\r\n"
)


class FakeWebSocket:
    def __init__(self) -> None:
        self.messages: list[dict[str, Any]] = []
        self.accepted = False

    async def accept(self) -> None:
        self.accepted = True

    async def send_json(self, message: dict[str, Any]) -> None:
        self.messages.append(message)


def _async_append(target: list[dict[str, Any]]):
    async def append(item: dict[str, Any]) -> None:
        target.append(item)

    return append


def _install_fake_serial(manager: SerialManager, fake) -> bool:
    manager._serial = fake
    return True


async def _run_manager_with_output(monkeypatch, on_message, on_status) -> SerialManager:
    manager = SerialManager(on_message, on_status)

    class FakeSerial:
        def __init__(self) -> None:
            self.lines = iter(REAL_ARDUINO_OUTPUT.splitlines(keepends=True))
            self.closed = False

        def readline(self) -> bytes:
            try:
                return next(self.lines)
            except StopIteration:
                manager._stop_event.set()
                return b""

        def close(self) -> None:
            self.closed = True

    fake = FakeSerial()
    monkeypatch.setattr(manager, "_open_serial", lambda: _install_fake_serial(manager, fake))
    await manager._run()
    return manager


def test_firmware_separator_variant_is_accepted() -> None:
    parser = ScanReportParser()
    result = None
    output = REAL_ARDUINO_OUTPUT.replace(b"----------------------", b"-----------------------")
    for line in output.splitlines(keepends=True):
        result = parser.feed_line(line.decode("utf-8")) or result
    assert result is not None
    assert result["signal"] == 499
    assert result["angle"] == 150


def test_exact_real_arduino_output_parses_with_crlf() -> None:
    parser = ScanReportParser()
    result = None
    for line in REAL_ARDUINO_OUTPUT.splitlines(keepends=True):
        result = parser.feed_line(line.decode("utf-8")) or result

    assert result == {
        "type": "measurement",
        "scan_id": 1,
        "baseline": 425,
        "signal": 499,
        "voltage": 2.439,
        "angle": 150,
        "detected": True,
        "status": "SIGNAL_DETECTED",
    }


def test_serial_manager_broadcasts_parsed_measurement(monkeypatch) -> None:
    async def run_test() -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
        published: list[dict[str, Any]] = []
        statuses: list[dict[str, Any]] = []
        await _run_manager_with_output(monkeypatch, _async_append(published), _async_append(statuses))
        return published, statuses

    published, statuses = asyncio.run(run_test())
    assert published and published[0]["signal"] == 499
    assert published[0]["angle"] == 150
    assert published[0]["detected"] is True
    assert statuses[0]["status"] == "CONNECTED"


def test_manager_stores_measurement_timestamp(monkeypatch) -> None:
    async def run_test() -> SerialManager:
        published: list[dict[str, Any]] = []
        return await _run_manager_with_output(monkeypatch, _async_append(published), _async_append([]))

    manager = asyncio.run(run_test())
    assert manager.latest_measurement is not None
    assert manager.latest_measurement["timestamp"]
    assert manager.last_error is None


async def _run_websocket_flow(monkeypatch) -> FakeWebSocket:
    websocket_manager = WebSocketManager()
    client = FakeWebSocket()
    await websocket_manager.connect(client)
    await _run_manager_with_output(monkeypatch, websocket_manager.broadcast, websocket_manager.broadcast)
    return client


def test_serial_to_websocket_broadcast_flow(monkeypatch) -> None:
    client = asyncio.run(_run_websocket_flow(monkeypatch))
    measurement = next(item for item in client.messages if item.get("type") == "measurement")
    assert measurement["signal"] == 499
    assert measurement["angle"] == 150
    assert measurement["status"] == "SIGNAL_DETECTED"
    assert any(item.get("type") == "connection" and item["status"] == "CONNECTED" for item in client.messages)
