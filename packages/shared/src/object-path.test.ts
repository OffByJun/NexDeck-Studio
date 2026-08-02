import { describe, expect, it } from 'vitest';
import { deletePath, formatPath, getPath, parsePath, setPath } from './object-path';

describe('parsePath', () => {
  it('splits dotted and bracketed segments', () => {
    expect(parsePath('style.strokes[0].width')).toEqual(['style', 'strokes', 0, 'width']);
  });

  it('round-trips through formatPath', () => {
    const path = 'style.strokes[2].color.alpha';
    expect(formatPath(parsePath(path))).toBe(path);
  });

  it('returns an empty list for an empty path', () => {
    expect(parsePath('')).toEqual([]);
  });
});

describe('getPath', () => {
  const target = { style: { strokes: [{ width: 2 }], fill: null } };

  it('reads nested values', () => {
    expect(getPath(target, 'style.strokes[0].width')).toBe(2);
  });

  it('returns undefined for missing segments instead of throwing', () => {
    expect(getPath(target, 'style.missing.deep')).toBeUndefined();
    expect(getPath(target, 'style.fill.color')).toBeUndefined();
  });
});

describe('setPath', () => {
  it('does not mutate the input', () => {
    const target = { transform: { x: 0, y: 0 } };
    const next = setPath(target, 'transform.x', 100);
    expect(target.transform.x).toBe(0);
    expect(next.transform.x).toBe(100);
  });

  it('keeps untouched branches referentially identical', () => {
    const target = { a: { deep: 1 }, b: { deep: 2 } };
    const next = setPath(target, 'a.deep', 9);
    expect(next.b).toBe(target.b);
    expect(next.a).not.toBe(target.a);
  });

  it('creates missing containers, arrays for numeric segments', () => {
    const next = setPath({} as Record<string, unknown>, 'style.strokes[1].width', 4);
    expect(next).toEqual({ style: { strokes: [undefined, { width: 4 }] } });
    expect(Array.isArray((next.style as { strokes: unknown[] }).strokes)).toBe(true);
  });

  it('replaces the whole target for an empty path', () => {
    expect(setPath({ a: 1 }, '', { b: 2 })).toEqual({ b: 2 });
  });
});

describe('deletePath', () => {
  it('removes an object key', () => {
    const next = deletePath({ a: 1, b: 2 }, 'b');
    expect(next).toEqual({ a: 1 });
  });

  it('splices an array element', () => {
    const next = deletePath({ list: [1, 2, 3] }, 'list[1]');
    expect(next.list).toEqual([1, 3]);
  });

  it('is a no-op when the parent does not exist', () => {
    const target = { a: 1 };
    expect(deletePath(target, 'missing.key')).toBe(target);
  });
});
