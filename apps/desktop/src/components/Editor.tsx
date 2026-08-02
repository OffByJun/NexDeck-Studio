import { AssetsPanel } from './AssetsPanel';
import { Canvas } from './canvas/Canvas';
import { ComponentsPanel } from './ComponentsPanel';
import { DataPanel } from './DataPanel';
import { Inspector } from './Inspector';
import { LayersPanel } from './LayersPanel';
import { SlidePanel } from './SlidePanel';
import { StatusBar } from './StatusBar';
import { TimelinePanel } from './timeline/TimelinePanel';
import { Toolbar } from './Toolbar';

/**
 * The editor layout.
 *
 * A fixed three-column arrangement for now. Dockable, resizable panels and
 * saved workspace presets are a later phase; hard-coding the layout keeps the
 * panels themselves free of layout concerns, so making them dockable will not
 * require rewriting them.
 */
export function Editor(): React.JSX.Element {
  return (
    <div className="nd-shell">
      <Toolbar />
      <div className="nd-shell__body">
        <div className="nd-shell__left">
          <SlidePanel />
          <LayersPanel />
          <ComponentsPanel />
          <AssetsPanel />
          <DataPanel />
        </div>
        <Canvas />
        <Inspector />
      </div>
      <TimelinePanel />
      <StatusBar />
    </div>
  );
}
