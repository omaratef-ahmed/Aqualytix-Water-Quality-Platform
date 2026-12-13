(function (global) {
  'use strict';

  const WQ = (global.WQ = global.WQ || {});

  /**
   * Five monitored water quality parameters.
   * Colors strictly adhere to the #006199 / #8ACFF8 / #F4EB6C / #FFD444 palette family.
   */
  WQ.PARAMETERS = [
    {
      key: 'ph',
      label: 'pH',
      shortLabel: 'pH',
      unit: 'pH',
      isAiPredicted: false,
      sourceLabel: 'Physical Sensor',
      color: '#006199',
      dashed: false,
      decimals: 2,
      defaultDomain: [5.5, 9.0],
    },
    {
      key: 'turbidity',
      label: 'Turbidity',
      shortLabel: 'Turbidity',
      unit: 'NTU',
      isAiPredicted: false,
      sourceLabel: 'Physical Sensor',
      color: '#3498DB',
      dashed: false,
      decimals: 1,
      defaultDomain: [0, 10],
    },
    {
      key: 'tds',
      label: 'TDS',
      shortLabel: 'TDS',
      unit: 'ppm',
      isAiPredicted: false,
      sourceLabel: 'Physical Sensor',
      color: '#1F7A8C',
      dashed: false,
      decimals: 0,
      defaultDomain: [0, 600],
    },
    {
      key: 'temperature',
      label: 'Temperature',
      shortLabel: 'Temp',
      unit: '°C',
      isAiPredicted: false,
      sourceLabel: 'Physical Sensor',
      color: '#D4A017',
      dashed: false,
      decimals: 1,
      defaultDomain: [15, 35],
    },
    {
      key: 'do',
      label: 'Dissolved Oxygen',
      shortLabel: 'DO',
      unit: 'mg/L',
      isAiPredicted: true,
      sourceLabel: 'AI Predicted',
      color: '#006199',
      dashed: true,
      decimals: 2,
      defaultDomain: [0, 12],
    },
  ];

  WQ.PARAMETER_MAP = WQ.PARAMETERS.reduce(function (acc, item) {
    acc[item.key] = item;
    return acc;
  }, {});

  /**
   * Configurable water quality thresholds.
   * Replaceable by GET /api/thresholds when backend threshold endpoint is added.
   */
  WQ.DEFAULT_THRESHOLDS = {
    ph: { normalMin: 6.5, normalMax: 8.5, warningMin: 6.0, warningMax: 9.0 },
    turbidity: { normalMin: 0, normalMax: 4.0, warningMin: 0, warningMax: 6.5 },
    tds: { normalMin: 50, normalMax: 450, warningMin: 0, warningMax: 600 },
    temperature: { normalMin: 15, normalMax: 28, warningMin: 10, warningMax: 32 },
    do: { normalMin: 6.0, normalMax: 12.0, warningMin: 4.5, warningMax: 14.0 },
  };
})(window);
