# Arduino Serial-to-WebSocket Bridge

Minimal FastAPI backend for the existing Arduino UNO ultrasonic leak-detection firmware. It reads the Arduino's USB serial output at **115200 baud**, parses complete scan reports, and broadcasts normalized JSON over WebSocket.

The Arduino sketch is not modified by this backend.

## Project structure

```text
backend/
  app/
    __init__.py
    main.py
    serial_manager.py
    parser.py
    websocket_manager.py
    config.py
  tests/
    test_parser.py
  requirements.txt
  .env.example
  README.md
```

## Windows setup

From the repository root:

```powershell
cd backend
py -m venv .venv
.venv\Scripts\activate
py -m pip install -r requirements.txt
copy .env.example .env
```

Set `ARDUINO_COM_PORT` in `.env` to the Arduino port. The backend automatically reads this backend-local `.env` file at startup without requiring an additional dotenv dependency. The default is `COM3`; the baud rate is `115200` (must match `Serial.begin` in the sketch).

### Identify the COM port

1. Connect the Arduino UNO over USB.
2. Open **Device Manager**.
3. Expand **Ports (COM & LPT)**.
4. Find the Arduino entry, such as `Arduino Uno (COM5)`.
5. Set `ARDUINO_COM_PORT=COM5` in `.env`.

The process must be the only program holding that COM port. Close Arduino Serial Monitor before starting the bridge.

## Run

With the virtual environment active:

```powershell
cd backend
.venv\Scripts\activate
uvicorn app.main:app --host 127.0.0.1 --port 8000
```

The service exposes:

- `GET http://127.0.0.1:8000/api/health`
- `GET http://127.0.0.1:8000/api/status`
- `ws://127.0.0.1:8000/ws/live`

The React dashboard uses `ws://localhost:8000/ws/live`, which resolves to the same local service.

## Realtime JSON protocol

The recommended Arduino protocol is newline-delimited JSON. The included firmware example is `arduino/ultrasonic_scanner_realtime.ino`. Each servo position emits a `scan_point`; each sweep emits `scan_complete`. The backend also retains compatibility with the legacy multiline report format.

```json
{"type":"scan_point","scan_id":12,"angle":40,"raw_adc":490,"filtered_adc":487,"baseline":410,"signal":77,"detected":true}
{"type":"scan_complete","scan_id":12,"strongest_angle":40,"strongest_signal":77,"detected":true}
```

## WebSocket messages


When a complete report is parsed, clients receive:

```json
{
  "type": "measurement",
  "scan_id": 1,
  "baseline": 120,
  "signal": 590,
  "voltage": 2.884,
  "angle": 90,
  "detected": true,
  "status": "SIGNAL_DETECTED",
  "timestamp": "2026-12-05T12:00:00+00:00"
}
```

When the connection state changes, clients receive a status message:

```json
{
  "type": "connection",
  "arduino_connected": false,
  "status": "DISCONNECTED",
  "reason": "disconnected"
}
```

A newly connected WebSocket client receives the current Arduino connection state immediately. Multiple clients are supported. Serial reading occurs in a background task, and blocking PySerial reads are moved off the FastAPI event loop with `asyncio.to_thread`.

## API examples

`GET /api/health`:

```json
{
  "status": "ok",
  "backend_status": "running",
  "arduino_connected": true
}
```

`GET /api/status` includes COM port, fixed baud rate, latest measurement timestamp, current WebSocket client count, and the most recent serial error if one exists.

## Hardware test

1. Upload and run the existing Arduino firmware; the sketch must use Serial.begin(115200).
2. Set the correct COM port in `.env`.
3. Close any serial monitor that has the port open.
4. Start Uvicorn.
5. Run a full servo scan.
6. Confirm the terminal logs a serial connection and `GET /api/status` reports `arduino_connected: true`.
7. Connect the React dashboard in **REAL HARDWARE MODE** and verify that one WebSocket measurement arrives only after the Arduino prints both separator lines and all five fields.
8. Unplug/reconnect the Arduino and verify `connection` notifications and automatic reconnection.

Startup messages such as `System initialized!` and a standalone `Baseline ADC: ...` line are ignored. Incomplete reports are not broadcast.

## Parser test (simulated data)

The parser tests use explicitly labelled simulated text matching the Arduino format. They do not connect to hardware and do not generate runtime sensor readings.

```powershell
cd backend
.venv\Scripts\activate
pytest -q
```

The suite covers successful SIGNAL DETECTED and MONITORING reports, decimal voltage parsing, startup/incomplete report handling, sequential scan IDs, and invalid input.
