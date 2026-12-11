"""Incremental parser for the Arduino JSON protocol and legacy reports."""

from __future__ import annotations

import json
import re
from typing import Any

SEPARATOR = "----------------------"
_SEPARATOR_RE = re.compile(r"^-{10,}$")
_BASELINE_RE = re.compile(r"^Baseline ADC:\s*(\d+)\s*$", re.IGNORECASE)
_SIGNAL_RE = re.compile(r"^Strongest ADC:\s*(\d+)\s*$", re.IGNORECASE)
_VOLTAGE_RE = re.compile(r"^Strongest voltage:\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*V\s*$", re.IGNORECASE)
_ANGLE_RE = re.compile(r"^Estimated direction:\s*([+-]?\d+)\s*degrees?\s*$", re.IGNORECASE)
_STATUS_RE = re.compile(r"^Detection status:\s*(SIGNAL DETECTED|MONITORING)\s*$", re.IGNORECASE)


def _valid_adc(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and 0 <= value <= 1023


def validate_message(message: Any) -> dict[str, Any] | None:
    """Validate one newline-delimited JSON protocol message."""
    if not isinstance(message, dict) or not isinstance(message.get("type"), str):
        return None
    kind = message["type"]
    if kind == "scan_point":
        required = ("scan_id", "angle", "raw_adc", "filtered_adc", "baseline", "signal", "detected")
        if any(field not in message for field in required):
            return None
        if not isinstance(message["scan_id"], int) or message["scan_id"] < 0:
            return None
        if not isinstance(message["angle"], int) or not 0 <= message["angle"] <= 180:
            return None
        if not all(_valid_adc(message[field]) for field in ("raw_adc", "filtered_adc", "baseline", "signal")):
            return None
        if not isinstance(message["detected"], bool):
            return None
        return message
    if kind == "scan_complete":
        if not isinstance(message.get("scan_id"), int) or message["scan_id"] < 0:
            return None
        if not isinstance(message.get("strongest_angle"), int) or not 0 <= message["strongest_angle"] <= 180:
            return None
        if not _valid_adc(message.get("strongest_signal")) or not isinstance(message.get("detected"), bool):
            return None
        return message
    if kind == "status":
        return message
    if kind == "ack":
        return message
    if kind == "error":
        return message
    return None


def _parse_legacy_report(lines: list[str], scan_id: int) -> dict[str, Any] | None:
    fields: dict[str, Any] = {}
    for raw_line in lines:
        line = raw_line.strip()
        for name, pattern, converter in (("baseline", _BASELINE_RE, int), ("signal", _SIGNAL_RE, int), ("voltage", _VOLTAGE_RE, float), ("angle", _ANGLE_RE, int)):
            match = pattern.match(line)
            if match:
                try:
                    fields[name] = converter(match.group(1))
                except ValueError:
                    return None
                break
        else:
            status_match = _STATUS_RE.match(line)
            if status_match:
                fields["status"] = status_match.group(1).upper().replace(" ", "_")
                fields["detected"] = fields["status"] == "SIGNAL_DETECTED"
    required = {"baseline", "signal", "voltage", "angle", "status", "detected"}
    if not required.issubset(fields) or not _valid_adc(fields["baseline"]) or not _valid_adc(fields["signal"]):
        return None
    return {"type": "measurement", "scan_id": scan_id, **fields}


class ScanReportParser:
    """Accept partial serial reads, JSON lines, and legacy multiline reports."""

    def __init__(self) -> None:
        self._buffer = ""
        self._legacy_lines: list[str] = []
        self._legacy_inside = False
        self._next_scan_id = 1
        self.valid_messages = 0
        self.invalid_messages = 0
        self.last_raw_line: str | None = None
        self.last_parser_error: str | None = None

    def _accept(self, message: dict[str, Any] | None) -> dict[str, Any] | None:
        if message is None:
            self.invalid_messages += 1
            return None
        self.valid_messages += 1
        self.last_parser_error = None
        return message

    def feed_bytes(self, data: bytes) -> list[dict[str, Any]]:
        self._buffer += data.decode("utf-8", errors="replace")
        messages: list[dict[str, Any]] = []
        while "\n" in self._buffer:
            line, self._buffer = self._buffer.split("\n", 1)
            message = self.feed_line(line)
            if message:
                messages.append(message)
        return messages

    def feed_line(self, line: str) -> dict[str, Any] | None:
        normalized = line.strip()
        self.last_raw_line = normalized or self.last_raw_line
        if not normalized:
            return None
        if normalized.startswith("{"):
            try:
                message = validate_message(json.loads(normalized))
                if message is None:
                    self.last_parser_error = "invalid_or_missing_fields"
                return self._accept(message)
            except json.JSONDecodeError:
                self.invalid_messages += 1
                self.last_parser_error = "invalid_json"
                return None
        if normalized == SEPARATOR or _SEPARATOR_RE.fullmatch(normalized):
            if not self._legacy_inside:
                self._legacy_inside = True
                self._legacy_lines = []
                return None
            report = _parse_legacy_report(self._legacy_lines, self._next_scan_id)
            self._legacy_lines = []
            self._legacy_inside = False
            if report:
                self._next_scan_id += 1
                return self._accept(report)
            self.invalid_messages += 1
            self.last_parser_error = "incomplete_legacy_report"
            return None
        if self._legacy_inside:
            self._legacy_lines.append(normalized)
        return None

    def reset(self) -> None:
        self._buffer = ""
        self._legacy_lines = []
        self._legacy_inside = False
        self.last_raw_line = None
        self.last_parser_error = None


def parse_report(text: str, scan_id: int = 1) -> dict[str, Any] | None:
    parser = ScanReportParser()
    messages = parser.feed_bytes(text.encode("utf-8"))
    result = next((message for message in messages if message.get("type") in {"measurement", "scan_point", "scan_complete"}), None)
    if result and result.get("type") == "measurement":
        result["scan_id"] = scan_id
    return result
