(function (global) {
  'use strict';

  const WQ = (global.WQ = global.WQ || {});

  /**
   * Deterministic mock historical records (30 days, 2 readings/day + 24h hourly tail)
   * so Last 24 Hours, Last 7 Days, Last 30 Days, and Custom Range all have
   * consistent, repeatable data without random values on render.
   */
  function buildHistoricalRecords() {
    const base = new Date('2026-12-13T20:00:00');
    const records = [];

    // 30 days of 12-hour interval readings (60 points), plus 24h hourly readings
    for (let i = 59; i >= 1; i -= 1) {
      const ts = new Date(base.getTime() - i * 12 * 3600000);
      const wave = Math.sin(i * 0.45);
      const wave2 = Math.cos(i * 0.3);
      records.push({
        id: 'hist-d-' + i,
        timestamp: ts.toISOString(),
        ph: Number((7.25 + wave * 0.18).toFixed(2)),
        turbidity: Number((2.6 + Math.abs(wave2) * 1.4).toFixed(1)),
        tds: Math.round(295 + wave * 28 + wave2 * 12),
        temperature: Number((22.5 + wave2 * 1.9).toFixed(1)),
        do: Number((8.1 - wave2 * 0.45).toFixed(2)),
      });
    }

    // Add 24 hourly readings for the most recent 24 hours
    for (let h = 23; h >= 0; h -= 1) {
      const ts = new Date(base.getTime() - h * 3600000);
      const wave = Math.sin(h * 0.5);
      const wave2 = Math.cos(h * 0.35);
      records.push({
        id: 'hist-h-' + h,
        timestamp: ts.toISOString(),
        ph: Number((7.28 + wave * 0.12).toFixed(2)),
        turbidity: Number((2.8 + (23 - h) * 0.05 + wave2 * 0.3).toFixed(1)),
        tds: Math.round(305 + wave * 18),
        temperature: Number((22.4 + wave2 * 1.2).toFixed(1)),
        do: Number((8.05 - wave2 * 0.25).toFixed(2)),
      });
    }

    return records;
  }

  const ALL_RECORDS = buildHistoricalRecords();

  WQ.HISTORICAL_DEMO = {
    allRecords: ALL_RECORDS,
    filterByRange: function (rangeKey, customStart, customEnd) {
      const latestTs = new Date(ALL_RECORDS[ALL_RECORDS.length - 1].timestamp).getTime();
      if (rangeKey === '24H') {
        const cutoff = latestTs - 24 * 3600000;
        return ALL_RECORDS.filter(function (r) {
          return new Date(r.timestamp).getTime() >= cutoff;
        });
      }
      if (rangeKey === '7D') {
        const cutoff = latestTs - 7 * 86400000;
        return ALL_RECORDS.filter(function (r) {
          return new Date(r.timestamp).getTime() >= cutoff;
        });
      }
      if (rangeKey === '30D') {
        return ALL_RECORDS.slice();
      }
      if (rangeKey === 'CUSTOM' && customStart && customEnd) {
        const startMs = new Date(customStart + 'T00:00:00').getTime();
        const endMs = new Date(customEnd + 'T23:59:59').getTime();
        return ALL_RECORDS.filter(function (r) {
          const t = new Date(r.timestamp).getTime();
          return t >= startMs && t <= endMs;
        });
      }
      return ALL_RECORDS.slice();
    },
    availabilityByRange: {
      '24H': '100%',
      '7D': '98.4%',
      '30D': '96.2%',
      CUSTOM: '97.5%',
    },
  };

  /**
   * Deterministic AI forecasting scenarios for all 5 parameters across 4 horizons.
   */
  const BASE_TIME = new Date('2026-12-13T20:00:00').getTime();

  function makeForecastSeries(startVal, deltaPerStep, steps, stepHours, decimals) {
    const pts = [];
    for (let s = 1; s <= steps; s += 1) {
      const ts = new Date(BASE_TIME + s * stepHours * 3600000).toISOString();
      const val = Number((startVal + deltaPerStep * s + Math.sin(s * 0.6) * (deltaPerStep * 0.35)).toFixed(decimals));
      pts.push({ timestamp: ts, value: val });
    }
    return pts;
  }

  WQ.FORECAST_DEMO = {
    horizons: {
      '6H': {
        label: '6 Hours',
        steps: 6,
        stepHours: 1,
        params: {
          ph: { current: 7.28, expected: 7.31, trend: 'Stable' },
          turbidity: { current: 3.9, expected: 4.1, trend: 'Increasing' },
          tds: { current: 305, expected: 308, trend: 'Stable' },
          temperature: { current: 22.4, expected: 21.9, trend: 'Decreasing' },
          do: { current: 8.05, expected: 8.18, trend: 'Increasing' },
        },
      },
      '12H': {
        label: '12 Hours',
        steps: 6,
        stepHours: 2,
        params: {
          ph: { current: 7.28, expected: 7.34, trend: 'Stable' },
          turbidity: { current: 3.9, expected: 4.3, trend: 'Increasing' },
          tds: { current: 305, expected: 314, trend: 'Increasing' },
          temperature: { current: 22.4, expected: 21.4, trend: 'Decreasing' },
          do: { current: 8.05, expected: 8.26, trend: 'Increasing' },
        },
      },
      '24H': {
        label: '24 Hours',
        steps: 8,
        stepHours: 3,
        params: {
          ph: { current: 7.28, expected: 7.38, trend: 'Increasing' },
          turbidity: { current: 3.9, expected: 4.5, trend: 'Increasing' },
          tds: { current: 305, expected: 318, trend: 'Increasing' },
          temperature: { current: 22.4, expected: 22.1, trend: 'Stable' },
          do: { current: 8.05, expected: 7.92, trend: 'Decreasing' },
        },
      },
      '48H': {
        label: '48 Hours',
        steps: 8,
        stepHours: 6,
        params: {
          ph: { current: 7.28, expected: 7.42, trend: 'Increasing' },
          turbidity: { current: 3.9, expected: 3.6, trend: 'Decreasing' },
          tds: { current: 305, expected: 310, trend: 'Stable' },
          temperature: { current: 22.4, expected: 23.0, trend: 'Increasing' },
          do: { current: 8.05, expected: 7.84, trend: 'Decreasing' },
        },
      },
    },
    getSeries: function (horizonKey, paramKey) {
      const h = WQ.FORECAST_DEMO.horizons[horizonKey] || WQ.FORECAST_DEMO.horizons['24H'];
      const p = h.params[paramKey];
      const meta = WQ.PARAMETER_MAP[paramKey];
      const delta = (p.expected - p.current) / h.steps;
      return makeForecastSeries(p.current, delta, h.steps, h.stepHours, meta.decimals);
    },
  };
})(window);
