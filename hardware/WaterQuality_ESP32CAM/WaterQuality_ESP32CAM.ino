#include "esp_camera.h"
#include "soc/soc.h"
#include "soc/rtc_cntl_reg.h"

// AI-Thinker ESP32-CAM Pinout
#define PWDN_GPIO_NUM     32
#define RESET_GPIO_NUM    -1
#define XCLK_GPIO_NUM      0
#define SIOD_GPIO_NUM     26
#define SIOC_GPIO_NUM     27
#define Y9_GPIO_NUM       35
#define Y8_GPIO_NUM       34
#define Y7_GPIO_NUM       39
#define Y6_GPIO_NUM       36
#define Y5_GPIO_NUM       21
#define Y4_GPIO_NUM       19
#define Y3_GPIO_NUM       18
#define Y2_GPIO_NUM        5
#define VSYNC_GPIO_NUM    25
#define HREF_GPIO_NUM     23
#define PCLK_GPIO_NUM     22
#define FLASH_GPIO_NUM     4

// سرعة الاتصال مع الأردوينو (لازم تطابق كود الأردوينو)
const unsigned long UART_BAUD = 230400;
const size_t CHUNK_SIZE       = 256;

esp_err_t initCamera(bool highRes) {
  camera_config_t config = {};
  config.ledc_channel = LEDC_CHANNEL_0;
  config.ledc_timer   = LEDC_TIMER_0;
  config.pin_d0       = Y2_GPIO_NUM;
  config.pin_d1       = Y3_GPIO_NUM;
  config.pin_d2       = Y4_GPIO_NUM;
  config.pin_d3       = Y5_GPIO_NUM;
  config.pin_d4       = Y6_GPIO_NUM;
  config.pin_d5       = Y7_GPIO_NUM;
  config.pin_d6       = Y8_GPIO_NUM;
  config.pin_d7       = Y9_GPIO_NUM;
  config.pin_xclk     = XCLK_GPIO_NUM;
  config.pin_pclk     = PCLK_GPIO_NUM;
  config.pin_vsync    = VSYNC_GPIO_NUM;
  config.pin_href     = HREF_GPIO_NUM;
  config.pin_sccb_sda = SIOD_GPIO_NUM;
  config.pin_sccb_scl = SIOC_GPIO_NUM;
  config.pin_pwdn     = PWDN_GPIO_NUM;
  config.pin_reset    = RESET_GPIO_NUM;

  config.xclk_freq_hz = 10000000;
  config.pixel_format = PIXFORMAT_JPEG;
  config.grab_mode    = CAMERA_GRAB_WHEN_EMPTY;
  config.fb_count     = 1;

  if (highRes && psramFound()) {
    // جودة صورة التحليل ('C')
    config.frame_size   = FRAMESIZE_SVGA; // 800x600
    config.jpeg_quality = 12;
    config.fb_location  = CAMERA_FB_IN_PSRAM;
  } else if (psramFound()) {
    // جودة البث المباشر ('S')
    config.frame_size   = FRAMESIZE_VGA;  // 640x480
    config.jpeg_quality = 22;
    config.fb_location  = CAMERA_FB_IN_PSRAM;
  } else {
    config.frame_size   = FRAMESIZE_QVGA; // 320x240
    config.jpeg_quality = 20;
    config.fb_location  = CAMERA_FB_IN_DRAM;
  }

  esp_err_t err = esp_camera_init(&config);
  if (err != ESP_OK) {
    esp_camera_deinit();
    config.frame_size   = FRAMESIZE_QVGA;
    config.jpeg_quality = 20;
    config.fb_location  = CAMERA_FB_IN_DRAM;
    err = esp_camera_init(&config);
  }
  return err;
}

void captureAndSend(bool highRes) {
  if (initCamera(highRes) != ESP_OK) {
    return;
  }

  if (highRes) {
    digitalWrite(FLASH_GPIO_NUM, HIGH);
    delay(150);
    camera_fb_t *warm = esp_camera_fb_get();
    if (warm) esp_camera_fb_return(warm);
    delay(80);
  }

  camera_fb_t *fb = esp_camera_fb_get();

  if (highRes) {
    digitalWrite(FLASH_GPIO_NUM, LOW);
  }

  if (!fb) {
    esp_camera_deinit();
    return;
  }

  uint32_t imgSize = (uint32_t)fb->len;
  uint8_t *imgCopy = (uint8_t *)(psramFound() ? ps_malloc(imgSize) : malloc(imgSize));
  if (imgCopy) {
    memcpy(imgCopy, fb->buf, imgSize);
  }

  esp_camera_fb_return(fb);
  esp_camera_deinit();

  if (!imgCopy) return;
  delay(5);

  Serial.write(0xAA);
  Serial.write(0x55);
  Serial.write((uint8_t *)&imgSize, 4);
  Serial.flush();

  uint32_t sent = 0;
  while (sent < imgSize) {
    size_t toSend = min((size_t)CHUNK_SIZE, (size_t)(imgSize - sent));
    Serial.write(imgCopy + sent, toSend);
    Serial.flush();
    sent += toSend;

    unsigned long t0 = millis();
    bool ack = false;
    while (millis() - t0 < 5000) {
      if (Serial.available() && Serial.read() == 'K') {
        ack = true;
        break;
      }
    }
    if (!ack) break;
  }

  free(imgCopy);
}

void setup() {
  WRITE_PERI_REG(RTC_CNTL_BROWN_OUT_REG, 0);

  // الكشاف مطفي دائماً لمنع الانعكاس على الزجاج تحت الماء
  pinMode(FLASH_GPIO_NUM, OUTPUT);
  digitalWrite(FLASH_GPIO_NUM, LOW);

  Serial.begin(UART_BAUD);
}

void loop() {
  if (Serial.available()) {
    char cmd = Serial.read();
    if (cmd == 'P') {
      Serial.println("OK_FROM_ESP32_CAM");
    } else if (cmd == 'S') {
      captureAndSend(false);
    } else if (cmd == 'C') {
      captureAndSend(true);
    }
  }
}
