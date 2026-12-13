(function (global) {
  'use strict';

  const WQ = (global.WQ = global.WQ || {});

  const state = {
    snapshot: null,
    error: null,
    isRefreshing: false,
    selectedParams: ['ph', 'do'],
    timeRange: '24H',
    pollTimer: null,
    activeRoute: 'home',
    insightsData: null,
    insightsLoading: false,
    insightsError: null,
    lastInsightsCycleId: undefined,
  };

  function statusBadgeHtml(status) {
    const map = {
      normal: { cls: 'status-normal', label: 'Normal' },
      warning: { cls: 'status-warning', label: 'Warning' },
      critical: { cls: 'status-critical', label: 'Critical' },
      unavailable: { cls: 'status-unavailable', label: 'Unavailable' },
    };
    const item = map[status] || map.unavailable;
    return (
      '<span class="status-pill ' +
      item.cls +
      '"><span class="dot"></span>' +
      item.label +
      '</span>'
    );
  }

  function escapeHtml(text) {
    return String(text || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderHeaderAndBanner() {
    const snap = state.snapshot;
    if (!snap) return;

    const pill = document.getElementById('connection-pill');
    const label = document.getElementById('connection-label');
    const lastUpdated = document.getElementById('last-updated-value');
    const banner = document.getElementById('mode-banner');
    const note = document.getElementById('overview-mode-note');
    const battPill = document.getElementById('battery-pill');
    const battLabel = document.getElementById('battery-label');
    const sidebarNote = document.getElementById('sidebar-mode-note');

    lastUpdated.textContent = WQ.formatTimestamp(snap.lastUpdated);

    if (
      snap.mode === 'live' &&
      snap.latestBattery &&
      snap.latestBattery.percent !== null
    ) {
      battPill.hidden = false;
      battPill.className =
        'connection-pill battery-pill' +
        (snap.latestBattery.percent < 20 ? ' low' : '');
      battLabel.textContent =
        'Battery: ' +
        snap.latestBattery.voltage.toFixed(2) +
        'V (' +
        snap.latestBattery.percent +
        '%)';
    } else {
      battPill.hidden = true;
    }

    if (snap.mode === 'live' && snap.backendReachable) {
      pill.className = 'connection-pill online';
      label.textContent = 'Online';

      if (sidebarNote) {
        sidebarNote.textContent = 'Live Monitoring Active';
      }

      if (snap.readings.length === 0) {
        note.textContent = 'Waiting for first reading';
        banner.hidden = false;
        banner.className = 'mode-banner demo';
        banner.innerHTML =
          '<div class="mode-banner-msg">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>' +
          '<div><strong>Connected — Waiting for Readings:</strong> No sensor readings have been recorded yet. Turn on the monitoring station or preview sample data.</div>' +
          '</div>' +
          '<div class="mode-banner-actions">' +
          '<button type="button" id="btn-preview-demo-empty" class="banner-btn">Preview Demo Data</button>' +
          '</div>';

        const previewBtn = document.getElementById('btn-preview-demo-empty');
        if (previewBtn) {
          previewBtn.addEventListener('click', function () {
            state.snapshot = WQ.buildDemoSnapshot();
            renderAll();
          });
        }
      } else {
        banner.hidden = true;
        note.textContent = 'Live readings';
      }
    } else if (snap.mode === 'demo') {
      pill.className = 'connection-pill demo';
      label.textContent = 'Demo Preview';
      note.textContent = 'Showing sample hourly readings';
      banner.hidden = false;
      banner.className = 'mode-banner demo';
      banner.innerHTML =
        '<div class="mode-banner-msg">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>' +
        '<div><strong>Demo Preview Mode:</strong> Displaying local sample data. Click Reconnect Live to return to live monitoring.</div>' +
        '</div>' +
        '<div class="mode-banner-actions">' +
        '<button type="button" id="btn-reconnect-live" class="banner-btn primary">Reconnect Live</button>' +
        '<button type="button" id="btn-view-offline" class="banner-btn">View Offline State</button>' +
        '</div>';

      document.getElementById('btn-reconnect-live').addEventListener('click', function () {
        loadLiveData(false);
      });
      document.getElementById('btn-view-offline').addEventListener('click', function () {
        state.snapshot = WQ.buildOfflineSnapshot();
        renderAll();
      });
    } else {
      pill.className = 'connection-pill offline';
      label.textContent = 'Offline';
      note.textContent = '';
      banner.hidden = false;
      banner.className = 'mode-banner offline';
      banner.innerHTML =
        '<div class="mode-banner-msg">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="1" y1="1" x2="23" y2="23"/><path d="M16.72 11.06A10.94 10.94 0 0 1 19 12.55"/><path d="M5 12.55a10.94 10.94 0 0 1 5.17-2.39"/><path d="M10.71 5.05A16 16 0 0 1 22.58 9"/><path d="M1.42 9a15.91 15.91 0 0 1 4.7-2.88"/><path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><line x1="12" y1="20" x2="12.01" y2="20"/></svg>' +
        '<div><strong>System Offline:</strong> Unable to reach the monitoring service right now. Check your connection and try again.</div>' +
        '</div>' +
        '<div class="mode-banner-actions">' +
        '<button type="button" id="btn-retry-live-off" class="banner-btn primary">Retry Connection</button>' +
        '<button type="button" id="btn-preview-demo" class="banner-btn">Preview Demo Data</button>' +
        '</div>';

      document.getElementById('btn-retry-live-off').addEventListener('click', function () {
        loadLiveData(false);
      });
      document.getElementById('btn-preview-demo').addEventListener('click', function () {
        state.snapshot = WQ.buildDemoSnapshot();
        renderAll();
      });
    }
  }

  function renderSensorCards() {
    const grid = document.getElementById('sensor-cards-grid');
    const snap = state.snapshot;
    const latest =
      snap.readings.length > 0 ? snap.readings[snap.readings.length - 1] : null;

    grid.innerHTML = WQ.PARAMETERS.map(function (meta) {
      const val = latest ? latest.values[meta.key] : null;
      const status = WQ.evaluateParameterStatus(meta.key, val, snap.thresholds);
      const trend = WQ.calculateTrend(snap.readings, meta.key);
      const isSelected = state.selectedParams.indexOf(meta.key) !== -1;

      const formattedVal =
        typeof val === 'number' && !Number.isNaN(val) ? val.toFixed(meta.decimals) : '—';

      let trendHtml = '<span>No trend data</span>';
      if (trend.direction === 'up') {
        trendHtml =
          '<svg viewBox="0 0 24 24" fill="none" stroke="#006199" stroke-width="2"><line x1="7" y1="17" x2="17" y2="7"/><polyline points="7 7 17 7 17 17"/></svg>' +
          '<span class="tabular-nums">+' +
          trend.delta.toFixed(meta.decimals) +
          ' vs prev</span>';
      } else if (trend.direction === 'down') {
        trendHtml =
          '<svg viewBox="0 0 24 24" fill="none" stroke="#006199" stroke-width="2"><line x1="7" y1="7" x2="17" y2="17"/><polyline points="17 7 17 17 7 17"/></svg>' +
          '<span class="tabular-nums">' +
          trend.delta.toFixed(meta.decimals) +
          ' vs prev</span>';
      } else if (trend.direction === 'flat') {
        trendHtml =
          '<svg viewBox="0 0 24 24" fill="none" stroke="#4b6b82" stroke-width="2"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg>' +
          '<span>Stable</span>';
      }

      const sourceHtml = meta.isAiPredicted
        ? '<span class="ai-badge"><span class="ai-pulse"></span>AI Predicted</span>'
        : '<span class="source-label">Physical Sensor</span>';

      return (
        '<button type="button" class="sensor-card' +
        (isSelected ? ' selected' : '') +
        (meta.isAiPredicted ? ' is-ai' : '') +
        '" data-param="' +
        meta.key +
        '" aria-pressed="' +
        isSelected +
        '">' +
        '<span class="card-shape" aria-hidden="true"></span>' +
        '<div class="sensor-card-top">' +
        '<div><h3 class="sensor-name">' +
        meta.label +
        '</h3>' +
        sourceHtml +
        '</div>' +
        statusBadgeHtml(status) +
        '</div>' +
        '<div class="sensor-card-bottom">' +
        '<div>' +
        '<div class="reading-row"><span class="reading-value tabular-nums">' +
        formattedVal +
        '</span><span class="reading-unit">' +
        meta.unit +
        '</span></div>' +
        '<div class="trend-row">' +
        trendHtml +
        '</div>' +
        '</div>' +
        '<div class="sparkline-box">' +
        WQ.renderSparklineSvg(snap.readings, meta.key, meta.color, meta.dashed) +
        '</div>' +
        '</div>' +
        '</button>'
      );
    }).join('');

    grid.querySelectorAll('.sensor-card').forEach(function (card) {
      card.addEventListener('click', function () {
        toggleParam(card.getAttribute('data-param'));
      });
      card.addEventListener('mousemove', function (e) {
        const rect = card.getBoundingClientRect();
        card.style.setProperty('--mx', e.clientX - rect.left + 'px');
        card.style.setProperty('--my', e.clientY - rect.top + 'px');
      });
    });
  }

  function renderOverallStatus() {
    const el = document.getElementById('overall-status-card');
    const snap = state.snapshot;
    const latest =
      snap.readings.length > 0 ? snap.readings[snap.readings.length - 1] : null;
    const summary = WQ.evaluateOverallStatus(latest, snap.thresholds);

    const metaMap = {
      normal: {
        cls: 'status-normal',
        label: 'Normal',
        desc: 'All monitored parameters are within configured thresholds.',
        icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>',
      },
      warning: {
        cls: 'status-warning',
        label: 'Warning',
        desc: 'One or more parameters are outside normal limits.',
        icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
      },
      critical: {
        cls: 'status-critical',
        label: 'Critical',
        desc: 'Critical threshold exceeded. Immediate inspection advised.',
        icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>',
      },
      unavailable: {
        cls: 'status-unavailable',
        label: 'Status Unavailable',
        desc: 'Insufficient sensor readings or threshold configuration to evaluate overall status.',
        icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
      },
    };

    const cfg = metaMap[summary.status];

    el.innerHTML =
      '<svg class="overall-status-wave" viewBox="0 0 200 80" preserveAspectRatio="none" aria-hidden="true">' +
      '<path d="M20,80 C70,20 120,65 200,10 L200,80 Z" fill="rgba(138, 207, 248, 0.28)" />' +
      '<path d="M80,80 C120,45 160,65 200,35 L200,80 Z" fill="rgba(244, 235, 108, 0.35)" />' +
      '</svg>' +
      '<div class="overall-left">' +
      '<span class="overall-badge ' +
      cfg.cls +
      '">' +
      cfg.icon +
      '<span>' +
      cfg.label +
      '</span></span>' +
      '<div><div class="overall-title">Overall Water Quality Status</div><p class="overall-desc">' +
      cfg.desc +
      '</p></div>' +
      '</div>' +
      '<div class="overall-counts">' +
      '<span class="count-chip"><span class="count-dot" style="background:#006199"></span>Normal: <strong class="tabular-nums">' +
      summary.counts.normal +
      '</strong></span>' +
      '<span class="count-chip"><span class="count-dot" style="background:#FFD444"></span>Warning: <strong class="tabular-nums">' +
      summary.counts.warning +
      '</strong></span>' +
      '<span class="count-chip"><span class="count-dot" style="background:#c0392b"></span>Critical: <strong class="tabular-nums">' +
      summary.counts.critical +
      '</strong></span>' +
      '<span class="section-note">' +
      (snap.thresholds ? 'Based on configured thresholds' : 'No thresholds set') +
      '</span>' +
      '</div>';
  }

  function renderAiInsightsPanel() {
    const el = document.getElementById('ai-insights-panel');
    if (!el) return;

    const snap = state.snapshot;
    if (!snap || snap.mode !== 'live' || !snap.backendReachable) {
      el.hidden = true;
      return;
    }

    el.hidden = false;

    const headerHtml =
      '<div class="ai-insights-header">' +
      '<div class="ai-insights-title-row">' +
      '<h2 class="card-title">Aqualytix AI Insights</h2>' +
      '<span class="ai-badge" style="margin-top:0"><span class="ai-pulse"></span>AI Assistant</span>' +
      (state.insightsData
        ? '<span class="tag tag-sky">Updated ' +
          escapeHtml(WQ.formatTimestamp(String(state.insightsData.generated_at).replace(' ', 'T'))) +
          '</span>'
        : '') +
      '</div>' +
      '<button type="button" id="btn-refresh-insights" class="va-secondary-btn"' +
      (state.insightsLoading ? ' disabled' : '') +
      '>' +
      (state.insightsLoading ? 'Updating...' : 'Refresh Insights') +
      '</button>' +
      '</div>';

    let bodyHtml = '';
    if (state.insightsLoading && !state.insightsData) {
      bodyHtml =
        '<p class="ai-insights-summary" style="color:var(--text-muted)">Analyzing latest water quality readings and trends...</p>';
    } else if (state.insightsError && !state.insightsData) {
      bodyHtml =
        '<p class="ai-insights-summary" style="color:#8c1d18">AI insights are temporarily unavailable. Try refreshing in a moment.</p>';
    } else if (state.insightsData && state.insightsData.insights) {
      const ins = state.insightsData.insights;
      const tips = Array.isArray(ins.preventive_tips) ? ins.preventive_tips : [];
      const alertRecs = Array.isArray(ins.alert_recommendations)
        ? ins.alert_recommendations
        : [];

      const alertsHtml = alertRecs.length
        ? alertRecs
            .map(function (r) {
              return (
                '<div class="ai-alert-rec"><strong>' +
                escapeHtml(r.parameter) +
                ':</strong> ' +
                escapeHtml(r.reason) +
                ' — <em>' +
                escapeHtml(r.action) +
                '</em></div>'
              );
            })
            .join('')
        : '<div style="font-size:12.5px;color:var(--text-muted)">No active alert recommendations — all sensors are stable.</div>';

      const tipsHtml = tips.length
        ? '<ul class="ai-tips-list">' +
          tips
            .map(function (t) {
              return '<li>' + escapeHtml(t) + '</li>';
            })
            .join('') +
          '</ul>'
        : '<div style="font-size:12.5px;color:var(--text-muted)">No extra preventive actions needed right now.</div>';

      bodyHtml =
        '<p class="ai-insights-summary">' +
        escapeHtml(ins.home_status_insight) +
        '</p>' +
        '<div class="ai-insights-grid">' +
        '<div class="ai-insight-box"><div class="ai-insight-box-title">Alert Recommendations</div>' +
        alertsHtml +
        '</div>' +
        '<div class="ai-insight-box"><div class="ai-insight-box-title">Preventive Tips</div>' +
        tipsHtml +
        '</div>' +
        '</div>';
    } else {
      bodyHtml =
        '<p class="ai-insights-summary" style="color:var(--text-muted)">Click Refresh Insights to generate an updated summary.</p>';
    }

    el.innerHTML = headerHtml + bodyHtml;

    const btn = document.getElementById('btn-refresh-insights');
    if (btn) {
      btn.addEventListener('click', function () {
        loadInsights(true);
      });
    }
  }

  async function loadInsights(forceRefresh) {
    if (state.insightsLoading) return;
    state.insightsLoading = true;
    state.insightsError = null;
    renderAiInsightsPanel();

    try {
      const res = await WQ.fetchInsights(Boolean(forceRefresh));
      state.insightsData = res;
      WQ.latestInsights = res;
      state.insightsError = null;
    } catch (err) {
      state.insightsError = err.message || 'Failed to reach /api/insights';
    } finally {
      state.insightsLoading = false;
      renderAiInsightsPanel();
    }
  }

  function renderCharts() {
    const snap = state.snapshot;
    const pillsEl = document.getElementById('param-pills');
    const demoTag = document.getElementById('chart-demo-tag');
    const axisBadge = document.getElementById('chart-axis-badge');
    const mainContainer = document.getElementById('main-chart-container');
    const legendEl = document.getElementById('main-chart-legend');
    const miniGrid = document.getElementById('mini-charts-grid');

    demoTag.hidden = snap.mode !== 'demo';

    if (state.selectedParams.length >= 3) {
      axisBadge.hidden = false;
      axisBadge.textContent = 'Normalized Scale (0–100%)';
    } else if (state.selectedParams.length === 2) {
      axisBadge.hidden = false;
      axisBadge.textContent = 'Dual Y-Axes';
    } else {
      axisBadge.hidden = true;
    }

    pillsEl.innerHTML = WQ.PARAMETERS.map(function (meta) {
      const active = state.selectedParams.indexOf(meta.key) !== -1;
      return (
        '<button type="button" class="param-pill' +
        (active ? ' active' : '') +
        '" data-param="' +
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
    }).join('');

    pillsEl.querySelectorAll('.param-pill').forEach(function (btn) {
      btn.addEventListener('click', function () {
        toggleParam(btn.getAttribute('data-param'));
      });
    });

    document.querySelectorAll('#time-range-group .range-btn').forEach(function (btn) {
      btn.classList.toggle('active', btn.getAttribute('data-range') === state.timeRange);
    });

    WQ.renderMainChart(
      mainContainer,
      legendEl,
      snap.readings,
      state.selectedParams,
      state.timeRange,
      snap.thresholds,
    );

    miniGrid.innerHTML = WQ.PARAMETERS.map(function (meta) {
      const tagHtml = meta.isAiPredicted
        ? '<span class="ai-badge" style="margin-top:0">AI Predicted</span>'
        : '<span class="section-note">' + meta.unit + '</span>';

      return (
        '<div class="mini-chart-card">' +
        '<div class="mini-chart-header">' +
        '<span class="mini-chart-title">' +
        meta.label +
        '</span>' +
        tagHtml +
        '</div>' +
        '<div class="mini-chart-canvas" id="mini-chart-' +
        meta.key +
        '"></div>' +
        '<div class="mini-chart-footer">' +
        '<span>' +
        (meta.dashed ? 'Dashed: AI output' : 'Solid: Sensor') +
        '</span>' +
        '<span>Last ' +
        state.timeRange +
        '</span>' +
        '</div>' +
        '</div>'
      );
    }).join('');

    WQ.PARAMETERS.forEach(function (meta) {
      const target = document.getElementById('mini-chart-' + meta.key);
      if (target) {
        WQ.renderMiniChart(target, snap.readings, meta, state.timeRange);
      }
    });
  }

  function renderAlertsPanel() {
    const el = document.getElementById('alerts-panel');
    const alerts = state.snapshot.alerts;

    let bodyHtml = '';
    if (!alerts.length) {
      bodyHtml =
        '<div class="empty-alerts">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>' +
        '<div class="empty-alerts-title">No active alerts</div>' +
        '<div class="empty-alerts-sub">No parameter threshold breaches detected.</div>' +
        '</div>';
    } else {
      bodyHtml =
        '<ul class="panel-list">' +
        alerts
          .map(function (a) {
            const isCrit = a.severity === 'critical';
            const icon = isCrit
              ? '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#c0392b" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>'
              : '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#b88600" stroke-width="2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>';
            return (
              '<li class="alert-item">' +
              icon +
              '<div class="alert-body">' +
              '<div class="alert-top">' +
              '<span class="alert-param">' +
              a.parameterName +
              '</span>' +
              '<span class="status-pill ' +
              (isCrit ? 'status-critical' : 'status-warning') +
              '">' +
              a.severity.toUpperCase() +
              '</span>' +
              '</div>' +
              '<p class="alert-desc">' +
              a.description +
              '</p>' +
              '<div class="alert-time tabular-nums">' +
              WQ.formatTimestamp(a.timestamp) +
              '</div>' +
              '</div>' +
              '</li>'
            );
          })
          .join('') +
        '</ul>';
    }

    el.innerHTML =
      '<div class="panel-header">' +
      '<div class="panel-title-wrap">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>' +
      '<h2 class="card-title">Alerts & Notifications</h2>' +
      '</div>' +
      '<span class="panel-count tabular-nums">' +
      alerts.length +
      '</span>' +
      '</div>' +
      bodyHtml;
  }

  function renderHealthPanel() {
    const el = document.getElementById('health-panel');
    const items = state.snapshot.systemHealth;

    const map = {
      online: { cls: 'status-normal', label: 'Online' },
      active: { cls: 'status-normal', label: 'Active' },
      offline: { cls: 'status-critical', label: 'Offline' },
      inactive: { cls: 'status-warning', label: 'Partial' },
      unknown: { cls: 'status-unavailable', label: 'Waiting' },
    };

    el.innerHTML =
      '<div class="panel-header">' +
      '<div class="panel-title-wrap">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="4" width="16" height="16" rx="2"/><rect x="9" y="9" width="6" height="6"/><line x1="9" y1="1" x2="9" y2="4"/><line x1="15" y1="1" x2="15" y2="4"/><line x1="9" y1="20" x2="9" y2="23"/><line x1="15" y1="20" x2="15" y2="23"/><line x1="20" y1="9" x2="23" y2="9"/><line x1="20" y1="14" x2="23" y2="14"/><line x1="1" y1="9" x2="4" y2="9"/><line x1="1" y1="14" x2="4" y2="14"/></svg>' +
      '<h2 class="card-title">Hardware & Sensor Health</h2>' +
      '</div>' +
      '<span class="section-note">' +
      items.length +
      ' components</span>' +
      '</div>' +
      '<ul class="panel-list">' +
      items
        .map(function (item) {
          const st = map[item.status] || map.unknown;
          return (
            '<li class="panel-list-item">' +
            '<div><strong>' +
            item.name +
            '</strong>' +
            (item.detail ? '<div class="section-note">' + escapeHtml(item.detail) + '</div>' : '') +
            '</div>' +
            '<span class="status-pill ' +
            st.cls +
            '"><span class="dot"></span>' +
            st.label +
            '</span>' +
            '</li>'
          );
        })
        .join('') +
      '</ul>';
  }

  function renderCalibrationPanel() {
    const el = document.getElementById('calibration-panel');
    const items = state.snapshot.calibrations;

    const map = {
      calibrated: { cls: 'status-normal', label: 'Calibrated' },
      due: { cls: 'status-warning', label: 'Due' },
      unknown: { cls: 'status-unavailable', label: 'Unknown' },
    };

    el.innerHTML =
      '<div class="panel-header">' +
      '<div class="panel-title-wrap">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/></svg>' +
      '<h2 class="card-title">Sensor Calibration Status</h2>' +
      '</div>' +
      '<span class="section-note">Physical sensors</span>' +
      '</div>' +
      '<table class="cal-table">' +
      '<thead><tr><th>Sensor</th><th>Status</th><th>Calibration</th></tr></thead>' +
      '<tbody>' +
      items
        .map(function (c) {
          const st = map[c.status] || map.unknown;
          const infoText = c.detail || WQ.formatDateOnly(c.lastCalibratedAt);
          return (
            '<tr>' +
            '<td><strong>' +
            c.sensorName +
            '</strong></td>' +
            '<td><span class="status-pill ' +
            st.cls +
            '"><span class="dot"></span>' +
            st.label +
            '</span></td>' +
            '<td class="tabular-nums" style="color:var(--text-muted);font-size:11.5px">' +
            escapeHtml(infoText) +
            '</td>' +
            '</tr>'
          );
        })
        .join('') +
      '</tbody>' +
      '</table>';
  }

  function renderAll() {
    if (!state.snapshot) return;
    renderHeaderAndBanner();
    renderSensorCards();
    renderOverallStatus();
    renderAiInsightsPanel();
    renderCharts();
    renderAlertsPanel();
    renderHealthPanel();
    renderCalibrationPanel();
  }

  function toggleParam(key) {
    const idx = state.selectedParams.indexOf(key);
    if (idx !== -1) {
      state.selectedParams.splice(idx, 1);
    } else {
      state.selectedParams.push(key);
    }
    renderSensorCards();
    renderCharts();
  }

  async function loadLiveData(silent) {
    const refreshBtn = document.getElementById('refresh-btn');
    if (!silent) {
      state.isRefreshing = true;
      if (refreshBtn) refreshBtn.classList.add('spinning');
    }

    try {
      const snap = await WQ.fetchLiveSnapshot();
      state.error = null;
      state.snapshot = snap;
      renderAll();

      // Trigger Groq insights automatically on first load or when a new cycle arrives
      const latestCycleId =
        snap.readings.length > 0 ? snap.readings[snap.readings.length - 1].cycleId : null;
      const models = (snap.health && snap.health.models) || {};
      if (
        models.insights_ready &&
        (state.lastInsightsCycleId === undefined ||
          state.lastInsightsCycleId !== latestCycleId)
      ) {
        state.lastInsightsCycleId = latestCycleId;
        loadInsights(false);
      }
    } catch (err) {
      state.error = err.message || 'Backend unreachable';
      if (!silent || !state.snapshot || state.snapshot.mode === 'live') {
        state.snapshot = WQ.buildOfflineSnapshot();
        renderAll();
      }
    } finally {
      if (!silent) {
        state.isRefreshing = false;
        if (refreshBtn) refreshBtn.classList.remove('spinning');
      }
    }
  }

  function startHomePolling() {
    stopHomePolling();
    state.pollTimer = global.setInterval(function () {
      if (
        state.activeRoute === 'home' &&
        state.snapshot &&
        state.snapshot.mode === 'live'
      ) {
        loadLiveData(true);
      }
    }, 5000);
  }

  function stopHomePolling() {
    if (state.pollTimer) {
      global.clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
  }

  function setActiveRoute(route) {
    const prevRoute = state.activeRoute;
    const normalized =
      route === 'visual-analysis'
        ? 'visual-analysis'
        : route === 'historical-data'
          ? 'historical-data'
          : 'home';

    // CRITICAL: When leaving Visual Analysis, immediately power OFF ESP32-CAM relay D8
    if (
      prevRoute === 'visual-analysis' &&
      normalized !== 'visual-analysis' &&
      typeof WQ.leaveVisualAnalysis === 'function'
    ) {
      WQ.leaveVisualAnalysis();
    }

    if (
      prevRoute === 'historical-data' &&
      normalized !== 'historical-data' &&
      typeof WQ.leaveHistoricalPage === 'function'
    ) {
      WQ.leaveHistoricalPage();
    }

    state.activeRoute = normalized;

    const homeView = document.getElementById('home-view');
    const histView = document.getElementById('historical-data-view');
    const vaView = document.getElementById('visual-analysis-view');
    const titleEl = document.getElementById('page-title');
    const subtitleEl = document.getElementById('page-subtitle');

    if (homeView) homeView.hidden = normalized !== 'home';
    if (histView) histView.hidden = normalized !== 'historical-data';
    if (vaView) vaView.hidden = normalized !== 'visual-analysis';

    if (normalized === 'visual-analysis') {
      if (titleEl) titleEl.textContent = 'Visual & Image Analysis';
      if (subtitleEl) subtitleEl.textContent = 'Live underwater camera feed & AI visual inspection';
      if (typeof WQ.initVisualAnalysis === 'function') {
        WQ.initVisualAnalysis();
      }
    } else if (normalized === 'historical-data') {
      if (titleEl) titleEl.textContent = 'Historical Data & Forecasting';
      if (subtitleEl) {
        subtitleEl.textContent =
          'Explore historical water quality readings, analyze trends, and view 3-day AI forecasts.';
      }
      if (typeof WQ.initHistoricalPage === 'function') {
        WQ.initHistoricalPage();
      }
    } else {
      if (titleEl) titleEl.textContent = 'Water Quality Monitoring';
      if (subtitleEl) subtitleEl.textContent = 'Real-time water quality overview';
      if (prevRoute !== 'home') {
        loadLiveData(true);
      }
    }

    document.querySelectorAll('.sidebar-nav a[data-route]').forEach(function (link) {
      const isCurrent = link.getAttribute('data-route') === normalized;
      link.classList.toggle('active', isCurrent);
      if (isCurrent) {
        link.setAttribute('aria-current', 'page');
      } else {
        link.removeAttribute('aria-current');
      }
    });
  }

  function handleGlobalRefresh() {
    if (state.activeRoute === 'historical-data' && typeof WQ.initHistoricalPage === 'function') {
      WQ.initHistoricalPage();
    } else if (state.activeRoute === 'visual-analysis' && typeof WQ.refreshVisualAnalysis === 'function') {
      WQ.refreshVisualAnalysis();
    } else {
      loadLiveData(false);
    }
  }

  function init() {
    const sidebar = document.getElementById('sidebar');
    const backdrop = document.getElementById('sidebar-backdrop');
    const openBtn = document.getElementById('open-sidebar-btn');
    const closeBtn = document.getElementById('close-sidebar-btn');

    function openMenu() {
      sidebar.classList.add('open');
      backdrop.hidden = false;
    }

    function closeMenu() {
      sidebar.classList.remove('open');
      backdrop.hidden = true;
    }

    openBtn.addEventListener('click', openMenu);
    closeBtn.addEventListener('click', closeMenu);
    backdrop.addEventListener('click', closeMenu);

    document.querySelectorAll('.sidebar-nav a[data-route]').forEach(function (link) {
      link.addEventListener('click', function (e) {
        e.preventDefault();
        const route = link.getAttribute('data-route');
        global.location.hash = route;
        setActiveRoute(route);
        closeMenu();
      });
    });

    global.addEventListener('hashchange', function () {
      const hashRoute = global.location.hash.replace('#', '');
      setActiveRoute(hashRoute);
    });

    document.getElementById('refresh-btn').addEventListener('click', handleGlobalRefresh);

    document.querySelectorAll('#time-range-group .range-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.timeRange = btn.getAttribute('data-range');
        renderCharts();
      });
    });

    let resizeTimer = null;
    global.addEventListener('resize', function () {
      global.clearTimeout(resizeTimer);
      resizeTimer = global.setTimeout(function () {
        if (state.snapshot && state.activeRoute === 'home') renderCharts();
      }, 150);
    });

    // Always turn off ESP32-CAM relay if the user closes/reloads the browser tab
    global.addEventListener('beforeunload', function () {
      if (state.activeRoute === 'visual-analysis') {
        WQ.closeVisualStreamBeacon();
      }
    });

    const initialRoute = global.location.hash.replace('#', '');
    setActiveRoute(initialRoute);
    loadLiveData(false);
    startHomePolling();
  }

  WQ.syncHeaderFromStatus = function (st) {
    if (!st || !st.latest_cycle) return;
    const c = st.latest_cycle;
    const lastUpdated = document.getElementById('last-updated-value');
    const battPill = document.getElementById('battery-pill');
    const battLabel = document.getElementById('battery-label');
    const pill = document.getElementById('connection-pill');
    const label = document.getElementById('connection-label');

    if (lastUpdated && c.recorded_at) {
      lastUpdated.textContent = WQ.formatTimestamp(String(c.recorded_at).replace(' ', 'T'));
    }
    if (battPill && battLabel && c.battery && typeof c.battery.percent === 'number') {
      battPill.hidden = false;
      battPill.className =
        'connection-pill battery-pill' + (c.battery.percent < 20 ? ' low' : '');
      battLabel.textContent =
        'Battery: ' + c.battery.voltage.toFixed(2) + 'V (' + c.battery.percent + '%)';
    }
    if (pill && label) {
      pill.className = 'connection-pill online';
      label.textContent = 'Online';
    }
  };

  document.addEventListener('DOMContentLoaded', init);
})(window);
