import { useEffect, useState } from 'react';
import type { RecentProject } from '../../electron/ipc/contract';
import { createProject, openProject } from '../app/project-actions';
import { useEditorStore } from '../app/store';

/** The launcher: create a project, open one, or pick from recents. */
export function StartScreen(): React.JSX.Element {
  const busy = useEditorStore((s) => s.busy);
  const [name, setName] = useState('Untitled presentation');
  const [recents, setRecents] = useState<readonly RecentProject[]>([]);

  useEffect(() => {
    let cancelled = false;
    void window.nexDeck.project.recent().then((result) => {
      if (!cancelled && result.ok) setRecents(result.value);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="nd-start">
      <div className="nd-start__card">
        <h1 className="nd-start__title">NexDeck Studio</h1>
        <p className="nd-start__subtitle">
          A local presentation IDE. Projects are folders of readable JSON — you can open them in an
          editor, put them in git, and edit them from the CLI or an AI agent through the same
          command system this app uses.
        </p>

        <div className="nd-start__row">
          <input
            aria-label="Project name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && name.trim()) void createProject(name.trim());
            }}
            placeholder="Project name"
          />
          <button
            className="nd-button nd-button--primary"
            disabled={busy || name.trim().length === 0}
            onClick={() => void createProject(name.trim())}
          >
            New project
          </button>
          <button className="nd-button" disabled={busy} onClick={() => void openProject()}>
            Open…
          </button>
        </div>

        <div className="nd-start__recents">
          <div className="nd-inspector__legend">Recent</div>
          {recents.length === 0 ? (
            <div className="nd-empty">No projects yet. Create one to get started.</div>
          ) : (
            recents.map((recent) => (
              <button
                key={recent.path}
                className="nd-start__recent"
                disabled={recent.missing || busy}
                title={recent.missing ? 'This folder is no longer available.' : recent.path}
                onClick={() => void openProject(recent.path)}
              >
                <span>
                  {recent.name}
                  {recent.missing && ' (missing)'}
                </span>
                <span className="nd-start__recent-path">{recent.path}</span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
