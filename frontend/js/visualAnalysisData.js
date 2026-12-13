(function (global) {
  'use strict';

  const WQ = (global.WQ = global.WQ || {});

  /**
   * Predefined frontend-only demo data for Visual & Image Analysis.
   * Deterministic scenarios (no random detections on render).
   */
  WQ.VISUAL_DEMO = {
    cameraStatus: 'Connected',
    lastFrameTimestamp: 'Dec 13, 07:40 PM',
    liveFeedImage: 'assets/rov-live-feed.svg',
    liveFeedLabel: 'ROV-CAM-01 • Depth 3.4m',

    currentFrameAnalysis: {
      id: 'sample-1',
      image: 'assets/rov-live-feed.svg',
      timestamp: 'Dec 13, 07:42 PM',
      detectedObjects: 3,
      categories: 'Plastic / Bottle / Other Debris',
      detections: [
        { label: 'Bottle', x: 22, y: 42, w: 15, h: 29, color: '#FFD444' },
        { label: 'Plastic', x: 52, y: 29, w: 18, h: 28, color: '#F4EB6C' },
        { label: 'Other Debris', x: 70, y: 67, w: 17, h: 14, color: '#8ACFF8' },
      ],
    },

    recentAnalyses: [
      {
        id: 'sample-1',
        title: 'ROV Frame #104',
        image: 'assets/rov-live-feed.svg',
        timestamp: 'Dec 13, 07:42 PM',
        detectedObjects: 3,
        categories: 'Plastic / Bottle / Other Debris',
        detections: [
          { label: 'Bottle', x: 22, y: 42, w: 15, h: 29, color: '#FFD444' },
          { label: 'Plastic', x: 52, y: 29, w: 18, h: 28, color: '#F4EB6C' },
          { label: 'Other Debris', x: 70, y: 67, w: 17, h: 14, color: '#8ACFF8' },
        ],
      },
      {
        id: 'sample-2',
        title: 'ROV Frame #103',
        image: 'assets/rov-sample-2.svg',
        timestamp: 'Dec 13, 06:15 PM',
        detectedObjects: 2,
        categories: 'Bottle / Plastic',
        detections: [
          { label: 'Bottle', x: 30, y: 39, w: 16, h: 29, color: '#FFD444' },
          { label: 'Plastic', x: 62, y: 57, w: 11, h: 18, color: '#F4EB6C' },
        ],
      },
      {
        id: 'sample-3',
        title: 'ROV Frame #102',
        image: 'assets/rov-sample-clear.svg',
        timestamp: 'Dec 13, 05:00 PM',
        detectedObjects: 0,
        categories: 'None',
        detections: [],
      },
      {
        id: 'sample-4',
        title: 'ROV Frame #101',
        image: 'assets/rov-sample-4.svg',
        timestamp: 'Dec 13, 04:10 PM',
        detectedObjects: 1,
        categories: 'Other Debris',
        detections: [
          { label: 'Other Debris', x: 37, y: 53, w: 22, h: 22, color: '#8ACFF8' },
        ],
      },
    ],
  };
})(window);
