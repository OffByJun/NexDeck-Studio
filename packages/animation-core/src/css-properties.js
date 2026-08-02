/**
 * Property path -> CSS, for animation.
 *
 * Plain JavaScript for the same reason as the evaluator: the exported player
 * inlines this file's source, so the editor and the deck cannot disagree about
 * which CSS an animated `style.radius.topLeft` becomes.
 *
 * Paths fall into three groups, and the distinction matters:
 *
 *  - **Transform parts** compose into one `transform` string, so they have to be
 *    collected before any of them can be written.
 *  - **Direct properties** map to one CSS declaration each.
 *  - **Composite properties** (a corner of a radius, one shadow of several) need
 *    the node's other values to render, so they are reported as needing a full
 *    restyle rather than patched blindly.
 */

/** Animated paths that contribute to the `transform` string. */
var TRANSFORM_PATHS = {
  'transform.x': 'translateX',
  'transform.y': 'translateY',
  'transform.rotation': 'rotate',
  'transform.scaleX': 'scaleX',
  'transform.scaleY': 'scaleY',
  'transform.skewX': 'skewX',
  'transform.skewY': 'skewY',
  'transform.rotationX': 'rotateX',
  'transform.rotationY': 'rotateY',
  'transform.z': 'translateZ',
};

/** Animated paths that map to exactly one CSS property. */
var DIRECT_PATHS = {
  'style.opacity': { property: 'opacity', unit: '' },
  'style.blur': { property: 'filter', unit: 'px', wrap: 'blur' },
  'style.backdropBlur': { property: 'backdropFilter', unit: 'px', wrap: 'blur' },
  'style.filter': { property: 'filter', unit: '' },
  'style.clipPath': { property: 'clipPath', unit: '' },
  'style.blendMode': { property: 'mixBlendMode', unit: '' },
  'style.text.fontSize': { property: 'fontSize', unit: 'px' },
  'style.text.letterSpacing': { property: 'letterSpacing', unit: 'px' },
  'style.text.lineHeight': { property: 'lineHeight', unit: '' },
  'style.text.color': { property: 'color', unit: '' },
  'transform.width': { property: 'width', unit: 'px' },
  'transform.height': { property: 'height', unit: 'px' },
};

/**
 * Which unit a transform function takes.
 * @param {string} fn @returns {string}
 */
function transformUnit(fn) {
  if (fn === 'rotate' || fn === 'rotateX' || fn === 'rotateY' || fn === 'skewX' || fn === 'skewY') {
    return 'deg';
  }
  if (fn === 'scaleX' || fn === 'scaleY') return '';
  return 'px';
}

/**
 * Turns one node's sampled values into CSS.
 *
 * `base` carries the node's exported starting point so relative properties can
 * be expressed as offsets: an animated `transform.x` of 400 on a node exported
 * at `left: 100px` becomes `translateX(300px)`, which composes with the node's
 * own authored transform instead of fighting it.
 *
 * @param {Record<string, unknown>} values
 * @param {{ x: number, y: number, transform: string }} base
 * @returns {{ declarations: Record<string, string>, unsupported: string[] }}
 */
function animatedValuesToCss(values, base) {
  var declarations = {};
  var unsupported = [];
  var transformParts = [];
  var filters = [];

  for (var path in values) {
    if (!Object.prototype.hasOwnProperty.call(values, path)) continue;
    var value = values[path];

    var fn = TRANSFORM_PATHS[path];
    if (fn) {
      var amount = value;
      // x and y are absolute slide coordinates; the element is already placed
      // at its authored position, so animate the difference.
      if (path === 'transform.x') amount = value - base.x;
      else if (path === 'transform.y') amount = value - base.y;
      transformParts.push(fn + '(' + amount + transformUnit(fn) + ')');
      continue;
    }

    var direct = DIRECT_PATHS[path];
    if (direct) {
      var rendered = direct.wrap
        ? direct.wrap + '(' + value + direct.unit + ')'
        : String(value) + direct.unit;
      if (direct.property === 'filter' || direct.property === 'backdropFilter') {
        filters.push({ property: direct.property, value: rendered });
      } else {
        declarations[direct.property] = rendered;
      }
      continue;
    }

    // Fills, strokes, radius corners and shadows all need the node's other
    // values to render correctly. Reporting them lets the caller do a full
    // restyle for that node rather than writing a half-correct declaration.
    unsupported.push(path);
  }

  for (var i = 0; i < filters.length; i++) {
    var existing = declarations[filters[i].property];
    declarations[filters[i].property] = existing
      ? existing + ' ' + filters[i].value
      : filters[i].value;
  }

  if (transformParts.length > 0) {
    declarations.transform = (base.transform || '') + ' ' + transformParts.join(' ');
  }

  return { declarations: declarations, unsupported: unsupported };
}

/** True when a path needs the whole node restyled rather than one declaration. */
function needsFullRestyle(path) {
  return (
    !TRANSFORM_PATHS[path] &&
    !DIRECT_PATHS[path] &&
    (path.indexOf('style.fills') === 0 ||
      path.indexOf('style.strokes') === 0 ||
      path.indexOf('style.radius') === 0 ||
      path.indexOf('style.shadows') === 0)
  );
}

var NexDeckAnimationCss = {
  TRANSFORM_PATHS: TRANSFORM_PATHS,
  DIRECT_PATHS: DIRECT_PATHS,
  animatedValuesToCss: animatedValuesToCss,
  needsFullRestyle: needsFullRestyle,
};

if (typeof globalThis !== 'undefined') {
  globalThis.NexDeckAnimationCss = NexDeckAnimationCss;
}

/* NEXDECK_RUNTIME_MODULE_BOUNDARY */
export {
  animatedValuesToCss,
  needsFullRestyle,
  TRANSFORM_PATHS,
  DIRECT_PATHS,
  NexDeckAnimationCss,
};
