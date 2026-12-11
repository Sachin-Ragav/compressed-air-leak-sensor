"""Non-blocking Arduino serial reader with bounded state and reconnects."""

from __future__ import annotations

import asyncio
import logging
from collections import deque
from datetime import datetime, timezone
from typing import Any, Awaitable, Callable

import serial
from serial import SerialException

from .config import BAUD_RATE, COM_PORT, RECONNECT_DELAY_SECONDS, SERIAL_TIMEOUT_SECONDS
from .parser import ScanReportParser

logger = logging.getLogger(__name__)
MessageCallback = Callable[[dict[str, Any]], Awaitable[None]]


class SerialManager:
    def __init__(self, on_message: MessageCallback, on_status: MessageCallback, history_limit: int = 500) -> None:
        self._on_message = on_message
        self._on_status = on_status
        self._serial: serial.Serial | None = None
        self._task: asyncio.Task[None] | None = None
        self._stop_event = asyncio.Event()
        self._parser = ScanReportParser()
        self._connected = False
        self._latest_measurement: dict[str, Any] | None = None
        self._latest_scan: dict[str, Any] | None = None
        self._last_error: str | None = None
        self._lines_read = 0
        self._bytes_received = 0
        self._reports_parsed = 0
        self._invalid_messages = 0
        self._scan_points = 0
        self._history: deque[dict[str, Any]] = deque(maxlen=history_limit)

    @property
    def connected(self) -> bool: return self._connected
    @property
    def latest_measurement(self) -> dict[str, Any] | None: return self._latest_measurement
    @property
    def latest_scan(self) -> dict[str, Any] | None: return self._latest_scan
    @property
    def last_error(self) -> str | None: return self._last_error
    @property
    def lines_read(self) -> int: return self._lines_read
    @property
    def reports_parsed(self) -> int: return self._reports_parsed
    @property
    def invalid_messages(self) -> int: return self._invalid_messages
    @property
    def scan_points(self) -> int: return self._scan_points
    @property
    def history(self) -> list[dict[str, Any]]: return list(self._history)

    @property
    def serial_bytes_received(self) -> int: return self._bytes_received

    @property
    def last_serial_message(self) -> str | None: return self._parser.last_raw_line

    @property
    def last_parser_error(self) -> str | None: return self._parser.last_parser_error

    @property
    def valid_messages(self) -> int: return self._parser.valid_messages

    async def start(self) -> None:
        self._stop_event.clear()
        self._task = asyncio.create_task(self._run(), name="arduino-serial-reader")
        logger.info("Arduino serial reader task started for %s", COM_PORT)

    async def stop(self) -> None:
        self._stop_event.set()
        if self._task:
            await self._task
            self._task = None
        self._close_serial()

    async def send_command(self, command: str) -> bool:
        if self._serial is None or not self._connected:
            return False
        await asyncio.to_thread(self._serial.write, f"{command.strip()}\n".encode("ascii"))
        return True

    def _read_available(self) -> bytes:
        ser = self._serial
        if ser is None:
            return b""
        if not hasattr(ser, "in_waiting"):  # test doubles
            return ser.readline()
        return ser.read(max(1, ser.in_waiting))

    async def _run(self) -> None:
        while not self._stop_event.is_set():
            if self._serial is None:
                if not self._open_serial():
                    await self._wait_for_reconnect()
                    continue
                await self._set_connection(True)
            try:
                # Block for at least 1 byte, then take everything waiting.
                # (read(4096) would wait for the full 1 s timeout => laggy "live" data)
                data = await asyncio.to_thread(self._read_available)
                if not data:
                    continue
                self._bytes_received += len(data)
                self._lines_read += data.count(b"\n")
                for message in self._parser.feed_bytes(data):
                    await self._handle_message(message)
            except (SerialException, OSError) as exc:
                self._last_error = str(exc)
                self._close_serial()
                await self._set_connection(False, reason="disconnected")
                await self._wait_for_reconnect()
            except Exception:
                logger.exception("Unexpected serial reader error")
                self._parser.reset()

    async def _handle_message(self, message: dict[str, Any]) -> None:
        message = dict(message)
        message.setdefault("timestamp", datetime.now(timezone.utc).isoformat())
        kind = message.get("type")
        if kind in {"scan_point", "measurement"}:
            self._latest_measurement = message
            self._history.append(message)
            self._scan_points += 1 if kind == "scan_point" else 0
            self._reports_parsed += 1
        elif kind == "scan_complete":
            self._latest_scan = message
            self._reports_parsed += 1
        await self._on_message(message)

    def _open_serial(self) -> bool:
        try:
            self._serial = serial.Serial(port=COM_PORT, baudrate=BAUD_RATE, timeout=SERIAL_TIMEOUT_SECONDS)
            self._last_error = None
            logger.info("Connected to Arduino on %s at %s baud", COM_PORT, BAUD_RATE)
            return True
        except (SerialException, OSError) as exc:
            self._last_error = str(exc)
            self._serial = None
            logger.warning("Arduino unavailable on %s: %s  (is Arduino IDE / Serial Monitor still open? wrong COM port?)", COM_PORT, exc)
            return False

    def _close_serial(self) -> None:
        if self._serial is not None:
            try: self._serial.close()
            except (SerialException, OSError): logger.debug("Error closing serial", exc_info=True)
        self._serial = None
        self._parser.reset()

    async def _set_connection(self, connected: bool, reason: str | None = None) -> None:
        if self._connected == connected: return
        self._connected = connected
        await self._on_status({"type": "connection", "arduino_connected": connected, "status": "CONNECTED" if connected else "DISCONNECTED", **({"reason": reason} if reason else {})})

    async def _wait_for_reconnect(self) -> None:
        try: await asyncio.wait_for(self._stop_event.wait(), timeout=RECONNECT_DELAY_SECONDS)
        except asyncio.TimeoutError: pass
