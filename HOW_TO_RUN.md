# How to run (Windows)

VS Code does NOT run the Arduino. The Arduino runs its own sketch; the Python backend only READS the USB serial port, and the web page reads the backend.
Only ONE program can hold the COM port at a time.

## One-time: upload the sketch
1. Arduino IDE -> open `arduino/ultrasonic_scanner_realtime.ino` (needs libraries Adafruit GFX + Adafruit SSD1306 - same as your working sketch).
2. Tools -> Board: Arduino Uno, Tools -> Port: note the COM number (e.g. COM5). Upload.
3. **Close the Serial Monitor, then close Arduino IDE completely.** (Either one keeps COM5 locked -> "Access is denied".)

## Every time
1. Edit `backend/.env` -> `ARDUINO_COM_PORT=COMx` (the number from Device Manager > Ports). Baud is 115200 (matches sketch).
2. Double-click `backend/start.bat` (or in VS Code terminal: `cd backend`, `pip install -r requirements.txt`, `python -m uvicorn app.main:app --port 8000`).
3. Browser opens http://127.0.0.1:8000 -> make sure the toggle says REAL HARDWARE MODE -> press RUN SCAN.

To re-upload a sketch later: stop the backend (Ctrl+C) first, upload, close the IDE, start backend again.

## Troubleshooting
- Terminal shows "Arduino unavailable ... Access is denied" -> Serial Monitor/IDE still open, or wrong COM port.
- Page says ARDUINO NOT CONNECTED -> same as above; check http://127.0.0.1:8000/api/status (last_error).
- Connected but no points -> press RUN SCAN (sketch waits for START_SCAN). Wait ~3 s after starting backend: opening the port resets the Arduino.
- Garbage / no data -> baud mismatch: sketch and .env must both be 115200.
