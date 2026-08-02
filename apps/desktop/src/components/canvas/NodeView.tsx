import type { SceneNode, SlideData, ThemeData } from '@nexdeck/document-schema';
import {
  describeNodeContent,
  nodeToCss,
  type CssDeclarations,
  type ElementDescriptor,
} from '@nexdeck/renderer-core';
import type { CSSProperties } from 'react';
import { createElement, memo, type ReactNode } from 'react';

/**
 * Renders one document node and its subtree as DOM.
 *
 * The DOM is a pure function of the document: nothing about a node's position,
 * size or appearance is ever read back out of it. That one-way flow is why the
 * canvas, the presentation runtime and the HTML exporter can share
 * `renderer-core` and produce identical output.
 *
 * The *content* of a node comes from `describeNodeContent`, the same descriptor
 * list the exporter renders to HTML strings. Keeping the structure in one place
 * is what makes "what you see is what exports" a mechanism rather than a
 * promise — the two renderers differ only in how they materialise a descriptor.
 *
 * Memoized per node so that editing one layer does not re-render the other 199
 * on the slide.
 */
interface NodeViewProps {
  readonly node: SceneNode;
  readonly slide: SlideData;
  readonly theme: ThemeData;
  /** Node currently being text-edited; its text is hidden behind the editor. */
  readonly editingNodeId: string | null;
  /**
   * Turns an asset id into a loadable URL.
   *
   * Injected rather than imported so the same rendering path serves the editor,
   * which uses the `nexdeck-asset://` scheme, and the exporter, which uses
   * bundled files or data URIs.
   */
  readonly assetUrl: (assetId: string) => string | undefined;
}

function toReactStyle(css: CssDeclarations): CSSProperties {
  return css as unknown as CSSProperties;
}

/** Materialises a descriptor as React elements. */
function renderDescriptor(descriptor: ElementDescriptor, key: number): ReactNode {
  const props: Record<string, unknown> = { key };
  for (const [name, value] of Object.entries(descriptor.attrs ?? {})) {
    if (value === undefined) continue;
    // The descriptor uses HTML attribute names; React wants its own for a
    // handful of them.
    props[REACT_ATTRIBUTE_NAMES[name] ?? name] = value;
  }
  if (descriptor.style) props.style = toReactStyle(descriptor.style);

  const children =
    descriptor.text !== undefined
      ? descriptor.text
      : (descriptor.children ?? []).map((child, i) => renderDescriptor(child, i));

  return createElement(descriptor.tag, props, children);
}

const REACT_ATTRIBUTE_NAMES: Record<string, string> = {
  'stroke-width': 'strokeWidth',
  'stroke-linecap': 'strokeLinecap',
  class: 'className',
};

export const NodeView = memo(function NodeView({
  node,
  slide,
  theme,
  editingNodeId,
  assetUrl,
}: NodeViewProps): React.JSX.Element | null {
  if (!node.visible) return null;

  const style = toReactStyle(nodeToCss(node, { theme, assetUrl }));
  const content = describeNodeContent(node, {
    theme,
    assetUrl,
    hiddenTextNodeId: editingNodeId,
  });

  return (
    <div
      className="nd-canvas__node"
      style={style}
      data-node-id={node.id}
      data-node-type={node.type}
    >
      {content.map((descriptor, i) => renderDescriptor(descriptor, i))}
      {node.childIds.map((childId) => {
        const child = slide.nodes[childId];
        return child ? (
          <NodeView
            key={childId}
            node={child}
            slide={slide}
            theme={theme}
            editingNodeId={editingNodeId}
            assetUrl={assetUrl}
          />
        ) : null;
      })}
    </div>
  );
});
