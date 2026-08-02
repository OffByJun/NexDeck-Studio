import type { ElementDescriptor } from './content';
import type { CssDeclarations } from './style';

/**
 * Descriptor -> HTML string.
 *
 * Used by the exporters. The editor renders the same descriptors with React, so
 * the two cannot drift in structure — only in how they are materialised.
 */

const VOID_ELEMENTS = new Set(['img', 'br', 'hr', 'input', 'source', 'track']);

/**
 * Escapes text for HTML.
 *
 * Applied to every value that reaches the output, including slide names and
 * user text. An exported deck is a web page: unescaped user content is a
 * scripting hole in a file the user will happily send to other people.
 */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Serializes a value for embedding inside a `<script>` block.
 *
 * `<` is escaped because a `</script>` sequence inside a string would close the
 * block early. U+2028 and U+2029 are valid in JSON but are line terminators in
 * a JavaScript string literal, so leaving them raw turns the embedded document
 * into a syntax error — a failure that only shows up in the exported file.
 */
// Built from char codes rather than written literally, so this source file
// itself stays pure ASCII. A raw U+2028 in source is invisible in most
// editors and breaks the parser in exactly the confusing way described above.
const LINE_TERMINATORS = new RegExp(
  '[' + String.fromCharCode(0x2028) + String.fromCharCode(0x2029) + ']',
  'g',
);

export function escapeJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(LINE_TERMINATORS, (match) => '\\u' + match.charCodeAt(0).toString(16));
}

function toCssProperty(key: string): string {
  return key.startsWith('--') ? key : key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
}

/** camelCase CSS keys to kebab-case declarations. Custom properties pass through. */
export function cssToInlineStyle(css: CssDeclarations): string {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(css)) {
    if (value === undefined || value === '') continue;
    parts.push(`${toCssProperty(key)}:${value}`);
  }
  return parts.join(';');
}

export function cssToRuleBody(css: CssDeclarations, indent = '  '): string {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(css)) {
    if (value === undefined || value === '') continue;
    parts.push(`${indent}${toCssProperty(key)}: ${value};`);
  }
  return parts.join('\n');
}

export function renderElement(descriptor: ElementDescriptor): string {
  const attrs: string[] = [];
  for (const [name, value] of Object.entries(descriptor.attrs ?? {})) {
    if (value === undefined || value === false) continue;
    if (value === true) {
      attrs.push(name);
      continue;
    }
    attrs.push(`${name}="${escapeHtml(String(value))}"`);
  }
  if (descriptor.style) {
    const inline = cssToInlineStyle(descriptor.style);
    if (inline) attrs.push(`style="${escapeHtml(inline)}"`);
  }

  const open = `<${descriptor.tag}${attrs.length > 0 ? ` ${attrs.join(' ')}` : ''}>`;
  if (VOID_ELEMENTS.has(descriptor.tag)) return open;

  const inner =
    descriptor.text !== undefined
      ? escapeHtml(descriptor.text)
      : (descriptor.children ?? []).map(renderElement).join('');

  return `${open}${inner}</${descriptor.tag}>`;
}

export function renderElements(descriptors: readonly ElementDescriptor[]): string {
  return descriptors.map(renderElement).join('');
}
