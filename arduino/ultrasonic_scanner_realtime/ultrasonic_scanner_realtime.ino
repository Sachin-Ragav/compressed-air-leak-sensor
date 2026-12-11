#include <Arduino.h>
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <Servo.h>

// OLED (same library as your working sketch)
Adafruit_SSD1306 display(128, 64, &Wire, -1);
bool oledOK = false;
int pointsSinceDisplay = 0;

const int SENSOR_PIN = A1;
const int SERVO_PIN = 9;
const int BUZZER_PIN = 8;
const int LASER_PIN = 7;
const int GREEN_LED = 5;
const int RED_LED = 6;

const int MIN_ANGLE = 30;
const int MAX_ANGLE = 150;
const int STEP_SIZE = 1;
const int STEP_DELAY_MS = 20;
const int SAMPLE_COUNT = 10;

// ---- DETECTION THRESHOLD ----
// Normal : fixed absolute voltage (DETECTION_ADC).
// Test   : toggled from the web page button (TEST_ON / TEST_OFF) -
//          forces detection ON so you can check buzzer, laser and LEDs.
const float DETECTION_VOLTAGE = 2.45;
const int DETECTION_ADC = 501;        // 2.45 V / 5 V * 1023
bool testMode = false;                // always starts OFF after reset

const float ADC_REFERENCE = 5.0;

Servo scanner;

int baselineADC = 0;
int currentAngle = 90;
int scanDirection = 1;

unsigned long scanId = 0;
bool scannerRunning = false;

int strongestSignal = 0;
int strongestAngle = 90;

int readSignal() {
  long total = 0;

  for (int i = 0; i < SAMPLE_COUNT; i++) {
    total += analogRead(SENSOR_PIN);
    delay(2);
  }

  return total / SAMPLE_COUNT;
}

void calibrateBaseline() {
  long total = 0;

  for (int i = 0; i < 50; i++) {
    total += analogRead(SENSOR_PIN);
    delay(20);
  }

  baselineADC = total / 50;
}

int detectionLevel() {
  // Test mode: threshold 0 => every reading counts as detected (forces beep + laser + red LED)
  return testMode ? 0 : DETECTION_ADC;
}

void applyOutputs(bool detected) {
  if (detected) tone(BUZZER_PIN, 2000); else noTone(BUZZER_PIN);
  digitalWrite(LASER_PIN, detected ? HIGH : LOW);
  digitalWrite(GREEN_LED, detected ? LOW : HIGH);
  digitalWrite(RED_LED, detected ? HIGH : LOW);
}

void showOled(int angle, int adc, bool detected) {
  if (!oledOK) return;
  display.clearDisplay();
  display.setTextColor(SSD1306_WHITE);
  display.setTextSize(1);
  display.setCursor(0, 0);  display.println(F("ULTRASONIC SCANNER"));
  display.drawLine(0, 11, 127, 11, SSD1306_WHITE);
  display.setCursor(0, 17); display.print(F("ADC: "));   display.println(adc);
  display.setCursor(0, 29); display.print(F("Angle: ")); display.print(angle); display.println(F(" deg"));
  display.setCursor(0, 41); display.print(F("Strongest: ")); display.print(strongestAngle); display.println(F(" deg"));
  display.setCursor(0, 54); display.println(detected ? F("SIGNAL DETECTED!") : F("MONITORING..."));
  display.display();
}

void emitPoint(int angle, int rawADC) {

  int filteredADC = rawADC;

  int signal = max(0, filteredADC - baselineADC);

  // Absolute voltage threshold: 2.45 V
  bool detected = filteredADC >= detectionLevel();

  if (signal > strongestSignal) {
    strongestSignal = signal;
    strongestAngle = angle;
  }

  applyOutputs(detected);

  Serial.print(F("{\"type\":\"scan_point\",\"scan_id\":"));
  Serial.print(scanId);

  Serial.print(F(",\"angle\":"));
  Serial.print(angle);

  Serial.print(F(",\"raw_adc\":"));
  Serial.print(rawADC);

  Serial.print(F(",\"filtered_adc\":"));
  Serial.print(filteredADC);

  Serial.print(F(",\"baseline\":"));
  Serial.print(baselineADC);

  Serial.print(F(",\"signal\":"));
  Serial.print(signal);

  Serial.print(F(",\"voltage\":"));
  Serial.print(filteredADC * ADC_REFERENCE / 1023.0, 3);

  Serial.print(F(",\"detected\":"));
  Serial.print(detected ? F("true") : F("false"));

  Serial.println(F("}"));

  // OLED refresh only every 15 points so it does not slow the scan
  if (++pointsSinceDisplay >= 15) {
    pointsSinceDisplay = 0;
    showOled(angle, rawADC, detected);
  }
}

void emitComplete() {

  bool detected =
    (strongestSignal + baselineADC) >= detectionLevel();

  Serial.print(F("{\"type\":\"scan_complete\",\"scan_id\":"));
  Serial.print(scanId);

  Serial.print(F(",\"strongest_angle\":"));
  Serial.print(strongestAngle);

  Serial.print(F(",\"strongest_signal\":"));
  Serial.print(strongestSignal);

  Serial.print(F(",\"detected\":"));
  Serial.print(detected ? F("true") : F("false"));

  Serial.println(F("}"));
}

void setup() {

  Serial.begin(115200);

  oledOK = display.begin(SSD1306_SWITCHCAPVCC, 0x3C);
  if (oledOK) {
    Wire.setClock(400000);
    display.clearDisplay();
    display.setTextSize(1);
    display.setTextColor(SSD1306_WHITE);
    display.setCursor(15, 20); display.println(F("ULTRASONIC"));
    display.setCursor(25, 35); display.println(F("LEAK SCANNER"));
    display.display();
  }

  pinMode(BUZZER_PIN, OUTPUT);
  pinMode(LASER_PIN, OUTPUT);
  pinMode(GREEN_LED, OUTPUT);
  pinMode(RED_LED, OUTPUT);

  digitalWrite(BUZZER_PIN, LOW);
  digitalWrite(LASER_PIN, LOW);
  digitalWrite(GREEN_LED, HIGH);
  digitalWrite(RED_LED, LOW);

  scanner.attach(SERVO_PIN);

  scanner.write(currentAngle);

  delay(1000);

  calibrateBaseline();

  scannerRunning = false;
  Serial.println(F("{\"type\":\"status\",\"status\":\"READY\",\"scanner_state\":\"STANDBY\"}"));
  Serial.println(F("{\"type\":\"status\",\"status\":\"WAITING_FOR_START\"}"));
  // The scan begins only after START_SCAN or RESUME_SCAN is received.
  // This makes the webpage Run Scan button control the physical servo safely.
}

void handleCommands() {
  if (!Serial.available()) return;

  String command = Serial.readStringUntil('\n');
  command.trim();

  if (command == "START_SCAN" || command == "RESUME_SCAN") {
    scannerRunning = true;
    Serial.println(F("{\"type\":\"ack\",\"command\":\"START_SCAN\",\"accepted\":true}"));
  } else if (command == "PAUSE_SCAN") {
    scannerRunning = false;
    Serial.println(F("{\"type\":\"ack\",\"command\":\"PAUSE_SCAN\",\"accepted\":true}"));
  } else if (command == "TEST_ON") {
    testMode = true;
    applyOutputs(true);
    Serial.println(F("{\"type\":\"ack\",\"command\":\"TEST_ON\",\"accepted\":true}"));
  } else if (command == "TEST_OFF") {
    testMode = false;
    applyOutputs(false);
    Serial.println(F("{\"type\":\"ack\",\"command\":\"TEST_OFF\",\"accepted\":true}"));
  } else if (command == "STOP_SCAN") {
    scannerRunning = false;
    currentAngle = 90;
    scanner.write(currentAngle);
    Serial.println(F("{\"type\":\"ack\",\"command\":\"STOP_SCAN\",\"accepted\":true}"));
  } else if (command.length() > 0) {
    Serial.println(F("{\"type\":\"error\",\"error\":\"unsupported_command\"}"));
  }
}

void loop() {
  handleCommands();
  if (!scannerRunning) {
    delay(10);
    return;
  }

  scanner.write(currentAngle);
  delay(STEP_DELAY_MS);
  emitPoint(currentAngle, readSignal());

  if (currentAngle == MAX_ANGLE && scanDirection > 0) {

    emitComplete();

    scanDirection = -1;

    scanId++;

    strongestSignal = 0;
    strongestAngle = currentAngle;

  } else if (currentAngle == MIN_ANGLE && scanDirection < 0) {

    emitComplete();

    scanDirection = 1;

    scanId++;

    strongestSignal = 0;
    strongestAngle = currentAngle;
  }

  currentAngle += scanDirection * STEP_SIZE;
}