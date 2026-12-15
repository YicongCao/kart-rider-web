import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rename, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "playwright";

const DRIVER_VERSION = "3.7.0";
const TRACE_LIMIT = 500;
const HISTORY_LIMIT = 500;
const RESET_EVENT_LIMIT = 200;
const EVIDENCE_SHOT_LIMIT = 16;

// Runs in the browser. Observe the exposed race state and steer through the
// normal keyboard handlers. Leave the vehicle, course, timer and lap logic alone.
async function drive({
  cruise, jumpCruise, deadline, stallSeconds, hints = [], driverVersion,
  resetLoopCount = 5, resetLoopWindow = 45, accelerated = false,
}) {
  const TRACE_LIMIT = 500;
  const HISTORY_LIMIT = 500;
  const RESET_EVENT_LIMIT = 200;
  const EVIDENCE_SHOT_LIMIT = 16;
  const ANOMALY_SAMPLE_LIMIT = 240;
  const PRE_HISTORY_SAMPLES = 24;
  const POST_HISTORY_SAMPLES = 40;
  const { game, world } = window.__kartDebug;
  const route = world.route;
  const collision = world.collision;
  const pressed = new Set();
  const inputs = [];
  let firstCollision;
  const trace = [];
  const history = [];
  const laps = [];
  const resets = [];
  const resetClusters = [];
  const anomalies = [];
  const layerCandidates = [];
  const candidatePasses = [];
  const jumps = [];
  const recoveries = [];
  const teleports = [];
  const resetSources = {};
  const clock = () => accelerated ? game.lastFrame : performance.now();
  const started = clock();
  const travel = [];
  const render = world.render;
  let sample;
  let lastSample;
  let lastState;
  let lastPoint;
  let nearestTrace = -Infinity;
  let airborneSince;
  let maxAirborne = 0;
  let maxSpeed = 0;
  let frame;
  let timeout;
  let frameNumber = 0;
  let settled = false;
  let lastResetGameTime = null;
  let lastResetWall = -Infinity;
  let lastLap = game.currentLap;
  let bestLapS = null;
  let lastProgressS = null;
  let lapDistance = 0;
  let maximumLapDistance = 0;
  let furthest = 0;
  let lastAdvance = started;
  let openAnomaly = null;
  let anomalySeq = 0;
  let openCandidate = null;
  let clusterSeq = 0;
  let evidenceShots = 0;
  let stuckAnchor = { x: game.vehicle.state.x, z: game.vehicle.state.z };
  let stuckAnchorTime = started;
  let reverse = null;
  let reverseAttempts = 0;
  let lastRecoveryAt = -Infinity;
  let recentClosedAnomaly = null;
  let recentClosedUntil = -Infinity;
  let loopReported = false;
  let requestFinish = null;

  const hintSpans = Array.isArray(hints) ? hints.filter(span =>
    Number.isFinite(span?.start) && Number.isFinite(span?.end)) : [];

  function round(value, digits = 3) {
    return Number.isFinite(value) ? Number(value.toFixed(digits)) : null;
  }

  function wrapDelta(delta) {
    return delta - Math.round(delta / route.length) * route.length;
  }

  function xzDistance(a, b) {
    return Math.hypot(a.x - b.x, a.z - b.z);
  }

  function inSpan(s, span) {
    if (span.start <= span.end) return s >= span.start && s <= span.end;
    return s >= span.start || s <= span.end;
  }

  function hintAt(s) {
    return hintSpans.find(span => inSpan(s, span)) ?? null;
  }

  function nearWarp(index) {
    if (route.warpIndex < 0 || !Number.isFinite(index)) return false;
    const count = route.points.length;
    const raw = Math.abs(index - route.warpIndex);
    return Math.min(raw, count - raw) <= 2;
  }

  function supportMetrics(state, routeSample) {
    const suspension = state.suspension;
    let groundY = null;
    let deckY = null;
    try {
      groundY = collision?.groundHeight
        ? collision.groundHeight(state.x, state.y, state.z)
        : null;
    } catch {
      // A malformed collision cell must not abort the audit.
    }
    try {
      const probeY = Math.max(state.y, routeSample?.y ?? state.y) + 1.6;
      deckY = collision?.groundHeight
        ? collision.groundHeight(state.x, probeY, state.z)
        : null;
    } catch {
      // The deck probe is optional evidence, not a driving input.
    }
    return {
      groundY,
      deckY,
      supportY: suspension?.surfaceHeight ?? null,
      contacts: suspension ? (suspension.frontContact + suspension.rearContact) / 2 : 1,
      grounded: suspension?.grounded !== false,
    };
  }

  function samplePoint(state, routeSample, keys) {
    const metrics = supportMetrics(state, routeSample);
    const speed = Math.hypot(state.speed ?? 0, state.lateralSpeed ?? 0);
    const headingDot = routeSample
      ? Math.sin(state.yaw) * routeSample.forward[0] +
        Math.cos(state.yaw) * routeSample.forward[2]
      : null;
    const hint = hintAt(routeSample?.s ?? 0);
    return {
      frame: frameNumber,
      time: round(state.time),
      s: round(routeSample?.s ?? 0, 2),
      lapProgress: round(state.lapProgress ?? 0, 4),
      x: round(state.x, 2),
      y: round(state.y, 3),
      z: round(state.z, 2),
      speed: round(speed, 2),
      planarSpeed: round(state.planarSpeed, 2),
      routeForwardSpeed: round(keys?.routeForwardSpeed, 2),
      routeLateralSpeed: round(keys?.routeLateralSpeed, 2),
      forwardSpeed: round(state.speed, 2),
      lateralSpeed: round(state.lateralSpeed, 2),
      grounded: metrics.grounded,
      yaw: round(state.yaw, 4),
      headingDot: round(headingDot, 3),
      routeY: round(routeSample?.y ?? 0, 3),
      routeHalfWidth: round(routeSample?.roadWidth ?? route.halfWidth, 2),
      lateral: round(routeSample?.lateral ?? 0, 2),
      onRoad: routeSample?.onRoad ?? null,
      supportY: round(metrics.supportY, 3),
      groundY: round(metrics.groundY, 3),
      deckY: round(metrics.deckY, 3),
      contacts: round(metrics.contacts, 3),
      verticalSpeed: round(state.suspension?.verticalSpeed, 3),
      wheelTravel: Array.isArray(state.suspension?.travel)
        ? state.suspension.travel.map(value => round(value, 3))
        : null,
      targetSpeed: keys?.targetSpeed ?? null,
      headingError: keys?.error ?? null,
      laneOffset: keys?.laneOffset ?? null,
      bend: round(keys?.bend),
      authoredBend: round(keys?.authoredBend),
      jumpAhead: round(keys?.jumpAhead),
      runwayOffset: round(keys?.runwayOffset),
      rejoining: keys?.rejoining ?? false,
      brakePreview: round(keys?.brakePreview, 2),
      throttle: keys?.ArrowUp ?? null,
      brake: keys?.ArrowDown ?? null,
      collisions: state.collisionCount,
      resetCount: resets.length,
      candidate: hint?.pair ?? null,
      hint: hint ? {
        start: round(hint.start, 2),
        end: round(hint.end, 2),
        pair: hint.pair ?? null,
        maxGap: round(hint.maxGap, 3),
      } : null,
    };
  }

  function deltas(point, routeSample) {
    const routeY = routeSample?.y ?? null;
    return {
      supportDelta: point.supportY === null ? null : round(point.supportY - point.y),
      groundDelta: point.groundY === null ? null : round(point.groundY - point.y),
      deckDelta: point.deckY === null ? null : round(point.deckY - point.y),
      routeDelta: routeY === null ? null : round(routeY - point.y),
      deckRouteDelta: point.deckY === null || routeY === null
        ? null : round(point.deckY - routeY),
    };
  }

  function classifySurface(point, routeSample, hint) {
    const gap = deltas(point, routeSample);
    const contacts = point.contacts ?? 1;
    const grounded = point.grounded !== false;
    const supportNear = gap.supportDelta !== null && Math.abs(gap.supportDelta) <= 0.4;
    const groundNear = gap.groundDelta !== null && Math.abs(gap.groundDelta) <= 0.45;
    const supported = supportNear || (gap.supportDelta === null && groundNear);
    const corridor = routeSample
      ? Math.abs(routeSample.lateral) <= routeSample.roadWidth + 1.0
      : false;
    const along = point.headingDot !== null && Math.abs(point.headingDot) >= 0.3;
    const missingSupport = gap.supportDelta === null && gap.groundDelta === null;
    const supportGap = grounded && contacts > 0.2 && !supported && (
      (gap.supportDelta !== null && Math.abs(gap.supportDelta) > 0.55) ||
      (gap.groundDelta !== null && Math.abs(gap.groundDelta) > 0.8) ||
      (missingSupport && gap.routeDelta !== null && gap.routeDelta > 0.8)
    );
    const deckNearRoute = gap.deckRouteDelta !== null && Math.abs(gap.deckRouteDelta) <= 0.45;
    const hintThreshold = hint
      ? Math.max(0.42, Math.min(0.8, hint.maxGap - 0.25))
      : 1.2;
    const overheadGap = grounded && contacts > 0.2 && supported && corridor && along &&
      gap.routeDelta !== null && Math.abs(gap.routeDelta) <= 0.45 &&
      gap.deckDelta !== null && gap.deckDelta >= (hint ? hintThreshold : 1.5) &&
      gap.deckRouteDelta !== null && gap.deckRouteDelta >= 0.5;
    const routeGap = grounded && contacts > 0.2 && supported && corridor && along &&
      gap.routeDelta !== null && gap.routeDelta >= hintThreshold &&
      gap.deckDelta !== null && gap.deckDelta >= 0.5 && deckNearRoute;
    const bridgeLike = Boolean(hint?.pair?.some(name =>
      /bridge|tunnel|overpass|underpass/i.test(String(name))));
    const legalLayerName = Boolean(hint?.pair?.some(name =>
      /bridge|tunnel|overpass|underpass|fence|guard|rail|wall|barrier|roof|ceiling|canopy|house_inner/i
        .test(String(name))));
    const maxGap = Math.max(
      Math.abs(gap.supportDelta ?? 0),
      Math.abs(gap.groundDelta ?? 0),
      Math.abs(gap.routeDelta ?? 0),
      Math.abs(gap.deckDelta ?? 0),
    );
    if (overheadGap) {
      return {
        kind: legalLayerName ? "layer-ambiguous" : "overhead-deck-gap",
        case: "overhead-deck",
        gap: round(maxGap),
        hintThreshold: round(hintThreshold),
        hintMatch: hint
          ? Math.abs(Math.abs(gap.deckDelta) - hint.maxGap) <= 0.35
          : false,
        supportNear,
        groundNear,
        deckNearRoute,
        ...gap,
      };
    }
    if (routeGap) {
      return {
        kind: bridgeLike ? "layer-ambiguous" : "route-layer-gap",
        case: "route-deck",
        gap: round(maxGap),
        hintThreshold: round(hintThreshold),
        hintMatch: hint
          ? round(Math.abs(Math.abs(gap.routeDelta) - hint.maxGap), 3) <= 0.35
          : false,
        supportNear,
        groundNear,
        deckNearRoute,
        ...gap,
      };
    }
    if (supportGap) {
      return {
        kind: "support-gap",
        case: "wheel-support",
        gap: round(maxGap),
        hintThreshold: round(hintThreshold),
        hintMatch: false,
        supportNear,
        groundNear,
        deckNearRoute,
        ...gap,
      };
    }
    return null;
  }

  function evidence(payload) {
    if (typeof window.__courseEvidence !== "function" || evidenceShots >= EVIDENCE_SHOT_LIMIT) return;
    evidenceShots++;
    try {
      void window.__courseEvidence(payload);
    } catch {
      // Evidence capture is best effort and must never change driving.
    }
  }

  function input(code, down) {
    if (down === pressed.has(code)) return;
    if (down) pressed.add(code);
    else pressed.delete(code);
    inputs.push({ frame: frameNumber, time: round(game.vehicle.state.time), code, down });
    const event = new KeyboardEvent(down ? "keydown" : "keyup", {
      code, key: code, bubbles: true, cancelable: true,
    });
    if (accelerated) Object.defineProperty(event, "timeStamp", { value: Math.min(clock(), event.timeStamp) });
    window.dispatchEvent(event);
  }

  function recordReset(source, automatic = null, eligible = true) {
    const state = game.vehicle.state;
    const now = clock();
    // The DOM flash, the wrapped reset method and the teleport probe can all
    // describe the same reset. Keep one event per game timestamp.
    if (lastResetGameTime !== null && Math.abs(state.time - lastResetGameTime) < 1e-3) return;
    if (now - lastResetWall < 250) return;
    let toSample;
    try {
      toSample = route.query(state.x, state.z, game.routeHint, state.y);
    } catch {
      toSample = { s: 0, lateral: 0, y: state.y };
    }
    const event = {
      source,
      automatic,
      frame: frameNumber,
      time: round(state.time),
      from: lastState ? {
        x: round(lastState.x, 2),
        y: round(lastState.y, 3),
        z: round(lastState.z, 2),
        s: round(lastSample?.s ?? 0, 2),
        lap: lastLap,
      } : null,
      to: {
        x: round(state.x, 2),
        y: round(state.y, 3),
        z: round(state.z, 2),
        s: round(toSample.s, 2),
        lateral: round(toSample.lateral, 2),
      },
      lap: game.currentLap,
      lapsCompleted: laps.length,
      lapArmed: game.lapArmed,
      progress: round(state.lapProgress ?? 0, 4),
      lapDistance: round(lapDistance, 2),
      bestLapS: round(bestLapS ?? 0, 2),
      cluster: null,
    };
    lastResetGameTime = state.time;
    lastResetWall = now;
    resetSources[source] = (resetSources[source] ?? 0) + 1;
    resets.push(event);
    if (resets.length > RESET_EVENT_LIMIT) resets.shift();
    if (eligible) updateClusters(event);
  }

  function updateClusters(event) {
    if (event.lap !== game.currentLap) return;
    let cluster = resetClusters.find(item =>
      item.lapAtFirst === event.lap &&
      xzDistance(item.to, event.to) <= 7 &&
      Math.abs(wrapDelta(event.to.s - item.to.s)) <= 18);
    if (!cluster) {
      cluster = {
        id: ++clusterSeq,
        count: 0,
        firstTime: event.time,
        lastTime: event.time,
        lapAtFirst: event.lap,
        lapsAtFirst: event.lapsCompleted,
        progressAtFirst: event.bestLapS,
        to: { ...event.to },
        fromLatest: event.from,
        events: [],
      };
      resetClusters.push(cluster);
      if (resetClusters.length > 24) resetClusters.shift();
    }
    cluster.count++;
    cluster.lastTime = event.time;
    cluster.fromLatest = event.from;
    cluster.progressNow = event.bestLapS;
    cluster.events.push(event);
    if (cluster.events.length > 12) cluster.events.shift();
    event.cluster = cluster.id;
    const candidate = hintAt(event.to.s);
    if (candidate) cluster.candidate = candidate.pair ?? null;
    if (!loopReported && cluster.count >= resetLoopCount &&
        event.lap === cluster.lapAtFirst &&
        cluster.lapsAtFirst === event.lapsCompleted &&
        event.time - cluster.firstTime <= resetLoopWindow) {
      loopReported = true;
      const loop = {
        id: cluster.id,
        count: cluster.count,
        firstTime: cluster.firstTime,
        lastTime: cluster.lastTime,
        lapAtFirst: cluster.lapAtFirst,
        lapsAtFirst: cluster.lapsAtFirst,
        progressAtFirst: cluster.progressAtFirst,
        progressNow: cluster.progressNow,
        to: cluster.to,
        candidate: cluster.candidate ?? null,
        windowSeconds: resetLoopWindow,
        threshold: resetLoopCount,
        source: event.source,
      };
      evidence({
        kind: "reset-loop", phase: "detected", time: event.time,
        s: event.to.s, frame: event.frame, x: event.to.x, z: event.to.z,
        cluster: loop,
      });
      requestFinish?.("reset-loop", { resetLoop: loop });
    }
  }

  function observeCandidate(point, routeSample) {
    const hint = hintAt(point.s);
    if (!hint) {
      if (openCandidate) closeCandidate(point);
      return;
    }
    if (!openCandidate || openCandidate.hint !== hint) {
      if (openCandidate) closeCandidate(point);
      openCandidate = {
        id: candidatePasses.length + 1,
        hint,
        startTime: point.time,
        startFrame: point.frame,
        startS: point.s,
        maxGap: 0,
        maxRouteGap: 0,
        samples: [],
      };
    }
    const gap = deltas(point, routeSample);
    openCandidate.maxGap = Math.max(openCandidate.maxGap,
      Math.abs(gap.supportDelta ?? 0), Math.abs(gap.groundDelta ?? 0));
    openCandidate.maxRouteGap = Math.max(openCandidate.maxRouteGap,
      Math.abs(gap.routeDelta ?? 0));
    openCandidate.samples.push({ ...point, ...gap });
    if (openCandidate.samples.length > 120) openCandidate.samples.shift();
  }

  function closeCandidate(point) {
    if (!openCandidate) return;
    const candidate = {
      ...openCandidate,
      endTime: point?.time ?? openCandidate.startTime,
      endFrame: point?.frame ?? openCandidate.startFrame,
      endS: point?.s ?? openCandidate.startS,
    };
    candidate.span = round(Math.abs(wrapDelta(candidate.endS - candidate.startS)), 2);
    candidate.duration = round(candidate.endTime - candidate.startTime, 3);
    candidate.hintMaxGap = round(candidate.hint.maxGap, 3);
    candidate.matchesHintGap =
      Math.abs(candidate.maxRouteGap - candidate.hint.maxGap) <= 0.35;
    candidate.exceedsHint =
      candidate.maxRouteGap > candidate.hint.maxGap + 0.35;
    candidatePasses.push(candidate);
    if (candidatePasses.length > 200) candidatePasses.shift();
    openCandidate = null;
  }

  function observeSurface(point, routeSample) {
    const hint = hintAt(point.s);
    const test = classifySurface(point, routeSample, hint);
    if (!test) {
      if (openAnomaly && point.time - openAnomaly.lastSuspectTime > 0.35) {
        closeAnomaly(point);
      }
      return;
    }
    if (openAnomaly && openAnomaly.kind !== test.kind) closeAnomaly(point);
    if (!openAnomaly) {
      openAnomaly = {
        id: ++anomalySeq,
        kind: test.kind,
        case: test.case,
        hint: hint ? {
          start: round(hint.start, 2),
          end: round(hint.end, 2),
          pair: hint.pair ?? null,
          maxGap: round(hint.maxGap, 3),
        } : null,
        startTime: point.time,
        startFrame: point.frame,
        startS: point.s,
        lastTime: point.time,
        lastFrame: point.frame,
        lastS: point.s,
        lastSuspectTime: point.time,
        maxGap: 0,
        maxRouteGap: 0,
        maxDeckGap: 0,
        confirmed: false,
        midShots: 0,
        samples: [],
        preHistory: history.slice(-PRE_HISTORY_SAMPLES),
      };
    } else if (hint && !openAnomaly.hint) {
      openAnomaly.hint = {
        start: round(hint.start, 2),
        end: round(hint.end, 2),
        pair: hint.pair ?? null,
        maxGap: round(hint.maxGap, 3),
      };
      if (test.kind === "layer-ambiguous" && openAnomaly.kind !== "layer-ambiguous") {
        openAnomaly.kind = "layer-ambiguous";
        openAnomaly.case = "layer-ambiguous";
      }
    }
    openAnomaly.lastTime = point.time;
    openAnomaly.lastFrame = point.frame;
    openAnomaly.lastS = point.s;
    openAnomaly.lastSuspectTime = point.time;
    openAnomaly.maxGap = Math.max(openAnomaly.maxGap, test.gap);
    openAnomaly.maxRouteGap = Math.max(
      openAnomaly.maxRouteGap, Math.abs(test.routeDelta ?? 0));
    openAnomaly.maxDeckGap = Math.max(
      openAnomaly.maxDeckGap, Math.abs(test.deckDelta ?? 0));
    openAnomaly.samples.push({ ...point, ...test });
    if (openAnomaly.samples.length > ANOMALY_SAMPLE_LIMIT) openAnomaly.samples.shift();
    const span = Math.abs(wrapDelta(point.s - openAnomaly.startS));
    if (!openAnomaly.confirmed && span >= 3.5 && point.time - openAnomaly.startTime >= 0.55) {
      openAnomaly.confirmed = true;
      evidence({
        kind: openAnomaly.kind, phase: "confirmed", ...point, ...test,
        anomalyId: openAnomaly.id, span: round(span, 2),
        startFrame: openAnomaly.startFrame,
        startTime: openAnomaly.startTime,
        startS: openAnomaly.startS,
        preHistorySamples: openAnomaly.preHistory.length,
      });
    }
    const midThresholds = [0.75, 4.0];
    if (openAnomaly.confirmed && openAnomaly.midShots < midThresholds.length &&
        point.time - openAnomaly.startTime >= midThresholds[openAnomaly.midShots]) {
      openAnomaly.midShots++;
      evidence({
        kind: openAnomaly.kind, phase: "mid" + openAnomaly.midShots,
        ...point, ...test, anomalyId: openAnomaly.id, span: round(span, 2),
        startFrame: openAnomaly.startFrame,
        startTime: openAnomaly.startTime,
        startS: openAnomaly.startS,
      });
    }
  }

  function closeAnomaly(point) {
    if (!openAnomaly) return;
    const anomaly = openAnomaly;
    openAnomaly = null;
    anomaly.endTime = point?.time ?? anomaly.lastTime;
    anomaly.endFrame = point?.frame ?? anomaly.lastFrame;
    anomaly.endS = point?.s ?? anomaly.lastS;
    anomaly.span = round(Math.abs(wrapDelta(anomaly.endS - anomaly.startS)), 2);
    anomaly.duration = round(anomaly.endTime - anomaly.startTime, 3);
    anomaly.hintMaxGap = anomaly.hint?.maxGap ?? null;
    const comparableGap = anomaly.case === "overhead-deck"
      ? anomaly.maxDeckGap
      : anomaly.maxRouteGap;
    anomaly.matchesHint = anomaly.hintMaxGap !== null &&
      Math.abs(comparableGap - anomaly.hintMaxGap) <= 0.35;
    anomaly.likelyLegalLayer = anomaly.kind === "layer-ambiguous";
    anomaly.postHistory = [];
    if (!anomaly.confirmed) {
      anomaly.discarded = true;
      return;
    }
    if (anomaly.kind === "layer-ambiguous") layerCandidates.push(anomaly);
    else anomalies.push(anomaly);
    recentClosedAnomaly = anomaly;
    recentClosedUntil = anomaly.endTime + 4;
    evidence({
      kind: anomaly.kind, phase: "end", time: anomaly.endTime,
      frame: anomaly.endFrame, s: anomaly.endS, x: point?.x, z: point?.z,
      anomalyId: anomaly.id, span: anomaly.span,
      startFrame: anomaly.startFrame, startTime: anomaly.startTime,
      startS: anomaly.startS,
      maxGap: round(anomaly.maxGap), matchesHint: anomaly.matchesHint,
    });
  }

  function recordHistory(point, keys) {
    history.push(point);
    if (history.length > HISTORY_LIMIT) history.shift();
    trace.push({
      ...point,
      targetSpeed: keys?.targetSpeed ?? null,
      headingError: keys?.error ?? null,
    });
    if (trace.length > TRACE_LIMIT) trace.shift();
    if (recentClosedAnomaly && point.time <= recentClosedUntil) {
      recentClosedAnomaly.postHistory.push(point);
      if (recentClosedAnomaly.postHistory.length > POST_HISTORY_SAMPLES) {
        recentClosedAnomaly.postHistory.shift();
      }
    } else if (recentClosedAnomaly && point.time > recentClosedUntil) {
      recentClosedAnomaly = null;
    }
  }

  const tangents = route.points.map(({ p }, index) => {
    if (index === route.warpIndex) return null;
    const next = route.pointAt(index + 1).p;
    const dx = next[0] - p[0];
    const dz = next[2] - p[2];
    const horizontal = Math.hypot(dx, dz);
    return horizontal >= 0.15 && Math.abs(next[1] - p[1]) <= horizontal
      ? Math.atan2(dx, dz) : null;
  });
  const tangentAt = index => tangents[(index % tangents.length + tangents.length) % tangents.length];
  const angle = radians => Math.atan2(Math.sin(radians), Math.cos(radians));
  const horizontalBends = tangents.map((tangent, index) => {
    if (tangent === null) return 0;
    let before = tangent;
    let after = tangent;
    for (let step = 1; step <= 2; step++) {
      const previous = tangentAt(index - step);
      if (previous === null) break;
      before = previous;
    }
    for (let step = 1; step <= 2; step++) {
      const next = tangentAt(index + step);
      if (next === null) break;
      after = next;
    }
    return Math.abs(angle(after - before));
  });

  function routeRight(point) {
    const horizontal = Math.hypot(point.f[0], point.f[2]) || 1;
    return [point.f[2] / horizontal, 0, -point.f[0] / horizontal];
  }

  function jumpApproach(edge) {
    if (!collision?.groundHeight || tangentAt(edge) !== null ||
        (edge + tangents.length) % tangents.length === route.warpIndex) return null;
    const lip = route.pointAt(edge).p;
    if (route.pointAt(edge + 1).p[1] >= lip[1] - 0.6) return null;
    const heading = tangentAt(edge - 1);
    if (heading === null) return null;
    let latestGround = null;
    let firstGround = null;
    for (let index = edge - 4; index < edge; index++) {
      const [x, y, z] = route.pointAt(index).p;
      const ground = collision.groundHeight(x, y, z, y + 0.9);
      const step = latestGround === null ? 0 : ground - latestGround;
      if (!Number.isFinite(ground) || Math.abs(ground - y) > 1.4 ||
          step < -0.2 || step > 1.5) return null;
      firstGround ??= ground;
      latestGround = ground;
    }
    return latestGround - firstGround >= 0.6 ? { lip, heading, edge } : null;
  }

  function probeLane(point, offset) {
    const right = routeRight(point);
    const x = point.p[0] + right[0] * offset;
    const z = point.p[2] + right[2] * offset;
    const y = point.p[1];
    const ground = collision.groundHeight(x, y, z, y + 0.9);
    return Number.isFinite(ground) && ground >= y - 1.6 &&
      !collision.queryWall(x, ground, z, Math.atan2(point.f[0], point.f[2]), 1.15, 1.7);
  }

  function clearLane(points, offset) {
    const { vehicleHalfWidth, vehicleHalfLength } = game.vehicle.tuning;
    const line = points.map(({ point }) => {
      const right = routeRight(point);
      return [
        point.p[0] + right[0] * offset,
        point.p[1],
        point.p[2] + right[2] * offset,
      ];
    });
    let ground = collision.groundHeight(...line[0], line[0][1] + 0.65);
    if (!Number.isFinite(ground) || Math.abs(ground - line[0][1]) > 1.6) return false;
    for (let index = 1; index < line.length; index++) {
      const [fromX, , fromZ] = line[index - 1];
      const [toX, , toZ] = line[index];
      const distance = Math.hypot(toX - fromX, toZ - fromZ);
      const heading = Math.atan2(toX - fromX, toZ - fromZ);
      const steps = Math.max(1, Math.ceil(distance / 0.75));
      for (let step = 0; step < steps; step++) {
        const x = fromX + (toX - fromX) * step / steps;
        const z = fromZ + (toZ - fromZ) * step / steps;
        const height = collision.groundHeight(x, ground, z, ground + 0.65);
        if (!Number.isFinite(height) || ground - height > 0.65 ||
            collision.queryWall(x, height, z, heading, vehicleHalfWidth + 0.15, vehicleHalfLength + 0.15)) {
          return false;
        }
        ground = height;
      }
    }
    return true;
  }

  function lanePlan(speed) {
    const look = Math.min(76, Math.max(45, 32 + speed));
    const points = [];
    for (let step = 1; step < tangents.length; step++) {
      const index = sample.segment + step;
      const point = route.pointAt(index);
      const ahead = (point.s - sample.s + route.length) % route.length;
      if (ahead > look || tangentAt(index) === null) break;
      points.push({ point, ahead });
    }
    const blocked = points.filter(({ point }) => !probeLane(point, 0));
    if (blocked.length === 0) return null;
    const first = blocked[0].ahead;
    let lastBlocked = blocked[0];
    for (const next of blocked.slice(1)) {
      if (next.ahead - lastBlocked.ahead > 22) break;
      lastBlocked = next;
    }
    const corridor = points.filter(({ ahead }) => ahead >= first - 7 && ahead <= lastBlocked.ahead + 9);
    if (corridor.length < 2 || corridor.at(-1).ahead < lastBlocked.ahead + 5) return null;
    const side = sample.lateral >= 0 ? 1 : -1;
    for (let width = 4; width <= Math.min(16, sample.roadWidth - 2); width += 2) {
      for (const offset of [side * width, -side * width]) {
        if (clearLane(corridor, offset)) {
          return { offset, firstS: blocked[0].point.s, endS: lastBlocked.point.s };
        }
      }
    }
    return null;
  }

  let lane = null;
  let lastLanePlan = -Infinity;
  let jumpRun = null;
  let rejoinUntil = -Infinity;
  let laneRejoining = false;
  let runway = null;
  const completedRunways = new Map();

  function chooseRunway(jump, preferredOffset) {
    const limit = Math.max(0, sample.roadWidth - 2);
    let offset = Math.max(-limit, Math.min(limit, preferredOffset));
    const halfWidth = (game.vehicle.tuning?.vehicleHalfWidth ?? 0.8) + 0.3;
    while (Math.abs(offset) >= 0.5) {
      let supported = true;
      for (let index = jump.edge - 10; index < jump.edge - 1; index++) {
        const point = route.pointAt(index);
        if (!probeLane(point, offset - halfWidth) || !probeLane(point, offset + halfWidth)) {
          supported = false;
          break;
        }
      }
      if (supported) break;
      offset -= Math.sign(offset) * Math.min(Math.abs(offset), 1);
    }
    return { edge: jump.edge % tangents.length, offset, resetCount: resets.length };
  }

  function controls(state) {
    const now = clock();
    const grounded = state.suspension?.grounded !== false;
    const tangent = Math.atan2(sample.forward[0], sample.forward[2]);
    const velocity = game.vehicle.physicsSnapshot.velocity;
    const planarSpeed = Math.hypot(velocity.x, velocity.z);
    const tangentX = Math.sin(tangent);
    const tangentZ = Math.cos(tangent);
    const routeForwardSpeed = velocity.x * tangentX + velocity.z * tangentZ;
    const crossSpeed = velocity.x * tangentZ - velocity.z * tangentX;
    const progressSpeed = Math.max(0, routeForwardSpeed);
    const afterFlight = state.time < rejoinUntil || Boolean(jumpRun?.takeoff);
    const currentCurvature = horizontalBends[sample.segment];
    const lookahead = Math.min(22, 7 + progressSpeed * 0.55, route.halfWidth * 1.4 + 5);
    const preview = Math.max(35, progressSpeed ** 2 / 38 + progressSpeed * 0.032);
    const approachPreview = Math.max(preview, 74);
    const runwayPreview = completedRunways.size ? Math.max(approachPreview, 135) : approachPreview;
    const cornerLimit = curvature => 120 / Math.max(0.02, Math.abs(curvature));
    let speedLimit = cornerLimit(currentCurvature);
    let bend = currentCurvature;
    let authoredBend = route.pointAt(sample.segment).curvature;
    let distance = 0;
    let target;
    let targetPoint;
    let jump;
    let jumpAhead;
    let previous = [sample.x, sample.y, sample.z];
    for (let offset = 1; offset <= route.points.length; offset++) {
      const index = sample.segment + offset;
      const next = route.pointAt(index);
      distance += Math.hypot(next.p[0] - previous[0], next.p[2] - previous[2]);
      previous = next.p;
      if (distance > runwayPreview && target) break;
      if (distance >= lookahead && !target) {
        target = next.p;
        targetPoint = next;
      }
      if (distance <= preview) {
        const nextBend = horizontalBends[index % tangents.length];
        bend = Math.max(bend, nextBend);
        authoredBend = Math.max(authoredBend, next.curvature);
        speedLimit = Math.min(speedLimit, cornerLimit(nextBend) + 38 * distance);
      }
      if (route.warpIndex >= 0 && index % route.points.length === route.warpIndex) {
        // Aim through the entrance gate, never across the discontinuity.
        if (!target) {
          target = [next.p[0] + next.f[0] * 3, next.p[1], next.p[2] + next.f[2] * 3];
          targetPoint = next;
        }
        break;
      }
      jump = jumpApproach(index);
      if (jump) {
        jumpAhead = distance;
        break;
      }
    }
    if (!target) {
      targetPoint = route.pointAt(sample.segment + 1);
      target = targetPoint.p;
    }
    if (lane && (wrapDelta(sample.s - lane.endS) > 8 ||
        wrapDelta(lane.firstS - sample.s) > 76)) lane = null;
    const jumpInPreview = jump && jumpAhead <= preview;
    if (!jumpInPreview && now - lastLanePlan >= 110 && collision?.groundHeight && collision?.queryWall) {
      lastLanePlan = now;
      const plan = lanePlan(progressSpeed);
      if (!lane || (plan?.offset === lane.offset &&
          wrapDelta(plan.endS - lane.endS) > 0)) lane = plan;
    }
    if (!jump || runway?.resetCount !== resets.length ||
        runway?.edge !== jump.edge % tangents.length ||
        Math.abs(angle(tangent - jump.heading)) >= 0.35) runway = null;
    const learned = jump ? completedRunways.get(jump.edge % tangents.length) : null;
    if (grounded && jump && !runway && jumpAhead > 24 && bend < 0.27 &&
        planarSpeed < (learned?.speed ?? cruise) &&
        Math.abs(angle(tangent - jump.heading)) < 0.25 && collision?.queryWall) {
      runway = chooseRunway(jump, learned?.offset ?? sample.lateral);
    }
    const approachingRunway = runway && jumpAhead <= approachPreview;
    const laneOffset = jumpInPreview || approachingRunway ? 0 : lane?.offset ?? 0;
    const crossTrack = sample.lateral - laneOffset;
    const driftingOut = crossSpeed * crossTrack > 0 && Math.abs(crossSpeed) > 1.5 &&
      Math.abs(crossTrack + crossSpeed * 0.85) > Math.max(3, Math.min(6, sample.roadWidth * 0.3));
    const settledInLane = Math.abs(crossTrack) < 2.5 && Math.abs(crossSpeed) < 1.5;
    laneRejoining = grounded && !jumpInPreview && !approachingRunway &&
      (driftingOut || (laneRejoining && !settledInLane) ||
       (planarSpeed < 10 && Math.abs(crossTrack) > 4));
    const rejoining = grounded && (afterFlight || laneRejoining);
    if (laneOffset !== 0 && targetPoint) {
      const right = routeRight(targetPoint);
      target = [
        target[0] + right[0] * laneOffset,
        target[1],
        target[2] + right[2] * laneOffset,
      ];
    }
    let heading = Math.atan2(target[0] - state.x, target[2] - state.z);
    const slipAngle = Math.atan2(state.lateralSpeed, Math.max(5, state.speed));
    if (grounded && approachingRunway) {
      const slide = planarSpeed > 4 ? angle(Math.atan2(velocity.x, velocity.z) - state.yaw) : 0;
      const departureError = (state.x - jump.lip[0]) * Math.cos(jump.heading) -
        (state.z - jump.lip[2]) * Math.sin(jump.heading) - runway.offset;
      heading = jump.heading - Math.max(-0.30, Math.min(0.30, Math.atan2(departureError, 18))) -
        0.45 * Math.max(-0.5, Math.min(0.5, slide));
    } else if (jump && jumpAhead <= lookahead + 8) {
      const departureError = (state.x - jump.lip[0]) * Math.cos(jump.heading) -
        (state.z - jump.lip[2]) * Math.sin(jump.heading);
      heading = jump.heading - Math.atan2(departureError, Math.max(7, jumpAhead * 0.65)) -
        slipAngle * 0.8;
    } else if (rejoining) {
      const slide = planarSpeed > 4 ? angle(Math.atan2(velocity.x, velocity.z) - state.yaw) : 0;
      const correction = Math.max(-0.70, Math.min(0.70, Math.atan2(crossTrack, 8 + planarSpeed * 0.20)));
      const turnAhead = Math.max(-0.35, Math.min(0.35, angle(heading - tangent)));
      heading = tangent - correction + turnAhead * 0.4 - 0.65 * Math.max(-0.60, Math.min(0.60, slide));
    } else if (laneOffset !== 0) {
      heading -= slipAngle * 0.8;
      if (currentCurvature < 0.45) {
        const correction = Math.max(-0.48, Math.min(0.48, Math.atan2(crossTrack + 0.4 * crossSpeed, 12)));
        heading = tangent - correction;
      }
    }
    const dampYaw = rejoining || approachingRunway || laneOffset !== 0
      ? Math.max(-0.25, Math.min(0.25, state.yawRate * 0.12)) : 0;
    const error = angle(heading - state.yaw - dampYaw);
    let steer = Math.abs(error) > 0.035 ? Math.sign(error) : 0;
    const slip = Math.abs(state.lateralSpeed) / Math.max(1, Math.abs(state.speed));
    if (!jumpInPreview && !approachingRunway && !rejoining && !laneOffset &&
        state.suspension?.grounded && state.speed > 5 &&
        slip >= 0.21 && steer * state.lateralSpeed < 0) steer = 0;
    const grade = route.sampleGrade(sample).grade;
    const downhillLimit = cruise / (1 + Math.max(0, -grade - 0.06));
    let targetSpeed = Math.max(7, Math.min(downhillLimit, Math.sqrt(speedLimit)));
    if (jumpInPreview && jumpCruise !== null) {
      targetSpeed = Math.min(targetSpeed, Math.sqrt(jumpCruise ** 2 + 18 * jumpAhead));
    }
    if (rejoining && !jumpInPreview) {
      targetSpeed = Math.min(targetSpeed, Math.max(12, 24 - Math.abs(crossTrack) * 0.7));
    }
    if (laneOffset !== 0) {
      targetSpeed = Math.min(targetSpeed, Math.max(12, 19 - Math.abs(crossTrack) * 0.55));
    }
    const carrySpeed = grounded && runway && jumpCruise === null &&
      speedLimit >= cruise ** 2 && grade >= -0.06;
    return {
      ArrowUp: carrySpeed
        ? !learned || planarSpeed < learned.speed
        : planarSpeed < targetSpeed - 2,
      ArrowDown: planarSpeed > targetSpeed && grounded && !carrySpeed,
      ArrowLeft: steer > 0,
      ArrowRight: steer < 0,
      targetSpeed,
      error,
      laneOffset,
      bend,
      authoredBend,
      jumpAhead,
      jumpEdge: jump ? jump.edge % tangents.length : null,
      runwayOffset: runway?.offset,
      rejoining,
      routeForwardSpeed,
      routeLateralSpeed: crossSpeed,
      brakePreview: preview,
      turnAfterReverse: angle(tangent - state.yaw - Math.atan2(crossTrack, 8)),
    };
  }

  function observeJump(point, keys) {
    if (jumpRun && jumpRun.resetCount !== point.resetCount) jumpRun = null;
    if (!jumpRun && jumps.length < 12 && point.grounded &&
        Number.isFinite(keys.jumpAhead) && keys.jumpAhead <= 22) {
      jumpRun = { approach: point, resetCount: point.resetCount, edge: keys.jumpEdge };
    }
    if (!jumpRun) return;
    if (!jumpRun.takeoff && !point.grounded && lastPoint?.grounded &&
        Number.isFinite(lastPoint.jumpAhead) && lastPoint.jumpAhead <= 4) {
      jumpRun.takeoff = point;
      jumpRun.lastGrounded = lastPoint;
      if (jumps.length === 0) evidence({ kind: "jump", phase: "takeoff", ...point });
    } else if (jumpRun.takeoff && point.grounded) {
      const flightDistance = round(xzDistance(jumpRun.takeoff, point));
      if (jumps.length === 0 || flightDistance >= 2) {
        evidence({ kind: "jump", phase: "landing", ...point, flightDistance });
      }
      if (flightDistance >= 12 && wrapDelta(point.s - jumpRun.takeoff.s) >= 12 &&
          point.collisions === jumpRun.lastGrounded.collisions) {
        const previous = completedRunways.get(jumpRun.edge);
        if (!previous || flightDistance > previous.distance) {
          completedRunways.set(jumpRun.edge, {
            distance: flightDistance,
            offset: jumpRun.approach.lateral,
            speed: jumpRun.takeoff.planarSpeed,
          });
        }
      }
      jumps.push({ ...jumpRun, landing: point, flightDistance });
      jumpRun = null;
    } else if (!jumpRun.takeoff && point.time - jumpRun.approach.time > 5) {
      jumpRun = null;
    }
  }

  const resetOverlay = document.querySelector("[data-reset-flash]");
  const observer = resetOverlay && !accelerated ? new MutationObserver(changes => {
    for (const change of changes) {
      if (change.attributeName === "hidden" &&
          change.oldValue !== null && resetOverlay.hidden === false) {
        recordReset("flash", null, true);
      }
    }
  }) : null;
  observer?.observe(resetOverlay, {
    attributes: true, attributeFilter: ["hidden"], attributeOldValue: true,
  });

  const originalReset = game.resetVehicle;
  const hadOwnReset = Object.prototype.hasOwnProperty.call(game, "resetVehicle");
  const resetWrapped = typeof originalReset === "function";
  if (resetWrapped) {
    game.resetVehicle = function (automatic) {
      const result = originalReset.call(this, automatic);
      recordReset(automatic ? "auto-reset" : "manual-reset", Boolean(automatic), true);
      return result;
    };
  }

  try {
    return await new Promise((done, reject) => {
      function finish(reason, extra = {}) {
        if (settled) return;
        settled = true;
        closeAnomaly(lastPoint);
        closeCandidate(lastPoint);
        let snapshot;
        try {
          snapshot = window.kartGame.snapshot();
        } catch {
          snapshot = {};
        }
        const state = game.vehicle.state;
        done({
          reason,
          phase: snapshot.phase ?? game.phase,
          track: snapshot.track ?? null,
          kart: snapshot.kart ?? null,
          channel: snapshot.speedChannel ?? null,
          laps,
          expectedLaps: snapshot.totalLaps ?? null,
          time: snapshot.time ?? state.time,
          collisions: state.collisionCount ?? null,
          firstCollision,
          inputs,
          maxAirborne: round(maxAirborne, 3),
          maxSpeed: round(maxSpeed, 2),
          furthest: round(furthest, 2),
          routeMetres: round(route.length, 2),
          resets,
          resetClusters,
          anomalies,
          layerCandidates,
          candidatePasses,
          jumps,
          recoveries,
          teleports,
          resetSources,
          trace,
          frameNumber,
          wasm: window.kartGame.gf3044WasmStats?.(),
          ...(accelerated ? { travel, frameMs: 20 } : {}),
          driverVersion: driverVersion ?? null,
          finishExtra: extra,
        });
      }
      requestFinish = finish;
      timeout = setTimeout(() => finish("timeout"), deadline * 1000);

      function tick(now) {
        try {
          if (settled) return;
          frameNumber++;
          const state = game.vehicle.state;
          const { x, y, z, speed: forward, lateralSpeed, yaw, time } = state;
          if (![x, y, z, forward, lateralSpeed, yaw, time].every(Number.isFinite)) {
            finish("non-finite-state", { lastPoint });
            return;
          }
          const speed = Math.hypot(forward, lateralSpeed);
          maxSpeed = Math.max(maxSpeed, speed);
          sample = route.query(x, z, game.routeHint, y);
          if (accelerated) {
            const prior = travel.at(-1);
            if (!prior || resets.length !== prior[4] || game.currentLap !== prior[5] ||
                Math.hypot(x - prior[0], y - prior[1], z - prior[2]) >= 0.8) {
              travel.push([round(x), round(y), round(z), round(sample.s), resets.length,
                game.currentLap, Number(state.suspension.grounded), round(time)]);
            }
          }

          if (game.currentLap !== lastLap) {
            lastLap = game.currentLap;
            lastProgressS = sample.s;
            lapDistance = 0;
            maximumLapDistance = 0;
            bestLapS = 0;
            lastAdvance = now;
            reverseAttempts = 0;
          }
          if (game.currentLap > laps.length) {
            laps.push({ lap: game.currentLap, time });
          }
          if (lastProgressS === null) lastProgressS = sample.s;
          const routeDelta = wrapDelta(sample.s - lastProgressS);
          if (Math.abs(routeDelta) < 35) {
            lapDistance = Math.max(0, lapDistance + routeDelta);
          }
          lastProgressS = sample.s;
          if (lapDistance > maximumLapDistance + 0.6) {
            maximumLapDistance = lapDistance;
            lastAdvance = now;
            reverseAttempts = 0;
          }
          bestLapS = maximumLapDistance;
          furthest = Math.max(furthest, bestLapS);

          if (lastState && lastSample) {
            const jump = xzDistance(state, lastState);
            if (jump > 6 && !nearWarp(sample.index) && !nearWarp(lastSample.index) &&
                now - lastResetWall > 900 && resetOverlay?.hidden === false) {
              teleports.push({
                frame: frameNumber,
                time: round(time),
                from: { x: round(lastState.x, 2), z: round(lastState.z, 2) },
                to: { x: round(x, 2), z: round(z, 2) },
                distance: round(jump, 2),
                source: "flash-visible",
              });
              if (teleports.length > 120) teleports.shift();
              recordReset("flash", null, true);
            } else if (jump > 12 && !nearWarp(sample.index) &&
                       !nearWarp(lastSample.index) && now - lastResetWall > 900) {
              teleports.push({
                frame: frameNumber,
                time: round(time),
                from: { x: round(lastState.x, 2), z: round(lastState.z, 2) },
                to: { x: round(x, 2), z: round(z, 2) },
                distance: round(jump, 2),
                source: "large-jump-diagnostic",
              });
              if (teleports.length > 120) teleports.shift();
            }
          }

          const grounded = state.suspension?.grounded !== false;
          if (grounded) {
            if (airborneSince !== undefined &&
                (time - airborneSince >= 0.42 || Boolean(jumpRun?.takeoff))) {
              rejoinUntil = time + 4.5;
            }
            airborneSince = undefined;
          } else {
            airborneSince ??= time;
          }
          if (airborneSince !== undefined) {
            maxAirborne = Math.max(maxAirborne, time - airborneSince);
          }

          const driving = game.phase === "racing";
          let keys = driving ? controls(state) : null;
          const point = samplePoint(state, sample, keys);
          if (point.collisions > 0) firstCollision ??= point;
          point.lapDistance = round(lapDistance, 2);
          if (driving) {
            observeJump(point, keys);
            observeCandidate(point, sample);
            observeSurface(point, sample);
          }
          lastPoint = point;

          if (keys?.routeForwardSpeed > 0 && xzDistance(state, stuckAnchor) > 0.5) {
            stuckAnchor = { x, z };
            stuckAnchorTime = now;
          }

          if (driving && !reverse && state.planarSpeed < 1.4 && grounded &&
              keys?.ArrowUp && now - Math.max(stuckAnchorTime, lastAdvance) > 2400 &&
              now - lastRecoveryAt > 1600 && reverseAttempts < 3) {
            reverseAttempts++;
            const away = keys.turnAfterReverse >= 0 ? "right" : "left";
            reverse = {
              attempt: reverseAttempts,
              startedAt: now,
              until: now + 1450,
              startFrame: frameNumber,
              startTime: point.time,
              startS: point.s,
              startPos: { x, z },
              steer: reverseAttempts % 2 === 1
                ? away
                : away === "left" ? "right" : "left",
              moved: false,
            };
            stuckAnchorTime = now;
            if (reverseAttempts === 1) {
              evidence({
                kind: "recovery", phase: "start", ...point,
                attempt: reverse.attempt, steer: reverse.steer,
              });
            }
          }
          if (reverse) {
            if (xzDistance(state, reverse.startPos) > 0.8 || speed > 2.2) {
              reverse.moved = true;
            }
            if (now >= reverse.until ||
                (xzDistance(state, reverse.startPos) >= 4 && now - reverse.startedAt >= 650)) {
              const end = {
                attempt: reverse.attempt,
                steer: reverse.steer,
                startFrame: reverse.startFrame,
                startTime: reverse.startTime,
                startS: reverse.startS,
                endFrame: frameNumber,
                endTime: point.time,
                endS: point.s,
                moved: reverse.moved,
                duration: round((now - reverse.startedAt) / 1000, 3),
              };
              recoveries.push(end);
              if (reverse.attempt === 1) {
                evidence({ kind: "recovery", phase: "end", ...point, ...end });
              }
              reverse = null;
              lastRecoveryAt = now;
              stuckAnchorTime = now;
            }
          }
          if (reverse) {
            keys = {
              ArrowUp: false,
              ArrowDown: true,
              ArrowLeft: reverse.steer === "left",
              ArrowRight: reverse.steer === "right",
              targetSpeed: 0,
              error: null,
            };
          }

          if (now - nearestTrace >= 200) {
            nearestTrace = now;
            recordHistory(point, keys);
          }

          if (!driving) {
            finish(game.phase === "finished" ? "finish" : "unexpected-phase");
          } else if (now - lastAdvance > stallSeconds * 1000 &&
                     now - lastResetWall > 12_000 && !reverse) {
            finish("no-progress");
          } else {
            for (const code of ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]) {
              input(code, keys?.[code] === true);
            }
            lastState = state;
            lastSample = sample;
            if (!accelerated) frame = requestAnimationFrame(tick);
          }
        } catch (error) {
          settled = true;
          reject(error);
        }
      }
      if (!accelerated) {
        frame = requestAnimationFrame(tick);
        return;
      }
      cancelAnimationFrame(game.animationFrame);
      world.render = () => {};
      for (let step = 0; !settled && step <= deadline * 50; step++) {
        tick(clock());
        if (settled) break;
        try {
          game.frame(clock() + 20);
        } catch (error) {
          finish("runtime-error", { error: String(error), lastPoint });
        } finally {
          cancelAnimationFrame(game.animationFrame);
        }
      }
      if (!settled) finish("timeout");
    });
  } finally {
    clearTimeout(timeout);
    cancelAnimationFrame(frame);
    observer?.disconnect();
    if (resetWrapped) {
      if (hadOwnReset) game.resetVehicle = originalReset;
      else delete game.resetVehicle;
    }
    for (const key of [...pressed]) input(key, false);
    if (accelerated) {
      world.render = render;
      world.render();
    }
  }
}

function advanceFinish(until) {
  const { game, world } = window.__kartDebug;
  const render = world.render;
  try {
    world.render = () => {};
    for (let step = 0; step < 300 && game.phase === "finished"; step++) {
      if (until === "stats" && game.finishPlayback.stage === "stats") break;
      game.frame(game.lastFrame + 100);
      cancelAnimationFrame(game.animationFrame);
    }
  } finally {
    world.render = render;
    if (game.phase === "finished") world.render();
  }
}

function summarizeEvidence(report) {
  const resets = (report?.resets ?? []).filter(event => event.source !== "teleport");
  return {
    resetCount: resets.length,
    resetLoop: report?.finishExtra?.resetLoop ?? null,
    anomalyCount: report?.anomalies?.length ?? 0,
    layerCandidateCount: report?.layerCandidates?.length ?? 0,
    recoveryCount: report?.recoveries?.length ?? 0,
    teleportCount: report?.teleports?.length ?? 0,
  };
}

async function attempt(browser, options, track, cruise, screenshot) {
  const context = await browser.newContext({
    viewport: { width: 800, height: 600 }, reducedMotion: "no-preference",
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  const errors = [];
  page.on("console", message => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", error => errors.push(error.message));
  page.on("response", response => {
    if (response.status() >= 400) {
      errors.push(response.status() + " " + response.url());
    }
  });

  const evidenceDir = screenshot.replace(/\.png$/, "-evidence");
  if (!options.accelerated) await mkdir(evidenceDir, { recursive: true });
  let evidenceSequence = 0;
  const evidenceRecords = [];
  const pendingEvidence = new Set();
  if (!options.accelerated) await page.exposeFunction("__courseEvidence", payload => {
    if (evidenceSequence >= EVIDENCE_SHOT_LIMIT) return null;
    const sequence = String(++evidenceSequence).padStart(2, "0");
    const label = [payload.kind, payload.phase, payload.frame]
      .filter(value => value !== undefined && value !== null)
      .join("-").replace(/[^a-zA-Z0-9._-]+/g, "_");
    const jsonPath = join(evidenceDir, `${sequence}-${label}.json`);
    const shotPath = join(evidenceDir, `${sequence}-${label}.jpg`);
    const record = {
      sequence, kind: payload.kind, phase: payload.phase, frame: payload.frame,
      json: jsonPath, screenshot: shotPath,
    };
    evidenceRecords.push(record);
    const task = (async () => {
      await writeFile(jsonPath, JSON.stringify({
        ...payload,
        track: track.id,
        cruise,
        revision: options.revision ?? null,
        driverVersion: DRIVER_VERSION,
        driverSha256: options.driverSha256,
        hintsSha256: options.hintsSha256 ?? null,
        capturedAt: new Date().toISOString(),
      }, null, 2) + "\n");
      await page.screenshot({
        path: shotPath, type: "jpeg", quality: 72, timeout: 6000,
      }).catch(error => {
        record.screenshotError = String(error.message).split("\n")[0];
      });
    })().catch(error => {
      record.error = String(error.message).split("\n")[0];
    }).finally(() => pendingEvidence.delete(task));
    pendingEvidence.add(task);
    return null;
  });

  const hints = (options.hints?.[track.id]?.candidateSpans ?? []).filter(span =>
    Number.isFinite(span?.start) && Number.isFinite(span?.end) &&
    Number.isFinite(span?.maxGap));
  let report;
  try {
    await page.goto(options.url, { waitUntil: "domcontentloaded" });
    const single = page.getByRole("button", { name: "单人计时赛", exact: true });
    const tracks = page.locator('[data-screen="room"] [data-menu-action="tracks"]:visible');
    await single.or(tracks).first().waitFor({ state: "visible" });
    const modePage = await single.isVisible();
    if (modePage) await single.click();
    await tracks.click();
    const picker = page.getByRole("dialog", { name: "选择赛道" });
    await picker.locator("[data-search]").fill(track.id);
    await picker.locator('[data-track-id=' + JSON.stringify(track.id) + ']').click();
    await picker.locator('[data-menu-action="apply"]').click();
    await page.keyboard.press("F5");
    await page.waitForFunction(({ id, accelerated }) => {
      const state = window.kartGame?.snapshot();
      if (state?.track !== id || state.phase !== "racing") return false;
      if (accelerated) cancelAnimationFrame(window.__kartDebug.game.animationFrame);
      return true;
    }, { id: track.id, accelerated: options.accelerated }, { timeout: 90_000 });
    const routeLength = await page.evaluate(() => window.__kartDebug.world.route.length);
    const totalLaps = await page.evaluate(() => window.kartGame.snapshot().totalLaps);
    // Scale the wall-clock deadline by full race distance. A no-progress timer
    // ends stuck attempts early instead of holding a worker until that deadline.
    const deadline = options.seconds ?? Math.max(90, 60 + routeLength * totalLaps / 7);
    report = await page.evaluate(drive, {
      cruise,
      jumpCruise: options.jumpCruise,
      deadline,
      stallSeconds: options.stall,
      accelerated: options.accelerated,
      hints,
      driverVersion: DRIVER_VERSION,
      resetLoopCount: options.resetLoopCount,
      resetLoopWindow: options.resetLoopWindow,
    });
    report.entry = modePage ? "single-player" : "room";
    if (report.finishExtra?.error) errors.push(report.finishExtra.error);
    if (report.reason === "non-finite-state") errors.push(report.reason);
    if (report.track !== track.id || report.kart !== "cotton1" || report.channel !== "cn-s7") {
      errors.push(`Unexpected race: ${report.track} / ${report.kart} / ${report.channel}`);
    }
    await Promise.race([
      Promise.allSettled([...pendingEvidence]),
      page.waitForTimeout(4000),
    ]);
    if (report.reason === "finish" && report.laps.length === report.expectedLaps &&
        report.laps.every(({ lap }, index) => lap === index + 1) &&
        report.track === track.id && Number.isFinite(report.time) && report.time > 0) {
      if (options.accelerated) await page.evaluate(advanceFinish, "stats");
      await page.locator("[data-finish-times]").waitFor({ state: "visible", timeout: 25_000 });
      report.finishDisplayed = true;
      await page.screenshot({ path: screenshot, timeout: 6000 });
      if (options.accelerated) await page.evaluate(advanceFinish, "room");
      await page.locator('[data-screen="room"] [data-menu-action="start"]')
        .waitFor({ state: "visible", timeout: 25_000 });
      report.returnedToRoom = true;
      await page.screenshot({ path: screenshot.replace(/\.png$/, "-room.png"), timeout: 6000 });
    }
  } catch (error) {
    report ??= { reason: "entry-or-runtime-error" };
    errors.push(String(error.message).split("\n").slice(0, 3).join("\n"));
  } finally {
    if (!report?.finishDisplayed) {
      await page.screenshot({ path: screenshot, timeout: 5000 }).catch(() => {});
    }
    await Promise.race([
      Promise.allSettled([...pendingEvidence]),
      page.waitForTimeout(2000),
    ]).catch(() => {});
    await context.close();
  }

  const evidence = summarizeEvidence(report);
  let status;
  if (!errors.length && report.finishDisplayed && report.returnedToRoom) {
    status = evidence.anomalyCount
      ? "finished-with-anomaly"
      : evidence.resetCount
        ? "finished-with-reset"
        : "pass";
  } else if (report.reason === "reset-loop") {
    status = "reset-loop";
  } else {
    status = "needs-review";
  }
  return {
    ...report,
    cruise,
    errors,
    status,
    evidence,
    evidenceDir: options.accelerated ? null : evidenceDir,
    evidenceRecords,
    driverVersion: DRIVER_VERSION,
    driverSha256: options.driverSha256,
    hintsSha256: options.hintsSha256 ?? null,
    resetLoopCount: options.resetLoopCount,
    resetLoopWindow: options.resetLoopWindow,
  };
}

const { values } = parseArgs({ options: {
  url: { type: "string" }, ids: { type: "string" }, out: { type: "string" },
  jobs: { type: "string", default: "2" }, seconds: { type: "string" },
  stall: { type: "string", default: "16" }, revision: { type: "string" },
  attempts: { type: "string", default: "2" }, resume: { type: "boolean" },
  accelerated: { type: "boolean" },
  "jump-cruise": { type: "string" },
  hints: { type: "string" }, "reset-loop": { type: "string", default: "5" },
  "reset-window": { type: "string", default: "45" }, help: { type: "boolean" },
} });
if (values.help) {
  console.log([
    "node scripts/audit-course-finish.mjs --url=http://127.0.0.1:5198",
    "  [--ids=village,ice] [--jobs=2] [--out=DIR] [--revision=SHA] [--resume]",
    "  [--hints=route-layer-review.json] [--reset-loop=5] [--reset-window=45]",
    "  [--jump-cruise=25] [--attempts=1] [--accelerated]",
  ].join("\n"));
  process.exit(0);
}
if (!values.url) throw new Error("--url must identify the isolated game server");
const resetLoopCount = Number(values["reset-loop"]);
const resetLoopWindow = Number(values["reset-window"]);
if (!Number.isInteger(resetLoopCount) || resetLoopCount < 2 || resetLoopCount > 30) {
  throw new Error("--reset-loop must be an integer from 2 to 30.");
}
if (!Number.isFinite(resetLoopWindow) || resetLoopWindow < 5 || resetLoopWindow > 300) {
  throw new Error("--reset-window must be from 5 to 300 seconds.");
}

let hints = null;
let hintsSha256 = null;
let hintsRevision = null;
if (values.hints) {
  const hintsRaw = await readFile(resolve(values.hints), "utf8");
  const parsed = JSON.parse(hintsRaw);
  const tracks = parsed?.tracks && typeof parsed.tracks === "object"
    ? parsed.tracks
    : parsed;
  if (!tracks || typeof tracks !== "object" || Array.isArray(tracks)) {
    throw new Error("--hints must contain a tracks object.");
  }
  hints = tracks;
  hintsRevision = parsed?.revision ?? null;
  hintsSha256 = createHash("sha256").update(hintsRaw).digest("hex");
}

const options = {
  url: new URL(values.url).href,
  jobs: Number(values.jobs),
  seconds: values.seconds === undefined ? undefined : Number(values.seconds),
  stall: Number(values.stall),
  attempts: Number(values.attempts),
  accelerated: values.accelerated ?? false,
  jumpCruise: values["jump-cruise"] === undefined ? null : Number(values["jump-cruise"]),
  revision: values.revision ?? null,
  hints,
  hintsSha256,
  hintsRevision,
  resetLoopCount,
  resetLoopWindow,
  driverSha256: createHash("sha256")
    .update(await readFile(new URL(import.meta.url)))
    .digest("hex"),
};
if (!Number.isInteger(options.jobs) || options.jobs < 1 || options.jobs > 6 ||
    ![1, 2].includes(options.attempts) || !Number.isFinite(options.stall) ||
    (options.jumpCruise !== null && (!Number.isFinite(options.jumpCruise) ||
      options.jumpCruise < 9 || options.jumpCruise > 65)) ||
    options.stall < 3 ||
    (options.seconds !== undefined &&
      (!Number.isFinite(options.seconds) || options.seconds < 5))) {
  throw new Error("Use 1–6 jobs, 1–2 attempts, jump cruise 9–65 m/s and a positive race/stall limit.");
}
const out = values.out ? resolve(values.out) : await mkdtemp(join(tmpdir(), "course-finish-"));
await mkdir(out, { recursive: true });
const catalogUrl = new URL("/assets/tracks.json", options.url);
const response = await fetch(catalogUrl);
if (!response.ok) throw new Error("Track catalog HTTP " + response.status);
const raw = await response.text();
const catalog = JSON.parse(raw);
const ids = values.ids
  ? [...new Set(values.ids.split(",").map(id => id.trim()).filter(Boolean))]
  : null;
const tracks = ids ? ids.map(id => {
  const track = catalog.find(item => item.id === id);
  if (!track) throw new Error("Track is not in the race catalog: " + id);
  return track;
}) : catalog;
if (!tracks.length) throw new Error("No tracks selected");
const signature = {
  driverVersion: DRIVER_VERSION,
  driverSha256: options.driverSha256,
  catalogSha256: createHash("sha256").update(raw).digest("hex"),
  hintsSha256,
  hintsRevision,
  resetLoopCount,
  resetLoopWindow,
  revision: values.revision ?? null,
  url: options.url,
  ids: tracks.map(track => track.id),
  seconds: options.seconds ?? null,
  stall: options.stall,
  attempts: options.attempts,
  accelerated: options.accelerated,
  jumpCruise: options.jumpCruise,
};
const runPath = join(out, "run.json");
if (values.resume) {
  const previous = JSON.parse(await readFile(runPath, "utf8"));
  if (JSON.stringify(previous) !== JSON.stringify(signature)) {
    throw new Error("Resume options, driver version, hints or catalog changed");
  }
} else {
  await writeFile(runPath, JSON.stringify(signature, null, 2) + "\n", { flag: "wx" });
}
console.log("COURSE FINISH AUDIT", out, tracks.length, "tracks",
  "driver", DRIVER_VERSION, options.driverSha256.slice(0, 12),
  hintsSha256 ? "hints " + hintsSha256.slice(0, 12) : "no hints");
const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || "chrome",
  args: [
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows",
  ],
});
const iterator = tracks.values();
const results = new Map();
async function worker() {
  for (const track of iterator) {
    const file = join(out, encodeURIComponent(track.id));
    if (values.resume) {
      const cached = await readFile(file + ".json", "utf8").catch(error => {
        if (error.code !== "ENOENT") throw error;
      });
      if (cached) {
        results.set(track.id, JSON.parse(cached));
        continue;
      }
    }
    const attempts = [];
    for (const cruise of [44, 23].slice(0, options.attempts)) {
      const result = await attempt(
        browser, options, track, cruise, file + "-" + cruise + ".png",
      );
      attempts.push(result);
      if (["pass", "finished-with-reset", "finished-with-anomaly"].includes(result.status)) break;
    }
    const priority = [
      "finished-with-anomaly", "finished-with-reset", "pass", "reset-loop", "needs-review",
    ];
    const status = priority.find(candidate =>
      attempts.some(item => item.status === candidate)) ?? "needs-review";
    const result = {
      id: track.id,
      name: track.name,
      theme: track.theme,
      revision: options.revision,
      status,
      driverVersion: DRIVER_VERSION,
      driverSha256: options.driverSha256,
      hintsSha256,
      resetLoopCount,
      resetLoopWindow,
      attempts,
    };
    results.set(track.id, result);
    const temporary = file + ".json.part";
    await writeFile(temporary, JSON.stringify(result, null, options.accelerated ? 0 : 2) + "\n");
    await rename(temporary, file + ".json");
    console.log(status.toUpperCase(), track.id,
      attempts.map(item =>
        `${item.reason} ${item.laps?.length ?? 0}/${item.expectedLaps ?? "?"}` +
        ` resets=${item.evidence?.resetCount ?? 0}` +
        ` anomalies=${item.evidence?.anomalyCount ?? 0}` +
        ` recoveries=${item.evidence?.recoveryCount ?? 0}`
      ).join(" | "));
  }
}
try {
  const workers = await Promise.allSettled(
    Array.from({ length: Math.min(options.jobs, tracks.length) }, worker),
  );
  const failures = workers.filter(item => item.status === "rejected");
  if (failures.length) {
    throw new AggregateError(failures.map(item => item.reason), "Audit worker failed");
  }
} finally {
  await browser.close();
}
const entries = tracks.map(track => {
  const result = results.get(track.id);
  const attempts = result?.attempts ?? [];
  return {
    id: track.id,
    status: result?.status ?? "unrun",
    resets: attempts.reduce((sum, item) => sum + (item.evidence?.resetCount ?? 0), 0),
    anomalies: attempts.reduce((sum, item) => sum + (item.evidence?.anomalyCount ?? 0), 0),
    layerCandidates: attempts.reduce(
      (sum, item) => sum + (item.evidence?.layerCandidateCount ?? 0), 0),
    recoveries: attempts.reduce(
      (sum, item) => sum + (item.evidence?.recoveryCount ?? 0), 0),
    evidenceDirs: attempts.map(item => item.evidenceDir).filter(Boolean),
  };
});
const statuses = [
  "pass", "finished-with-anomaly", "finished-with-reset",
  "reset-loop", "needs-review", "unrun",
];
const counts = Object.fromEntries(statuses.map(status =>
  [status, entries.filter(entry => entry.status === status).length]));
await writeFile(join(out, "summary.json"), JSON.stringify({
  ...signature,
  counts,
  entries,
}, null, 2) + "\n");
console.log("TOTAL", JSON.stringify(counts));
const endCatalog = await fetch(catalogUrl);
if (!endCatalog.ok || await endCatalog.text() !== raw) {
  throw new Error("Track catalog changed during the audit");
}
if (counts.pass !== tracks.length) process.exitCode = 1;
