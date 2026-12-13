(function (global) {
  'use strict';

  const WQ = (global.WQ = global.WQ || {});

  const vaState = {
    mode: 'live', // 'live' | 'demo'
    // 'idle' | 'analyzing' | 'complete' | 'empty' | 'error'
    status: 'idle',
    errorMessage: '',
    streamOpen: false,
    frameCounter: 0,
    lastFrameAt: null,
    analyses: [],
    selectedId: null,
    activeResult: null,
    showAnnotated: true,
    visualInsight: null,
    pendingBaselineId: null,
    captureStartedAt: 0,
    pollTimer: null,
    demoTimer: null,
    demoCameraConnected: true,
    shellMountedMode: null,
  };

  function escapeHtml(text) {
    return String(text || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function stopPolling() {
    if (vaState.pollTimer) {
      global.clearInterval(vaState.pollTimer);
      vaState.pollTimer = null;
    }
    if (vaState.demoTimer) {
      global.clearTimeout(vaState.demoTimer);
      vaState.demoTimer = null;
    }
  }

  function setLiveImageStreaming(active) {
    const img = document.getElementById('va-live-img');
    const placeholder = document.getElementById('va-stream-placeholder');
    const liveBadge = document.getElementById('va-live-badge');
    const analyzeBtn = document.getElementById('va-analyze-btn');
    const toggleBtn = document.getElementById('va-toggle-stream-btn');

    if (img) {
      if (active) {
        img.src = WQ.getStreamUrl();
        img.hidden = false;
      } else {
        img.removeAttribute('src');
        img.hidden = true;
      }
    }
    if (placeholder) placeholder.hidden = active;
    if (liveBadge) liveBadge.hidden = !active;
    if (analyzeBtn) {
      analyzeBtn.disabled = !active || vaState.status === 'analyzing';
    }
    if (toggleBtn) {
      toggleBtn.textContent = active ? 'Pause Camera' : 'Resume Camera';
    }
  }

  function mountLiveShell() {
    const root = document.getElementById('visual-analysis-view');
    if (!root) return;

    vaState.shellMountedMode = 'live';
    root.innerHTML =
      '<!-- Top Compact Status Cards -->' +
      '<div id="va-status-row" class="va-status-row"></div>' +

      '<!-- Two-Column Analysis Workspace -->' +
      '<div class="va-workspace-grid">' +
      '<!-- Left Panel: Live ESP32-CAM Feed (kept stable across status polls) -->' +
      '<section class="card va-panel" aria-label="Live Camera Feed">' +
      '<div class="va-panel-header">' +
      '<div class="chart-title-row">' +
      '<h2 class="card-title">Live Camera Feed</h2>' +
      '<span class="tag tag-sky">Live Camera</span>' +
      '</div>' +
      '<button type="button" id="va-toggle-stream-btn" class="va-secondary-btn">Pause Camera</button>' +
      '</div>' +
      '<div class="va-viewport">' +
      '<img id="va-live-img" alt="Underwater Live Camera Feed" />' +
      '<div id="va-stream-placeholder" class="va-empty-state" hidden>' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>' +
      '<div class="va-empty-title">Camera in Standby</div>' +
      '<div class="va-empty-sub">Click "Resume Camera" to start the live underwater feed.</div>' +
      '</div>' +
      '<span id="va-live-badge" class="va-live-badge"><span class="va-live-dot"></span>LIVE</span>' +
      '<div class="va-cam-meta">' +
      '<span>Underwater Camera Feed</span>' +
      '<span id="va-cam-frame-meta" class="tabular-nums">Connecting...</span>' +
      '</div>' +
      '</div>' +
      '<div class="va-actions-row">' +
      '<button type="button" id="va-analyze-btn" class="va-primary-btn">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>' +
      '<span id="va-analyze-btn-label">Analyze Current Frame</span>' +
      '</button>' +
      '<span id="va-capture-note" class="section-note">Captures a high-resolution frame for AI visual inspection</span>' +
      '</div>' +
      '</section>' +

      '<!-- Right Panel: YOLO AI Analysis Result -->' +
      '<section id="va-result-panel" class="card va-panel" aria-label="AI Analysis Result"></section>' +
      '</div>' +

      '<!-- Detection Summary & Groq Visual Insight -->' +
      '<section id="va-summary-panel" class="card va-panel" aria-label="Detection Summary"></section>' +

      '<!-- Recent Analyses from SQLite -->' +
      '<section id="va-recent-panel" class="card va-panel" aria-label="Recent Analyses"></section>';

    const analyzeBtn = document.getElementById('va-analyze-btn');
    if (analyzeBtn) {
      analyzeBtn.addEventListener('click', triggerLiveCapture);
    }

    const toggleBtn = document.getElementById('va-toggle-stream-btn');
    if (toggleBtn) {
      toggleBtn.addEventListener('click', async function () {
        if (vaState.streamOpen) {
          vaState.streamOpen = false;
          setLiveImageStreaming(false);
          try {
            await WQ.closeVisualStream();
          } catch (e) {}
        } else {
          vaState.streamOpen = true;
          try {
            await WQ.openVisualStream();
          } catch (e) {}
          setLiveImageStreaming(true);
        }
        updateLivePanels();
      });
    }
  }

  function updateLivePanels() {
    if (vaState.mode !== 'live') return;

    // 1. Status row
    const statusRow = document.getElementById('va-status-row');
    if (statusRow) {
      let camStatusText = 'Standby';
      let camBadgeCls = 'status-unavailable';
      if (vaState.streamOpen) {
        if (vaState.frameCounter > 0) {
          camStatusText = 'Streaming';
          camBadgeCls = 'status-normal';
        } else {
          camStatusText = 'Connecting...';
          camBadgeCls = 'status-warning';
        }
      }

      statusRow.innerHTML =
        '<div class="va-stat-card">' +
        '<div><div class="va-stat-label">Camera Status</div><div class="va-stat-value">' +
        camStatusText +
        '</div></div>' +
        '<span class="status-pill ' +
        camBadgeCls +
        '"><span class="dot"></span>' +
        (vaState.streamOpen ? 'Active' : 'Standby') +
        '</span>' +
        '</div>' +
        '<div class="va-stat-card">' +
        '<div><div class="va-stat-label">Last Frame</div><div class="va-stat-value tabular-nums">' +
        (vaState.lastFrameAt ? escapeHtml(vaState.lastFrameAt) : 'Waiting...') +
        '</div></div>' +
        '<span class="tag tag-sky">Live Feed</span>' +
        '</div>';
    }

    const frameMeta = document.getElementById('va-cam-frame-meta');
    if (frameMeta) {
      frameMeta.textContent = vaState.lastFrameAt
        ? vaState.lastFrameAt
        : 'Connecting...';
    }

    const analyzeBtn = document.getElementById('va-analyze-btn');
    const analyzeLabel = document.getElementById('va-analyze-btn-label');
    if (analyzeBtn) {
      analyzeBtn.disabled = !vaState.streamOpen || vaState.status === 'analyzing';
    }
    if (analyzeLabel) {
      analyzeLabel.textContent =
        vaState.status === 'analyzing'
          ? 'Analyzing Frame...'
          : 'Analyze Current Frame';
    }

    // 2. Result Panel
    const resultPanel = document.getElementById('va-result-panel');
    if (resultPanel) {
      resultPanel.innerHTML = buildLiveResultPanelHtml();
      const retryBtn = document.getElementById('va-retry-btn');
      if (retryBtn) retryBtn.addEventListener('click', triggerLiveCapture);
      const toggleAnnBtn = document.getElementById('va-toggle-ann-btn');
      if (toggleAnnBtn) {
        toggleAnnBtn.addEventListener('click', function () {
          vaState.showAnnotated = !vaState.showAnnotated;
          updateLivePanels();
        });
      }
    }

    // 3. Summary + Groq Visual Assessment Panel
    const summaryPanel = document.getElementById('va-summary-panel');
    if (summaryPanel) {
      summaryPanel.innerHTML = buildLiveSummaryHtml();
    }

    // 4. Recent Analyses Panel
    const recentPanel = document.getElementById('va-recent-panel');
    if (recentPanel) {
      recentPanel.innerHTML = buildLiveRecentHtml();
      recentPanel.querySelectorAll('.va-thumb-card').forEach(function (card) {
        card.addEventListener('click', function () {
          const id = Number(card.getAttribute('data-analysis-id'));
          const found = vaState.analyses.find(function (a) {
            return a.id === id;
          });
          if (!found) return;
          vaState.selectedId = found.id;
          vaState.activeResult = found;
          vaState.status = found.total_detections === 0 ? 'empty' : 'complete';
          updateLivePanels();
        });
      });
    }
  }

  function buildLiveResultPanelHtml() {
    let statusPill =
      '<span class="status-pill status-unavailable"><span class="dot"></span>Waiting</span>';
    let bodyHtml = '';
    let toggleHtml = '';

    if (vaState.status === 'idle') {
      bodyHtml =
        '<div class="va-empty-state">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>' +
        '<div class="va-empty-title">Analyzed Image Preview</div>' +
        '<div class="va-empty-sub">Click "Analyze Current Frame" to capture an underwater image and detect debris.</div>' +
        '</div>';
    } else if (vaState.status === 'analyzing') {
      statusPill =
        '<span class="status-pill status-warning"><span class="dot"></span>Analyzing</span>';
      bodyHtml =
        '<div class="va-empty-state">' +
        '<div class="va-spinner"></div>' +
        '<div class="va-empty-title">Analyzing Frame...</div>' +
        '<div class="va-empty-sub">Capturing image and scanning for underwater debris.</div>' +
        '</div>';
    } else if (vaState.status === 'error') {
      statusPill =
        '<span class="status-pill status-critical"><span class="dot"></span>Analysis Failed</span>';
      bodyHtml =
        '<div class="va-empty-state">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="#c0392b" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>' +
        '<div class="va-empty-title" style="color:#8c1d18">Analysis Did Not Complete</div>' +
        '<div class="va-empty-sub">' +
        escapeHtml(
          vaState.errorMessage ||
            'Unable to capture a frame right now. Please make sure the camera is active and try again.',
        ) +
        '</div>' +
        '<button type="button" id="va-retry-btn" class="va-secondary-btn" style="margin-top:10px">Retry Analysis</button>' +
        '</div>';
    } else if (vaState.activeResult) {
      const res = vaState.activeResult;
      const isZero = res.total_detections === 0;
      const hasAnnotated = Boolean(res.annotated_filename);
      const useAnnotated = vaState.showAnnotated && hasAnnotated;
      const imgUrl = WQ.getAnalysisImageUrl(res.id, useAnnotated) + '?v=' + res.id;

      statusPill = isZero
        ? '<span class="status-pill status-normal"><span class="dot"></span>Clear (0 Objects)</span>'
        : '<span class="status-pill status-warning"><span class="dot"></span>' +
          res.total_detections +
          ' Debris Detected</span>';

      if (hasAnnotated) {
        toggleHtml =
          '<button type="button" id="va-toggle-ann-btn" class="va-secondary-btn" style="padding:4px 10px;font-size:11px">' +
          (useAnnotated ? 'Show Original' : 'Show Detections') +
          '</button>';
      }

      bodyHtml =
        '<img src="' +
        imgUrl +
        '" alt="Analyzed Underwater Photo #' +
        res.id +
        '" />' +
        '<div class="va-cam-meta">' +
        '<span>Inspection #' +
        res.id +
        (useAnnotated ? ' • Annotated' : ' • Original') +
        '</span>' +
        '<span class="tabular-nums">' +
        escapeHtml(res.captured_at) +
        '</span>' +
        '</div>';
    }

    return (
      '<div class="va-panel-header">' +
      '<div class="chart-title-row">' +
      '<h2 class="card-title">AI Analysis Result</h2>' +
      '<span class="tag tag-sky">AI Inspection</span>' +
      toggleHtml +
      '</div>' +
      statusPill +
      '</div>' +
      '<div class="va-viewport">' +
      bodyHtml +
      '</div>'
    );
  }

  function buildLiveSummaryHtml() {
    const res = vaState.activeResult;
    const hasResult =
      (vaState.status === 'complete' || vaState.status === 'empty') && res;

    const countVal = hasResult ? String(res.total_detections) : '—';
    const classes = hasResult && Array.isArray(res.detected_classes) ? res.detected_classes : [];
    const catVal = hasResult
      ? classes.length > 0
        ? classes
            .map(function (c) {
              return c.class_name + ' (×' + c.count + ')';
            })
            .join(', ')
        : 'None (Clean Water)'
      : '—';
    const tsVal = hasResult ? res.captured_at : '—';

    const chipsHtml =
      hasResult && classes.length > 0
        ? '<div class="va-debris-chips">' +
          classes
            .map(function (c) {
              return (
                '<span class="va-debris-chip" title="' +
                escapeHtml(c.description) +
                '"><strong>' +
                escapeHtml(c.class_name) +
                '</strong> ×' +
                c.count +
                '</span>'
              );
            })
            .join('') +
          '</div>'
        : '';

    const vi = vaState.visualInsight;
    const groqVisualHtml = vi
      ? '<div class="ai-insight-box" style="margin-top:14px">' +
        '<div class="ai-insight-box-title">AI Visual Risk Assessment • Risk: ' +
        escapeHtml(vi.risk_level) +
        '</div>' +
        '<div style="font-size:12.5px;line-height:1.5"><strong>Impact:</strong> ' +
        escapeHtml(vi.environmental_impact) +
        '<br/><strong>Recommended Action:</strong> ' +
        escapeHtml(vi.recommended_action) +
        '</div>' +
        '</div>'
      : '';

    return (
      '<div class="va-panel-header">' +
      '<h2 class="card-title">Detection Summary</h2>' +
      '<span class="tag tag-sky">Latest Result</span>' +
      '</div>' +
      '<div class="va-summary-grid">' +
      '<div class="va-summary-item">' +
      '<div class="va-stat-label">Detected Objects</div>' +
      '<div class="va-stat-value tabular-nums">' +
      countVal +
      '</div>' +
      '</div>' +
      '<div class="va-summary-item">' +
      '<div class="va-stat-label">Detected Categories</div>' +
      '<div class="va-stat-value" style="font-size:13px">' +
      escapeHtml(catVal) +
      '</div>' +
      '</div>' +
      '<div class="va-summary-item">' +
      '<div class="va-stat-label">Capture Timestamp</div>' +
      '<div class="va-stat-value tabular-nums" style="font-size:13px">' +
      escapeHtml(tsVal) +
      '</div>' +
      '</div>' +
      '</div>' +
      chipsHtml +
      groqVisualHtml
    );
  }

  function buildLiveRecentHtml() {
    if (!vaState.analyses.length) {
      return (
        '<div class="va-panel-header">' +
        '<h2 class="card-title">Recent Analyses</h2>' +
        '<span class="section-note">Capture history</span>' +
        '</div>' +
        '<div class="section-note" style="padding:12px 0">No analysis photos have been captured yet.</div>'
      );
    }

    const cards = vaState.analyses
      .map(function (item) {
        const isActive = vaState.selectedId === item.id;
        const thumbUrl = WQ.getAnalysisImageUrl(item.id, Boolean(item.annotated_filename));
        return (
          '<button type="button" class="va-thumb-card' +
          (isActive ? ' active' : '') +
          '" data-analysis-id="' +
          item.id +
          '">' +
          '<div class="va-thumb-img">' +
          '<img src="' +
          thumbUrl +
          '" alt="Capture #' +
          item.id +
          '" loading="lazy" onerror="this.style.visibility=\'hidden\'" />' +
          '</div>' +
          '<div class="va-thumb-meta">' +
          '<span class="va-thumb-time tabular-nums">' +
          escapeHtml(item.captured_at) +
          '</span>' +
          '<span class="va-thumb-count tabular-nums">' +
          item.total_detections +
          ' obj</span>' +
          '</div>' +
          '</button>'
        );
      })
      .join('');

    return (
      '<div class="va-panel-header">' +
      '<h2 class="card-title">Recent Analyses</h2>' +
      '<span class="section-note">Select a previous capture to inspect results</span>' +
      '</div>' +
      '<div class="va-recent-grid">' +
      cards +
      '</div>'
    );
  }

  async function refreshAnalysesList(selectLatest) {
    try {
      const payload = await WQ.fetchAnalyses(12);
      vaState.analyses = Array.isArray(payload.analyses) ? payload.analyses : [];
      if (selectLatest && vaState.analyses.length > 0) {
        const latest = vaState.analyses[0];
        vaState.selectedId = latest.id;
        vaState.activeResult = latest;
        vaState.status = latest.total_detections === 0 ? 'empty' : 'complete';
      }
    } catch (e) {}
  }

  function refreshGroqVisualInsight() {
    WQ.fetchInsights(false)
      .then(function (res) {
        WQ.latestInsights = res;
        if (res && res.insights && res.insights.visual_analysis_insight) {
          vaState.visualInsight = res.insights.visual_analysis_insight;
          updateLivePanels();
        }
      })
      .catch(function () {});
  }

  async function triggerLiveCapture() {
    if (vaState.mode !== 'live') {
      triggerSimulatedAnalysis();
      return;
    }

    vaState.pendingBaselineId = vaState.analyses.length > 0 ? vaState.analyses[0].id : 0;
    vaState.captureStartedAt = Date.now();
    vaState.status = 'analyzing';
    vaState.errorMessage = '';
    updateLivePanels();

    try {
      await WQ.requestPhotoCapture();
    } catch (err) {
      vaState.status = 'error';
      vaState.errorMessage = err.message || 'Failed to send capture request.';
      updateLivePanels();
    }
  }

  async function pollVisualStatus() {
    try {
      const st = await WQ.fetchStatus();
      vaState.frameCounter = st.frame_counter || 0;
      vaState.lastFrameAt = st.last_frame_at || null;
      if (typeof WQ.syncHeaderFromStatus === 'function') {
        WQ.syncHeaderFromStatus(st);
      }

      const latest = st.latest_analysis;
      if (latest) {
        const latestKnownId = vaState.analyses.length > 0 ? vaState.analyses[0].id : 0;
        const isBrandNew = latest.id > latestKnownId;

        if (vaState.status === 'analyzing' && latest.id > (vaState.pendingBaselineId || 0)) {
          await refreshAnalysesList(true);
          vaState.pendingBaselineId = null;
          refreshGroqVisualInsight();
        } else if (isBrandNew) {
          await refreshAnalysesList(vaState.selectedId === null);
          refreshGroqVisualInsight();
        }
      }

      // Timeout guard if ESP32-CAM doesn't upload a photo within 30 seconds
      if (
        vaState.status === 'analyzing' &&
        Date.now() - vaState.captureStartedAt > 30000
      ) {
        vaState.status = 'error';
        vaState.errorMessage =
          'Timed out waiting for the captured photo. Ensure the camera is active and try again.';
      }

      updateLivePanels();
    } catch (e) {}
  }

  // ================= Offline Demo Fallback =================
  function renderDemoVisualAnalysis() {
    const root = document.getElementById('visual-analysis-view');
    if (!root) return;
    vaState.shellMountedMode = 'demo';

    const demo = WQ.VISUAL_DEMO;
    const camBadgeClass = vaState.demoCameraConnected ? 'status-normal' : 'status-critical';
    const camBadgeText = vaState.demoCameraConnected ? 'Connected' : 'Disconnected';
    const res = vaState.activeResult;
    const hasResult = (vaState.status === 'complete' || vaState.status === 'empty') && res;

    let resultBody =
      '<div class="va-empty-state"><div class="va-empty-title">Demo Preview</div><div class="va-empty-sub">Connect to the monitoring service for live camera and AI inspection.</div></div>';
    if (vaState.status === 'analyzing') {
      resultBody =
        '<div class="va-empty-state"><div class="va-spinner"></div><div class="va-empty-title">Simulating Analysis...</div></div>';
    } else if (hasResult) {
      const boxesHtml = (res.detections || [])
        .map(function (d) {
          return (
            '<div class="va-bbox" style="left:' +
            d.x +
            '%;top:' +
            d.y +
            '%;width:' +
            d.w +
            '%;height:' +
            d.h +
            '%;border-color:' +
            d.color +
            '"><span class="va-bbox-label" style="background:' +
            d.color +
            '">' +
            d.label +
            '</span></div>'
          );
        })
        .join('');
      resultBody = '<img src="' + res.image + '" alt="Demo analyzed frame" />' + boxesHtml;
    }

    root.innerHTML =
      '<div class="mode-banner demo">' +
      '<div class="mode-banner-msg">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>' +
      '<div><strong>Demo Visual Mode (Offline):</strong> Displaying local sample underwater captures.</div>' +
      '</div>' +
      '<div class="mode-banner-actions"><button type="button" id="va-retry-backend-btn" class="banner-btn primary">Reconnect Live</button></div>' +
      '</div>' +
      '<div class="va-status-row">' +
      '<div class="va-stat-card"><div><div class="va-stat-label">Camera Status</div><div class="va-stat-value">' +
      camBadgeText +
      '</div></div><span class="status-pill ' +
      camBadgeClass +
      '"><span class="dot"></span>' +
      camBadgeText +
      '</span></div>' +
      '<div class="va-stat-card"><div><div class="va-stat-label">Last Frame</div><div class="va-stat-value tabular-nums">' +
      demo.lastFrameTimestamp +
      '</div></div><span class="tag tag-lime">Demo</span></div>' +
      '</div>' +
      '<div class="va-workspace-grid">' +
      '<section class="card va-panel"><div class="va-panel-header"><h2 class="card-title">Live Camera Feed (Demo)</h2></div>' +
      '<div class="va-viewport"><img src="' +
      demo.liveFeedImage +
      '" alt="Demo ROV feed" /></div>' +
      '<div class="va-actions-row"><button type="button" id="va-demo-analyze-btn" class="va-primary-btn">Analyze Current Frame (Demo)</button></div></section>' +
      '<section class="card va-panel"><div class="va-panel-header"><h2 class="card-title">AI Analysis Result (Demo)</h2></div>' +
      '<div class="va-viewport">' +
      resultBody +
      '</div></section>' +
      '</div>';

    const retryBackend = document.getElementById('va-retry-backend-btn');
    if (retryBackend) retryBackend.addEventListener('click', WQ.initVisualAnalysis);
    const demoBtn = document.getElementById('va-demo-analyze-btn');
    if (demoBtn) demoBtn.addEventListener('click', triggerSimulatedAnalysis);
  }

  function triggerSimulatedAnalysis() {
    if (vaState.demoTimer) global.clearTimeout(vaState.demoTimer);
    vaState.status = 'analyzing';
    renderDemoVisualAnalysis();
    vaState.demoTimer = global.setTimeout(function () {
      const demo = WQ.VISUAL_DEMO.currentFrameAnalysis;
      vaState.activeResult = demo;
      vaState.selectedId = demo.id;
      vaState.status = demo.detections.length === 0 ? 'empty' : 'complete';
      renderDemoVisualAnalysis();
    }, 700);
  }

  // ================= Public Lifecycle Hooks =================
  WQ.initVisualAnalysis = async function () {
    stopPolling();
    vaState.errorMessage = '';

    try {
      await WQ.openVisualStream();
      vaState.mode = 'live';
      vaState.streamOpen = true;
      mountLiveShell();
      setLiveImageStreaming(true);

      await refreshAnalysesList(true);
      if (
        WQ.latestInsights &&
        WQ.latestInsights.insights &&
        WQ.latestInsights.insights.visual_analysis_insight
      ) {
        vaState.visualInsight = WQ.latestInsights.insights.visual_analysis_insight;
      } else {
        refreshGroqVisualInsight();
      }

      await pollVisualStatus();
      vaState.pollTimer = global.setInterval(pollVisualStatus, 2000);
    } catch (err) {
      vaState.mode = 'demo';
      vaState.streamOpen = false;
      renderDemoVisualAnalysis();
    }
  };

  WQ.refreshVisualAnalysis = function () {
    if (vaState.mode === 'live') {
      refreshAnalysesList(false).then(pollVisualStatus);
    } else {
      WQ.initVisualAnalysis();
    }
  };

  WQ.leaveVisualAnalysis = function () {
    stopPolling();
    setLiveImageStreaming(false);
    if (vaState.streamOpen) {
      vaState.streamOpen = false;
      WQ.closeVisualStream().catch(function () {});
    }
  };
})(window);
