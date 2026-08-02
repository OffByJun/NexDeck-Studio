/**
 * The animation evaluator.
 *
 * Written as dependency-free, ES5-compatible JavaScript for one reason: this
 * exact file runs in two places. The editor imports it to scrub and preview;
 * the HTML exporter inlines its source text into the standalone player. If the
 * two had separate implementations — say WAAPI for playback and a sampler for
 * scrubbing — they would drift, and the drift would only ever be visible in an
 * exported deck.
 *
 * It is a *sampler*, not a scheduler: given a timeline and a time, it returns
 * the property values at that instant. That shape is what makes scrubbing,
 * playback, step navigation and frame-accurate video export all the same
 * operation.
 *
 * @typedef {{ id: string, time: number, value: unknown, easing: unknown, relative: boolean }} Keyframe
 * @typedef {{ id: string, targetNodeId: string, propertyPath: string, keyframes: Keyframe[], blendMode: string, enabled: boolean }} Track
 * @typedef {{ id: string, name: string, duration: number, tracks: Track[], loop: string, timeScale: number, markers: unknown[] }} Timeline
 */

/* ------------------------------------------------------------------ *
 * Easing
 * ------------------------------------------------------------------ */

var BEZIER_PRESETS = {
  linear: [0, 0, 1, 1],
  ease: [0.25, 0.1, 0.25, 1],
  'ease-in': [0.42, 0, 1, 1],
  'ease-out': [0, 0, 0.58, 1],
  'ease-in-out': [0.42, 0, 0.58, 1],
};

/**
 * Cubic bezier easing, solved by Newton-Raphson with a bisection fallback.
 *
 * Newton converges in two or three iterations for the curves people actually
 * author, but it can stall where the curve is flat; bisection is slower and
 * always converges, so it takes over when the derivative is too small to trust.
 *
 * @param {number} x1 @param {number} y1 @param {number} x2 @param {number} y2
 * @param {number} t
 * @returns {number}
 */
function cubicBezier(x1, y1, x2, y2, t) {
  if (t <= 0) return 0;
  if (t >= 1) return 1;

  function curve(a, b, u) {
    var v = 1 - u;
    return 3 * v * v * u * a + 3 * v * u * u * b + u * u * u;
  }
  function slope(a, b, u) {
    var v = 1 - u;
    return 3 * v * v * a + 6 * v * u * (b - a) + 3 * u * u * (1 - b);
  }

  var guess = t;
  for (var i = 0; i < 8; i++) {
    var error = curve(x1, x2, guess) - t;
    if (Math.abs(error) < 1e-6) return curve(y1, y2, guess);
    var derivative = slope(x1, x2, guess);
    if (Math.abs(derivative) < 1e-6) break;
    guess -= error / derivative;
  }

  var low = 0;
  var high = 1;
  guess = t;
  for (var j = 0; j < 24; j++) {
    var value = curve(x1, x2, guess);
    if (Math.abs(value - t) < 1e-6) break;
    if (value > t) high = guess;
    else low = guess;
    guess = (low + high) / 2;
  }
  return curve(y1, y2, guess);
}

/**
 * A damped spring, sampled by normalized progress rather than by wall time.
 *
 * Real springs are simulated over time and settle when they run out of energy.
 * Sampling one at an arbitrary instant needs a closed form, so this uses the
 * analytic solution for a damped harmonic oscillator: it looks like a spring,
 * it is deterministic, and — crucially for scrubbing — asking for t=0.5 twice
 * gives the same answer both times.
 *
 * @param {number} t @param {number} stiffness @param {number} damping @param {number} mass
 * @returns {number}
 */
function springEase(t, stiffness, damping, mass) {
  if (t <= 0) return 0;
  if (t >= 1) return 1;

  var w0 = Math.sqrt(stiffness / mass);
  var zeta = damping / (2 * Math.sqrt(stiffness * mass));
  // Scaled so the visible motion fills the segment rather than trailing off.
  var x = t * 8;

  if (zeta < 1) {
    var wd = w0 * Math.sqrt(1 - zeta * zeta);
    return (
      1 - Math.exp(-zeta * w0 * x) * (Math.cos(wd * x) + ((zeta * w0) / wd) * Math.sin(wd * x))
    );
  }
  return 1 - (1 + w0 * x) * Math.exp(-w0 * x);
}

/**
 * Maps linear progress through an easing definition.
 * @param {number} t @param {unknown} easing @returns {number}
 */
function applyEasing(t, easing) {
  if (t <= 0) return 0;
  if (t >= 1) return 1;

  if (typeof easing === 'string') {
    // A held keyframe keeps its value until the next one: no interpolation at
    // all, which is what makes stepped animation and "appear at t" possible.
    if (easing === 'hold' || easing === 'step-end') return 0;
    if (easing === 'step-start') return 1;
    var preset = BEZIER_PRESETS[easing];
    if (preset) return cubicBezier(preset[0], preset[1], preset[2], preset[3], t);
    return t;
  }

  if (easing && typeof easing === 'object') {
    if (easing.kind === 'cubic-bezier' && easing.points) {
      var p = easing.points;
      return cubicBezier(p[0], p[1], p[2], p[3], t);
    }
    if (easing.kind === 'spring') {
      return springEase(t, easing.stiffness || 170, easing.damping || 26, easing.mass || 1);
    }
    if (easing.kind === 'steps') {
      var count = easing.count || 1;
      var stepped = easing.position === 'start' ? Math.ceil(t * count) : Math.floor(t * count);
      return Math.min(1, Math.max(0, stepped / count));
    }
  }
  return t;
}

/* ------------------------------------------------------------------ *
 * Interpolation
 * ------------------------------------------------------------------ */

var HEX_RE = /^#([0-9a-f]{3,8})$/i;
var RGB_RE = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+))?\s*\)$/i;

/**
 * Parses a CSS colour into RGBA, or returns null if it is not one.
 * @param {unknown} value @returns {number[] | null}
 */
function parseColor(value) {
  if (typeof value !== 'string') return null;

  var hex = HEX_RE.exec(value.trim());
  if (hex) {
    var body = hex[1];
    if (body.length === 3 || body.length === 4) {
      var expanded = '';
      for (var i = 0; i < body.length; i++) expanded += body[i] + body[i];
      body = expanded;
    }
    if (body.length !== 6 && body.length !== 8) return null;
    return [
      parseInt(body.slice(0, 2), 16),
      parseInt(body.slice(2, 4), 16),
      parseInt(body.slice(4, 6), 16),
      body.length === 8 ? parseInt(body.slice(6, 8), 16) / 255 : 1,
    ];
  }

  var rgb = RGB_RE.exec(value.trim());
  if (rgb) {
    return [
      parseFloat(rgb[1]),
      parseFloat(rgb[2]),
      parseFloat(rgb[3]),
      rgb[4] === undefined ? 1 : parseFloat(rgb[4]),
    ];
  }
  return null;
}

function formatColor(rgba) {
  var r = Math.round(Math.min(255, Math.max(0, rgba[0])));
  var g = Math.round(Math.min(255, Math.max(0, rgba[1])));
  var b = Math.round(Math.min(255, Math.max(0, rgba[2])));
  var a = Math.min(1, Math.max(0, rgba[3]));
  return a >= 1
    ? 'rgb(' + r + ', ' + g + ', ' + b + ')'
    : 'rgba(' + r + ', ' + g + ', ' + b + ', ' + a + ')';
}

/**
 * Interpolates between two values of the same shape.
 *
 * Numbers and colours blend; arrays and objects blend element-wise so that a
 * gradient or a shadow can animate. Anything else — a string, a boolean, an
 * enum — snaps at the halfway point rather than producing nonsense, which is
 * the only honest answer for a value that has no midpoint.
 *
 * @param {unknown} from @param {unknown} to @param {number} t @returns {unknown}
 */
function interpolate(from, to, t) {
  if (t <= 0) return from;
  if (t >= 1) return to;

  if (typeof from === 'number' && typeof to === 'number') {
    return from + (to - from) * t;
  }

  var fromColor = parseColor(from);
  var toColor = parseColor(to);
  if (fromColor && toColor) {
    return formatColor([
      fromColor[0] + (toColor[0] - fromColor[0]) * t,
      fromColor[1] + (toColor[1] - fromColor[1]) * t,
      fromColor[2] + (toColor[2] - fromColor[2]) * t,
      fromColor[3] + (toColor[3] - fromColor[3]) * t,
    ]);
  }

  if (Array.isArray(from) && Array.isArray(to) && from.length === to.length) {
    var out = [];
    for (var i = 0; i < from.length; i++) out.push(interpolate(from[i], to[i], t));
    return out;
  }

  if (from && to && typeof from === 'object' && typeof to === 'object') {
    var merged = {};
    for (var key in to) {
      if (Object.prototype.hasOwnProperty.call(to, key)) {
        merged[key] = Object.prototype.hasOwnProperty.call(from, key)
          ? interpolate(from[key], to[key], t)
          : to[key];
      }
    }
    return merged;
  }

  return t < 0.5 ? from : to;
}

/* ------------------------------------------------------------------ *
 * Sampling
 * ------------------------------------------------------------------ */

/**
 * The value of one track at a given time.
 *
 * Before the first keyframe the track holds its first value, and after the last
 * it holds its last. Clamping rather than extrapolating means a node with an
 * animation starting at 2s does not fly in from nowhere during the first two
 * seconds.
 *
 * @param {Track} track @param {number} timeMs @returns {unknown}
 */
function sampleTrack(track, timeMs) {
  var keys = track.keyframes;
  if (!keys || keys.length === 0) return undefined;
  if (keys.length === 1) return keys[0].value;

  // Keyframes are kept sorted by the command layer; sorting defensively here
  // would hide a bug rather than fix it, so this trusts the invariant.
  // Strictly less-than: at a boundary the segment loop below decides, which is
  // what lets two keyframes sharing a time act as a hard cut (the later value
  // wins at that instant). A `<=` here would let the clamp answer first and
  // make the cut arrive one frame late.
  if (timeMs < keys[0].time) return keys[0].value;
  var last = keys[keys.length - 1];
  if (timeMs >= last.time) return last.value;

  for (var i = 0; i < keys.length - 1; i++) {
    var a = keys[i];
    var b = keys[i + 1];
    if (timeMs < a.time || timeMs > b.time) continue;

    var span = b.time - a.time;
    // Two keyframes at the same time is a hard cut, not a division by zero.
    var progress = span <= 0 ? 1 : (timeMs - a.time) / span;
    return interpolate(a.value, b.value, applyEasing(progress, a.easing));
  }
  return last.value;
}

/**
 * The natural length of a timeline: the last keyframe on any track.
 * @param {Timeline} timeline @returns {number}
 */
function timelineDuration(timeline) {
  if (timeline.duration > 0) return timeline.duration;
  var end = 0;
  for (var i = 0; i < timeline.tracks.length; i++) {
    var keys = timeline.tracks[i].keyframes;
    if (keys && keys.length > 0) {
      var lastTime = keys[keys.length - 1].time;
      if (lastTime > end) end = lastTime;
    }
  }
  return end;
}

/**
 * Maps a wall-clock time onto the timeline, applying loop mode and time scale.
 * @param {Timeline} timeline @param {number} timeMs @returns {number}
 */
function resolveTime(timeline, timeMs) {
  var duration = timelineDuration(timeline);
  if (duration <= 0) return 0;

  var scaled = timeMs * (timeline.timeScale > 0 ? timeline.timeScale : 1);
  if (timeline.loop === 'loop') {
    return ((scaled % duration) + duration) % duration;
  }
  if (timeline.loop === 'ping-pong') {
    var cycle = duration * 2;
    var position = ((scaled % cycle) + cycle) % cycle;
    return position <= duration ? position : cycle - position;
  }
  return Math.min(Math.max(scaled, 0), duration);
}

/**
 * Every animated property value at `timeMs`, grouped by node.
 *
 * Returns `{ nodeId: { propertyPath: value } }`. Tracks are applied in order,
 * so a later track on the same property wins — the same rule the layer list
 * uses, and the one users already expect from a stack.
 *
 * @param {Timeline | undefined} timeline @param {number} timeMs
 * @returns {Record<string, Record<string, unknown>>}
 */
function sampleTimeline(timeline, timeMs) {
  var result = {};
  if (!timeline || !timeline.tracks) return result;

  var time = resolveTime(timeline, timeMs);

  for (var i = 0; i < timeline.tracks.length; i++) {
    var track = timeline.tracks[i];
    if (track.enabled === false) continue;

    var value = sampleTrack(track, time);
    if (value === undefined) continue;

    if (!result[track.targetNodeId]) result[track.targetNodeId] = {};
    result[track.targetNodeId][track.propertyPath] = value;
  }
  return result;
}

/**
 * The timeline position a presentation step settles on.
 * @param {{ steps?: Array<{ time: number }> }} slide @param {number} stepIndex
 * @returns {number}
 */
function stepTime(slide, stepIndex) {
  var steps = slide && slide.steps ? slide.steps : [];
  if (steps.length === 0) return 0;
  var index = Math.min(Math.max(stepIndex, 0), steps.length - 1);
  return steps[index].time;
}

/* ------------------------------------------------------------------ *
 * Exports
 *
 * Assigned to a namespace object as well as exported, so the exporter can
 * inline this file's source into a plain <script> and reach the same functions
 * without a module loader.
 * ------------------------------------------------------------------ */

var NexDeckAnimation = {
  applyEasing: applyEasing,
  cubicBezier: cubicBezier,
  springEase: springEase,
  parseColor: parseColor,
  formatColor: formatColor,
  interpolate: interpolate,
  sampleTrack: sampleTrack,
  sampleTimeline: sampleTimeline,
  timelineDuration: timelineDuration,
  resolveTime: resolveTime,
  stepTime: stepTime,
};

if (typeof globalThis !== 'undefined') {
  globalThis.NexDeckAnimation = NexDeckAnimation;
}

/*
 * Everything below this marker is ES module syntax, which a classic <script>
 * cannot parse. The exporter cuts the file here and inlines the rest, reaching
 * the functions through the `NexDeckAnimation` global assigned above.
 *
 * A marker rather than a regex over `export`: the cut point is then a decision
 * recorded in the file, not a guess made by the tool reading it.
 */
/* NEXDECK_RUNTIME_MODULE_BOUNDARY */
export {
  applyEasing,
  cubicBezier,
  springEase,
  parseColor,
  formatColor,
  interpolate,
  sampleTrack,
  sampleTimeline,
  timelineDuration,
  resolveTime,
  stepTime,
  NexDeckAnimation,
};
