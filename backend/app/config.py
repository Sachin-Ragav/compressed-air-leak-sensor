"""Environment-backed application settings."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Mapping

BACKEND_DIR = Path(__file__).resolve().parents[1]
ENV_PATH = BACKEND_DIR / ".env"


def _read_env_file(path: Path) -> dict[str, str]:
    """Read simple KEY=VALUE entries from one backend-local env file."""
    if not path.is_file():
        return {}

    values: dict[str, str] = {}
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        values[key.strip()] = value.strip().strip('"').strip("'")
    return values


def load_settings(env_path: Path = ENV_PATH, environ: Mapping[str, str] | None = None) -> dict[str, object]:
    """Resolve settings independently of the terminal's current directory.

    The backend project's `.env` intentionally wins over inherited process
    values. This prevents a stale ARDUINO_COM_PORT such as COM3 from silently
    overriding the port explicitly configured for this backend.
    """
    values = dict(os.environ if environ is None else environ)
    values.update(_read_env_file(env_path))
    return {
        "com_port": values.get("ARDUINO_COM_PORT", "COM3"),
        "baud_rate": int(values.get("ARDUINO_BAUD_RATE", "115200")),
        "serial_timeout_seconds": float(values.get("SERIAL_TIMEOUT_SECONDS", "1.0")),
        "reconnect_delay_seconds": float(values.get("SERIAL_RECONNECT_DELAY_SECONDS", "3.0")),
        "host": values.get("BACKEND_HOST", "127.0.0.1"),
        "port": int(values.get("BACKEND_PORT", "8000")),
    }


_SETTINGS = load_settings()
COM_PORT = str(_SETTINGS["com_port"])
BAUD_RATE = int(_SETTINGS["baud_rate"])
SERIAL_TIMEOUT_SECONDS = float(_SETTINGS["serial_timeout_seconds"])
RECONNECT_DELAY_SECONDS = float(_SETTINGS["reconnect_delay_seconds"])
HOST = str(_SETTINGS["host"])
PORT = int(_SETTINGS["port"])
