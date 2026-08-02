import { resolveSources } from '@nexdeck/data-core';
import type { DataSourceData } from '@nexdeck/document-schema';
import { NexDeckError } from '@nexdeck/shared';
import { useState } from 'react';
import { useEditorStore } from '../app/store';

/**
 * The data source browser.
 *
 * Shows what each source currently resolves to, because the single most common
 * data-binding mistake is a path that does not match the shape of the payload —
 * and that is impossible to debug without seeing the payload.
 */
export function DataPanel(): React.JSX.Element {
  const sources = useEditorStore((s) => s.document?.project.dataSources) ?? [];
  const run = useEditorStore((s) => s.run);
  const reportError = useEditorStore((s) => s.reportError);
  const pushToast = useEditorStore((s) => s.pushToast);
  const endGesture = useEditorStore((s) => s.endGesture);

  const [expanded, setExpanded] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const resolved = resolveSources(sources);

  const setAll = (next: DataSourceData[]): void => {
    run({ type: 'data.setSources', payload: { sources: next } } as never);
  };

  const patch = (id: string, changes: Partial<DataSourceData>): void => {
    setAll(sources.map((s) => (s.id === id ? { ...s, ...changes } : s)));
  };

  const refresh = async (source: DataSourceData): Promise<void> => {
    if (source.kind !== 'rest' || !source.url) return;
    setBusy(source.id);
    try {
      const result = await window.nexDeck.data.fetch({
        url: source.url,
        ...(Object.keys(source.headers).length > 0 ? { headers: source.headers } : {}),
      });
      if (!result.ok) throw NexDeckError.from(result.error);

      // Stored through a command, so a refresh that turns out to be wrong is
      // undoable — which matters when it happens minutes before a talk.
      run({
        type: 'data.setSnapshot',
        payload: {
          sourceId: source.id,
          snapshot: result.value.payload,
          snapshotAt: result.value.fetchedAt,
        },
      } as never);
      pushToast({ kind: 'success', message: `Refreshed "${source.name}".` });
    } catch (error) {
      reportError(error, `"${source.name}" could not be refreshed`);
    } finally {
      setBusy(null);
    }
  };

  const describe = (payload: unknown): string => {
    if (payload === undefined) return 'no data yet';
    if (Array.isArray(payload)) {
      const first = payload[0];
      const keys = first && typeof first === 'object' ? Object.keys(first).slice(0, 4) : [];
      return `${payload.length} row(s)${keys.length > 0 ? ` · ${keys.join(', ')}` : ''}`;
    }
    if (payload && typeof payload === 'object') {
      return `object · ${Object.keys(payload).slice(0, 4).join(', ')}`;
    }
    return String(payload).slice(0, 40);
  };

  return (
    <div className="nd-panel">
      <div className="nd-panel__header">
        <span>Data ({sources.length})</span>
        <select
          className="nd-timeline__preset"
          value=""
          onChange={(e) => {
            if (!e.target.value) return;
            run({
              type: 'data.createSource',
              payload: {
                name: `Source ${sources.length + 1}`,
                kind: e.target.value,
                ...(e.target.value === 'csv' ? { content: 'name,value\nA,1\nB,2' } : {}),
                ...(e.target.value === 'inline'
                  ? { content: '[{ "name": "A", "value": 1 }]' }
                  : {}),
              },
            } as never);
            e.target.value = '';
          }}
        >
          <option value="">+ Source…</option>
          <option value="inline">Inline JSON</option>
          <option value="csv">CSV text</option>
          <option value="rest">REST endpoint</option>
        </select>
      </div>

      <div className="nd-panel__body">
        {sources.length === 0 ? (
          <div className="nd-empty">
            No data sources. Add one, then bind a layer’s text to a field — or make a card repeat
            once per row.
          </div>
        ) : (
          sources.map((source) => (
            <div key={source.id} className="nd-datasource">
              <div className="nd-datasource__head">
                <input
                  value={source.name}
                  aria-label="Source name"
                  onChange={(e) => patch(source.id, { name: e.target.value })}
                  onBlur={endGesture}
                />
                <span className="nd-layers__type">{source.kind}</span>
                <button
                  className="nd-button"
                  onClick={() => setExpanded(expanded === source.id ? null : source.id)}
                  title="Show the source's settings"
                >
                  {expanded === source.id ? '▾' : '▸'}
                </button>
                <button
                  className="nd-button nd-button--danger"
                  title="Remove this source"
                  onClick={() => setAll(sources.filter((s) => s.id !== source.id))}
                >
                  ✕
                </button>
              </div>

              <div
                className="nd-datasource__summary"
                title="What this source currently resolves to"
              >
                {describe(resolved[source.id])}
                {source.snapshotAt > 0 && (
                  <span> · snapshot {new Date(source.snapshotAt).toLocaleTimeString()}</span>
                )}
              </div>

              {expanded === source.id && (
                <div className="nd-datasource__body">
                  {(source.kind === 'inline' || source.kind === 'csv') && (
                    <textarea
                      rows={6}
                      value={source.content}
                      aria-label="Source content"
                      onChange={(e) => patch(source.id, { content: e.target.value })}
                      onBlur={endGesture}
                    />
                  )}

                  {source.kind === 'rest' && (
                    <>
                      <input
                        value={source.url ?? ''}
                        placeholder="https://api.example.com/data.json"
                        aria-label="Endpoint URL"
                        onChange={(e) => patch(source.id, { url: e.target.value })}
                        onBlur={endGesture}
                      />
                      <div className="nd-field__row">
                        <button
                          className="nd-button"
                          disabled={busy === source.id || !source.url}
                          onClick={() => void refresh(source)}
                        >
                          {busy === source.id ? 'Fetching…' : 'Refresh now'}
                        </button>
                        <span className="nd-field__label">
                          The result is stored in the project, so the deck still works offline and
                          the export has data to bake in.
                        </span>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
