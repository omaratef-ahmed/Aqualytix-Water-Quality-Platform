(function (global) {
  'use strict';

  const WQ = (global.WQ = global.WQ || {});

  const RANGE_HOURS = { '6H': 6, '12H': 12, '24H': 24 };

  function filterByRange(readings, timeRange) {
    if (!readings || readings.length === 0) return [];
    if (timeRange === 'ALL') return readings.slice();
    const hours = RANGE_HOURS[timeRange] || 24;
    const latestTs = new Date(readings[readings.length - 1].timestamp).getTime();
    const cutoff = latestTs - hours * 3600000;
    const filtered = readings.filter(function (r) {
      return new Date(r.timestamp).getTime() >= cutoff;
    });
    return filtered.length > 0 ? filtered : readings.slice(-hours);
  }

  function computeDomain(values, fallbackDomain) {
    if (!values.length) return fallbackDomain;
    let min = Math.min.apply(null, values);
    let max = Math.max.apply(null, values);
    if (min === max) {
      min -= 1;
      max += 1;
    }
    const pad = (max - min) * 0.14;
    return [min - pad, max + pad];
  }

  function buildPath(points) {
    let d = '';
    for (let i = 0; i < points.length; i += 1) {
      const pt = points[i];
      if (!pt) continue;
      d += (d === '' ? 'M' : 'L') + pt.x.toFixed(1) + ' ' + pt.y.toFixed(1) + ' ';
    }
    return d.trim();
  }

  function showTooltip(html, clientX, clientY) {
    const tip = document.getElementById('chart-tooltip');
    if (!tip) return;
    tip.innerHTML = html;
    tip.hidden = false;
    const pad = 14;
    const rect = tip.getBoundingClientRect();
    let left = clientX + pad;
    let top = clientY - rect.height / 2;
    if (left + rect.width > global.innerWidth - 10) {
      left = clientX - rect.width - pad;
    }
    if (top < 10) top = 10;
    if (top + rect.height > global.innerHeight - 10) {
      top = global.innerHeight - rect.height - 10;
    }
    tip.style.left = left + 'px';
    tip.style.top = top + 'px';
  }

  function hideTooltip() {
    const tip = document.getElementById('chart-tooltip');
    if (tip) tip.hidden = true;
  }

  WQ.renderSparklineSvg = function (readings, key, color, dashed) {
    const values = readings
      .slice(-12)
      .map(function (r) {
        return r.values[key];
      })
      .filter(function (v) {
        return typeof v === 'number' && !Number.isNaN(v);
      });

    if (values.length < 2) {
      return '<div style="font-size:10px;color:#8aa4b8;text-align:right;padding-top:16px;">—</div>';
    }

    const w = 76;
    const h = 36;
    const domain = computeDomain(values, [0, 10]);
    const pts = values.map(function (v, idx) {
      const x = (idx / (values.length - 1)) * (w - 4) + 2;
      const y = h - 3 - ((v - domain[0]) / (domain[1] - domain[0])) * (h - 6);
      return { x: x, y: y };
    });

    const pathD = buildPath(pts);
    const dashAttr = dashed ? ' stroke-dasharray="3 2"' : '';
    return (
      '<svg viewBox="0 0 ' +
      w +
      ' ' +
      h +
      '" width="100%" height="100%" aria-hidden="true">' +
      '<path d="' +
      pathD +
      '" fill="none" stroke="' +
      color +
      '" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"' +
      dashAttr +
      ' />' +
      '</svg>'
    );
  };

  WQ.renderMainChart = function (container, legendEl, readings, selectedParams, timeRange, thresholds) {
    const filtered = filterByRange(readings, timeRange);

    if (!filtered.length) {
      container.innerHTML =
        '<div class="chart-empty">No readings available for the selected time range.</div>';
      legendEl.innerHTML = '';
      return;
    }

    if (!selectedParams.length) {
      container.innerHTML =
        '<div class="chart-empty">Select at least one parameter above to display the time-series chart.</div>';
      legendEl.innerHTML = '';
      return;
    }

    const width = Math.max(container.clientWidth || 720, 320);
    const height = 285;
    const isNormalized = selectedParams.length >= 3;
    const isDual = selectedParams.length === 2;
    const singleKey = selectedParams.length === 1 ? selectedParams[0] : null;

    const pad = {
      top: 18,
      right: isDual ? 54 : 32,
      bottom: 34,
      left: 52,
    };
    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;

    // Compute per-series domains
    const domains = {};
    if (isNormalized) {
      domains.norm = [0, 100];
    } else {
      selectedParams.forEach(function (key) {
        const meta = WQ.PARAMETER_MAP[key];
        const vals = filtered
          .map(function (r) {
            return r.values[key];
          })
          .filter(function (v) {
            return typeof v === 'number';
          });
        // Include threshold lines in domain for single-param view
        if (singleKey && thresholds && thresholds[singleKey]) {
          const t = thresholds[singleKey];
          if (typeof t.normalMin === 'number' && t.normalMin > 0) vals.push(t.normalMin);
          if (typeof t.normalMax === 'number') vals.push(t.normalMax);
        }
        domains[key] = computeDomain(vals, meta.defaultDomain);
      });
    }

    const xAt = function (idx) {
      if (filtered.length === 1) return pad.left + plotW / 2;
      return pad.left + (idx / (filtered.length - 1)) * plotW;
    };

    const yAt = function (val, domain) {
      return pad.top + plotH - ((val - domain[0]) / (domain[1] - domain[0])) * plotH;
    };

    let svg = '<svg viewBox="0 0 ' + width + ' ' + height + '" width="100%" height="100%">';

    // Horizontal grid lines & left Y-axis ticks
    const leftDomain = isNormalized ? domains.norm : domains[selectedParams[0]];
    const leftMeta = isNormalized ? null : WQ.PARAMETER_MAP[selectedParams[0]];
    const ticks = 4;

    for (let t = 0; t <= ticks; t += 1) {
      const frac = t / ticks;
      const y = pad.top + plotH - frac * plotH;
      const val = leftDomain[0] + frac * (leftDomain[1] - leftDomain[0]);
      const label = isNormalized
        ? Math.round(val) + '%'
        : val.toFixed(leftMeta.decimals === 0 ? 0 : 1);

      svg +=
        '<line x1="' +
        pad.left +
        '" y1="' +
        y.toFixed(1) +
        '" x2="' +
        (width - pad.right) +
        '" y2="' +
        y.toFixed(1) +
        '" stroke="#e4eef6" stroke-dasharray="3 3" />';
      svg +=
        '<text x="' +
        (pad.left - 8) +
        '" y="' +
        (y + 3.5).toFixed(1) +
        '" text-anchor="end" font-size="10.5" fill="' +
        (isDual ? leftMeta.color : '#4b6b82') +
        '">' +
        label +
        '</text>';
    }

    // Left axis unit label
    svg +=
      '<text x="14" y="' +
      (pad.top + plotH / 2) +
      '" transform="rotate(-90 14 ' +
      (pad.top + plotH / 2) +
      ')" text-anchor="middle" font-size="10.5" font-weight="600" fill="' +
      (isDual ? leftMeta.color : '#4b6b82') +
      '">' +
      (isNormalized ? 'Normalized (%)' : leftMeta.unit) +
      '</text>';

    // Right Y-axis for Dual-Axis mode
    if (isDual) {
      const rightMeta = WQ.PARAMETER_MAP[selectedParams[1]];
      const rightDomain = domains[selectedParams[1]];
      for (let t = 0; t <= ticks; t += 1) {
        const frac = t / ticks;
        const y = pad.top + plotH - frac * plotH;
        const val = rightDomain[0] + frac * (rightDomain[1] - rightDomain[0]);
        svg +=
          '<text x="' +
          (width - pad.right + 8) +
          '" y="' +
          (y + 3.5).toFixed(1) +
          '" text-anchor="start" font-size="10.5" fill="' +
          rightMeta.color +
          '">' +
          val.toFixed(rightMeta.decimals === 0 ? 0 : 1) +
          '</text>';
      }
      svg +=
        '<text x="' +
        (width - 12) +
        '" y="' +
        (pad.top + plotH / 2) +
        '" transform="rotate(90 ' +
        (width - 12) +
        ' ' +
        (pad.top + plotH / 2) +
        ')" text-anchor="middle" font-size="10.5" font-weight="600" fill="' +
        rightMeta.color +
        '">' +
        rightMeta.unit +
        '</text>';
    }

    // Threshold reference lines for single-parameter view
    if (singleKey && thresholds && thresholds[singleKey]) {
      const th = thresholds[singleKey];
      const dom = domains[singleKey];
      if (typeof th.normalMax === 'number') {
        const yMax = yAt(th.normalMax, dom);
        svg +=
          '<line x1="' +
          pad.left +
          '" y1="' +
          yMax.toFixed(1) +
          '" x2="' +
          (width - pad.right) +
          '" y2="' +
          yMax.toFixed(1) +
          '" stroke="#FFD444" stroke-width="1.5" stroke-dasharray="5 4" />' +
          '<text x="' +
          (width - pad.right - 4) +
          '" y="' +
          (yMax - 4).toFixed(1) +
          '" text-anchor="end" font-size="10" font-weight="600" fill="#8a6500">Normal Max (' +
          th.normalMax +
          ')</text>';
      }
      if (typeof th.normalMin === 'number' && th.normalMin > 0) {
        const yMin = yAt(th.normalMin, dom);
        svg +=
          '<line x1="' +
          pad.left +
          '" y1="' +
          yMin.toFixed(1) +
          '" x2="' +
          (width - pad.right) +
          '" y2="' +
          yMin.toFixed(1) +
          '" stroke="#8ACFF8" stroke-width="1.5" stroke-dasharray="5 4" />' +
          '<text x="' +
          (width - pad.right - 4) +
          '" y="' +
          (yMin + 11).toFixed(1) +
          '" text-anchor="end" font-size="10" font-weight="600" fill="#006199">Normal Min (' +
          th.normalMin +
          ')</text>';
      }
    }

    // X-axis time labels (responsive count so mobile labels never overlap)
    const maxLabels = width < 480 ? 4 : 7;
    const labelStep = Math.max(1, Math.ceil(filtered.length / maxLabels));
    let lastDrawnIdx = -Infinity;
    for (let i = 0; i < filtered.length; i += 1) {
      const isStep = i % labelStep === 0;
      const isLast = i === filtered.length - 1 && i - lastDrawnIdx >= Math.ceil(labelStep * 0.6);
      if (isStep || isLast) {
        lastDrawnIdx = i;
        svg +=
          '<text x="' +
          xAt(i).toFixed(1) +
          '" y="' +
          (height - 10) +
          '" text-anchor="middle" font-size="10.5" fill="#4b6b82">' +
          WQ.formatShortTime(filtered[i].timestamp) +
          '</text>';
      }
    }

    // Series Lines
    selectedParams.forEach(function (key) {
      const meta = WQ.PARAMETER_MAP[key];
      const dom = isNormalized ? domains.norm : domains[key];
      const pts = filtered.map(function (r, idx) {
        const raw = r.values[key];
        const v = isNormalized ? WQ.normalizeValue(key, raw, thresholds) : raw;
        if (typeof v !== 'number') return null;
        return { x: xAt(idx), y: yAt(v, dom) };
      });
      const d = buildPath(pts);
      const dashAttr = meta.dashed ? ' stroke-dasharray="6 4"' : '';
      svg +=
        '<path d="' +
        d +
        '" fill="none" stroke="' +
        meta.color +
        '" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"' +
        dashAttr +
        ' />';

      pts.forEach(function (pt) {
        if (!pt) return;
        svg +=
          '<circle cx="' +
          pt.x.toFixed(1) +
          '" cy="' +
          pt.y.toFixed(1) +
          '" r="2.7" fill="' +
          (meta.dashed ? '#ffffff' : meta.color) +
          '" stroke="' +
          meta.color +
          '" stroke-width="1.5" />';
      });
    });

    // Interactive hover columns
    const colW = filtered.length > 1 ? plotW / (filtered.length - 1) : plotW;
    for (let i = 0; i < filtered.length; i += 1) {
      const rx = Math.max(pad.left, xAt(i) - colW / 2);
      svg +=
        '<rect class="chart-hover-col" data-idx="' +
        i +
        '" x="' +
        rx.toFixed(1) +
        '" y="' +
        pad.top +
        '" width="' +
        colW.toFixed(1) +
        '" height="' +
        plotH +
        '" fill="transparent" />';
    }

    svg += '</svg>';
    container.innerHTML = svg;

    // Bind tooltip events
    container.querySelectorAll('.chart-hover-col').forEach(function (rect) {
      rect.addEventListener('mousemove', function (e) {
        const idx = Number(rect.getAttribute('data-idx'));
        const reading = filtered[idx];
        if (!reading) return;

        let html = '<div class="tooltip-time">' + WQ.formatTimestamp(reading.timestamp) + '</div>';
        selectedParams.forEach(function (key) {
          const meta = WQ.PARAMETER_MAP[key];
          const raw = reading.values[key];
          const valText =
            typeof raw === 'number' ? raw.toFixed(meta.decimals) + ' ' + meta.unit : '—';
          const normText =
            isNormalized && typeof raw === 'number'
              ? ' (' + WQ.normalizeValue(key, raw, thresholds) + '%)'
              : '';
          html +=
            '<div class="tooltip-row">' +
            '<span class="tooltip-label"><span class="swatch" style="background:' +
            meta.color +
            '"></span>' +
            meta.label +
            (meta.isAiPredicted ? ' (AI)' : '') +
            '</span>' +
            '<span class="tooltip-val tabular-nums">' +
            valText +
            normText +
            '</span>' +
            '</div>';
        });

        showTooltip(html, e.clientX, e.clientY);
      });
      rect.addEventListener('mouseleave', hideTooltip);
    });

    // Legend
    legendEl.innerHTML = selectedParams
      .map(function (key) {
        const meta = WQ.PARAMETER_MAP[key];
        return (
          '<span class="legend-item">' +
          '<span class="legend-line' +
          (meta.dashed ? ' dashed' : '') +
          '" style="border-top-color:' +
          meta.color +
          '"></span>' +
          '<span>' +
          meta.label +
          (meta.isAiPredicted ? ' (AI Predicted)' : ' (' + meta.unit + ')') +
          '</span>' +
          '</span>'
        );
      })
      .join('');
  };

  WQ.renderMiniChart = function (container, readings, meta, timeRange) {
    const filtered = filterByRange(readings, timeRange);
    const values = filtered
      .map(function (r) {
        return r.values[meta.key];
      })
      .filter(function (v) {
        return typeof v === 'number';
      });

    if (!values.length) {
      container.innerHTML =
        '<div style="height:100%;display:flex;align-items:center;justify-content:center;font-size:11px;color:#8aa4b8;">No data</div>';
      return;
    }

    const w = 220;
    const h = 92;
    const pad = { top: 8, right: 8, bottom: 8, left: 32 };
    const plotW = w - pad.left - pad.right;
    const plotH = h - pad.top - pad.bottom;
    const domain = computeDomain(values, meta.defaultDomain);

    const pts = filtered.map(function (r, idx) {
      const v = r.values[meta.key];
      if (typeof v !== 'number') return null;
      const x =
        filtered.length === 1
          ? pad.left + plotW / 2
          : pad.left + (idx / (filtered.length - 1)) * plotW;
      const y = pad.top + plotH - ((v - domain[0]) / (domain[1] - domain[0])) * plotH;
      return { x: x, y: y, raw: v, ts: r.timestamp };
    });

    const d = buildPath(pts);
    const dashAttr = meta.dashed ? ' stroke-dasharray="4 3"' : '';
    const midVal = (domain[0] + domain[1]) / 2;

    let svg = '<svg viewBox="0 0 ' + w + ' ' + h + '" width="100%" height="100%">';
    svg +=
      '<line x1="' +
      pad.left +
      '" y1="' +
      (pad.top + plotH / 2).toFixed(1) +
      '" x2="' +
      (w - pad.right) +
      '" y2="' +
      (pad.top + plotH / 2).toFixed(1) +
      '" stroke="#eef5fa" />';
    svg +=
      '<text x="' +
      (pad.left - 4) +
      '" y="' +
      (pad.top + 8) +
      '" text-anchor="end" font-size="9" fill="#4b6b82">' +
      domain[1].toFixed(meta.decimals === 0 ? 0 : 1) +
      '</text>';
    svg +=
      '<text x="' +
      (pad.left - 4) +
      '" y="' +
      (pad.top + plotH / 2 + 3) +
      '" text-anchor="end" font-size="9" fill="#4b6b82">' +
      midVal.toFixed(meta.decimals === 0 ? 0 : 1) +
      '</text>';
    svg +=
      '<text x="' +
      (pad.left - 4) +
      '" y="' +
      (h - pad.bottom) +
      '" text-anchor="end" font-size="9" fill="#4b6b82">' +
      domain[0].toFixed(meta.decimals === 0 ? 0 : 1) +
      '</text>';

    svg +=
      '<path d="' +
      d +
      '" fill="none" stroke="' +
      meta.color +
      '" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"' +
      dashAttr +
      ' />';

    pts.forEach(function (pt, idx) {
      if (!pt) return;
      svg +=
        '<circle class="mini-pt" data-idx="' +
        idx +
        '" cx="' +
        pt.x.toFixed(1) +
        '" cy="' +
        pt.y.toFixed(1) +
        '" r="4" fill="transparent" />';
    });

    svg += '</svg>';
    container.innerHTML = svg;

    container.querySelectorAll('.mini-pt').forEach(function (dot) {
      dot.addEventListener('mousemove', function (e) {
        const idx = Number(dot.getAttribute('data-idx'));
        const pt = pts[idx];
        if (!pt) return;
        const html =
          '<div class="tooltip-time">' +
          WQ.formatTimestamp(pt.ts) +
          '</div>' +
          '<div class="tooltip-row">' +
          '<span class="tooltip-label">' +
          meta.label +
          (meta.isAiPredicted ? ' (AI)' : '') +
          '</span>' +
          '<span class="tooltip-val tabular-nums">' +
          pt.raw.toFixed(meta.decimals) +
          ' ' +
          meta.unit +
          '</span>' +
          '</div>';
        showTooltip(html, e.clientX, e.clientY);
      });
      dot.addEventListener('mouseleave', hideTooltip);
    });
  };
})(window);
