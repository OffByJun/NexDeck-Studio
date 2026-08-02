import { app, Menu, type BrowserWindow, type MenuItemConstructorOptions } from 'electron';
import { EVENTS, type MenuAction } from '../ipc/contract';

/**
 * The application menu.
 *
 * Menu items do not act: they send an action to the renderer, which runs the
 * matching command through the command system. That indirection is what keeps
 * the menu, the toolbar, the keyboard and the AI on one code path — a menu item
 * that mutated state directly would be a second, untested way to edit a deck.
 */
export function buildApplicationMenu(getWindow: () => BrowserWindow | null): Menu {
  const send = (action: MenuAction) => () => {
    getWindow()?.webContents.send(EVENTS.menuAction, action);
  };

  const template: MenuItemConstructorOptions[] = [
    {
      label: 'File',
      submenu: [
        { label: 'New project…', accelerator: 'CmdOrCtrl+Shift+N', click: send('project.new') },
        { label: 'Open project…', accelerator: 'CmdOrCtrl+O', click: send('project.open') },
        { type: 'separator' },
        { label: 'Save', accelerator: 'CmdOrCtrl+S', click: send('project.save') },
        { label: 'Save a copy…', accelerator: 'CmdOrCtrl+Shift+S', click: send('project.saveAs') },
        { type: 'separator' },
        { label: 'Export as HTML…', accelerator: 'CmdOrCtrl+E', click: send('project.export') },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { label: 'Undo', accelerator: 'CmdOrCtrl+Z', click: send('edit.undo') },
        { label: 'Redo', accelerator: 'CmdOrCtrl+Shift+Z', click: send('edit.redo') },
        { type: 'separator' },
        { label: 'Duplicate', accelerator: 'CmdOrCtrl+D', click: send('edit.duplicate') },
        { label: 'Delete', accelerator: 'Delete', click: send('edit.delete') },
      ],
    },
    {
      label: 'Insert',
      submenu: [{ label: 'New slide', accelerator: 'CmdOrCtrl+Enter', click: send('slide.new') }],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { label: 'Developer tools', accelerator: 'F12', click: send('view.toggleDevTools') },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Help',
      submenu: [{ label: `NexDeck Studio ${app.getVersion()}`, enabled: false }],
    },
  ];

  return Menu.buildFromTemplate(template);
}
