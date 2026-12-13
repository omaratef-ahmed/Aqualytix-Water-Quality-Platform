(function (global) {
  'use strict';

  const WQ = (global.WQ = global.WQ || {});

  const histState = {
    mode: 'loading', // 'loading' | 'live' | 'demo'
    allRecords: [],
    forecastPayload: null,
    insightsData: null,
    lastCyclesCount: null,
    lastLatestCycleId: null,
    pollTimer: null,
    dateRange: '7D', // '24H' | '7D' | '30D' | 'CUSTOM'
    customStart: '2026-12-01',
    customEnd: '2026-12-13',
    selectedTrendParams: ['ph', 'do'],
    forecastDayIndex: 0, // 0 = Day+1, 1 = Day+2, 2 = Day+3
    forecastHorizonDemo: '24H',
    forecastParam: 'do',
    searchQuery: '',
    sortOrder: 'desc',
    currentPage: 1,
    pageSize: 10,
  };

  const RANGE_LABELS = {
    '24H': 'Last 24 Hours',
    '7D': 'Last 7 Days',
    '30D': 'Last 30 Days',
    CUSTOM: 'Custom Range',
  };

  const FORECAST_FIELD_MAP = {
    ph: 'pH',
    turbidity: 'TURB',
    tds: 'TDS',
    temperature: 'TEMP',
    do: 'DO',
  };

  function escapeHtml(text) {
    return String(text || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatShortDate(dateStr) {
    if (!dateStr) return '';
    const d = new Date(dateStr.length === 10 ? dateStr + 'T12:00:00' : dateStr);
    if (Number.isNaN(d.getTime())) return dateStr;
    return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  }

  function computeTrendLabel(currentVal, expectedVal, paramKey) {
    const eps = paramKey === 'tds' ? 2.0 : paramKey === 'turbidity' ? 0.15 : 0.05;
    const diff = expectedVal - currentVal;
    if (Math.abs(diff) < eps) return 'Stable';
    return diff > 0 ? 'Increasing' : 'Decreasing';
  }

  function filterRecords(records, rangeKey, customStart, customEnd) {
    if (!records || records.length === 0) return [];
    const latestTs = new Date(records[records.length - 1].timestamp).getTime();

    if (rangeKey === '24H') {
      const cutoff = latestTs - 24 * 3600000;
      return records.filter(function (r) {
        return new Date(r.timestamp).getTime() >= cutoff;
      });
    }
    if (rangeKey === '7D') {
      const cutoff = latestTs - 7 * 86400000;
      return records.filter(function (r) {
        return new Date(r.timestamp).getTime() >= cutoff;
      });
    }
    if (rangeKey === '30D') {
      const cutoff = latestTs - 30 * 86400000;
      return records.filter(function (r) {
        return new Date(r.timestamp).getTime() >= cutoff;
      });
    }
    if (rangeKey === 'CUSTOM' && customStart && customEnd) {
      const startMs = new Date(customStart + 'T00:00:00').getTime();
      const endMs = new Date(customEnd + 'T23:59:59').getTime();
      return records.filter(function (r) {
        const t = new Date(r.timestamp).getTime();
        return t >= startMs && t <= endMs;
      });
    }
    return records.slice();
  }

  function getFilteredRecords() {
    if (histState.mode === 'demo') {
      return WQ.HISTORICAL_DEMO.filterByRange(
        histState.dateRange,
        histState.customStart,
        histState.customEnd,
      );
    }
    return filterRecords(
      histState.allRecords,
      histState.dateRange,
      histState.customStart,
      histState.customEnd,
    );
  }

  async function loadHistoricalLiveData(silent) {
    const root = document.getElementById('historical-data-view');
    if (!silent && root && histState.mode === 'loading') {
      root.innerHTML =
        '<div class="card" style="padding:28px;text-align:center;color:var(--text-muted)">Loading historical readings and 3-day AI forecast...</div>';
    }

    try {
      const results = await Promise.all([
        WQ.fetchHistoricalRecords(500),
        WQ.fetchForecast(true),
      ]);
      histState.allRecords = results[0];
      histState.forecastPayload = results[1];
      histState.mode = 'live';
      histState.lastCyclesCount = results[0].length;
      histState.lastLatestCycleId =
        results[0].length > 0 ? results[0][results[0].length - 1].cycleId : null;

      // Set default custom range end to latest record date or today
      const todayIso = new Date().toISOString().slice(0, 10);
      histState.customEnd = todayIso;

      // Also pull Groq insights (automatically regenerates on backend when a new cycle arrives)
      WQ.fetchInsights(false)
        .then(function (ins) {
          histState.insightsData = ins;
          WQ.latestInsights = ins;
          const activeEl = document.activeElement;
          const isTypingSearch = activeEl && activeEl.id === 'hist-search-input';
          if (!isTypingSearch) {
            renderHistoricalPage();
          }
        })
        .catch(function () {});
    } catch (err) {
      if (!silent) {
        histState.mode = 'demo';
        histState.forecastPayload = null;
      }
    }

    renderHistoricalPage();
  }

  function stopHistoricalPolling() {
    if (histState.pollTimer) {
      global.clearInterval(histState.pollTimer);
      histState.pollTimer = null;
    }
  }

  function startHistoricalPolling() {
    stopHistoricalPolling();
    histState.pollTimer = global.setInterval(async function () {
      if (histState.mode !== 'live') return;
      try {
        const st = await WQ.fetchStatus();
        const latestId = st.latest_cycle ? st.latest_cycle.id : null;
        const count = st.cycles_count || 0;

        if (typeof WQ.syncHeaderFromStatus === 'function') {
          WQ.syncHeaderFromStatus(st);
        }

        // Only re-fetch and re-render when a brand new cycle actually arrives
        if (latestId !== histState.lastLatestCycleId || count !== histState.lastCyclesCount) {
          const activeEl = document.activeElement;
          const isTypingSearch = activeEl && activeEl.id === 'hist-search-input';
          if (isTypingSearch) return;
          await loadHistoricalLiveData(true);
        }
      } catch (e) {}
    }, 5000);
  }

  function renderHistoricalPage() {
    const root = document.getElementById('historical-data-view');
    if (!root) return;

    const isLive = histState.mode === 'live';
    const records = getFilteredRecords();
    const periodText =
      histState.dateRange === 'CUSTOM'
        ? histState.customStart + ' to ' + histState.customEnd
        : RANGE_LABELS[histState.dateRange];

    const fp = histState.forecastPayload;
    const forecastSourceLabel = isLive && fp ? '3-Day AI Outlook' : 'Demo Forecast';

    const bannerHtml = isLive
      ? records.length === 0
        ? '<div class="mode-banner demo">' +
          '<div class="mode-banner-msg">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>' +
          '<div><strong>No Readings Yet:</strong> Historical records will appear automatically as soon as the monitoring station sends data.</div>' +
          '</div>' +
          '<div class="mode-banner-actions"><button type="button" id="hist-preview-demo-btn" class="banner-btn">Preview Demo Records</button></div>' +
          '</div>'
        : ''
      : '<div class="mode-banner demo">' +
        '<div class="mode-banner-msg">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>' +
        '<div><strong>Demo Mode (Offline):</strong> Displaying local sample historical records and forecasts.</div>' +
        '</div>' +
        '<div class="mode-banner-actions"><button type="button" id="hist-retry-live-btn" class="banner-btn primary">Reconnect Live</button></div>' +
        '</div>';

    // Horizon buttons: Live 3-day Ridge model vs Offline Demo
    const horizonButtonsHtml =
      isLive && fp && Array.isArray(fp.forecast)
        ? fp.forecast
            .map(function (dayObj, idx) {
              return (
                '<button type="button" class="range-btn' +
                (histState.forecastDayIndex === idx ? ' active' : '') +
                '" data-day-idx="' +
                idx +
                '">Day +' +
                dayObj.day_ahead +
                ' (' +
                formatShortDate(dayObj.date) +
                ')</button>'
              );
            })
            .join('')
        : ['6H', '12H', '24H', '48H']
            .map(function (hKey) {
              return (
                '<button type="button" class="range-btn' +
                (histState.forecastHorizonDemo === hKey ? ' active' : '') +
                '" data-horizon="' +
                hKey +
                '">' +
                WQ.FORECAST_DEMO.horizons[hKey].label +
                '</button>'
              );
            })
            .join('');

    const ins =
      histState.insightsData && histState.insightsData.insights
        ? histState.insightsData.insights
        : null;
    const groqHistHtml =
      isLive && ins
        ? '<div class="ai-insights-grid" style="margin-top:14px">' +
          '<div class="ai-insight-box"><div class="ai-insight-box-title">Historical Trend Insight</div>' +
          '<div style="font-size:12.5px;line-height:1.5">' +
          escapeHtml(ins.historical_trend_insight) +
          '</div></div>' +
          '<div class="ai-insight-box"><div class="ai-insight-box-title">3-Day Forecast Insight</div>' +
          '<div style="font-size:12.5px;line-height:1.5">' +
          escapeHtml(ins.forecast_insight) +
          '</div></div>' +
          '</div>'
        : '';

    root.innerHTML =
      bannerHtml +
      '<!-- Section A: Data Filters & Overview -->' +
      '<section aria-label="Data Filters and Overview" class="section-block">' +
      '<div class="card hist-filter-bar">' +
      '<div class="time-range-group" id="hist-range-group" role="group" aria-label="Date range filter">' +
      ['24H', '7D', '30D', 'CUSTOM']
        .map(function (key) {
          return (
            '<button type="button" class="range-btn' +
            (histState.dateRange === key ? ' active' : '') +
            '" data-hist-range="' +
            key +
            '">' +
            RANGE_LABELS[key] +
            '</button>'
          );
        })
        .join('') +
      '</div>' +
      (histState.dateRange === 'CUSTOM'
        ? '<div class="hist-custom-dates">' +
          '<input type="date" id="hist-custom-start" class="hist-input" value="' +
          histState.customStart +
          '" aria-label="Start date" />' +
          '<span class="section-note">to</span>' +
          '<input type="date" id="hist-custom-end" class="hist-input" value="' +
          histState.customEnd +
          '" aria-label="End date" />' +
          '<button type="button" id="hist-apply-custom" class="va-secondary-btn">Apply</button>' +
          '</div>'
        : '<span class="section-note">Period: ' + periodText + '</span>') +
      '</div>' +
      '<div class="hist-summary-grid">' +
      '<div class="va-stat-card"><div><div class="va-stat-label">Total Readings</div><div class="va-stat-value tabular-nums">' +
      records.length +
      '</div></div><span class="tag ' +
      (isLive ? 'tag-sky' : 'tag-lime') +
      '">' +
      (isLive ? 'Live' : 'Demo') +
      '</span></div>' +
      '<div class="va-stat-card"><div><div class="va-stat-label">Monitored Parameters</div><div class="va-stat-value tabular-nums">5</div></div><span class="tag tag-sky">4 Sensors + AI DO</span></div>' +
      '<div class="va-stat-card"><div><div class="va-stat-label">Selected Period</div><div class="va-stat-value" style="font-size:13px">' +
      periodText +
      '</div></div></div>' +
      '<div class="va-stat-card"><div><div class="va-stat-label">Forecast Window</div><div class="va-stat-value" style="font-size:13px">Next 3 Days</div></div><span class="status-pill status-normal"><span class="dot"></span>' +
      (isLive ? 'Active' : 'Demo') +
      '</span></div>' +
      '</div>' +
      '</section>' +

      '<!-- Section B: Historical Trends -->' +
      '<section aria-label="Historical Trends" class="card main-chart-card">' +
      '<div class="chart-toolbar">' +
      '<div>' +
      '<div class="chart-title-row">' +
      '<h2 class="card-title">Historical Trends</h2>' +
      '<span id="hist-axis-badge" class="tag tag-sky" hidden></span>' +
      '</div>' +
      '<p class="card-subtitle">Compare recorded sensor cycles over the selected period.</p>' +
      '</div>' +
      '<div class="param-pills" id="hist-trend-pills" role="group" aria-label="Historical sensor selector">' +
      WQ.PARAMETERS.map(function (meta) {
        const active = histState.selectedTrendParams.indexOf(meta.key) !== -1;
        return (
          '<button type="button" class="param-pill' +
          (active ? ' active' : '') +
          '" data-hist-param="' +
          meta.key +
          '" aria-pressed="' +
          active +
          '">' +
          '<span class="swatch" style="background:' +
          meta.color +
          '"></span>' +
          '<span>' +
          meta.shortLabel +
          '</span>' +
          (meta.isAiPredicted ? '<span class="ai-mini">AI</span>' : '') +
          '</button>'
        );
      }).join('') +
      '</div>' +
      '</div>' +
      '<div id="hist-main-chart" class="main-chart-container"></div>' +
      '<div id="hist-main-legend" class="chart-legend"></div>' +
      '</section>' +

      '<!-- Section C: AI Forecasting (3-Day WQF Ridge) -->' +
      '<section aria-label="AI Forecasting" class="section-block">' +
      '<div class="card main-chart-card">' +
      '<div class="chart-toolbar">' +
      '<div>' +
      '<div class="chart-title-row"><h2 class="card-title">AI Water Quality Forecasting (3 Days)</h2><span class="tag ' +
      (isLive ? 'tag-sky' : 'tag-lime') +
      '">' +
      escapeHtml(forecastSourceLabel) +
      '</span></div>' +
      '<p class="card-subtitle">Predicted water quality trends for the next 3 days across all 5 monitored parameters.</p>' +
      '</div>' +
      '<div class="time-range-group" id="forecast-horizon-group" role="group" aria-label="Forecast horizon selector">' +
      horizonButtonsHtml +
      '</div>' +
      '</div>' +
      '<div id="forecast-cards-grid" class="forecast-cards-grid" style="margin-top:14px"></div>' +
      groqHistHtml +
      '<div class="chart-toolbar" style="margin-top:18px;border-top:1px solid var(--border-color);padding-top:14px">' +
      '<div><h3 class="card-title" style="font-size:13px">Forecast Visualization</h3><p class="card-subtitle">Solid line: recent history • Dashed line: AI forecast</p></div>' +
      '<select id="forecast-param-select" class="hist-input" aria-label="Select forecast sensor">' +
      WQ.PARAMETERS.map(function (meta) {
        return (
          '<option value="' +
          meta.key +
          '"' +
          (histState.forecastParam === meta.key ? ' selected' : '') +
          '>' +
          meta.label +
          (meta.isAiPredicted ? ' (AI)' : '') +
          '</option>'
        );
      }).join('') +
      '</select>' +
      '</div>' +
      '<div id="forecast-chart-container" class="main-chart-container"></div>' +
      '<div id="forecast-details-grid" class="forecast-details-grid"></div>' +
      '</div>' +
      '</section>' +

      '<!-- Section D: Historical Records -->' +
      '<section aria-label="Historical Records" class="card main-chart-card">' +
      '<div class="hist-table-controls">' +
      '<div><h2 class="card-title">Historical Records</h2><p class="card-subtitle">Browse recorded water quality measurements.</p></div>' +
      '<div class="hist-table-actions">' +
      '<input type="search" id="hist-search-input" class="hist-input" placeholder="Search date/time..." value="' +
      escapeHtml(histState.searchQuery) +
      '" aria-label="Search records by date or time" />' +
      '<button type="button" id="hist-sort-btn" class="va-secondary-btn">Sort: ' +
      (histState.sortOrder === 'desc' ? 'Newest First' : 'Oldest First') +
      '</button>' +
      '<button type="button" id="hist-export-btn" class="va-primary-btn" style="padding:6px 12px;font-size:12px">Export CSV</button>' +
      '</div>' +
      '</div>' +
      '<div id="hist-table-container"></div>' +
      '</section>';

    renderHistoricalTrendsChart(records);
    renderForecastSection(records);
    renderRecordsTable(records);
    bindHistoricalEvents(records);
  }

  function renderHistoricalTrendsChart(records) {
    const container = document.getElementById('hist-main-chart');
    const legendEl = document.getElementById('hist-main-legend');
    const axisBadge = document.getElementById('hist-axis-badge');
    if (!container || !legendEl) return;

    if (histState.selectedTrendParams.length >= 2) {
      axisBadge.hidden = false;
      axisBadge.textContent =
        histState.selectedTrendParams.length === 2
          ? 'Dual Y-Axes'
          : 'Normalized Scale (0–100%)';
    } else {
      axisBadge.hidden = true;
    }

    const mapped = records.map(function (r) {
      return {
        id: r.id,
        timestamp: r.timestamp,
        values: {
          ph: r.ph,
          turbidity: r.turbidity,
          tds: r.tds,
          temperature: r.temperature,
          do: r.do,
        },
      };
    });

    WQ.renderMainChart(
      container,
      legendEl,
      mapped,
      histState.selectedTrendParams,
      'ALL',
      WQ.DEFAULT_THRESHOLDS,
    );
  }

  function trendIconHtml(trend) {
    if (trend === 'Increasing') {
      return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/><polyline points="17 6 23 6 23 12"/></svg>';
    }
    if (trend === 'Decreasing') {
      return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 18 13.5 8.5 8.5 13.5 1 6"/><polyline points="17 18 23 18 23 12"/></svg>';
    }
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg>';
  }

  function renderForecastSection(records) {
    const cardsEl = document.getElementById('forecast-cards-grid');
    const chartEl = document.getElementById('forecast-chart-container');
    const detailsEl = document.getElementById('forecast-details-grid');
    if (!cardsEl || !chartEl || !detailsEl) return;

    const isLive = histState.mode === 'live' && histState.forecastPayload;
    const key = histState.forecastParam;
    const meta = WQ.PARAMETER_MAP[key];

    let histTail = [];
    let predPts = [];
    let detailCurrent = 0;
    let detailExpected = 0;
    let detailTrend = 'Stable';
    let detailHorizonLabel = '';

    if (isLive) {
      const fp = histState.forecastPayload;
      const hw = Array.isArray(fp.history_window) ? fp.history_window : [];
      const baseRow = hw.length > 0 ? hw[hw.length - 1] : null;
      const selectedDay = fp.forecast[histState.forecastDayIndex] || fp.forecast[0];

      cardsEl.innerHTML = WQ.PARAMETERS.map(function (pMeta) {
        const apiKey = FORECAST_FIELD_MAP[pMeta.key];
        const expected = Number(selectedDay[apiKey]);
        const current = baseRow ? Number(baseRow[apiKey]) : expected;
        const trend = computeTrendLabel(current, expected, pMeta.key);
        const badge = pMeta.isAiPredicted
          ? '<span class="ai-badge" style="margin-top:0">AI-Predicted</span>'
          : '<span class="source-label" style="margin-top:0">Physical</span>';

        return (
          '<div class="card forecast-card">' +
          '<div class="forecast-card-top"><strong style="font-size:13px;color:var(--brand-blue)">' +
          pMeta.label +
          '</strong>' +
          badge +
          '</div>' +
          '<div class="forecast-val-row"><span class="forecast-val tabular-nums">' +
          expected.toFixed(pMeta.decimals) +
          '</span><span class="reading-unit">' +
          pMeta.unit +
          '</span></div>' +
          '<div class="forecast-trend">' +
          trendIconHtml(trend) +
          '<span>' +
          trend +
          '</span></div>' +
          '</div>'
        );
      }).join('');

      const selectedApiKey = FORECAST_FIELD_MAP[key];
      histTail = hw.slice(-10).map(function (row) {
        return { label: formatShortDate(row.date), value: Number(row[selectedApiKey]) };
      });
      predPts = fp.forecast.map(function (row) {
        return { label: formatShortDate(row.date), value: Number(row[selectedApiKey]) };
      });

      detailCurrent = baseRow ? Number(baseRow[selectedApiKey]) : Number(selectedDay[selectedApiKey]);
      detailExpected = Number(selectedDay[selectedApiKey]);
      detailTrend = computeTrendLabel(detailCurrent, detailExpected, key);
      detailHorizonLabel = 'Day +' + selectedDay.day_ahead + ' (' + selectedDay.date + ')';
    } else {
      const horizon = WQ.FORECAST_DEMO.horizons[histState.forecastHorizonDemo];
      cardsEl.innerHTML = WQ.PARAMETERS.map(function (pMeta) {
        const p = horizon.params[pMeta.key];
        const badge = pMeta.isAiPredicted
          ? '<span class="ai-badge" style="margin-top:0">AI-Predicted</span>'
          : '<span class="source-label" style="margin-top:0">Physical</span>';

        return (
          '<div class="card forecast-card">' +
          '<div class="forecast-card-top"><strong style="font-size:13px;color:var(--brand-blue)">' +
          pMeta.label +
          '</strong>' +
          badge +
          '</div>' +
          '<div class="forecast-val-row"><span class="forecast-val tabular-nums">' +
          p.expected.toFixed(pMeta.decimals) +
          '</span><span class="reading-unit">' +
          pMeta.unit +
          '</span></div>' +
          '<div class="forecast-trend">' +
          trendIconHtml(p.trend) +
          '<span>' +
          p.trend +
          '</span></div>' +
          '</div>'
        );
      }).join('');

      histTail = records.slice(-10).map(function (r) {
        return { label: WQ.formatShortTime(r.timestamp), value: r[key] };
      });
      predPts = WQ.FORECAST_DEMO.getSeries(histState.forecastHorizonDemo, key).map(function (p) {
        return { label: WQ.formatShortTime(p.timestamp), value: p.value };
      });

      const pInfo = horizon.params[key];
      detailCurrent = pInfo.current;
      detailExpected = pInfo.expected;
      detailTrend = pInfo.trend;
      detailHorizonLabel = horizon.label;
    }

    const allPts = histTail.concat(predPts);
    if (allPts.length < 2) {
      chartEl.innerHTML = '<div class="chart-empty">Not enough data points to plot forecast.</div>';
      return;
    }

    const width = Math.max(chartEl.clientWidth || 720, 320);
    const height = 270;
    const pad = { top: 22, right: 24, bottom: 32, left: 52 };
    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;

    const vals = allPts.map(function (p) {
      return p.value;
    });
    let minV = Math.min.apply(null, vals);
    let maxV = Math.max.apply(null, vals);
    if (minV === maxV) {
      minV -= 1;
      maxV += 1;
    }
    const vPad = (maxV - minV) * 0.16;
    const dom = [minV - vPad, maxV + vPad];

    const xAt = function (idx) {
      return pad.left + (idx / Math.max(1, allPts.length - 1)) * plotW;
    };
    const yAt = function (v) {
      return pad.top + plotH - ((v - dom[0]) / (dom[1] - dom[0])) * plotH;
    };

    let svg = '<svg viewBox="0 0 ' + width + ' ' + height + '" width="100%" height="100%">';
    for (let t = 0; t <= 4; t += 1) {
      const frac = t / 4;
      const y = pad.top + plotH - frac * plotH;
      const val = dom[0] + frac * (dom[1] - dom[0]);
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
        '" text-anchor="end" font-size="10.5" fill="#4b6b82">' +
        val.toFixed(meta.decimals === 0 ? 0 : 1) +
        '</text>';
    }

    const splitIdx = Math.max(0, histTail.length - 1);
    const splitX = xAt(splitIdx);
    svg +=
      '<line x1="' +
      splitX.toFixed(1) +
      '" y1="' +
      pad.top +
      '" x2="' +
      splitX.toFixed(1) +
      '" y2="' +
      (pad.top + plotH) +
      '" stroke="#FFD444" stroke-width="2" stroke-dasharray="4 3" />';
    svg +=
      '<text x="' +
      (splitX + 6).toFixed(1) +
      '" y="' +
      (pad.top + 12) +
      '" font-size="10" font-weight="700" fill="#8a6500">Forecast Start</text>';

    const histPath = histTail
      .map(function (p, i) {
        return (i === 0 ? 'M' : 'L') + xAt(i).toFixed(1) + ' ' + yAt(p.value).toFixed(1);
      })
      .join(' ');
    svg +=
      '<path d="' +
      histPath +
      '" fill="none" stroke="' +
      meta.color +
      '" stroke-width="2.3" />';

    const predCombined = [histTail[histTail.length - 1]].concat(predPts);
    const predPath = predCombined
      .map(function (p, i) {
        return (
          (i === 0 ? 'M' : 'L') +
          xAt(splitIdx + i).toFixed(1) +
          ' ' +
          yAt(p.value).toFixed(1)
        );
      })
      .join(' ');
    svg +=
      '<path d="' +
      predPath +
      '" fill="none" stroke="' +
      meta.color +
      '" stroke-width="2.3" stroke-dasharray="6 4" />';

    // Highlight dots on predicted days
    predPts.forEach(function (p, i) {
      const cx = xAt(splitIdx + 1 + i).toFixed(1);
      const cy = yAt(p.value).toFixed(1);
      svg +=
        '<circle cx="' +
        cx +
        '" cy="' +
        cy +
        '" r="4" fill="#ffffff" stroke="' +
        meta.color +
        '" stroke-width="2" />';
    });

    const step = Math.max(1, Math.ceil(allPts.length / 7));
    for (let i = 0; i < allPts.length; i += step) {
      svg +=
        '<text x="' +
        xAt(i).toFixed(1) +
        '" y="' +
        (height - 10) +
        '" text-anchor="middle" font-size="10.5" fill="#4b6b82">' +
        allPts[i].label +
        '</text>';
    }

    svg += '</svg>';
    chartEl.innerHTML = svg;

    detailsEl.innerHTML =
      '<div class="va-summary-item"><div class="va-stat-label">Base Day Value</div><div class="va-stat-value tabular-nums">' +
      detailCurrent.toFixed(meta.decimals) +
      ' ' +
      meta.unit +
      '</div></div>' +
      '<div class="va-summary-item"><div class="va-stat-label">Predicted Value</div><div class="va-stat-value tabular-nums">' +
      detailExpected.toFixed(meta.decimals) +
      ' ' +
      meta.unit +
      '</div></div>' +
      '<div class="va-summary-item"><div class="va-stat-label">Expected Trend</div><div class="va-stat-value">' +
      detailTrend +
      '</div></div>' +
      '<div class="va-summary-item"><div class="va-stat-label">Forecast Target</div><div class="va-stat-value" style="font-size:13px">' +
      escapeHtml(detailHorizonLabel) +
      '</div></div>';
  }

  function getProcessedTableRows(records) {
    const q = histState.searchQuery.trim().toLowerCase();
    let list = records.slice();

    if (q) {
      list = list.filter(function (r) {
        return WQ.formatTimestamp(r.timestamp).toLowerCase().indexOf(q) !== -1;
      });
    }

    list.sort(function (a, b) {
      const ta = new Date(a.timestamp).getTime();
      const tb = new Date(b.timestamp).getTime();
      return histState.sortOrder === 'desc' ? tb - ta : ta - tb;
    });

    return list;
  }

  function renderRecordsTable(records) {
    const container = document.getElementById('hist-table-container');
    if (!container) return;

    const rows = getProcessedTableRows(records);
    const totalPages = Math.max(1, Math.ceil(rows.length / histState.pageSize));
    if (histState.currentPage > totalPages) histState.currentPage = totalPages;

    const start = (histState.currentPage - 1) * histState.pageSize;
    const pageRows = rows.slice(start, start + histState.pageSize);

    const tbody = pageRows.length
      ? pageRows
          .map(function (r) {
            return (
              '<tr>' +
              '<td class="tabular-nums">' +
              WQ.formatTimestamp(r.timestamp) +
              '</td>' +
              '<td class="tabular-nums">' +
              Number(r.ph).toFixed(2) +
              '</td>' +
              '<td class="tabular-nums">' +
              Number(r.turbidity).toFixed(1) +
              '</td>' +
              '<td class="tabular-nums">' +
              Number(r.tds).toFixed(0) +
              '</td>' +
              '<td class="tabular-nums">' +
              Number(r.temperature).toFixed(1) +
              '</td>' +
              '<td class="tabular-nums">' +
              Number(r.do).toFixed(2) +
              '</td>' +
              '</tr>'
            );
          })
          .join('')
      : '<tr><td colspan="6" style="text-align:center;color:var(--text-muted);padding:18px">No matching records found.</td></tr>';

    container.innerHTML =
      '<div class="hist-table-wrap">' +
      '<table class="hist-table">' +
      '<thead><tr>' +
      '<th>Timestamp</th>' +
      '<th>pH (pH)</th>' +
      '<th>Turbidity (NTU)</th>' +
      '<th>TDS (ppm)</th>' +
      '<th>Temperature (°C)</th>' +
      '<th>DO (mg/L, AI)</th>' +
      '</tr></thead>' +
      '<tbody>' +
      tbody +
      '</tbody>' +
      '</table>' +
      '</div>' +
      '<div class="hist-pagination">' +
      '<span class="tabular-nums">Showing ' +
      (rows.length ? start + 1 : 0) +
      '–' +
      Math.min(start + histState.pageSize, rows.length) +
      ' of ' +
      rows.length +
      ' records</span>' +
      '<div class="hist-table-actions">' +
      '<button type="button" id="hist-prev-page" class="va-secondary-btn"' +
      (histState.currentPage <= 1 ? ' disabled' : '') +
      '>Previous</button>' +
      '<span class="tabular-nums">Page ' +
      histState.currentPage +
      ' / ' +
      totalPages +
      '</span>' +
      '<button type="button" id="hist-next-page" class="va-secondary-btn"' +
      (histState.currentPage >= totalPages ? ' disabled' : '') +
      '>Next</button>' +
      '</div>' +
      '</div>';

    const prevBtn = document.getElementById('hist-prev-page');
    const nextBtn = document.getElementById('hist-next-page');
    if (prevBtn) {
      prevBtn.addEventListener('click', function () {
        if (histState.currentPage > 1) {
          histState.currentPage -= 1;
          renderRecordsTable(records);
        }
      });
    }
    if (nextBtn) {
      nextBtn.addEventListener('click', function () {
        if (histState.currentPage < totalPages) {
          histState.currentPage += 1;
          renderRecordsTable(records);
        }
      });
    }
  }

  function exportCsv(records) {
    if (histState.mode === 'live') {
      global.open(WQ.getCsvExportUrl(), '_blank');
      return;
    }

    const rows = getProcessedTableRows(records);
    const header = ['Timestamp', 'pH (pH)', 'Turbidity (NTU)', 'TDS (ppm)', 'Temperature (C)', 'DO (mg/L AI)'];
    const lines = [header.join(',')].concat(
      rows.map(function (r) {
        return [
          '"' + WQ.formatTimestamp(r.timestamp) + '"',
          Number(r.ph).toFixed(2),
          Number(r.turbidity).toFixed(1),
          Number(r.tds).toFixed(0),
          Number(r.temperature).toFixed(1),
          Number(r.do).toFixed(2),
        ].join(',');
      }),
    );

    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'aqualytix-historical-records.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function bindHistoricalEvents(records) {
    const retryBtn = document.getElementById('hist-retry-live-btn');
    if (retryBtn) {
      retryBtn.addEventListener('click', function () {
        loadHistoricalLiveData(false).then(startHistoricalPolling);
      });
    }

    const previewDemoBtn = document.getElementById('hist-preview-demo-btn');
    if (previewDemoBtn) {
      previewDemoBtn.addEventListener('click', function () {
        histState.mode = 'demo';
        renderHistoricalPage();
      });
    }

    document.querySelectorAll('#hist-range-group .range-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        histState.dateRange = btn.getAttribute('data-hist-range');
        histState.currentPage = 1;
        renderHistoricalPage();
      });
    });

    const applyCustom = document.getElementById('hist-apply-custom');
    if (applyCustom) {
      applyCustom.addEventListener('click', function () {
        const s = document.getElementById('hist-custom-start').value;
        const e = document.getElementById('hist-custom-end').value;
        if (s && e) {
          histState.customStart = s;
          histState.customEnd = e;
          histState.currentPage = 1;
          renderHistoricalPage();
        }
      });
    }

    document.querySelectorAll('#hist-trend-pills .param-pill').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const key = btn.getAttribute('data-hist-param');
        const idx = histState.selectedTrendParams.indexOf(key);
        if (idx !== -1) {
          histState.selectedTrendParams.splice(idx, 1);
        } else {
          histState.selectedTrendParams.push(key);
        }
        renderHistoricalPage();
      });
    });

    document.querySelectorAll('#forecast-horizon-group .range-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const dayIdx = btn.getAttribute('data-day-idx');
        if (dayIdx !== null) {
          histState.forecastDayIndex = Number(dayIdx);
        } else {
          histState.forecastHorizonDemo = btn.getAttribute('data-horizon');
        }
        renderForecastSection(records);
        document.querySelectorAll('#forecast-horizon-group .range-btn').forEach(function (b) {
          if (dayIdx !== null) {
            b.classList.toggle('active', Number(b.getAttribute('data-day-idx')) === histState.forecastDayIndex);
          } else {
            b.classList.toggle('active', b.getAttribute('data-horizon') === histState.forecastHorizonDemo);
          }
        });
      });
    });

    const selectEl = document.getElementById('forecast-param-select');
    if (selectEl) {
      selectEl.addEventListener('change', function () {
        histState.forecastParam = selectEl.value;
        renderForecastSection(records);
      });
    }

    const searchInput = document.getElementById('hist-search-input');
    if (searchInput) {
      searchInput.addEventListener('input', function () {
        histState.searchQuery = searchInput.value;
        histState.currentPage = 1;
        renderRecordsTable(records);
      });
    }

    const sortBtn = document.getElementById('hist-sort-btn');
    if (sortBtn) {
      sortBtn.addEventListener('click', function () {
        histState.sortOrder = histState.sortOrder === 'desc' ? 'asc' : 'desc';
        sortBtn.textContent =
          'Sort: ' + (histState.sortOrder === 'desc' ? 'Newest First' : 'Oldest First');
        renderRecordsTable(records);
      });
    }

    const exportBtn = document.getElementById('hist-export-btn');
    if (exportBtn) {
      exportBtn.addEventListener('click', function () {
        exportCsv(records);
      });
    }
  }

  WQ.initHistoricalPage = function () {
    loadHistoricalLiveData(false).then(startHistoricalPolling);
  };

  WQ.leaveHistoricalPage = function () {
    stopHistoricalPolling();
  };
})(window);
