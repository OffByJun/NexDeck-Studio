/** Small geometry primitives shared by the layout engine, canvas and exporters. */

export interface Vec2 {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface Rect extends Vec2, Size {}

export const ZERO_RECT: Readonly<Rect> = Object.freeze({ x: 0, y: 0, width: 0, height: 0 });

export function rectRight(r: Rect): number {
  return r.x + r.width;
}

export function rectBottom(r: Rect): number {
  return r.y + r.height;
}

export function rectCenter(r: Rect): Vec2 {
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
}

export function rectsIntersect(a: Rect, b: Rect): boolean {
  return !(
    rectRight(a) <= b.x ||
    rectRight(b) <= a.x ||
    rectBottom(a) <= b.y ||
    rectBottom(b) <= a.y
  );
}

export function rectContains(outer: Rect, inner: Rect): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    rectRight(inner) <= rectRight(outer) &&
    rectBottom(inner) <= rectBottom(outer)
  );
}

export function pointInRect(p: Vec2, r: Rect): boolean {
  return p.x >= r.x && p.y >= r.y && p.x <= rectRight(r) && p.y <= rectBottom(r);
}

/** Smallest rect containing all inputs. Returns `ZERO_RECT` for an empty list. */
export function unionRects(rects: readonly Rect[]): Rect {
  if (rects.length === 0) return { ...ZERO_RECT };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of rects) {
    if (r.x < minX) minX = r.x;
    if (r.y < minY) minY = r.y;
    if (rectRight(r) > maxX) maxX = rectRight(r);
    if (rectBottom(r) > maxY) maxY = rectBottom(r);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Rounds to `precision` decimals, avoiding 0.30000000000000004-style noise in saved JSON. */
export function round(value: number, precision = 4): number {
  const f = 10 ** precision;
  return Math.round(value * f) / f;
}

export function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

/** Rotates `point` around `origin` by `degrees` (clockwise in screen space). */
export function rotatePoint(point: Vec2, origin: Vec2, degrees: number): Vec2 {
  if (degrees === 0) return { ...point };
  const rad = degToRad(degrees);
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = point.x - origin.x;
  const dy = point.y - origin.y;
  return {
    x: origin.x + dx * cos - dy * sin,
    y: origin.y + dx * sin + dy * cos,
  };
}

/** Axis-aligned bounding box of `rect` after rotating it `degrees` about its center. */
export function rotatedBounds(rect: Rect, degrees: number): Rect {
  if (degrees === 0) return { ...rect };
  const origin = rectCenter(rect);
  const corners: Vec2[] = [
    { x: rect.x, y: rect.y },
    { x: rectRight(rect), y: rect.y },
    { x: rectRight(rect), y: rectBottom(rect) },
    { x: rect.x, y: rectBottom(rect) },
  ].map((c) => rotatePoint(c, origin, degrees));
  const xs = corners.map((c) => c.x);
  const ys = corners.map((c) => c.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  return { x: minX, y: minY, width: Math.max(...xs) - minX, height: Math.max(...ys) - minY };
}
