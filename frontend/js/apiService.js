(function (global) {
  'use strict';

  const WQ = (global.WQ = global.WQ || {});

  /**
   * Unified Backend API base URL (Software/APIs/app.py on port 8000).
   * Override via `window.WQ_API_BASE_URL` before scripts load if needed.
   */
  const API_BASE_URL = (global.WQ_API_BASE_URL || 'http://127.0.0.1:8000').replace(/\/$/, '');
  WQ.API_BASE_URL = API_BASE_URL;

  function toIsoTimestamp(ts) {
    if (!ts) return null;
    const str = String(ts).trim();
    if (str.indexOf(' ') !== -1 && str.indexOf('T') === -1) {
      return str.replace(' ', 'T');
    }
    return str;
  }

  async function requestJson(path, options, timeoutMs) {
    const controller = new AbortController();
    const timer = global.setTimeout(function () {
      controller.abort();
    }, timeoutMs || 6000);

    const opts = Object.assign(
      {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      },
      options || {},
    );

    try {
      const response = await fetch(API_BASE_URL + path, opts);
      if (!response.ok) {
        let detail = 'HTTP ' + response.status + ' from ' + path;
        try {
          const errBody = await response.json();
          if (errBody && errBody.detail) detail = errBody.detail;
        } catch (e) {}
        throw new Error(detail);
      }
      return await response.json();
    } catch (err) {
      if (err && err.name === 'AbortError') {
        throw new Error('Backend request timed out');
      }
      throw err instanceof Error ? err : new Error('Unable to reach backend server');
    } finally {
      global.clearTimeout(timer);
    }
  }

  function mapCycleToReading(cycle) {
    const avg = cycle.average || {};
    const batt = cycle.battery || {};
    return {
      id: 'cycle-' + cycle.id,
      cycleId: cycle.id,
      seq: cycle.seq,
      mode: cycle.mode || 'demo',
      timestamp: toIsoTimestamp(cycle.recorded_at || cycle.received_at),
      receivedAt: toIsoTimestamp(cycle.received_at),
      deviceId: cycle.device_id || 'arduino-r4-wifi',
      battery: {
        voltage: typeof batt.voltage === 'number' ? batt.voltage : null,
        percent: typeof batt.percent === 'number' ? batt.percent : null,
      },
      values: {
        ph: typeof avg.pH === 'number' ? avg.pH : null,
        turbidity: typeof avg.TURB === 'number' ? avg.TURB : null,
        tds: typeof avg.TDS === 'number' ? avg.TDS : null,
        temperature: typeof avg.TEMP === 'number' ? avg.TEMP : null,
        do: typeof avg.DO === 'number' ? avg.DO : null,
      },
      rawReadings: Array.isArray(cycle.readings) ? cycle.readings : [],
    };
  }

  function deriveLiveSystemHealth(latestReading, health) {
    const backendReachable = Boolean(health && health.status === 'ok');
    if (!backendReachable) {
      return WQ.buildOfflineSnapshot().systemHealth;
    }

    const models = health.models || {};
    const hasLatest = Boolean(latestReading);
    const ageMs = hasLatest
      ? Date.now() - new Date(latestReading.receivedAt || latestReading.timestamp).getTime()
      : Infinity;
    const arduinoOnline = hasLatest && ageMs <= 2 * 3600000;

    let stationDetail = 'Waiting for first reading';
    if (hasLatest) {
      stationDetail =
        latestReading.battery && latestReading.battery.percent !== null
          ? 'Battery ' +
            latestReading.battery.voltage.toFixed(2) +
            'V (' +
            latestReading.battery.percent +
            '%)'
          : 'Connected';
    }

    return [
      {
        id: 'arduino',
        name: 'Monitoring Station',
        status: hasLatest ? (arduinoOnline ? 'online' : 'offline') : 'unknown',
        detail: stationDetail,
      },
      {
        id: 'ph-sensor',
        name: 'pH Sensor',
        status: latestReading && latestReading.values.ph !== null ? 'active' : 'unknown',
      },
      {
        id: 'turbidity-sensor',
        name: 'Turbidity Sensor',
        status: latestReading && latestReading.values.turbidity !== null ? 'active' : 'unknown',
      },
      {
        id: 'tds-sensor',
        name: 'TDS Sensor',
        status: latestReading && latestReading.values.tds !== null ? 'active' : 'unknown',
      },
      {
        id: 'temp-sensor',
        name: 'Temperature Sensor',
        status: latestReading && latestReading.values.temperature !== null ? 'active' : 'unknown',
      },
      {
        id: 'ai-service',
        name: 'AI Analysis Engine',
        status:
          models.do_ready && models.yolo_ready && models.forecast_ready
            ? 'active'
            : models.do_ready || models.yolo_ready || models.forecast_ready
              ? 'inactive'
              : 'offline',
        detail:
          models.do_ready && models.yolo_ready && models.forecast_ready
            ? 'All AI services active'
            : 'Some AI services offline',
      },
      {
        id: 'database',
        name: 'Data Storage',
        status: 'online',
        detail:
          (health.cycles_count || 0) +
          ' readings • ' +
          (health.analyses_count || 0) +
          ' captures',
      },
    ];
  }

  WQ.fetchHealth = function () {
    return requestJson('/api/health', { method: 'GET' }, 4000);
  };

  WQ.fetchStatus = function () {
    return requestJson('/api/status', { method: 'GET' }, 4500);
  };

  WQ.fetchLiveSnapshot = async function () {
    const results = await Promise.all([
      requestJson('/api/health', { method: 'GET' }, 4000),
      requestJson('/api/history/cycles?limit=100', { method: 'GET' }, 5000),
    ]);
    const health = results[0];
    const cyclesPayload = results[1];

    const backendReachable = Boolean(health && health.status === 'ok');
    const rawCycles = Array.isArray(cyclesPayload.cycles) ? cyclesPayload.cycles : [];
    const readings = rawCycles.slice().reverse().map(mapCycleToReading);
    const latest = readings.length > 0 ? readings[readings.length - 1] : null;
    const thresholds = WQ.DEFAULT_THRESHOLDS;

    return {
      mode: 'live',
      backendReachable: backendReachable,
      health: health,
      cyclesCount: health.cycles_count || readings.length,
      analysesCount: health.analyses_count || 0,
      lastUpdated: latest ? latest.timestamp : null,
      latestBattery: latest ? latest.battery : null,
      deviceMode: latest ? latest.mode : null,
      latestSeq: latest ? latest.seq : null,
      readings: readings,
      thresholds: thresholds,
      alerts: WQ.deriveThresholdAlerts(readings, thresholds, 6),
      systemHealth: deriveLiveSystemHealth(latest, health),
      calibrations: [
        {
          id: 'cal-ph',
          sensorName: 'pH Sensor',
          status: 'calibrated',
          lastCalibratedAt: '2026-12-13',
        },
        {
          id: 'cal-turbidity',
          sensorName: 'Turbidity Sensor',
          status: 'calibrated',
          lastCalibratedAt: '2026-12-13',
        },
        {
          id: 'cal-tds',
          sensorName: 'TDS Sensor',
          status: 'calibrated',
          lastCalibratedAt: '2026-12-13',
        },
        {
          id: 'cal-temperature',
          sensorName: 'Temperature Sensor',
          status: 'calibrated',
          lastCalibratedAt: '2026-12-13',
        },
      ],
    };
  };

  WQ.fetchHistoricalRecords = async function (limit) {
    const payload = await requestJson(
      '/api/history/cycles?limit=' + (limit || 500),
      { method: 'GET' },
      6000,
    );
    const rawCycles = Array.isArray(payload.cycles) ? payload.cycles : [];
    // Convert newest-first cycles into chronological flat records for Historical page
    return rawCycles
      .slice()
      .reverse()
      .map(function (c) {
        const avg = c.average || {};
        return {
          id: 'cycle-' + c.id,
          cycleId: c.id,
          seq: c.seq,
          mode: c.mode,
          timestamp: toIsoTimestamp(c.recorded_at || c.received_at),
          receivedAt: toIsoTimestamp(c.received_at),
          ph: typeof avg.pH === 'number' ? avg.pH : 0,
          turbidity: typeof avg.TURB === 'number' ? avg.TURB : 0,
          tds: typeof avg.TDS === 'number' ? avg.TDS : 0,
          temperature: typeof avg.TEMP === 'number' ? avg.TEMP : 0,
          do: typeof avg.DO === 'number' ? avg.DO : 0,
          batteryVoltage: c.battery ? c.battery.voltage : null,
          batteryPercent: c.battery ? c.battery.percent : null,
        };
      });
  };

  WQ.fetchForecast = function (includeHistory) {
    const flag = includeHistory === false ? 'false' : 'true';
    return requestJson('/api/forecast?include_history=' + flag, { method: 'GET' }, 8000);
  };

  WQ.fetchInsights = function (refresh) {
    const query = refresh ? '?refresh=true' : '';
    return requestJson('/api/insights' + query, { method: 'GET' }, 35000);
  };

  WQ.openVisualStream = function () {
    return requestJson('/api/visual/open', { method: 'POST' }, 4000);
  };

  WQ.closeVisualStream = function () {
    return requestJson('/api/visual/close', { method: 'POST' }, 4000);
  };

  WQ.closeVisualStreamBeacon = function () {
    if (global.navigator && typeof global.navigator.sendBeacon === 'function') {
      global.navigator.sendBeacon(API_BASE_URL + '/api/visual/close');
    }
  };

  WQ.requestPhotoCapture = function () {
    return requestJson('/api/request-capture', { method: 'POST' }, 4000);
  };

  WQ.fetchAnalyses = function (limit) {
    return requestJson('/api/analyses?limit=' + (limit || 20), { method: 'GET' }, 5000);
  };

  WQ.getStreamUrl = function () {
    return API_BASE_URL + '/stream?t=' + Date.now();
  };

  WQ.getAnalysisImageUrl = function (analysisId, annotated) {
    return (
      API_BASE_URL +
      '/api/analyses/' +
      analysisId +
      (annotated ? '/annotated' : '/original')
    );
  };

  WQ.getCsvExportUrl = function () {
    return API_BASE_URL + '/api/history/export.csv';
  };
})(window);
