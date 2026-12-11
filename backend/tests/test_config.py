"""Focused tests for backend-local environment configuration."""

from pathlib import Path

from app.config import load_settings


def test_backend_env_selects_com5_and_is_independent_of_cwd(tmp_path: Path) -> None:
    env_file = tmp_path / ".env"
    env_file.write_text(
        "ARDUINO_COM_PORT=COM5\nSERIAL_TIMEOUT_SECONDS=1.0\n",
        encoding="utf-8",
    )

    settings = load_settings(
        env_path=env_file,
        environ={"ARDUINO_COM_PORT": "COM3", "BACKEND_PORT": "8000"},
    )

    assert settings["com_port"] == "COM5"
    assert settings["baud_rate"] == 115200


def test_missing_env_uses_sensible_default(tmp_path: Path) -> None:
    settings = load_settings(env_path=tmp_path / ".env", environ={})

    assert settings["com_port"] == "COM3"
    assert settings["baud_rate"] == 115200
