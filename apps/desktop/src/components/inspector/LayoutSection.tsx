import type { SceneNode, SlideData } from '@nexdeck/document-schema';
import { NumberField } from '../fields/NumberField';

interface LayoutSectionProps {
  readonly slide: SlideData;
  readonly node: SceneNode;
  readonly update: (changes: Record<string, unknown>, mergeKey?: string) => void;
  readonly endGesture: () => void;
}

/**
 * Auto layout controls.
 *
 * Split into two groups because they answer different questions: how this node
 * arranges its children, and how this node sizes itself inside its parent. The
 * second group is only meaningful when the parent is a layout container, so it
 * says so rather than offering controls that would do nothing.
 */
export function LayoutSection({
  slide,
  node,
  update,
  endGesture,
}: LayoutSectionProps): React.JSX.Element {
  const layout = node.layout;
  const parent = node.parentId ? slide.nodes[node.parentId] : undefined;
  const parentManages = parent !== undefined && parent.layout.mode !== 'absolute';
  const isContainer = node.childIds.length > 0 || layout.mode !== 'absolute';

  return (
    <>
      <section className="nd-inspector__section">
        <div className="nd-inspector__legend">Layout of children</div>
        <div className="nd-inspector__grid">
          <label className="nd-field nd-field--wide">
            <span className="nd-field__label">Mode</span>
            <select value={layout.mode} onChange={(e) => update({ 'layout.mode': e.target.value })}>
              <option value="absolute">Absolute (free placement)</option>
              <option value="flex">Auto layout (row / column)</option>
              <option value="grid">Grid</option>
            </select>
          </label>

          {layout.mode === 'flex' && (
            <>
              <label className="nd-field">
                <span className="nd-field__label">Direction</span>
                <select
                  value={layout.direction}
                  onChange={(e) => update({ 'layout.direction': e.target.value })}
                >
                  <option value="row">Row</option>
                  <option value="column">Column</option>
                </select>
              </label>
              <NumberField
                label="Gap"
                min={0}
                value={layout.gap}
                onChange={(v) => update({ 'layout.gap': v }, `layout.gap:${node.id}`)}
                onCommit={endGesture}
              />
              <label className="nd-field">
                <span className="nd-field__label">Align (cross axis)</span>
                <select
                  value={layout.alignItems}
                  onChange={(e) => update({ 'layout.alignItems': e.target.value })}
                >
                  {['start', 'center', 'end', 'stretch'].map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <label className="nd-field">
                <span className="nd-field__label">Distribute (main axis)</span>
                <select
                  value={layout.justifyContent}
                  onChange={(e) => update({ 'layout.justifyContent': e.target.value })}
                >
                  {['start', 'center', 'end', 'space-between', 'space-around', 'space-evenly'].map(
                    (v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    ),
                  )}
                </select>
              </label>
            </>
          )}

          {layout.mode === 'grid' && (
            <>
              <label className="nd-field nd-field--wide">
                <span className="nd-field__label">Columns (CSS track list)</span>
                <input
                  value={layout.gridTemplateColumns ?? ''}
                  placeholder="repeat(3, 1fr)"
                  onChange={(e) => update({ 'layout.gridTemplateColumns': e.target.value })}
                  onBlur={endGesture}
                />
              </label>
              <NumberField
                label="Gap"
                min={0}
                value={layout.gap}
                onChange={(v) => update({ 'layout.gap': v }, `layout.gap:${node.id}`)}
                onCommit={endGesture}
              />
              <NumberField
                label="Row gap"
                min={0}
                value={layout.rowGap ?? layout.gap}
                onChange={(v) => update({ 'layout.rowGap': v }, `layout.rowgap:${node.id}`)}
                onCommit={endGesture}
              />
            </>
          )}

          {isContainer &&
            (['top', 'right', 'bottom', 'left'] as const).map((side) => (
              <NumberField
                key={side}
                label={`Padding ${side}`}
                min={0}
                value={layout.padding[side]}
                onChange={(v) =>
                  update({ [`layout.padding.${side}`]: v }, `layout.padding:${node.id}`)
                }
                onCommit={endGesture}
              />
            ))}
        </div>
      </section>

      <section className="nd-inspector__section">
        <div className="nd-inspector__legend">Sizing</div>
        <div className="nd-inspector__grid">
          <label className="nd-field">
            <span className="nd-field__label">Width</span>
            <select
              value={layout.widthMode}
              onChange={(e) => update({ 'layout.widthMode': e.target.value })}
            >
              <option value="fixed">Fixed</option>
              <option value="hug">Hug contents</option>
              <option value="fill">Fill container</option>
            </select>
          </label>
          <label className="nd-field">
            <span className="nd-field__label">Height</span>
            <select
              value={layout.heightMode}
              onChange={(e) => update({ 'layout.heightMode': e.target.value })}
            >
              <option value="fixed">Fixed</option>
              <option value="hug">Hug contents</option>
              <option value="fill">Fill container</option>
            </select>
          </label>

          <NumberField
            label="Min width"
            min={0}
            value={layout.minWidth ?? 0}
            onChange={(v) => update({ 'layout.minWidth': v > 0 ? v : undefined })}
            onCommit={endGesture}
          />
          <NumberField
            label="Max width"
            min={0}
            value={layout.maxWidth ?? 0}
            onChange={(v) => update({ 'layout.maxWidth': v > 0 ? v : undefined })}
            onCommit={endGesture}
          />

          {parentManages && (
            <NumberField
              label="Grow"
              min={0}
              value={layout.grow}
              onChange={(v) => update({ 'layout.grow': v })}
              onCommit={endGesture}
            />
          )}

          {!parentManages && (
            <div className="nd-field nd-field--wide nd-field__label">
              The parent uses absolute placement, so this layer keeps the position you give it.
              Switch the parent to auto layout to have it positioned automatically.
            </div>
          )}
        </div>
      </section>
    </>
  );
}
