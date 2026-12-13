(function (global) {
  'use strict';

  const WQ = (global.WQ = global.WQ || {});

  /**
   * Isolated 24-hour hourly sample dataset for visual preview when the backend
   * is not connected. Never presented as real hardware data.
   */
  WQ.buildDemoSnapshot = function () {
    const now = new Date();
    now.setMinutes(0, 0, 0);

    const hourlyProfiles = [
      { ph: 7.22, turbidity: 2.1, tds: 286, temperature: 22.4, do: 8.18 },
      { ph: 7.20, turbidity: 2.2, tds: 288, temperature: 22.1, do: 8.24 },
      { ph: 7.18, turbidity: 2.0, tds: 285, temperature: 21.8, do: 8.31 },
      { ph: 7.19, turbidity: 2.1, tds: 284, temperature: 21.5, do: 8.36 },
      { ph: 7.21, turbidity: 2.3, tds: 289, temperature: 21.3, do: 8.39 },
      { ph: 7.24, turbidity: 2.4, tds: 292, temperature: 21.2, do: 8.38 },
      { ph: 7.26, turbidity: 2.5, tds: 295, temperature: 21.4, do: 8.34 },
      { ph: 7.28, turbidity: 2.6, tds: 298, temperature: 21.9, do: 8.27 },
      { ph: 7.31, turbidity: 2.8, tds: 301, temperature: 22.5, do: 8.15 },
      { ph: 7.33, turbidity: 2.9, tds: 305, temperature: 23.2, do: 8.04 },
      { ph: 7.35, turbidity: 3.1, tds: 308, temperature: 23.8, do: 7.92 },
      { ph: 7.36, turbidity: 3.0, tds: 310, temperature: 24.4, do: 7.82 },
      { ph: 7.34, turbidity: 3.2, tds: 312, temperature: 24.9, do: 7.73 },
      { ph: 7.32, turbidity: 3.4, tds: 315, temperature: 25.1, do: 7.68 },
      { ph: 7.30, turbidity: 3.5, tds: 318, temperature: 25.0, do: 7.70 },
      { ph: 7.29, turbidity: 3.6, tds: 316, temperature: 24.7, do: 7.76 },
      { ph: 7.27, turbidity: 3.8, tds: 314, temperature: 24.3, do: 7.83 },
      { ph: 7.25, turbidity: 3.9, tds: 312, temperature: 23.9, do: 7.90 },
      { ph: 7.26, turbidity: 4.1, tds: 315, temperature: 23.5, do: 7.94 },
      { ph: 7.24, turbidity: 4.3, tds: 319, temperature: 23.1, do: 7.98 },
      { ph: 7.23, turbidity: 4.4, tds: 322, temperature: 22.8, do: 8.02 },
      { ph: 7.25, turbidity: 4.2, tds: 320, temperature: 22.6, do: 8.06 },
      { ph: 7.27, turbidity: 3.8, tds: 316, temperature: 22.4, do: 8.11 },
      { ph: 7.28, turbidity: 4.2, tds: 318, temperature: 22.3, do: 8.12 },
    ];

    const readings = hourlyProfiles.map(function (sample, idx) {
      const hoursAgo = hourlyProfiles.length - 1 - idx;
      const ts = new Date(now.getTime() - hoursAgo * 3600000).toISOString();
      return {
        id: 'demo-hr-' + (idx + 1),
        timestamp: ts,
        deviceId: 'arduino-r4-wifi (demo)',
        values: {
          ph: sample.ph,
          turbidity: sample.turbidity,
          tds: sample.tds,
          temperature: sample.temperature,
          do: sample.do,
        },
      };
    });

    const lastUpdated = readings[readings.length - 1].timestamp;

    return {
      mode: 'demo',
      backendReachable: false,
      lastUpdated: lastUpdated,
      readings: readings,
      thresholds: WQ.DEFAULT_THRESHOLDS,
      alerts: WQ.deriveThresholdAlerts(readings, WQ.DEFAULT_THRESHOLDS, 5),
      systemHealth: [
        { id: 'arduino', name: 'Arduino R4 WiFi', status: 'online' },
        { id: 'ph-sensor', name: 'pH Sensor', status: 'active' },
        { id: 'turbidity-sensor', name: 'Turbidity Sensor', status: 'active' },
        { id: 'tds-sensor', name: 'TDS Sensor', status: 'active' },
        { id: 'temp-sensor', name: 'Temperature Sensor', status: 'active' },
        { id: 'ai-service', name: 'AI Prediction Service', status: 'active' },
        { id: 'database', name: 'Database Connection', status: 'online' },
      ],
      calibrations: [
        {
          id: 'cal-ph',
          sensorName: 'pH Sensor',
          status: 'calibrated',
          lastCalibratedAt: new Date(now.getTime() - 12 * 86400000).toISOString(),
        },
        {
          id: 'cal-turbidity',
          sensorName: 'Turbidity Sensor',
          status: 'due',
          lastCalibratedAt: new Date(now.getTime() - 48 * 86400000).toISOString(),
        },
        {
          id: 'cal-tds',
          sensorName: 'TDS Sensor',
          status: 'calibrated',
          lastCalibratedAt: new Date(now.getTime() - 19 * 86400000).toISOString(),
        },
        {
          id: 'cal-temperature',
          sensorName: 'Temperature Sensor',
          status: 'unknown',
          lastCalibratedAt: null,
        },
      ],
    };
  };

  WQ.buildOfflineSnapshot = function () {
    return {
      mode: 'offline',
      backendReachable: false,
      lastUpdated: null,
      readings: [],
      thresholds: WQ.DEFAULT_THRESHOLDS,
      alerts: [],
      systemHealth: [
        { id: 'arduino', name: 'Arduino R4 WiFi', status: 'offline' },
        { id: 'ph-sensor', name: 'pH Sensor', status: 'unknown' },
        { id: 'turbidity-sensor', name: 'Turbidity Sensor', status: 'unknown' },
        { id: 'tds-sensor', name: 'TDS Sensor', status: 'unknown' },
        { id: 'temp-sensor', name: 'Temperature Sensor', status: 'unknown' },
        { id: 'ai-service', name: 'AI Prediction Service', status: 'unknown' },
        { id: 'database', name: 'Database Connection', status: 'offline' },
      ],
      calibrations: [
        { id: 'cal-ph', sensorName: 'pH Sensor', status: 'unknown', lastCalibratedAt: null },
        { id: 'cal-turbidity', sensorName: 'Turbidity Sensor', status: 'unknown', lastCalibratedAt: null },
        { id: 'cal-tds', sensorName: 'TDS Sensor', status: 'unknown', lastCalibratedAt: null },
        { id: 'cal-temperature', sensorName: 'Temperature Sensor', status: 'unknown', lastCalibratedAt: null },
      ],
    };
  };
})(window);
