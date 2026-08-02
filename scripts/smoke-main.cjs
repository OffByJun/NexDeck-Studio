/**
 * The Electron side of the smoke test.
 *
 * Loads the *real* built main bundle, so the window flags, the CSP, the preload
 * bridge and every IPC handler are the ones the user gets. It then drives the
 * app from inside the renderer, through `window.nexDeck`, exactly as the UI
 * does — the point is to prove the boundary works end to end, not to re-test
 * logic the unit suite already covers.
 */
const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');

const workDir = process.argv[2];
if (!workDir) {
  console.error('smoke-main: a working directory argument is required.');
  app.exit(2);
}

const repoRoot = path.resolve(__dirname, '..');

/** A valid 1x1 PNG, so the header parser has something real to read. */
const ONE_BY_ONE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const mainBundle = path.join(repoRoot, 'apps', 'desktop', 'out', 'main', 'index.js');

const checks = [];
function check(name, passed, detail) {
  checks.push({ name, passed, detail });
  console.log(`${passed ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

/** Runs an expression in the renderer and returns its resolved value. */
async function evaluate(window, expression) {
  return window.webContents.executeJavaScript(expression, true);
}

async function run(window) {
  const projectName = 'Smoke deck';

  const hasBridge = await evaluate(window, 'typeof window.nexDeck === "object"');
  check('preload exposes window.nexDeck', hasBridge === true);

  const noNodeAccess = await evaluate(
    window,
    'typeof window.require === "undefined" && typeof window.process === "undefined"',
  );
  check('renderer has no Node access', noNodeAccess === true, 'require/process are undefined');

  const rendered = await evaluate(window, 'document.getElementById("root")?.childElementCount > 0');
  check('React rendered the app shell', rendered === true);

  const created = await evaluate(
    window,
    `window.nexDeck.project.create({ name: ${JSON.stringify(projectName)}, directory: ${JSON.stringify(workDir)} })`,
  );
  check(
    'project.create succeeded',
    created?.ok === true,
    created?.ok ? '' : created?.error?.message,
  );
  if (!created?.ok) return;

  const projectPath = created.value.handle.path;
  check(
    'project.json was written',
    fs.existsSync(path.join(projectPath, 'project.json')),
    projectPath,
  );
  check(
    'the first slide file was written',
    fs.readdirSync(path.join(projectPath, 'slides')).length === 1,
  );

  // Edit the in-memory document the way the editor does, then save it back.
  const slideId = created.value.document.project.slideOrder[0];
  const slide = created.value.document.slides[slideId];
  const edited = await evaluate(
    window,
    `(async () => {
      const doc = ${JSON.stringify(created.value.document)};
      const slide = doc.slides[${JSON.stringify(slideId)}];
      const nodeId = 'smoke-node-1';
      slide.nodes[nodeId] = {
        ...slide.nodes[${JSON.stringify(slide.rootId)}],
        id: nodeId,
        type: 'text',
        name: 'Smoke headline',
        parentId: ${JSON.stringify(slide.rootId)},
        childIds: [],
        props: { text: 'Hello from the smoke test', richText: undefined, autoHeight: false },
      };
      slide.nodes[${JSON.stringify(slide.rootId)}].childIds = [nodeId];
      return window.nexDeck.project.save({ path: ${JSON.stringify(projectPath)}, document: doc });
    })()`,
  );
  check('project.save succeeded', edited?.ok === true, edited?.ok ? '' : edited?.error?.message);

  const reopened = await evaluate(
    window,
    `window.nexDeck.project.open({ path: ${JSON.stringify(projectPath)} })`,
  );
  const reopenedSlide = reopened?.ok ? reopened.value.document.slides[slideId] : null;
  check(
    'the edit survived a reopen',
    Boolean(reopenedSlide?.nodes?.['smoke-node-1']),
    reopened?.ok ? '' : reopened?.error?.message,
  );

  const snapshot = await evaluate(
    window,
    `window.nexDeck.recovery.snapshot({ path: ${JSON.stringify(projectPath)}, document: ${JSON.stringify(created.value.document)}, reason: 'manual' })`,
  );
  check('a recovery snapshot was written', snapshot?.ok === true);

  // Phase 3: a component created in the renderer must survive a save/reopen as
  // its own file, and the theme must be editable through the same pipeline.
  const componentRoundTrip = await evaluate(
    window,
    `(async () => {
      const doc = ${JSON.stringify(created.value.document)};
      const slide = doc.slides[${JSON.stringify(slideId)}];
      const rootId = ${JSON.stringify(slide.rootId)};
      const cardId = 'smoke-card';
      slide.nodes[cardId] = {
        ...slide.nodes[rootId],
        id: cardId, type: 'frame', name: 'Card', parentId: rootId, childIds: [], props: {},
        component: { componentId: 'smoke-component', variant: {}, properties: {}, overrides: {} },
      };
      slide.nodes[rootId].childIds = [cardId];
      doc.components['smoke-component'] = {
        schemaVersion: 1,
        id: 'smoke-component',
        name: 'Smoke card',
        description: '',
        group: 'Components',
        rootId: 'master-root',
        nodes: {
          'master-root': {
            ...slide.nodes[rootId], id: 'master-root', type: 'frame', name: 'Master',
            parentId: null, childIds: [], props: {}, component: undefined,
          },
        },
        properties: [], variantAxes: [], variantOverrides: [], metadata: {},
      };
      doc.theme.colors['color.brand.primary'] = '#ff0066';
      return window.nexDeck.project.save({ path: ${JSON.stringify(projectPath)}, document: doc });
    })()`,
  );
  check(
    'a project with a component saves',
    componentRoundTrip?.ok === true,
    componentRoundTrip?.ok ? '' : componentRoundTrip?.error?.message,
  );
  check(
    'the component got its own file',
    fs.existsSync(path.join(projectPath, 'components', 'smoke-component.json')),
  );

  const withComponent = await evaluate(
    window,
    `window.nexDeck.project.open({ path: ${JSON.stringify(projectPath)} })`,
  );
  check(
    'the component and the edited theme survive a reopen',
    withComponent?.ok === true &&
      Boolean(withComponent.value.document.components['smoke-component']) &&
      withComponent.value.document.theme.colors['color.brand.primary'] === '#ff0066',
    withComponent?.ok ? '' : withComponent?.error?.message,
  );

  // Asset import: a real file is copied into the project and served back over
  // the app's own protocol. This is the part unit tests cannot reach.
  const sourceImage = path.join(workDir, 'smoke-image.png');
  fs.writeFileSync(sourceImage, ONE_BY_ONE_PNG);

  const imported = await evaluate(
    window,
    `window.nexDeck.assets.import({ path: ${JSON.stringify(projectPath)}, existing: {}, sourcePaths: [${JSON.stringify(sourceImage)}] })`,
  );
  const assetRecord = imported?.ok ? imported.value[0]?.record : undefined;
  check(
    'assets.import copied the file into the project',
    Boolean(assetRecord) && fs.existsSync(path.join(projectPath, assetRecord.path)),
    imported?.ok ? assetRecord?.path : imported?.error?.message,
  );
  check(
    'the image header was parsed for its dimensions',
    assetRecord?.width === 1 && assetRecord?.height === 1,
    `${assetRecord?.width}x${assetRecord?.height}`,
  );

  const deduplicated = await evaluate(
    window,
    `window.nexDeck.assets.import({ path: ${JSON.stringify(projectPath)}, existing: ${JSON.stringify(
      { [assetRecord.id]: assetRecord },
    )}, sourcePaths: [${JSON.stringify(sourceImage)}] })`,
  );
  check(
    'importing the same file again reuses the copy',
    deduplicated?.ok === true && deduplicated.value[0]?.deduplicated === true,
  );

  // Loaded as an <img>, which is how the canvas actually consumes assets. The
  // CSP deliberately does not allow `fetch` to this scheme, so testing with
  // fetch would be testing something the app never does.
  const assetToken = created.value.handle.assetToken;
  const loadImage = (url) =>
    `(() => new Promise((resolve) => {
      const image = new Image();
      image.onload = () => resolve({ ok: true, width: image.naturalWidth });
      image.onerror = () => resolve({ ok: false });
      image.src = ${JSON.stringify(url)};
    }))()`;

  const served = await evaluate(
    window,
    loadImage(`nexdeck-asset://${assetToken}/${assetRecord.path}`),
  );
  check(
    'the asset protocol serves the file to the renderer',
    served?.ok === true && served?.width === 1,
    served?.ok ? `${served.width}px wide` : 'the image did not load',
  );

  const escaped = await evaluate(
    window,
    loadImage(`nexdeck-asset://${assetToken}/../project.json`),
  );
  check('the asset protocol refuses paths outside assets/', escaped?.ok === false);

  const wrongToken = await evaluate(
    window,
    loadImage(`nexdeck-asset://0000000000000000000000ff/${assetRecord.path}`),
  );
  check('an asset token for an unopened project is refused', wrongToken?.ok === false);

  const audited = await evaluate(
    window,
    `window.nexDeck.assets.audit({ path: ${JSON.stringify(projectPath)}, existing: ${JSON.stringify({ 'ghost-asset': { ...assetRecord, id: 'ghost-asset', path: 'assets/does-not-exist.png' } })} })`,
  );
  check(
    'the audit reports an asset whose file is gone',
    audited?.ok === true && audited.value.missing.includes('ghost-asset'),
  );

  // Export: the deck is written to disk and then actually loaded in a browser
  // window. Asserting on the HTML string would not catch a runtime error in the
  // embedded player, which is the failure that matters most here.
  const exportDir = path.join(workDir, 'exported');
  const exported = await evaluate(
    window,
    `window.nexDeck.export.html({
      path: ${JSON.stringify(projectPath)},
      document: ${JSON.stringify(created.value.document)},
      outputDir: ${JSON.stringify(exportDir)},
      options: { mode: 'single-file', minify: false }
    })`,
  );
  check(
    'export.html wrote a single self-contained file',
    exported?.ok === true && exported.value && exported.value.files.length === 1,
    exported?.ok ? '' : exported?.error?.message,
  );

  if (exported?.ok && exported.value) {
    const exportedFile = exported.value.files[0];
    const html = fs.readFileSync(exportedFile, 'utf8');
    check('the export references nothing external', !/src="http|href="http/.test(html));

    // A separate session partition, because the editor's Content-Security-Policy
    // is installed on the default session and would block the exported deck's
    // inline script. An exported deck is a plain web page opened in a real
    // browser, which has no such policy — testing it under the editor's CSP
    // would be testing the wrong thing.
    const player = new BrowserWindow({
      show: false,
      webPreferences: { sandbox: true, partition: 'smoke-export' },
    });
    const runtime = await new Promise((resolve) => {
      const errors = [];
      player.webContents.on('console-message', (event) => {
        if (event.level === 'error' || event.level === 3) errors.push(String(event.message));
      });
      player.webContents.once('did-finish-load', () => {
        setTimeout(() => {
          player.webContents
            .executeJavaScript(
              '({ slides: document.querySelectorAll(".nd-slide").length,' +
                ' active: document.querySelectorAll(".nd-slide.is-active").length,' +
                ' hasPlayer: typeof window.NexDeckPlayer === "object" })',
              true,
            )
            .then((value) => resolve({ ...value, errors }))
            .catch((error) => resolve({ errors: [String(error)] }));
        }, 400);
      });
      player.loadFile(exportedFile).catch((error) => resolve({ errors: [String(error)] }));
    });

    check(
      'the exported deck runs in a browser with no console errors',
      runtime.hasPlayer === true && (runtime.errors || []).length === 0,
      (runtime.errors || []).join(' | '),
    );
    check(
      'exactly one slide is visible at a time',
      runtime.slides >= 1 && runtime.active === 1,
      runtime.slides + ' slides, ' + runtime.active + ' active',
    );
    if (!player.isDestroyed()) player.destroy();
  }

  // Animation must survive the export and actually run in the player. Asserting
  // on the emitted data would not catch an evaluator that fails to load, which
  // is the failure that would silently ship a static deck.
  const animatedDir = path.join(workDir, 'exported-animated');
  const animatedExport = await evaluate(
    window,
    `(async () => {
      const doc = ${JSON.stringify(created.value.document)};
      const slide = doc.slides[${JSON.stringify(slideId)}];
      const rootId = ${JSON.stringify(slide.rootId)};
      const nodeId = 'anim-node';
      slide.nodes[nodeId] = {
        ...slide.nodes[rootId],
        id: nodeId, type: 'shape', name: 'Mover', parentId: rootId, childIds: [],
        props: { shape: 'rectangle' },
        component: undefined,
        transform: { ...slide.nodes[rootId].transform, x: 0, y: 0, width: 100, height: 100 },
      };
      slide.nodes[rootId].childIds = [nodeId];
      slide.steps = [
        { id: 'st1', label: 'Reveal', time: 500, autoAdvanceMs: null, notes: '' }
      ];
      slide.transition = {
        kind: 'zoom', durationMs: 350, easing: 'ease-in-out', direction: 'left'
      };
      slide.timeline = {
        id: 'tl', name: 'Timeline', duration: 1000, loop: 'none', timeScale: 1, markers: [],
        tracks: [{
          id: 'tr1', targetNodeId: nodeId, propertyPath: 'transform.x',
          blendMode: 'replace', enabled: true,
          keyframes: [
            { id: 'k1', time: 0, value: 0, easing: 'linear', relative: false },
            { id: 'k2', time: 1000, value: 400, easing: 'linear', relative: false }
          ]
        }]
      };
      return window.nexDeck.export.html({
        path: ${JSON.stringify(projectPath)},
        document: doc,
        outputDir: ${JSON.stringify(animatedDir)},
        options: { mode: 'single-file', minify: false }
      });
    })()`,
  );
  check(
    'an animated deck exports',
    animatedExport?.ok === true && animatedExport.value,
    animatedExport?.ok ? '' : animatedExport?.error?.message,
  );

  if (animatedExport?.ok && animatedExport.value) {
    const animatedFile = animatedExport.value.files[0];
    const player = new BrowserWindow({
      show: false,
      webPreferences: { sandbox: true, partition: 'smoke-export' },
    });

    const result = await new Promise((resolve) => {
      const errors = [];
      player.webContents.on('console-message', (event) => {
        if (event.level === 'error' || event.level === 3) errors.push(String(event.message));
      });
      player.webContents.once('did-finish-load', () => {
        setTimeout(() => {
          player.webContents
            .executeJavaScript(
              '({ hasEvaluator: typeof window.NexDeckAnimation === "object",' +
                ' hasCssMap: typeof window.NexDeckAnimationCss === "object",' +
                ' transitionApplied: getComputedStyle(document.querySelector(".nd-slide"))' +
                '   .transitionDuration,' +
                ' stepCount: window.__NEXDECK__.slides[0].steps.length,' +
                ' stepTime: window.__NEXDECK__.slides[0].steps.length' +
                '   ? window.__NEXDECK__.slides[0].steps[0].time : null,' +
                ' blurAt: window.NexDeckAnimationCss ? window.NexDeckAnimationCss' +
                '   .animatedValuesToCss({ "style.blur": 6 }, { x: 0, y: 0, transform: "" })' +
                '   .declarations.filter : null,' +
                ' atHalf: window.NexDeckAnimation ? window.NexDeckAnimation.sampleTimeline(' +
                '   window.__NEXDECK__.slides[0].timeline, 500)["anim-node"]["transform.x"] : null,' +
                ' moved: document.querySelector("[data-node-id=\\"anim-node\\"]").style.transform })',
              true,
            )
            .then((value) => resolve({ ...value, errors }))
            .catch((error) => resolve({ errors: [String(error)] }));
        }, 500);
      });
      player.loadFile(animatedFile).catch((error) => resolve({ errors: [String(error)] }));
    });

    check(
      'the evaluator is inlined and runs in the exported deck',
      result.hasEvaluator === true && (result.errors || []).length === 0,
      (result.errors || []).join(' | '),
    );
    check(
      'the exported deck samples the same value the editor would',
      result.atHalf === 200,
      'transform.x at 500ms = ' + result.atHalf,
    );
    check(
      'the shared CSS mapping is inlined too',
      result.hasCssMap === true && result.blurAt === 'blur(6px)',
      'blur mapping = ' + result.blurAt,
    );
    check(
      'the authored transition drives the slide element',
      typeof result.transitionApplied === 'string' && result.transitionApplied.indexOf('0.35') >= 0,
      'transition-duration = ' + result.transitionApplied,
    );
    check(
      'presentation steps survive the export',
      result.stepCount === 1 && result.stepTime === 500,
      result.stepCount + ' step(s)',
    );
    check(
      'the player actually moved the node',
      typeof result.moved === 'string' && result.moved.indexOf('translateX') >= 0,
      String(result.moved),
    );
    if (!player.isDestroyed()) player.destroy();
  }

  // Interactions: exported, bound, and actually mutating state on a click.
  // Only running the real deck can prove the listeners were attached at all.
  const interactiveDir = path.join(workDir, 'exported-interactive');
  const INTERACTION_PROBE =
    "(function () {\n  var button = document.querySelector('[data-node-id=\"int-button\"]');\n  var panel = document.querySelector('[data-node-id=\"int-panel\"]');\n  if (!button || !panel) return { error: 'fixture nodes missing' };\n\n  button.dispatchEvent(new MouseEvent('click', { bubbles: true }));\n  var hiddenAfterFirst = panel.style.display === 'none';\n\n  // Two more clicks push the counter past the gate on the second interaction.\n  button.dispatchEvent(new MouseEvent('click', { bubbles: true }));\n  button.dispatchEvent(new MouseEvent('click', { bubbles: true }));\n\n  return {\n    hasEngine: typeof window.NexDeckInteraction === 'object',\n    hiddenAfterFirst: hiddenAfterFirst,\n    stayedOnSlide: window.NexDeckPlayer ? window.NexDeckPlayer.index === 0 : false\n  };\n})()";

  const interactiveExport = await evaluate(
    window,
    `(async () => {
      const doc = ${JSON.stringify(created.value.document)};
      const slide = doc.slides[${JSON.stringify(slideId)}];
      const rootId = ${JSON.stringify(slide.rootId)};
      const buttonId = 'int-button';
      const panelId = 'int-panel';
      const box = (x) => ({ ...slide.nodes[rootId].transform, x, y: 0, width: 200, height: 80 });

      slide.nodes[buttonId] = {
        ...slide.nodes[rootId],
        id: buttonId, type: 'shape', name: 'Button', parentId: rootId, childIds: [],
        props: { shape: 'rectangle' }, component: undefined, transform: box(0)
      };
      slide.nodes[panelId] = {
        ...slide.nodes[rootId],
        id: panelId, type: 'shape', name: 'Panel', parentId: rootId, childIds: [],
        props: { shape: 'rectangle' }, component: undefined, transform: box(300)
      };
      slide.nodes[rootId].childIds = [buttonId, panelId];

      doc.project.variables = [
        { id: 'v1', name: 'clicks', scope: 'project', valueType: 'number', initialValue: 0 }
      ];
      slide.interactions = [
        {
          id: 'int1', name: 'Count', enabled: true, targetNodeId: buttonId,
          event: { type: 'click', config: {} },
          actions: [
            { id: 'a1', type: 'incrementVariable', params: { name: 'clicks', by: 1 }, delayMs: 0 },
            { id: 'a2', type: 'hideNode', params: { nodeId: panelId }, delayMs: 0 }
          ]
        },
        {
          id: 'int2', name: 'Gated', enabled: true, targetNodeId: buttonId,
          event: { type: 'click', config: {} },
          condition: { kind: 'compare', left: 'vars.clicks', operator: 'gte', right: 2 },
          actions: [
            { id: 'a3', type: 'setVariable', params: { name: 'clicks', value: 99 }, delayMs: 0 }
          ]
        }
      ];

      return window.nexDeck.export.html({
        path: ${JSON.stringify(projectPath)},
        document: doc,
        outputDir: ${JSON.stringify(interactiveDir)},
        options: { mode: 'single-file', minify: false }
      });
    })()`,
  );
  check(
    'a deck with interactions exports',
    interactiveExport?.ok === true && Boolean(interactiveExport.value),
    interactiveExport?.ok ? '' : interactiveExport?.error?.message,
  );

  if (interactiveExport?.ok && interactiveExport.value) {
    const interactiveFile = interactiveExport.value.files[0];
    const player = new BrowserWindow({
      show: false,
      webPreferences: { sandbox: true, partition: 'smoke-export' },
    });

    const result = await new Promise((resolve) => {
      const errors = [];
      player.webContents.on('console-message', (event) => {
        if (event.level === 'error' || event.level === 3) errors.push(String(event.message));
      });
      player.webContents.once('did-finish-load', () => {
        setTimeout(() => {
          player.webContents
            .executeJavaScript(INTERACTION_PROBE, true)
            .then((value) => resolve({ ...value, errors }))
            .catch((error) => resolve({ errors: [String(error)] }));
        }, 400);
      });
      player.loadFile(interactiveFile).catch((error) => resolve({ errors: [String(error)] }));
    });

    check(
      'the interaction engine is inlined and runs with no errors',
      result.hasEngine === true && (result.errors || []).length === 0,
      (result.errors || []).join(' | '),
    );
    check(
      'a click ran the interaction and hid the target layer',
      result.hiddenAfterFirst === true,
      'panel hidden = ' + result.hiddenAfterFirst,
    );
    check(
      'an interaction that handled the click stopped it advancing the slide',
      result.stayedOnSlide === true,
    );
    if (!player.isDestroyed()) player.destroy();
  }

  // Data binding: a repeater must produce one rendered node per row, with each
  // copy showing its own field. Reading the exported DOM is the only way to
  // know the derivation ran in the export and not just in the editor.
  const dataDir = path.join(workDir, 'exported-data');
  const DATA_PROBE =
    "(function () {\n  var nodes = document.querySelectorAll('[data-node-id]');\n  var texts = [];\n  for (var i = 0; i < nodes.length; i++) {\n    var text = (nodes[i].textContent || '').trim();\n    if (text) texts.push(text);\n  }\n  return {\n    hasDataEngine: typeof window.NexDeckData === 'object',\n    nodeCount: nodes.length,\n    texts: texts,\n    csvParsed: window.NexDeckData\n      ? window.NexDeckData.parseCsv('a,b\\n1,2').length\n      : null\n  };\n})()";

  const dataExport = await evaluate(
    window,
    `(async () => {
      const doc = ${JSON.stringify(created.value.document)};
      const slide = doc.slides[${JSON.stringify(slideId)}];
      const rootId = ${JSON.stringify(slide.rootId)};
      const cardId = 'data-card';

      doc.project.dataSources = [{
        id: 'src', name: 'Rows', kind: 'inline',
        content: JSON.stringify({ rows: [{ label: 'Alpha' }, { label: 'Beta' }, { label: 'Gamma' }] }),
        headers: {}, refreshMs: 0, snapshotAt: 0, metadata: {}
      }];

      slide.nodes[cardId] = {
        ...slide.nodes[rootId],
        id: cardId, type: 'text', name: 'Row', parentId: rootId, childIds: [],
        props: { text: 'authored', autoHeight: false }, component: undefined,
        transform: { ...slide.nodes[rootId].transform, x: 0, y: 0, width: 400, height: 60 },
        repeater: { sourceId: 'src', path: 'rows', limit: 0, gap: 20, direction: 'column' },
        dataBindings: [{ targetPath: 'props.text', sourceId: 'src', sourcePath: 'label' }]
      };
      slide.nodes[rootId].childIds = [cardId];

      return window.nexDeck.export.html({
        path: ${JSON.stringify(projectPath)},
        document: doc,
        outputDir: ${JSON.stringify(dataDir)},
        options: { mode: 'single-file', minify: false }
      });
    })()`,
  );
  check(
    'a data-bound deck exports',
    dataExport?.ok === true && Boolean(dataExport.value),
    dataExport?.ok ? '' : dataExport?.error?.message,
  );

  if (dataExport?.ok && dataExport.value) {
    const dataFile = dataExport.value.files[0];
    const player = new BrowserWindow({
      show: false,
      webPreferences: { sandbox: true, partition: 'smoke-export' },
    });

    const result = await new Promise((resolve) => {
      const errors = [];
      player.webContents.on('console-message', (event) => {
        if (event.level === 'error' || event.level === 3) errors.push(String(event.message));
      });
      player.webContents.once('did-finish-load', () => {
        setTimeout(() => {
          player.webContents
            .executeJavaScript(DATA_PROBE, true)
            .then((value) => resolve({ ...value, errors }))
            .catch((error) => resolve({ errors: [String(error)] }));
        }, 400);
      });
      player.loadFile(dataFile).catch((error) => resolve({ errors: [String(error)] }));
    });

    check(
      'the data evaluator is inlined and runs',
      result.hasDataEngine === true && result.csvParsed === 1 && (result.errors || []).length === 0,
      (result.errors || []).join(' | '),
    );
    check(
      'the repeater produced one node per row',
      result.nodeCount === 3,
      result.nodeCount + ' nodes',
    );
    check(
      'each copy rendered its own field',
      Array.isArray(result.texts) &&
        result.texts.includes('Alpha') &&
        result.texts.includes('Beta') &&
        result.texts.includes('Gamma') &&
        !result.texts.includes('authored'),
      (result.texts || []).join(', '),
    );
    if (!player.isDestroyed()) player.destroy();
  }

  const rejectedPath = await evaluate(
    window,
    'window.nexDeck.shell.revealInFolder("C:/Windows/System32")',
  );
  check(
    'paths outside opened projects are refused',
    rejectedPath?.ok === false && rejectedPath?.error?.code === 'PATH_NOT_ALLOWED',
    rejectedPath?.error?.code,
  );

  const rejectedUrl = await evaluate(
    window,
    'window.nexDeck.shell.openExternal("file:///C:/Windows/System32/cmd.exe")',
  );
  check('non-http links are refused', rejectedUrl?.ok === false, rejectedUrl?.error?.code);

  const badPayload = await evaluate(window, 'window.nexDeck.project.save({ path: 42 })');
  check(
    'malformed IPC payloads are rejected',
    badPayload?.ok === false && badPayload?.error?.code === 'VALIDATION_FAILED',
    badPayload?.error?.code,
  );
}

// Only the first window is the editor. The suite opens further windows of its
// own to load exported decks; without this guard the handler would re-enter the
// whole suite against a page that has no nexDeck bridge, and then tear down
// windows the outer run is still using.
let attached = false;

app.on('browser-window-created', (_event, window) => {
  if (attached) return;
  attached = true;

  window.webContents.once('did-finish-load', () => {
    // Give React a tick to mount before asserting on the DOM.
    setTimeout(() => {
      run(window)
        .catch((error) => {
          check('smoke test ran without throwing', false, String(error));
        })
        .finally(() => {
          const failed = checks.filter((c) => !c.passed);
          console.log(`\n${checks.length - failed.length}/${checks.length} checks passed.`);
          app.exit(failed.length === 0 ? 0 : 1);
        });
    }, 600);
  });
});

// Loading the bundle boots the real application.
require(mainBundle);

// A hard timeout so a hang fails the run instead of blocking forever.
setTimeout(() => {
  console.error('smoke-main: timed out after 60s.');
  app.exit(3);
}, 60_000);
