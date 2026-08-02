import { describe, expect, it } from 'vitest';
import { animatedValuesToCss, needsFullRestyle } from './css-properties.js';

const base = { x: 100, y: 200, transform: 'rotate(10deg)' };

describe('animatedValuesToCss', () => {
  it('expresses x and y as offsets from the exported position', () => {
    const { declarations } = animatedValuesToCss({ 'transform.x': 400 }, base);
    // The element is already at left:100px, so animating to 400 is +300.
    expect(declarations.transform).toContain('translateX(300px)');
  });

  it('composes onto the node’s authored transform rather than replacing it', () => {
    const { declarations } = animatedValuesToCss({ 'transform.scaleX': 1.5 }, base);
    expect(declarations.transform?.startsWith('rotate(10deg)')).toBe(true);
    expect(declarations.transform).toContain('scaleX(1.5)');
  });

  it('collects every transform part into a single declaration', () => {
    const { declarations } = animatedValuesToCss(
      { 'transform.x': 100, 'transform.rotation': 45, 'transform.scaleY': 2 },
      base,
    );
    expect(Object.keys(declarations)).toEqual(['transform']);
    expect(declarations.transform).toContain('rotate(45deg)');
    expect(declarations.transform).toContain('scaleY(2)');
  });

  it('uses the right unit per transform function', () => {
    const { declarations } = animatedValuesToCss({ 'transform.skewX': 12 }, base);
    expect(declarations.transform).toContain('skewX(12deg)');
  });

  it('maps opacity directly', () => {
    expect(animatedValuesToCss({ 'style.opacity': 0.4 }, base).declarations.opacity).toBe('0.4');
  });

  it('wraps blur into a filter function', () => {
    expect(animatedValuesToCss({ 'style.blur': 8 }, base).declarations.filter).toBe('blur(8px)');
  });

  it('combines several filter contributions', () => {
    const { declarations } = animatedValuesToCss(
      { 'style.blur': 4, 'style.filter': 'saturate(2)' },
      base,
    );
    expect(declarations.filter).toContain('blur(4px)');
    expect(declarations.filter).toContain('saturate(2)');
  });

  it('animates text properties', () => {
    const { declarations } = animatedValuesToCss(
      { 'style.text.fontSize': 48, 'style.text.color': 'rgb(255, 0, 0)' },
      base,
    );
    expect(declarations.fontSize).toBe('48px');
    expect(declarations.color).toBe('rgb(255, 0, 0)');
  });

  it('animates size', () => {
    const { declarations } = animatedValuesToCss({ 'transform.width': 320 }, base);
    expect(declarations.width).toBe('320px');
  });

  it('reports composite properties instead of half-applying them', () => {
    const { declarations, unsupported } = animatedValuesToCss(
      { 'style.radius.topLeft': 12, 'style.opacity': 1 },
      base,
    );
    expect(unsupported).toEqual(['style.radius.topLeft']);
    // The property it *can* handle is still applied.
    expect(declarations.opacity).toBe('1');
  });

  it('knows which paths need a full restyle', () => {
    expect(needsFullRestyle('style.fills[0].color')).toBe(true);
    expect(needsFullRestyle('style.shadows[0].blur')).toBe(true);
    expect(needsFullRestyle('style.opacity')).toBe(false);
    expect(needsFullRestyle('transform.x')).toBe(false);
  });

  it('produces nothing for an empty sample', () => {
    const { declarations, unsupported } = animatedValuesToCss({}, base);
    expect(declarations).toEqual({});
    expect(unsupported).toEqual([]);
  });
});
