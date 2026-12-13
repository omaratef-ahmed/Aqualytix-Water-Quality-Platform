#include <WiFiS3.h>
#include <RTC.h>
#include <OneWire.h>
#include <DallasTemperature.h>

// ================= إعدادات التعديل وقت المناقشة =================
const bool DEMO_MODE = true; // true = ديمو (كل 1 دقيقة) | false = تشغيل فعلي (كل 1 ساعة)

const char* WIFI_SSID   = "YOUR_2.4GHZ_WIFI_SSID";
const char* WIFI_PASS   = "YOUR_WIFI_PASSWORD";
const char* SERVER_HOST = "192.168.1.100"; // Replace with your laptop IPv4 printed by backend/app.py
const int   SERVER_PORT = 8000;
// ================================================================

// فترات التشغيل بناءً على DEMO_MODE
const unsigned long SENSOR_INTERVAL_MS = DEMO_MODE ? 60000UL : 3600000UL;
const unsigned long CMD_POLL_MS        = DEMO_MODE ? 2500UL  : 15000UL;
const int           READINGS_COUNT     = 3;
const unsigned long READING_GAP_MS     = 3000;

// البنات (Pinout)
const int ONE_WIRE_BUS  = 2;
const int RELAY_TDS     = 7;
const int RELAY_ESP     = 8;
const int RELAY_SENSORS = 9;
const int PH_PIN        = A0;
const int TDS_PIN       = A1;
const int TURB_PIN      = A2;
const int BATTERY_PIN   = A3;

const int RELAY_ON  = LOW;
const int RELAY_OFF = HIGH;

// ================= قيم معايرة الحساسات =================
const float PH_NEUTRAL     = 7.0;
const float V_NEUTRAL      = 2.438;
const float PH_ACID        = 2.5;
const float V_ACID         = 2.706;

const float V_CLEAR        = 3.566;
const float V_MAX_TURB     = 0.011;
const float MAX_NTU        = 3000.0;

const float TDS_CAL_FACTOR = 1.0;

const float BAT_DIVIDER    = 3.0;  // مجزئ 20kΩ + 10kΩ
const float BAT_MIN_V      = 9.0;
const float BAT_MAX_V      = 12.6;
// ========================================================

const unsigned long ESP_UART_BAUD = 230400;
const size_t        CHUNK_SIZE    = 256;
uint8_t camBuf[CHUNK_SIZE];

enum SystemState {
  STATE_IDLE,
  STATE_SENSORS_CYCLE,
  STATE_ESP_START,
  STATE_STREAMING,
  STATE_CAPTURE_HD,
  STATE_ESP_STOP
};

struct SampleReading {
  int   year, month, day, hour, minute, second;
  float temp;
  float ph;
  float turb;
  float tds;
};

SystemState currentState = STATE_IDLE;

WiFiClient client;
OneWire oneWire(ONE_WIRE_BUS);
DallasTemperature ds18b20(&oneWire);

unsigned long lastSensorTime = 0;
unsigned long lastPollTime   = 0;
unsigned long packetSeq      = 0;
bool          firstCycleDone = false;

// ================= دوال مساعدة =================
void allRelaysOff() {
  digitalWrite(RELAY_TDS, RELAY_OFF);
  digitalWrite(RELAY_ESP, RELAY_OFF);
  digitalWrite(RELAY_SENSORS, RELAY_OFF);
}

float readAvgVoltage(int pin, int samples, int delayMs) {
  long sum = 0;
  for (int i = 0; i < samples; i++) {
    sum += analogRead(pin);
    delay(delayMs);
  }
  return (sum / (float)samples) * (5.0 / 1023.0);
}

void fillCurrentTime(SampleReading &r) {
  RTCTime now;
  RTC.getTime(now);
  r.year   = now.getYear();
  r.month  = Month2int(now.getMonth());
  r.day    = now.getDayOfMonth();
  r.hour   = now.getHour();
  r.minute = now.getMinutes();
  r.second = now.getSeconds();
}

void ensureWiFi() {
  if (WiFi.status() == WL_CONNECTED && WiFi.localIP() != IPAddress(0, 0, 0, 0)) {
    return;
  }
  Serial.print("Connecting to WiFi");
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  unsigned long start = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - start < 15000) {
    delay(500);
    Serial.print(".");
  }
  while (WiFi.status() == WL_CONNECTED && WiFi.localIP() == IPAddress(0, 0, 0, 0)) {
    delay(200);
  }
  Serial.println("\nWiFi IP: " + WiFi.localIP().toString());
}

String httpGetBody(const char* path) {
  WiFiClient getClient;
  if (!getClient.connect(SERVER_HOST, SERVER_PORT)) return "";

  getClient.print(String("GET ") + path + " HTTP/1.1\r\n");
  getClient.print(String("Host: ") + SERVER_HOST + "\r\n");
  getClient.print("Connection: close\r\n\r\n");

  String body = "";
  bool inBody = false;
  unsigned long start = millis();
  while ((getClient.connected() || getClient.available()) && millis() - start < 2000) {
    if (getClient.available()) {
      String line = getClient.readStringUntil('\n');
      line.trim();
      if (!inBody) {
        if (line.length() == 0) inBody = true;
      } else {
        body += line;
      }
      start = millis();
    }
  }
  getClient.stop();
  body.trim();
  return body;
}

void syncTimeFromServer() {
  String epochStr = httpGetBody("/api/time");
  unsigned long epoch = (unsigned long)epochStr.toInt();
  if (epoch > 1700000000UL) {
    RTCTime serverTime(epoch);
    RTC.setTime(serverTime);
    Serial.println("RTC Time synced from server.");
  } else {
    Serial.println("Warning: Could not sync time from server.");
  }
}

// ================= دورة قياس الحساسات (3 قراءات + المتوسط) =================
void runSensorsCycle() {
  Serial.println("\n=== Starting Sensors Cycle ===");
  allRelaysOff();
  delay(200);

  // 1) قراءة البطارية قبل أي حمل
  float batV   = readAvgVoltage(BATTERY_PIN, 20, 5) * BAT_DIVIDER;
  float batPct = constrain(((batV - BAT_MIN_V) / (BAT_MAX_V - BAT_MIN_V)) * 100.0, 0.0, 100.0);

  SampleReading samples[READINGS_COUNT];

  // 2) تشغيل دائرة الـ 3 حساسات (حرارة، عكارة، pH)
  digitalWrite(RELAY_SENSORS, RELAY_ON);
  delay(3500);
  ds18b20.begin();
  delay(100);

  float tempSum = 0, phSum = 0, turbSum = 0;
  int   tempValid = 0;
  float phSlope = (PH_ACID - PH_NEUTRAL) / (V_ACID - V_NEUTRAL);

  for (int i = 0; i < READINGS_COUNT; i++) {
    fillCurrentTime(samples[i]);

    ds18b20.requestTemperatures();
    float t = ds18b20.getTempCByIndex(0);
    if (t == DEVICE_DISCONNECTED_C || t < -20.0 || t > 85.0) {
      samples[i].temp = 25.0;
    } else {
      samples[i].temp = t;
      tempSum += t;
      tempValid++;
    }

    float turbV = readAvgVoltage(TURB_PIN, 20, 10);
    samples[i].turb = constrain(((V_CLEAR - turbV) / (V_CLEAR - V_MAX_TURB)) * MAX_NTU, 0.0, MAX_NTU);
    turbSum += samples[i].turb;

    float phV = readAvgVoltage(PH_PIN, 40, 15);
    samples[i].ph = constrain(PH_NEUTRAL + phSlope * (phV - V_NEUTRAL), 0.0, 14.0);
    phSum += samples[i].ph;

    if (i < READINGS_COUNT - 1) delay(READING_GAP_MS);
  }
  digitalWrite(RELAY_SENSORS, RELAY_OFF);

  float avgTemp = (tempValid > 0) ? (tempSum / tempValid) : 25.0;
  float avgTurb = turbSum / READINGS_COUNT;
  float avgPh   = phSum   / READINGS_COUNT;

  delay(300);

  // 3) تشغيل حساس الـ TDS منفرداً
  digitalWrite(RELAY_TDS, RELAY_ON);
  delay(800);

  float tdsSum = 0;
  float compCoeff = 1.0 + 0.02 * (avgTemp - 25.0);

  for (int i = 0; i < READINGS_COUNT; i++) {
    float tdsV  = readAvgVoltage(TDS_PIN, 20, 10);
    float compV = tdsV / compCoeff;
    float ppm   = (133.42 * pow(compV, 3) - 255.86 * pow(compV, 2) + 857.39 * compV) * 0.5 * TDS_CAL_FACTOR;
    samples[i].tds = (ppm < 0.0) ? 0.0 : ppm;
    tdsSum += samples[i].tds;

    if (i < READINGS_COUNT - 1) delay(READING_GAP_MS);
  }
  digitalWrite(RELAY_TDS, RELAY_OFF);

  float avgTds = tdsSum / READINGS_COUNT;

  // 4) تجهيز وبعت JSON واحد فيه الـ 3 قراءات (بالوقت والتاريخ) + المتوسط + البطارية
  packetSeq++;
  String json = "{";
  json += "\"device_id\":\"arduino-r4-wifi\",";
  json += "\"mode\":\"" + String(DEMO_MODE ? "demo" : "field") + "\",";
  json += "\"seq\":" + String(packetSeq) + ",";
  json += "\"battery\":{\"voltage\":" + String(batV, 2) + ",\"percent\":" + String((int)batPct) + "},";
  json += "\"readings\":[";
  for (int i = 0; i < READINGS_COUNT; i++) {
    if (i > 0) json += ",";
    json += "{";
    json += "\"year\":"   + String(samples[i].year)   + ",";
    json += "\"month\":"  + String(samples[i].month)  + ",";
    json += "\"day\":"    + String(samples[i].day)    + ",";
    json += "\"hour\":"   + String(samples[i].hour)   + ",";
    json += "\"minute\":" + String(samples[i].minute) + ",";
    json += "\"second\":" + String(samples[i].second) + ",";
    json += "\"TEMP\":"   + String(samples[i].temp, 2) + ",";
    json += "\"pH\":"     + String(samples[i].ph, 2)   + ",";
    json += "\"TURB\":"   + String(samples[i].turb, 1) + ",";
    json += "\"TDS\":"    + String(samples[i].tds, 1);
    json += "}";
  }
  json += "],";
  json += "\"average\":{";
  json += "\"TEMP\":" + String(avgTemp, 2) + ",";
  json += "\"pH\":"   + String(avgPh, 2)   + ",";
  json += "\"TURB\":" + String(avgTurb, 1) + ",";
  json += "\"TDS\":"  + String(avgTds, 1);
  json += "}}";

  WiFiClient postClient;
  if (postClient.connect(SERVER_HOST, SERVER_PORT)) {
    postClient.print("POST /api/readings HTTP/1.1\r\n");
    postClient.print(String("Host: ") + SERVER_HOST + "\r\n");
    postClient.print("Content-Type: application/json\r\n");
    postClient.print("Content-Length: " + String(json.length()) + "\r\n");
    postClient.print("Connection: close\r\n\r\n");
    postClient.print(json);

    unsigned long t0 = millis();
    while (postClient.connected() && millis() - t0 < 1500) {
      while (postClient.available()) postClient.read();
    }
    postClient.stop();
    Serial.println("Sensors packet #" + String(packetSeq) + " sent OK.");
  } else {
    Serial.println("Error: Failed to send sensors packet.");
  }
}

// ================= دوال الكاميرا (Live Stream + Image Analysis) =================
size_t readExactSerial1(uint8_t* dest, size_t len, unsigned long timeoutMs) {
  size_t got = 0;
  unsigned long start = millis();
  while (got < len && (millis() - start) < timeoutMs) {
    if (Serial1.available()) {
      dest[got++] = Serial1.read();
      start = millis();
    }
  }
  return got;
}

bool powerOnEsp() {
  allRelaysOff();
  Serial.println("Powering ON ESP32-CAM...");
  digitalWrite(RELAY_ESP, RELAY_ON);
  delay(2000);
  while (Serial1.available()) Serial1.read();

  for (int attempt = 1; attempt <= 6; attempt++) {
    Serial1.write('P');
    Serial1.flush();
    unsigned long start = millis();
    String reply = "";
    while (millis() - start < 700) {
      if (Serial1.available()) {
        char c = (char)Serial1.read();
        if (c == '\n') {
          reply.trim();
          if (reply.indexOf("OK_FROM_ESP32_CAM") >= 0) {
            Serial.println("ESP32-CAM Ready.");
            return true;
          }
          reply = "";
        } else if (c != '\r') {
          reply += c;
        }
      }
    }
  }
  Serial.println("Error: ESP32-CAM did not respond.");
  digitalWrite(RELAY_ESP, RELAY_OFF);
  return false;
}

String sendCameraFrame(char cmd, const char* endpoint) {
  if (!client.connected()) {
    client.stop();
    if (!client.connect(SERVER_HOST, SERVER_PORT)) return "ERR";
  }

  while (Serial1.available()) Serial1.read();
  Serial1.write(cmd);
  Serial1.flush();

  bool synced = false;
  unsigned long start = millis();
  uint8_t prev = 0;
  while (millis() - start < 5000) {
    if (Serial1.available()) {
      uint8_t b = Serial1.read();
      if (prev == 0xAA && b == 0x55) { synced = true; break; }
      prev = b;
    }
  }
  if (!synced) return "ERR";

  uint32_t imgSize = 0;
  if (readExactSerial1((uint8_t*)&imgSize, 4, 1500) != 4 || imgSize == 0 || imgSize > 400000) {
    return "ERR";
  }

  client.print(String("POST ") + endpoint + " HTTP/1.1\r\n");
  client.print(String("Host: ") + SERVER_HOST + "\r\n");
  client.print("Content-Type: image/jpeg\r\n");
  client.print("Content-Length: " + String(imgSize) + "\r\n");
  client.print("Connection: keep-alive\r\n\r\n");

  uint32_t received = 0;
  while (received < imgSize) {
    size_t toRead = min((uint32_t)CHUNK_SIZE, imgSize - received);
    if (readExactSerial1(camBuf, toRead, 2500) != toRead) {
      client.stop();
      return "ERR";
    }
    client.write(camBuf, toRead);
    received += toRead;
    Serial1.write('K');
    Serial1.flush();
  }

  String fullResp = "";
  int contentLen = -1;
  unsigned long respStart = millis();
  while (millis() - respStart < 800) {
    if (client.available()) {
      String line = client.readStringUntil('\n');
      line.trim();
      fullResp += line + "\n";
      if (line.startsWith("Content-Length:") || line.startsWith("content-length:")) {
        contentLen = line.substring(line.indexOf(':') + 1).toInt();
      }
      if (line.length() == 0) {
        int toConsume = (contentLen > 0) ? contentLen : 2;
        unsigned long bStart = millis();
        while (toConsume > 0 && millis() - bStart < 300) {
          if (client.available()) {
            fullResp += (char)client.read();
            toConsume--;
            bStart = millis();
          }
        }
        break;
      }
      respStart = millis();
    }
  }

  if (fullResp.indexOf("STOP") >= 0)    return "STOP";
  if (fullResp.indexOf("CAPTURE") >= 0) return "CAPTURE";
  return "OK";
}

// ================= Setup & State Machine Loop =================
void setup() {
  Serial.begin(115200);
  Serial1.begin(ESP_UART_BAUD);

  pinMode(RELAY_TDS, OUTPUT);
  pinMode(RELAY_ESP, OUTPUT);
  pinMode(RELAY_SENSORS, OUTPUT);
  allRelaysOff();

  RTC.begin();
  ensureWiFi();
  syncTimeFromServer();

  Serial.println("System Ready | Mode: " + String(DEMO_MODE ? "DEMO (1 min)" : "FIELD (1 hr)"));
}

void loop() {
  ensureWiFi();

  switch (currentState) {
    case STATE_IDLE: {
      // 1) هل حان وقت دورة الحساسات؟
      if (!firstCycleDone || (millis() - lastSensorTime >= SENSOR_INTERVAL_MS)) {
        currentState = STATE_SENSORS_CYCLE;
        break;
      }

      // 2) تشييك أمر السيرفر (هل المستخدم فتح صفحة الـ Visual؟)
      if (millis() - lastPollTime >= CMD_POLL_MS) {
        lastPollTime = millis();
        String cmd = httpGetBody("/api/device/command");
        if (cmd.indexOf("START_STREAM") >= 0) {
          currentState = STATE_ESP_START;
          break;
        }
      }

      delay(100);
      break;
    }

    case STATE_SENSORS_CYCLE: {
      runSensorsCycle();
      lastSensorTime = millis();
      firstCycleDone = true;
      currentState = STATE_IDLE;
      break;
    }

    case STATE_ESP_START: {
      if (powerOnEsp()) {
        currentState = STATE_STREAMING;
      } else {
        currentState = STATE_IDLE;
      }
      break;
    }

    case STATE_STREAMING: {
      String reply = sendCameraFrame('S', "/api/stream/frame");
      if (reply == "CAPTURE") {
        currentState = STATE_CAPTURE_HD;
      } else if (reply == "STOP") {
        currentState = STATE_ESP_STOP;
      } else if (reply == "ERR") {
        delay(300);
        // لو السيرفر طلب الإغلاق أثناء خطأ الفريم
        if (httpGetBody("/api/device/command").indexOf("IDLE") >= 0) {
          currentState = STATE_ESP_STOP;
        }
      }
      break;
    }

    case STATE_CAPTURE_HD: {
      Serial.println(">>> Capturing High-Res photo for Image Analysis...");
      sendCameraFrame('C', "/api/analyze/photo");
      // يرجع يكمل Stream طالما المستخدم لسه فاتح الصفحة
      String cmd = httpGetBody("/api/device/command");
      currentState = (cmd.indexOf("START_STREAM") >= 0) ? STATE_STREAMING : STATE_ESP_STOP;
      break;
    }

    case STATE_ESP_STOP: {
      client.stop();
      digitalWrite(RELAY_ESP, RELAY_OFF);
      Serial.println("ESP32-CAM powered OFF -> Power-Save Idle.");
      currentState = STATE_IDLE;
      break;
    }
  }
}
