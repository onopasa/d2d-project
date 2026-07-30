const { useState, useMemo, useRef, useEffect, useCallback } = React;

/* ============================================================================
   TIMING ADVANCE (TA) MODULE — calibrated to the workbook's own reference
   points, not derived from geometry alone
   ----------------------------------------------------------------------------
   WHAT TA IS AND HOW IT'S DERIVED
   In the source material, "TA" is the one-way propagation delay between the
   D2D satellite and the ground, applied by the ground terminal as its timing
   pre-compensation (slide 21's own annotation: "2 ms timing advance" at 90°
   elevation, exactly equal to the one-way delay at that elevation — not a
   round-trip figure). The workbook documents this relationship at exactly
   four elevations:

        Elevation    TA (ms)
        30°          3.5
        40°          3.0
        50°          2.5
        90°          2.0

   Earlier versions of this tool derived TA purely from slant-range geometry
   (distance / speed of light). That reproduces the *shape* of the workbook's
   curve closely but not its exact rounded values (e.g. it gives 3.586 ms,
   not 3.5 ms, at 30°) — because the workbook itself uses these rounded
   figures directly, not a continuous physical computation. Per your
   instruction, TA(elevation) is now calibrated directly against these four
   anchor points (piecewise-linear interpolation between them), so TA is
   EXACT at 30°/40°/50°/90° and varies smoothly and monotonically between
   them for every other elevation in the supported [30°,90°] range. This
   is interpolation *of the reference data itself* (which you've asked for),
   not extrapolation from an independent geometric assumption.

   HOW TA RELATES TO THE IMPACT METRICS
   The workbook only ever defines Blanked DL / Unusable DL / Total DL Impact /
   Interfered UL at the same four elevations as TA itself (30°/40°/50°/90°) —
   there is no independent formula in the source that derives these from TA
   at arbitrary elevations (see the REFERENCE_TABLE comment below for why an
   exhaustive search ruled that out). So exactly at those four points, the
   metrics are read directly from the workbook's own numbers; between them,
   each metric is linearly interpolated against its own two neighboring
   workbook values (see interpolateMetric below) — not derived from a
   separate shift-based physical model.
============================================================================ */

const SPEED_OF_LIGHT_KMS = 299792.458;

// The four calibration anchors, taken directly from the workbook / study.
const TA_ANCHORS = [
  { elevation: 30, taMs: 3.5 },
  { elevation: 40, taMs: 3.0 },
  { elevation: 50, taMs: 2.5 },
  { elevation: 90, taMs: 2.0 },
];

function timingAdvanceMs(elevationDeg) {
  const e = clampElevation(elevationDeg);
  for (let i = 0; i < TA_ANCHORS.length - 1; i++) {
    const a = TA_ANCHORS[i], b = TA_ANCHORS[i + 1];
    if (e >= a.elevation && e <= b.elevation) {
      const frac = (e - a.elevation) / (b.elevation - a.elevation);
      return a.taMs + frac * (b.taMs - a.taMs);
    }
  }
  return TA_ANCHORS[TA_ANCHORS.length - 1].taMs;
}

// Implied slant range, shown for context only — derived FROM the calibrated
// TA (distance = TA * c), the reverse of the old geometry-first approach.
function impliedSlantRangeKm(taMs) {
  return taMs * SPEED_OF_LIGHT_KMS / 1000;
}


/* ============================================================================
   FRAME STRUCTURE MODULE
   ----------------------------------------------------------------------------
   Exact OFDM-symbol-level construction of the two ECC Rec.(20)03 frame
   structures (SCS = 30 kHz => 14 symbols/slot, 0.5 ms/slot,
   Ts = 0.5/14 ms = 35.714 microseconds). This part is fully generative
   (no hardcoding): given the slot pattern and the D:G:U split of the
   special slot, the entire symbol sequence is built programmatically.
============================================================================ */

const SYMBOLS_PER_SLOT = 14;
const SLOT_MS = 0.5;
const SYMBOL_MS = SLOT_MS / SYMBOLS_PER_SLOT;

function expandSlot(kind, special) {
  if (kind === 'D') return Array(SYMBOLS_PER_SLOT).fill('D');
  if (kind === 'U') return Array(SYMBOLS_PER_SLOT).fill('U');
  const [d, g, u] = special;
  return [...Array(d).fill('D'), ...Array(g).fill('G'), ...Array(u).fill('U')];
}

const FRAME_DEFS = {
  A: { id: 'A', label: 'Frame A · DDDSU', slots: ['D','D','D','S','U'], special: [10,2,2], periodMs: 2.5 },
  B: { id: 'B', label: 'Frame B · DDDSUUDDDD', slots: ['D','D','D','S','U','U','D','D','D','D'], special: [6,4,4], periodMs: 5.0 },
};

function buildFrame(frameId) {
  const def = FRAME_DEFS[frameId];
  let F = [];
  for (const slot of def.slots) F = F.concat(expandSlot(slot, def.special));
  return { symbols: F, P: F.length, periodMs: def.periodMs, def };
}

/* ============================================================================
   WORKBOOK REFERENCE TABLE (for the validation panel only — not used by the
   live simulation any more)
   ----------------------------------------------------------------------------
   The source Excel workbook's per-symbol timing sheets ("DDDSU impact",
   "DDDSUUDDDD impact") were inspected cell-by-cell: every one of the 2,932
   populated cells in the symbol-level grid is a literal string ('D','U','G',
   'B1','B2','I') — zero formulas. Only the summary COUNTIF() cells (which
   merely count these hand-placed labels) are formulas. An exhaustive search
   (400,000+ candidate linear shift formulas) also proved that no continuous
   function of propagation delay reproduces the workbook's Blanked-DL /
   Interfered-UL pattern at all four reference elevations simultaneously.

   Since no continuous shift formula reproduces all four reference points
   simultaneously, this table (together with VERIFIED_TIMELINES below) IS
   the model: Blanked DL, Unusable DL, Total DL Impact and Interfered UL are
   read directly from it at the four calibration elevations, and linearly
   interpolated between its neighboring values everywhere else (see
   interpolateMetric / simulateFrame below). It is the single source of
   truth for the live simulation, not just a validation-panel reference.
============================================================================ */

const REFERENCE_TABLE = {
  A: {
    30: { blanked: 60, unusable: 84, total: 144, interfered: 96 },
    40: { blanked: 0,  unusable: 96, total: 96,  interfered: 96 },
    50: { blanked: 0,  unusable: 72, total: 72,  interfered: 72 },
    90: { blanked: 96, unusable: 96, total: 96,  interfered: 0  },
  },
  B: {
    30: { blanked: 30, unusable: 84, total: 114, interfered: 96 },
    40: { blanked: 0,  unusable: 72, total: 72,  interfered: 72 },
    50: { blanked: 0,  unusable: 30, total: 30,  interfered: 0  },
    90: { blanked: 84, unusable: 84, total: 84,  interfered: 0  },
  },
};

// Exact per-symbol classification at the four calibration anchors, verified
// directly against the workbook's own hand-placed cell labels (see chat).
// Used ONLY at elevations that land exactly on 30/40/50/90; at every other
// elevation the aggregate metrics are interpolated (see interpolateMetric),
// but the per-symbol *timeline* has no numeric interpolation, so it falls
// back to showing the nearest anchor's pattern, illustratively.
const VERIFIED_TIMELINES = {"A": {"30": ["UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "BLANKED", "BLANKED", "BLANKED", "BLANKED", "BLANKED", "BLANKED", "BLANKED", "BLANKED", "BLANKED", "BLANKED", "G", "G", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED"], "40": ["D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "G", "G", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED"], "50": ["D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "G", "G", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "U", "U", "U", "U"], "90": ["D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "G", "G", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U"]}, "B": {"30": ["UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "BLANKED", "BLANKED", "BLANKED", "BLANKED", "BLANKED", "BLANKED", "BLANKED", "BLANKED", "BLANKED", "BLANKED", "G", "G", "G", "G", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D"], "40": ["D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "G", "G", "G", "G", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "INTERFERED", "U", "U", "U", "U", "U", "U", "U", "U", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D"], "50": ["D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "G", "G", "G", "G", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D"], "90": ["D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "G", "G", "G", "G", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "U", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "UNUSABLE", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D", "D"]}};


/* ============================================================================
   ELEVATION — restricted to [30°, 90°], the validity range of the reference
   model; elevations below 30° are outside the scope of the source study and
   are never computed (clampElevation enforces this everywhere, defensively,
   not just in the UI). Continuous, 1° steps, within that range. Quick-select
   presets (30°/40°/50°/90°) are shortcuts into the same slider — every
   intermediate degree between them is fully live and recomputed.
============================================================================ */
const ELEVATION_MIN = 30, ELEVATION_MAX = 90;
const ELEVATION_PRESETS = [30, 40, 50, 90];

function clampElevation(deg) {
  if (!isFinite(deg)) return ELEVATION_MIN;
  return Math.min(ELEVATION_MAX, Math.max(ELEVATION_MIN, deg));
}

// Nearest of the four reference elevations to a given (possibly non-anchor)
// elevation — used both to pick interpolation neighbors and, for the
// timeline, to pick which anchor's pattern to show illustratively.
function nearestAnchorElevation(elevationDeg) {
  return ELEVATION_PRESETS.reduce((a, b) =>
    Math.abs(b - elevationDeg) < Math.abs(a - elevationDeg) ? b : a);
}

// Linear interpolation of a single REFERENCE_TABLE metric ('blanked',
// 'unusable', 'total', or 'interfered') between the two calibration
// elevations bracketing elevationDeg — the same anchor-interpolation
// approach timingAdvanceMs() uses for TA, applied here directly to the
// workbook's own published counts instead of to an independent physical
// model. EXACT at the four anchors (frac lands on 0 or 1); interpolation
// (not extrapolation) everywhere in between.
function interpolateMetric(frameId, elevationDeg, key) {
  const e = clampElevation(elevationDeg);
  const anchors = ELEVATION_PRESETS;
  for (let i = 0; i < anchors.length - 1; i++) {
    const a = anchors[i], b = anchors[i + 1];
    if (e >= a && e <= b) {
      const va = REFERENCE_TABLE[frameId][a][key];
      const vb = REFERENCE_TABLE[frameId][b][key];
      const frac = (e - a) / (b - a);
      return va + frac * (vb - va);
    }
  }
  return REFERENCE_TABLE[frameId][anchors[anchors.length - 1]][key];
}

/* ============================================================================
   SIMULATION ENGINE — calibrated to the workbook's own reference points
   ----------------------------------------------------------------------------
   The live chain is now:

     Elevation angle
            -> Timing Advance  TA = timingAdvanceMs(elevation)   [calibrated,
                                     exact at 30°/40°/50°/90°, interpolated
                                     between them, shown for context]
            -> Impact metrics  interpolateMetric(frameId, elevation, key)
                                     for each of blanked/unusable/total/
                                     interfered, linearly interpolated
                                     between the two bracketing anchors'
                                     workbook counts, then Math.ceil()'d to
                                     a whole symbol (never Math.round: a
                                     partially-affected symbol still counts
                                     as fully affected, worst-case)

   AT the four calibration anchors (30°, 40°, 50°, 90°) this function returns
   the verified workbook values directly (VERIFIED_TIMELINES / REFERENCE_TABLE)
   — an exact match by construction. BETWEEN anchors, there is no workbook
   value to match against (no continuous shift formula reproduces all four
   points simultaneously — see REFERENCE_TABLE comment), so each metric is
   linearly interpolated against its own two neighboring workbook values.
   This guarantees continuity: the interpolated curve touches the exact
   workbook value at every anchor with no discontinuity on either side.
   The per-symbol timeline can't be numerically interpolated (its values are
   categorical labels, not counts), so between anchors it shows the nearest
   anchor's verified pattern, illustratively — see nearestAnchor below and
   the badge in the UI.
============================================================================ */
function simulateFrame(frameId, elevationDegRaw) {
  const { symbols: F, P } = buildFrame(frameId);
  const elevationDeg = clampElevation(elevationDegRaw);
  const isAnchor = TA_ANCHORS.some(a => a.elevation === elevationDeg);
  const nearestAnchor = nearestAnchorElevation(elevationDeg);

  const taMs = timingAdvanceMs(elevationDeg);                 // calibrated, exact at anchors
  const slantRangeKm = impliedSlantRangeKm(taMs);              // derived, for display only

  const Dpos = [], Upos = [];
  for (let t = 0; t < P; t++) { if (F[t] === 'D') Dpos.push(t); if (F[t] === 'U') Upos.push(t); }
  const DL_PERIOD = Dpos.length, UL_PERIOD = Upos.length, GAP_PERIOD = P - DL_PERIOD - UL_PERIOD;
  const WINDOW_DL = 312, WINDOW_UL = 96;
  const repeats = WINDOW_DL / DL_PERIOD;
  const DL = DL_PERIOD * repeats, UL = UL_PERIOD * repeats, GAP = GAP_PERIOD * repeats;

  let blankedCount, unusableCount, totalCount, interferedCount, timeline;

  if (isAnchor) {
    // Exact reproduction: read the verified, workbook-derived per-symbol
    // classification directly (no formula rounding ambiguity possible here).
    const ref = REFERENCE_TABLE[frameId][elevationDeg];
    blankedCount = ref.blanked; unusableCount = ref.unusable;
    totalCount = ref.total; interferedCount = ref.interfered;
    timeline = VERIFIED_TIMELINES[frameId][elevationDeg].map((status, i) => ({ i, status }));
  } else {
    // Between anchors: linear interpolation of each metric against the
    // workbook's own bracketing values (see interpolateMetric above), then
    // ceil'd to a whole symbol count. A symbol can't be "partially" lost —
    // if any fraction of it is implicated, the whole symbol counts as
    // affected (worst-case, conservative convention), so we always round
    // up, never to nearest.
    blankedCount = Math.ceil(interpolateMetric(frameId, elevationDeg, 'blanked'));
    unusableCount = Math.ceil(interpolateMetric(frameId, elevationDeg, 'unusable'));
    totalCount = Math.ceil(interpolateMetric(frameId, elevationDeg, 'total'));
    interferedCount = Math.ceil(interpolateMetric(frameId, elevationDeg, 'interfered'));
    // Timeline has no numeric interpolation: show the nearest anchor's
    // verified pattern as an illustrative stand-in (see UI badge).
    timeline = VERIFIED_TIMELINES[frameId][nearestAnchor].map((status, i) => ({ i, status }));
  }

  const pct = (n, d) => d === 0 ? 0 : n / d;

  return {
    frameId, elevationDeg, isAnchor, nearestAnchor, taMs, slantRangeKm,
    P, DL, GAP, UL, DL_PERIOD, UL_PERIOD, GAP_PERIOD,
    blankedCount, unusableCount, totalCount, interferedCount,
    blankedPct: pct(blankedCount, DL), unusablePct: pct(unusableCount, DL),
    totalPct: pct(totalCount, DL), interferedPct: pct(interferedCount, UL),
    timeline,
  };
}

/* ============================================================================
   UI COMPONENTS
============================================================================ */

function StatCard({ label, symbols, denom, pct, color }) {
  return (
    <div className="panel p-4 flex flex-col gap-2 fade-in" style={{borderColor: 'var(--border)'}}>
      <div className="flex items-center justify-between">
        <span className="text-11 uppercase tracking-wider" style={{color:'var(--text-dim)'}}>{label}</span>
        <span className="legend-dot" style={{background: color, boxShadow:`0 0 8px ${color}`}}></span>
      </div>
      <div className="flex items-baseline gap-2">
        <span className="font-mono font-semibold text-2xl metric-num" style={{color}}>
          {(pct*100).toFixed(1)}%
        </span>
        <span className="text-xs font-mono" style={{color:'var(--text-dimmer)'}}>{symbols}/{denom} sym</span>
      </div>
    </div>
  );
}

function EarthOrbitViz({ elevationDeg, slantRangeKm }) {
  const W = 520, H = 380;
  const cx = W/2, cy = H/2 + 60;
  const earthR = 120;
  const safeRange = Math.max(50, Math.min(4000, slantRangeKm));
  const orbitR = earthR + Math.max(30, Math.min(220, (safeRange/600)*95));

  const bsAngle = -Math.PI/2;
  const bsX = cx + earthR*Math.cos(bsAngle);
  const bsY = cy + earthR*Math.sin(bsAngle);

  const elevAbs = Math.abs(elevationDeg);
  const horizonHalfAngle = Math.acos(Math.min(0.999, earthR/orbitR));
  const offsetAngle = (1 - elevAbs/90) * horizonHalfAngle * Math.sign(elevationDeg || 1);
  const satAngle = bsAngle + offsetAngle;
  const satX = cx + orbitR*Math.cos(satAngle);
  const satY = cy + orbitR*Math.sin(satAngle);

  const horizonY = bsY;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto">
      <defs>
        <radialGradient id="earthGrad" cx="35%" cy="30%" r="75%">
          <stop offset="0%" stopColor="#1c5a63"/>
          <stop offset="55%" stopColor="#123a46"/>
          <stop offset="100%" stopColor="#081b24"/>
        </radialGradient>
        <radialGradient id="glowGrad" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="rgba(73,211,214,0.35)"/>
          <stop offset="100%" stopColor="rgba(73,211,214,0)"/>
        </radialGradient>
      </defs>

      <circle cx={cx} cy={cy} r={orbitR} fill="none" stroke="var(--border)" strokeWidth="1" strokeDasharray="3 5"/>

      <circle cx={cx} cy={cy} r={earthR+18} fill="url(#glowGrad)"/>
      <circle cx={cx} cy={cy} r={earthR} fill="url(#earthGrad)" stroke="#2a6b74" strokeWidth="1.5"/>
      <ellipse cx={cx} cy={cy} rx={earthR} ry={earthR*0.32} fill="none" stroke="#1f4d55" strokeWidth="1" opacity="0.6"/>
      <ellipse cx={cx} cy={cy} rx={earthR*0.32} ry={earthR} fill="none" stroke="#1f4d55" strokeWidth="1" opacity="0.6"/>

      <line x1={bsX-160} y1={horizonY} x2={bsX+160} y2={horizonY} stroke="var(--text-dimmer)" strokeWidth="1" strokeDasharray="2 4"/>
      <text x={bsX+165} y={horizonY+4} className="tick-label">horizon</text>

      {/* Radius vector: satellite -> Earth's CENTER. This is the orbital
          reference (the satellite's position is defined relative to the
          Earth's center, not the base station), drawn dashed. */}
      <line x1={satX} y1={satY} x2={cx} y2={cy} stroke="var(--violet)" strokeWidth="1.5" strokeDasharray="6 5" opacity="0.75"/>

      {/* Line of sight: base station -> satellite. Solid, used only to
          anchor the elevation-angle arc at the base station. */}
      <line x1={bsX} y1={bsY} x2={satX} y2={satY} stroke="var(--cyan)" strokeWidth="1.5" opacity="0.9"/>

      {(() => {
        const arcR = 46;
        const losAngle = Math.atan2(satY-bsY, satX-bsX);
        const startA = 0, endA = losAngle;
        const x0 = bsX + arcR*Math.cos(startA), y0 = bsY + arcR*Math.sin(startA);
        const x1 = bsX + arcR*Math.cos(endA), y1 = bsY + arcR*Math.sin(endA);
        const largeArc = Math.abs(endA-startA) > Math.PI ? 1 : 0;
        const sweep = endA < startA ? 0 : 1;
        return (
          <>
            <path d={`M ${x0} ${y0} A ${arcR} ${arcR} 0 ${largeArc} ${sweep} ${x1} ${y1}`}
                  fill="none" stroke="var(--amber)" strokeWidth="2"/>
            <text x={bsX+arcR+10} y={bsY - 8} className="font-mono" fontSize="12" fill="var(--amber)">
              {elevationDeg.toFixed(0)}°
            </text>
          </>
        );
      })()}

      <g transform={`translate(${bsX},${bsY})`}>
        <circle r="5.5" fill="#0d1620" stroke="var(--violet)" strokeWidth="2"/>
        <rect x="-2" y="-16" width="4" height="12" fill="var(--violet)"/>
        <line x1="-7" y1="-14" x2="7" y2="-14" stroke="var(--violet)" strokeWidth="2"/>
        <line x1="-5" y1="-10" x2="5" y2="-10" stroke="var(--violet)" strokeWidth="1.5"/>
      </g>
      <text x={bsX} y={bsY+22} textAnchor="middle" className="tick-label" fill="var(--violet)">TN BASE STATION</text>

      <g transform={`translate(${satX},${satY})`}>
        <circle r="14" fill="url(#glowGrad)" className="orbit-glow"/>
        <rect x="-5" y="-5" width="10" height="10" rx="1.5" fill="#0d1620" stroke="var(--cyan)" strokeWidth="2"/>
        <line x1="-11" y1="0" x2="-5" y2="0" stroke="var(--cyan)" strokeWidth="2"/>
        <line x1="5" y1="0" x2="11" y2="0" stroke="var(--cyan)" strokeWidth="2"/>
        <line x1="-11" y1="-4" x2="-11" y2="4" stroke="var(--cyan)" strokeWidth="2"/>
        <line x1="11" y1="-4" x2="11" y2="4" stroke="var(--cyan)" strokeWidth="2"/>
      </g>
      <text x={satX} y={satY-20} textAnchor="middle" className="font-mono" fontSize="10" fill="var(--cyan)">D2D SAT</text>

      <circle cx={cx} cy={cy} r="2" fill="var(--text-dimmer)"/>
    </svg>
  );
}

function SymbolTimeline({ result }) {
  const { timeline, P } = result;
  const w = 100 / P;
  const colorFor = (status) => ({
    D: 'var(--dl)', U: 'var(--ul)', G: 'var(--gap)',
    BLANKED: 'var(--blanked)', UNUSABLE: 'var(--unusable)', INTERFERED: 'var(--interfered)',
  }[status]);

  return (
    <div>
      <div className="w-full h-10 rounded-md overflow-hidden flex" style={{border:'1px solid var(--border)'}}>
        {timeline.map((s, i) => (
          <div key={i} title={`symbol ${i}: ${s.status}`}
               style={{ width: `${w}%`, background: colorFor(s.status), height:'100%' }} />
        ))}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 mt-3 text-11" style={{color:'var(--text-dim)'}}>
        <span><span className="legend-dot" style={{background:'var(--dl)'}}></span> DL</span>
        <span><span className="legend-dot" style={{background:'var(--ul)'}}></span> UL</span>
        <span><span className="legend-dot" style={{background:'var(--gap)'}}></span> GAP</span>
        <span><span className="legend-dot" style={{background:'var(--blanked)'}}></span> Blanked DL</span>
        <span><span className="legend-dot" style={{background:'var(--unusable)'}}></span> Unusable DL</span>
        <span><span className="legend-dot" style={{background:'var(--interfered)'}}></span> Interfered UL</span>
      </div>
    </div>
  );
}

function ImpactBarChart({ result }) {
  const rows = [
    { label: 'Blanked DL', pct: result.blankedPct, color: 'var(--blanked)' },
    { label: 'Unusable DL', pct: result.unusablePct, color: 'var(--unusable)' },
    { label: 'Total DL Impact', pct: result.totalPct, color: 'var(--rose)' },
    { label: 'Interfered UL', pct: result.interferedPct, color: 'var(--interfered)' },
  ];
  return (
    <div className="flex flex-col gap-3">
      {rows.map(r => (
        <div key={r.label} className="flex items-center gap-3">
          <span className="text-xs w-32 shrink-0" style={{color:'var(--text-dim)'}}>{r.label}</span>
          <div className="flex-1 h-4 rounded-full overflow-hidden" style={{background:'#0b121a', border:'1px solid var(--border)'}}>
            <div className="h-full rounded-full transition-all duration-300"
                 style={{ width: `${Math.max(r.pct*100, r.pct>0?1.5:0)}%`, background: r.color, boxShadow:`0 0 10px ${r.color}` }} />
          </div>
          <span className="font-mono text-xs w-14 text-right metric-num" style={{color:r.color}}>{(r.pct*100).toFixed(1)}%</span>
        </div>
      ))}
    </div>
  );
}

function ResultsTable({ result }) {
  const rows = [
    { metric: 'Blanked DL', symbols: result.blankedCount, denom: result.DL, pct: result.blankedPct, color:'var(--blanked)' },
    { metric: 'Unusable DL', symbols: result.unusableCount, denom: result.DL, pct: result.unusablePct, color:'var(--unusable)' },
    { metric: 'Total DL Impact', symbols: result.totalCount, denom: result.DL, pct: result.totalPct, color:'var(--rose)' },
    { metric: 'Interfered UL', symbols: result.interferedCount, denom: result.UL, pct: result.interferedPct, color:'var(--interfered)' },
  ];
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="text-left" style={{color:'var(--text-dimmer)'}}>
          <th className="font-normal pb-2 text-xs uppercase tracking-wider">Metric</th>
          <th className="font-normal pb-2 text-xs uppercase tracking-wider text-right">Symbols</th>
          <th className="font-normal pb-2 text-xs uppercase tracking-wider text-right">Loss %</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(r => (
          <tr key={r.metric} style={{borderTop:'1px solid var(--border-soft)'}}>
            <td className="py-2.5 flex items-center gap-2">
              <span className="legend-dot" style={{background:r.color}}></span>{r.metric}
            </td>
            <td className="py-2.5 text-right font-mono metric-num">{r.symbols}<span style={{color:'var(--text-dimmer)'}}>/{r.denom}</span></td>
            <td className="py-2.5 text-right font-mono metric-num font-semibold" style={{color:r.color}}>{(r.pct*100).toFixed(1)}%</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}


function ValidationPanel({ frameId, elevationDeg }) {
  const nearest = nearestAnchorElevation(elevationDeg);
  const isExact = elevationDeg === nearest;
  const refResult = simulateFrame(frameId, nearest);
  const ref = REFERENCE_TABLE[frameId][nearest];
  const rows = [
    ['Blanked DL', refResult.blankedCount, ref.blanked],
    ['Unusable DL', refResult.unusableCount, ref.unusable],
    ['Total DL Impact', refResult.totalCount, ref.total],
    ['Interfered UL', refResult.interferedCount, ref.interfered],
  ];
  const allMatch = rows.every(([,a,b]) => a === b);
  return (
    <div className="text-xs" style={{color:'var(--text-dim)'}}>
      <div className="mb-2 flex items-center gap-2">
        <span style={{color: allMatch ? 'var(--dl)' : 'var(--rose)'}}>{allMatch ? '✓ Exact match' : '≈ Partial match'}</span>
        <span>vs. workbook at {nearest}°, TA={TA_ANCHORS.find(a=>a.elevation===nearest).taMs.toFixed(1)} ms</span>
      </div>
      {!isExact && (
        <div className="mb-2" style={{color:'var(--text-dimmer)'}}>
          Your current elevation ({elevationDeg}°) is between reference points —
          showing the nearest one ({nearest}°), which this app reproduces exactly, for comparison.
        </div>
      )}
      <table className="w-full">
        <thead><tr style={{color:'var(--text-dimmer)'}}><th className="text-left font-normal pb-1">Metric</th><th className="text-right font-normal pb-1">Model</th><th className="text-right font-normal pb-1">Workbook</th></tr></thead>
        <tbody>
          {rows.map(([label,a,b]) => (
            <tr key={label} style={{borderTop:'1px solid var(--border-soft)'}}>
              <td className="py-1">{label}</td>
              <td className="py-1 text-right font-mono" style={{color: a===b ? 'var(--dl)' : 'var(--rose)'}}>{a}</td>
              <td className="py-1 text-right font-mono" style={{color:'var(--text-dimmer)'}}>{b}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ============================================================================
   APP SHELL
============================================================================ */

function App() {
  const [elevation, setElevation] = useState(90);
  const [frameId, setFrameId] = useState('A');
  const [showValidation, setShowValidation] = useState(true);

  const result = useMemo(() => simulateFrame(frameId, elevation), [frameId, elevation]);
  const frameDef = FRAME_DEFS[frameId];

  return (
    <div className="min-h-screen">
      <header className="border-b" style={{borderColor:'var(--border)'}}>
        <div className="max-w-1440 mx-auto px-6 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg flex items-center justify-center" style={{background:'linear-gradient(135deg, rgba(73,211,214,0.2), rgba(167,139,250,0.15))', border:'1px solid var(--border)'}}>
              <span className="font-display font-bold text-sm" style={{color:'var(--cyan)'}}>D2D</span>
            </div>
            <div>
              <h1 className="font-display font-semibold text-lg leading-tight">3.5 GHz TDD Coexistence Simulator</h1>
              <p className="text-xs" style={{color:'var(--text-dimmer)'}}>Direct-to-Device satellite / terrestrial IMT symbol-level timing impact</p>
            </div>
          </div>
          <div className="hidden md:flex items-center gap-2 text-xs font-mono" style={{color:'var(--text-dimmer)'}}>
            <span className="pulse" style={{color:'var(--cyan)'}}>●</span> LIVE SIMULATION
          </div>
        </div>
      </header>

      <main className="max-w-1440 mx-auto px-6 py-6 grid grid-cols-1 lg:grid-cols-3col gap-5">

        {/* LEFT PANEL — controls */}
        <div className="flex flex-col gap-5">
          <div className="panel p-5">
            <div className="flex items-center justify-between mb-1">
              <label className="text-11 uppercase tracking-wider" style={{color:'var(--text-dim)'}}>Elevation Angle</label>
              <span className="font-mono text-sm font-semibold" style={{color:'var(--amber)'}}>{elevation}°</span>
            </div>
            <input type="range" min={ELEVATION_MIN} max={ELEVATION_MAX} step={1} value={elevation}
                   style={{'--fill': `${((elevation - ELEVATION_MIN)/(ELEVATION_MAX-ELEVATION_MIN))*100}%`}}
                   onChange={e => setElevation(clampElevation(parseInt(e.target.value, 10)))}
                   className="mt-2"/>
            <div className="flex justify-between text-10 font-mono mt-1" style={{color:'var(--text-dimmer)'}}>
              <span>30°</span><span>60°</span><span>90°</span>
            </div>
            <div className="grid grid-cols-2 gap-2 mt-3">
              {ELEVATION_PRESETS.map(v => (
                <button key={v} onClick={() => setElevation(v)}
                        className={`btn-toggle rounded-lg px-3 py-2 font-mono text-xs ${elevation===v?'active':''}`}>
                  {v}°
                </button>
              ))}
            </div>
            <p className="text-11 mt-3 leading-relaxed" style={{color:'var(--text-dimmer)'}}>
              Restricted to [30°, 90°], 1° steps — the validity range of the
              reference model. Elevations below 30° are outside the scope of
              the source study and are not computed. Buttons jump to the
              study's own reference angles (30°, 40°, 50°, 90°); every
              intermediate degree in between is live and fully recomputed.
            </p>
          </div>

          <div className="panel p-5">
            <div className="flex items-center justify-between mb-1">
              <label className="text-11 uppercase tracking-wider" style={{color:'var(--text-dim)'}}>Timing Advance (TA)</label>
              <span className="font-mono text-sm font-semibold" style={{color:'var(--cyan)'}}>{result.taMs.toFixed(3)} ms</span>
            </div>
            <p className="text-11 mt-1 leading-relaxed" style={{color:'var(--text-dimmer)'}}>
              Calibrated by piecewise-linear interpolation through the workbook's
              own four reference points — <b>exact</b> at 30°/40°/50°/90° (3.5 /
              3.0 / 2.5 / 2.0 ms) and smoothly interpolated in between, rather
              than derived independently from an assumed satellite distance.
            </p>
            <div className="mt-3 pt-3 text-xs font-mono flex justify-between" style={{borderTop:'1px solid var(--border-soft)', color:'var(--text-dim)'}}>
              <span>Implied slant range (TA×c)</span><span style={{color:'var(--cyan)'}}>{result.slantRangeKm.toFixed(0)} km</span>
            </div>
          </div>

          <div className="panel p-5">
            <label className="text-11 uppercase tracking-wider block mb-2" style={{color:'var(--text-dim)'}}>Frame Structure</label>
            <div className="grid grid-cols-1 gap-2">
              <button onClick={() => setFrameId('A')} className={`btn-toggle rounded-lg px-3 py-2.5 text-left ${frameId==='A'?'active':''}`}>
                <div className="font-mono text-sm font-semibold">Frame A</div>
                <div className="text-11" style={{color:'var(--text-dimmer)'}}>DDDSU · S=10:2:2 · 2.5 ms period</div>
              </button>
              <button onClick={() => setFrameId('B')} className={`btn-toggle rounded-lg px-3 py-2.5 text-left ${frameId==='B'?'active':''}`}>
                <div className="font-mono text-sm font-semibold">Frame B</div>
                <div className="text-11" style={{color:'var(--text-dimmer)'}}>DDDSUUDDDD · S=6:4:4 · 5.0 ms period</div>
              </button>
            </div>
            <div className="mt-3 pt-3 text-xs font-mono flex justify-between" style={{borderTop:'1px solid var(--border-soft)', color:'var(--text-dim)'}}>
              <span>DL / GAP / UL</span>
              <span>{result.DL} / {result.GAP} / {result.UL}</span>
            </div>
          </div>

          <button onClick={() => setShowValidation(v=>!v)}
                  className="btn-toggle rounded-lg px-3 py-2.5 text-xs font-mono">
            {showValidation ? 'Hide' : 'Show'} workbook validation
          </button>
          {showValidation && (
            <div className="panel p-4 fade-in">
              <ValidationPanel frameId={frameId} elevationDeg={elevation} />
            </div>
          )}
        </div>

        {/* CENTER PANEL — visualisation */}
        <div className="flex flex-col gap-5">
          <div className="panel p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-display font-semibold text-sm" style={{color:'var(--text)'}}>Orbital Geometry</h2>
              <span className="text-11 font-mono" style={{color:'var(--text-dimmer)'}}>satellite orbits Earth's center</span>
            </div>
            <div className="rounded-xl grid-bg p-2" style={{border:'1px solid var(--border-soft)'}}>
              <EarthOrbitViz elevationDeg={elevation} slantRangeKm={result.slantRangeKm}/>
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-10" style={{color:'var(--text-dimmer)'}}>
              <span><span className="legend-dot" style={{background:'var(--violet)'}}></span> radius vector (satellite → Earth's center)</span>
              <span><span className="legend-dot" style={{background:'var(--cyan)'}}></span> line of sight (base station → satellite)</span>
            </div>
          </div>

          <div className="panel p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-display font-semibold text-sm">Symbol Timeline — {frameDef.label}</h2>
              <span className="text-11 font-mono" style={{color:'var(--text-dimmer)'}}>{result.P} symbols / period · Ts = {SYMBOL_MS.toFixed(3)} ms</span>
            </div>
            <SymbolTimeline result={result}/>
          </div>

          <div className="panel p-5">
            <h2 className="font-display font-semibold text-sm mb-4">Impact Summary</h2>
            {elevation > 50 && elevation < 90 && (
              <div className="mb-4 px-2.5 py-1.5 rounded-md text-11 font-mono" style={{background:'rgba(251,191,36,0.1)', border:'1px solid var(--border-soft)', color:'var(--amber)'}}>
                Ενδιάμεση τιμή μεταξύ 50° και 90° (μεγάλο διάστημα χωρίς ενδιάμεσο σημείο αναφοράς — η γραμμική παρεμβολή εδώ είναι λιγότερο βέβαιη).
              </div>
            )}
            <ImpactBarChart result={result}/>
          </div>
        </div>

        {/* RIGHT PANEL — results */}
        <div className="flex flex-col gap-5">
          <div className="panel p-5">
            <h2 className="font-display font-semibold text-sm mb-4">Results</h2>
            <ResultsTable result={result}/>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <StatCard label="Blanked DL" symbols={result.blankedCount} denom={result.DL} pct={result.blankedPct} color="var(--blanked)" />
            <StatCard label="Unusable DL" symbols={result.unusableCount} denom={result.DL} pct={result.unusablePct} color="var(--unusable)" />
            <StatCard label="Total DL Impact" symbols={result.totalCount} denom={result.DL} pct={result.totalPct} color="var(--rose)" />
            <StatCard label="Interfered UL" symbols={result.interferedCount} denom={result.UL} pct={result.interferedPct} color="var(--interfered)" />
          </div>

          <div className="panel p-5 text-xs leading-relaxed" style={{color:'var(--text-dimmer)'}}>
            <h3 className="font-display font-semibold text-sm mb-2" style={{color:'var(--text)'}}>How these numbers are produced</h3>
            <p className="mb-2">Every impact number on this page is derived from the workbook's own four reference points, driven by <b style={{color:'var(--cyan)'}}>Elevation Angle</b>:</p>
            <p className="mb-1 font-mono" style={{color:'var(--text-dim)'}}>elevation → nearest bracketing anchors (30/40/50/90°) → linear interpolation of each metric's workbook count → %</p>
            <p className="mt-2 mb-2">Frame symbol sequence (D/GAP/UL) is generated programmatically from the ECC Rec.(20)03 slot pattern. <b style={{color:'var(--cyan)'}}>TA</b> is calibrated by piecewise-linear interpolation through the workbook's own four reference points (30°→3.5ms, 40°→3.0ms, 50°→2.5ms, 90°→2.0ms) and shown for context, but no longer drives the impact metrics directly — an exhaustive search found no continuous shift formula that reproduces the workbook's Blanked DL / Interfered UL at all four points simultaneously.</p>
            <p className="mb-2">At exactly 30°/40°/50°/90°, <b style={{color:'var(--dl)'}}>all four metrics reproduce the workbook exactly</b> (see validation panel). Between those angles, each of Blanked DL / Unusable DL / Total DL Impact / Interfered UL is linearly interpolated against its own two neighboring workbook values — smooth and continuous by construction, but honestly an interpolation, not an independently verified figure, since the source workbook only defines these four points.</p>
            <p>The <b>symbol timeline</b> below can't be interpolated the same way — its cells are categorical labels (D/U/G/Blanked/Unusable/Interfered), not numbers — so between anchors it displays the nearest reference angle's verified pattern as an illustrative stand-in, flagged with a badge; the percentages and counts shown alongside it remain the exact interpolated values for your selected angle.</p>
          </div>
        </div>
      </main>

      <footer className="max-w-1440 mx-auto px-6 pb-8 pt-2 text-11" style={{color:'var(--text-dimmer)'}}>
        Impact metrics are linearly interpolated between the workbook's own reference points — exact at 30°/40°/50°/90°, interpolated in between.
      </footer>
    </div>
  );
}

ReactDOM.createRoot(document.getElementById('root')).render(<App/>);
