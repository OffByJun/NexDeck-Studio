import { expandComponents } from '@nexdeck/component-engine';
import { applyData } from '@nexdeck/data-core';
import { getOrderedSlides } from '@nexdeck/document-core';
import type { NexDeckDocument, SceneNode, SlideData } from '@nexdeck/document-schema';
import { deriveLayout } from '@nexdeck/layout-engine';
import {
  cssToInlineStyle,
  describeNodeContent,
  escapeHtml,
  escapeJson,
  nodeToCss,
  renderElements,
  resolveColor,
  themeToCssVariables,
  type CssDeclarations,
} from '@nexdeck/renderer-core';
import { playerScript, playerStyles } from './player';
import { animationRuntimeScript } from './runtime-source';
import type { ExportHtmlOptions } from './types';

/**
 * Document -> HTML.
 *
 * Runs the same two derivations the canvas does, in the same order — expand
 * components, then compute layout — and paints with the same `renderer-core`
 * functions. That is what makes the exported deck match the editor rather than
 * approximate it.
 */

/**
 * Emits an `@font-face` rule per font asset.
 *
 * Without this, a deck that uses an imported font falls back to the system
 * stack in the export — every line breaks differently and the design silently
 * changes, which is exactly the kind of "close enough" the whole renderer
 * sharing exists to prevent.
 *
 * The family name is the asset's file stem, which is what the font picker will
 * offer; the format is derived from the mime type so the browser can skip a
 * download it cannot use.
 */
function renderFontFaces(
  document: NexDeckDocument,
  assetUrl: (assetId: string) => string | undefined,
): string {
  const rules: string[] = [];

  for (const assetId of document.theme.fontAssetIds) {
    const record = document.assets.assets[assetId];
    const url = assetUrl(assetId);
    if (!record || !url) continue;

    // The escape matters: an unescaped dot would match any character, so a
    // file name without an extension would lose its whole name.
    const family = record.fileName.replace(/\.[^.]+$/, '');
    const format =
      record.mimeType === 'font/woff2'
        ? 'woff2'
        : record.mimeType === 'font/woff'
          ? 'woff'
          : record.mimeType === 'font/otf'
            ? 'opentype'
            : 'truetype';

    rules.push(
      `@font-face { font-family: "${family.replace(/"/g, '')}"; src: url("${url}") format("${format}"); font-display: block; }`,
    );
  }

  return rules.join('\n');
}

/** Every asset id the deck actually references. */
export function collectUsedAssetIds(document: NexDeckDocument): Set<string> {
  const used = new Set<string>();
  const visit = (node: SceneNode): void => {
    if (typeof node.props.assetId === 'string') used.add(node.props.assetId);
    for (const fill of node.style.fills) {
      if (fill.kind === 'image') used.add(fill.assetId);
    }
  };
  for (const slide of Object.values(document.slides)) {
    for (const node of Object.values(slide.nodes)) visit(node);
  }
  for (const component of Object.values(document.components)) {
    for (const node of Object.values(component.nodes)) visit(node);
  }
  for (const fontId of document.theme.fontAssetIds) used.add(fontId);
  return used;
}

/**
 * Adjusts a node's box for the browser's own text measurement.
 *
 * The layout engine runs without a DOM here, so `hug` text falls back to its
 * authored size — which would freeze a headline at whatever height it happened
 * to have when it was typed. Handing `auto` to the browser instead lets it do
 * exactly the job the editor's DOM measurer does, so the two agree.
 */
function applyTextAutoSizing(node: SceneNode, css: CssDeclarations): CssDeclarations {
  if (node.type !== 'text') return css;
  const next = { ...css };
  if (node.layout.heightMode === 'hug' || node.props.autoHeight === true) {
    next.height = 'auto';
  }
  if (node.layout.widthMode === 'hug') {
    next.width = 'max-content';
  }
  return next;
}

function renderNode(
  node: SceneNode,
  slide: SlideData,
  document: NexDeckDocument,
  assetUrl: (assetId: string) => string | undefined,
): string {
  if (!node.visible) return '';

  const css = applyTextAutoSizing(node, nodeToCss(node, { theme: document.theme, assetUrl }));
  const content = renderElements(describeNodeContent(node, { theme: document.theme, assetUrl }));
  const children = node.childIds
    .map((id) => slide.nodes[id])
    .filter((child): child is SceneNode => child !== undefined)
    .map((child) => renderNode(child, slide, document, assetUrl))
    .join('');

  const attrs = [
    'class="nd-node"',
    `data-node-id="${escapeHtml(node.id)}"`,
    `style="${escapeHtml(cssToInlineStyle(css))}"`,
  ];
  // `role` is authored metadata the a11y checker uses; exposing it as a data
  // attribute lets a host page or a screen-reader mode make use of it.
  if (node.role) attrs.push(`data-role="${escapeHtml(node.role)}"`);

  return `<div ${attrs.join(' ')}>${content}${children}</div>`;
}

function renderSlide(
  slide: SlideData,
  document: NexDeckDocument,
  index: number,
  assetUrl: (assetId: string) => string | undefined,
  options: ExportHtmlOptions,
): string {
  // Same order as the canvas: data first (a repeater changes how many nodes
  // exist), then instances grow their children, then layout runs.
  const withData = applyData(slide, document.project.dataSources).slide;
  const expanded = expandComponents(withData, document.components).slide;
  const viewport = slide.viewport ?? document.project.defaultViewport;
  const laidOut = deriveLayout(expanded, { viewport }).slide;

  const root = laidOut.nodes[laidOut.rootId];
  const nodes = (root?.childIds ?? [])
    .map((id) => laidOut.nodes[id])
    .filter((node): node is SceneNode => node !== undefined)
    .map((node) => renderNode(node, laidOut, document, assetUrl))
    .join('');

  const solidBackground = slide.background.find((paint) => paint.kind === 'solid');
  const background =
    solidBackground?.kind === 'solid'
      ? resolveColor(solidBackground.color, document.theme)
      : (document.theme.colors['color.background'] ?? '#000');

  const notes =
    options.includeNotes !== false && slide.speakerNotes.trim().length > 0
      ? `<aside class="nd-notes">${escapeHtml(slide.speakerNotes)}</aside>`
      : '';

  return [
    `<section class="nd-slide" data-slide-id="${escapeHtml(slide.id)}" data-index="${index}"`,
    ` aria-label="${escapeHtml(slide.name)}"`,
    ` style="background:${escapeHtml(background)}">`,
    nodes,
    notes,
    '</section>',
  ].join('');
}

/** Collapses whitespace between tags without touching text content. */
function minifyHtml(html: string): string {
  return html.replace(/>\s+</g, '><').trim();
}

export function renderDeckHtml(
  document: NexDeckDocument,
  assetUrl: (assetId: string) => string | undefined,
  options: ExportHtmlOptions = {},
): string {
  const ordered = options.slideIds
    ? options.slideIds
        .map((id) => document.slides[id])
        .filter((slide): slide is SlideData => slide !== undefined)
    : getOrderedSlides(document);

  const viewport = document.project.defaultViewport;
  const title = options.title ?? document.project.name;

  const slidesHtml = ordered
    .map((slide, index) => renderSlide(slide, document, index, assetUrl, options))
    .join('');

  // Only what the runtime needs: enough to navigate and label, not a copy of
  // the document. An exported deck should not leak the whole project model.
  const runtimeData = {
    title,
    viewport,
    // Variables ship as their declared initial values, never as runtime
    // state: a deck has to present the same way every time it is opened.
    variables: document.project.variables.map((v) => ({
      name: v.name,
      initialValue: v.initialValue,
    })),
    slides: ordered.map((slide) => ({
      id: slide.id,
      name: slide.name,
      // `autoAdvanceMs` is not decoration: the player schedules on it, so
      // dropping it would silently turn every timed step into a manual one.
      steps: slide.steps.map((s) => ({
        id: s.id,
        label: s.label,
        time: s.time,
        autoAdvanceMs: s.autoAdvanceMs,
      })),
      // The timeline ships as data, not as generated CSS keyframes, because the
      // player samples it with the same evaluator the editor uses.
      timeline: slide.timeline ?? null,
      transition: slide.transition ?? null,
      interactions: slide.interactions,
    })),
  };

  const themeVariables = cssToInlineStyle(themeToCssVariables(document.theme));

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
${renderFontFaces(document, assetUrl)}
${playerStyles()}
</style>
</head>
<body>
<div class="nd-deck" style="${escapeHtml(themeVariables)}">
<div class="nd-stage" style="width:${viewport.width}px;height:${viewport.height}px">
${slidesHtml}
</div>
</div>
<div class="nd-progress"><div class="nd-progress__bar"></div></div>
<div class="nd-counter"></div>
<script>window.__NEXDECK__ = ${escapeJson(runtimeData)};</script>
<script>
${animationRuntimeScript()}
</script>
<script>
${playerScript()}
</script>
</body>
</html>
`;

  return options.minify ? minifyHtml(html) : html;
}
