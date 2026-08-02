import type { SceneNode } from '@nexdeck/document-schema';
import type { MeasureContent } from '@nexdeck/layout-engine';

/**
 * DOM-backed content measurement for `hug` sizing.
 *
 * Uses one reused, off-screen element rather than reading the live canvas: the
 * live element's size is already the *result* of layout, so measuring it would
 * feed the engine its own output and make hug sizing oscillate. Measuring a
 * detached copy keeps the flow one-way, which is the same reason the canvas
 * never reads geometry back out of the DOM.
 *
 * Only text is measured today. Other leaves keep their authored size, which the
 * engine treats as the honest fallback.
 */
let probe: HTMLDivElement | null = null;

function getProbe(): HTMLDivElement {
  if (probe) return probe;
  const element = document.createElement('div');
  element.setAttribute('aria-hidden', 'true');
  element.style.cssText = [
    'position:absolute',
    'visibility:hidden',
    'pointer-events:none',
    'top:-100000px',
    'left:-100000px',
    'white-space:pre-wrap',
    'word-break:break-word',
    'contain:content',
  ].join(';');
  document.body.appendChild(element);
  probe = element;
  return element;
}

export const measureContent: MeasureContent = (node: SceneNode, constraints) => {
  if (node.type !== 'text') return undefined;

  const text = typeof node.props.text === 'string' ? node.props.text : '';
  const style = node.style.text;
  const element = getProbe();

  // An empty string collapses to zero height, which makes a newly created text
  // box vanish; measuring a single space keeps one line's worth of height.
  element.textContent = text.length > 0 ? text : ' ';
  element.style.width =
    node.layout.widthMode === 'hug' && constraints.maxWidth !== undefined
      ? `${constraints.maxWidth}px`
      : `${node.transform.width}px`;
  element.style.fontFamily = style?.fontFamily ?? 'inherit';
  element.style.fontSize = `${style?.fontSize ?? 24}px`;
  element.style.fontWeight = String(style?.fontWeight ?? 400);
  element.style.fontStyle = style?.fontStyle ?? 'normal';
  element.style.lineHeight = String(style?.lineHeight ?? 1.4);
  element.style.letterSpacing = `${style?.letterSpacing ?? 0}px`;
  element.style.textTransform = style?.textTransform ?? 'none';

  const rect = element.getBoundingClientRect();
  return { width: Math.ceil(rect.width), height: Math.ceil(rect.height) };
};
