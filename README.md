# SONAR/OPS — Ultrasonic Radar Dashboard

A professional React + Vite dashboard for an Arduino UNO-based compressed-air leak detector. The UI is designed as a ship-style navigation radar combined with an industrial instrumentation console.

## Features

- Dark industrial dashboard with a primary green sector radar.
- Animated lightweight sweep, 30°–150° sector markings, live signal markers, peak direction, and current servo angle.
- Live measurement telemetry: angle, ADC signal, peak signal, detection status, and strongest direction.
- Hardware connection panel for Arduino, backend WebSocket, serial link, and scanner state.
- Signal-strength-by-angle SVG graph, scan history, and detection event log.
- Explicit **DEMO MODE** with simulated readings. Demo values are labelled and never appear in real hardware mode.
- **REAL HARDWARE MODE** listens to `ws://localhost:8000/ws/live` and does not fabricate sensor values if the socket is unavailable.
- Responsive layout for narrow operator screens.

## Install and start

```bash
npm install
npm run dev
```

Open the Vite URL shown in the terminal (usually `http://localhost:5173`). For a production build:

```bash
npm run build
npm run preview
```

## WebSocket integration

The socket client is kept in `src/App.jsx` as the `useLiveSocket` hook, separate from the visualization components. It connects only when **REAL HARDWARE MODE** is enabled:

```text
ws://localhost:8000/ws/live
```

Each backend frame should be JSON with this shape:

```json
{
  "type": "measurement",
  "angle": 138,
  "signal": 618,
  "peak": 618,
  "detected": true,
  "status": "DETECTED",
  "scan_id": "SCN-0842"
}
```

`angle` and `signal` are required numeric fields. `peak`, `detected`, `status`, and `scan_id` are consumed when provided. Malformed frames are ignored. When the socket is disconnected in real hardware mode, the dashboard shows an offline state and keeps readings empty rather than inventing measurements.

## Connecting the Python backend

1. Start the Python service so it accepts WebSocket connections on port `8000`.
2. Expose a WebSocket route at `/ws/live`.
3. Forward each Arduino measurement as one JSON message using the shape above.
4. In the dashboard, turn off **DEMO MODE** using the toggle in **Hardware connection**.
5. Confirm the backend status changes to `CONNECTED` and the footer displays the live frame time.

The Arduino firmware is intentionally unchanged. The Python service remains responsible for serial communication with the UNO and translating serial readings into WebSocket JSON frames.

## Component structure

The main dashboard is composed of modular components in `src/App.jsx`:

- `RadarDisplay`
- `MeasurementPanel`
- `ConnectionStatus`
- `SignalGraph`
- `ScanHistory`
- `EventLog`
- `App` / dashboard composition

`lucide-react` supplies the interface icons and all radar/chart visuals are rendered with SVG.

## Validation

```bash
npm run lint
npm run build
```

The production build completes successfully. Oxlint may report React hook guidance warnings in the live/demo update effects.
