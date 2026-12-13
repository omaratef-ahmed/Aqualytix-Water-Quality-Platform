(function (global) {
  'use strict';

  const WQ = (global.WQ = global.WQ || {});

  function isValidRange(range) {
    if (!range) return false;
    return (
      typeof range.normalMin === 'number' ||
      typeof range.normalMax === 'number' ||
      typeof range.warningMin === 'number' ||
      typeof range.warningMax === 'number'
    );
  }

  WQ.evaluateParameterStatus = function (key, value, thresholds) {
    if (value === null || value === undefined || Number.isNaN(value)) {
      return 'unavailable';
    }
    const range = thresholds ? thresholds[key] : null;
    if (!isValidRange(range)) {
      return 'unavailable';
    }
    if (
      (typeof range.warningMin === 'number' && value < range.warningMin) ||
      (typeof range.warningMax === 'number' && value > range.warningMax)
    ) {
      return 'critical';
    }
    if (
      (typeof range.normalMin === 'number' && value < range.normalMin) ||
      (typeof range.normalMax === 'number' && value > range.normalMax)
    ) {
      return 'warning';
    }
    return 'normal';
  };

  WQ.evaluateOverallStatus = function (latestReading, thresholds) {
    const counts = { normal: 0, warning: 0, critical: 0, unavailable: 0 };
    if (!latestReading || !thresholds) {
      counts.unavailable = WQ.PARAMETERS.length;
      return { status: 'unavailable', counts: counts, evaluatedParameters: 0 };
    }

    WQ.PARAMETERS.forEach(function (param) {
      const val = latestReading.values[param.key];
      const st = WQ.evaluateParameterStatus(param.key, val, thresholds);
      counts[st] += 1;
    });

    const evaluated = counts.normal + counts.warning + counts.critical;
    if (evaluated === 0) {
      return { status: 'unavailable', counts: counts, evaluatedParameters: 0 };
    }
    if (counts.critical > 0) {
      return { status: 'critical', counts: counts, evaluatedParameters: evaluated };
    }
    if (counts.warning > 0) {
      return { status: 'warning', counts: counts, evaluatedParameters: evaluated };
    }
    return { status: 'normal', counts: counts, evaluatedParameters: evaluated };
  };

  WQ.calculateTrend = function (readings, key) {
    const valid = readings
      .map(function (r) {
        return r.values[key];
      })
      .filter(function (v) {
        return typeof v === 'number' && !Number.isNaN(v);
      });

    if (valid.length < 2) {
      return { direction: 'none', delta: null };
    }

    const latest = valid[valid.length - 1];
    const prev = valid[valid.length - 2];
    const delta = latest - prev;
    const eps = key === 'tds' ? 1 : 0.05;

    if (Math.abs(delta) < eps) {
      return { direction: 'flat', delta: 0 };
    }
    return { direction: delta > 0 ? 'up' : 'down', delta: delta };
  };

  WQ.normalizeValue = function (key, value, thresholds) {
    if (value === null || value === undefined || Number.isNaN(value)) return null;
    const meta = WQ.PARAMETER_MAP[key];
    const range = thresholds ? thresholds[key] : null;
    const min =
      range && typeof range.warningMin === 'number'
        ? range.warningMin
        : range && typeof range.normalMin === 'number'
          ? range.normalMin
          : meta.defaultDomain[0];
    const max =
      range && typeof range.warningMax === 'number'
        ? range.warningMax
        : range && typeof range.normalMax === 'number'
          ? range.normalMax
          : meta.defaultDomain[1];

    if (max <= min) return 50;
    const pct = ((value - min) / (max - min)) * 100;
    return Math.max(0, Math.min(100, Number(pct.toFixed(1))));
  };

  WQ.deriveThresholdAlerts = function (readings, thresholds, maxAlerts) {
    const limit = maxAlerts || 6;
    if (!thresholds || !readings || readings.length === 0) return [];

    const alerts = [];
    const reversed = readings.slice().reverse();

    for (let i = 0; i < reversed.length; i += 1) {
      const reading = reversed[i];
      for (let j = 0; j < WQ.PARAMETERS.length; j += 1) {
        const param = WQ.PARAMETERS[j];
        const value = reading.values[param.key];
        if (typeof value !== 'number') continue;

        const status = WQ.evaluateParameterStatus(param.key, value, thresholds);
        if (status !== 'warning' && status !== 'critical') continue;

        const range = thresholds[param.key];
        let desc =
          param.label +
          ' (' +
          value.toFixed(param.decimals) +
          ' ' +
          param.unit +
          ') outside normal limits';

        if (status === 'critical') {
          if (typeof range.warningMax === 'number' && value > range.warningMax) {
            desc = 'Above critical threshold (' + range.warningMax + ' ' + param.unit + ')';
          } else if (typeof range.warningMin === 'number' && value < range.warningMin) {
            desc = 'Below critical threshold (' + range.warningMin + ' ' + param.unit + ')';
          }
        } else {
          if (typeof range.normalMax === 'number' && value > range.normalMax) {
            desc = 'Elevated above normal range (' + range.normalMax + ' ' + param.unit + ')';
          } else if (typeof range.normalMin === 'number' && value < range.normalMin) {
            desc = 'Dropped below normal range (' + range.normalMin + ' ' + param.unit + ')';
          }
        }

        alerts.push({
          id: reading.id + '-' + param.key,
          parameterKey: param.key,
          parameterName: param.label,
          description: desc,
          severity: status,
          timestamp: reading.timestamp,
        });

        if (alerts.length >= limit) return alerts;
      }
    }

    return alerts;
  };

  WQ.formatTimestamp = function (iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  WQ.formatShortTime = function (iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };

  WQ.formatDateOnly = function (iso) {
    if (!iso) return 'Not recorded';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return 'Not recorded';
    return d.toLocaleDateString([], {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  };
})(window);
