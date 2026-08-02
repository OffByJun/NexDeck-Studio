/**
 * The data-binding evaluator.
 *
 * Plain JavaScript, imported by the editor and inlined into the exported deck,
 * for the third time and the same reason: a value shown in the preview has to
 * be the value shown on stage.
 *
 * It resolves *bound values* and *repeater rows*. Fetching is not its job —
 * a source arrives here as already-resolved data, because fetching differs
 * completely between a sandboxed renderer, the Electron main process and a
 * static file served from disk.
 */

/* ------------------------------------------------------------------ *
 * Payload access
 * ------------------------------------------------------------------ */

/**
 * Reads a dotted path, with bracket indices, out of a payload.
 *
 * `rows[0].revenue`, `data.items`, or `` (the payload itself). Returns
 * undefined rather than throwing so a renamed field degrades to a fallback
 * instead of taking the slide down.
 *
 * @param {unknown} payload @param {string} path @returns {unknown}
 */
function readDataPath(payload, path) {
  if (path === undefined || path === null || path === '') return payload;
  var segments = String(path).match(/[^.[\]]+/g);
  if (!segments) return payload;

  var cursor = payload;
  for (var i = 0; i < segments.length; i++) {
    if (cursor === null || typeof cursor !== 'object') return undefined;
    var key = /^\d+$/.test(segments[i]) ? Number(segments[i]) : segments[i];
    cursor = cursor[key];
  }
  return cursor;
}

/**
 * Parses CSV into an array of row objects, using the first line as headers.
 *
 * Quoted fields and escaped quotes are handled because real exports contain
 * commas inside values; anything more exotic than RFC 4180 is out of scope and
 * will simply produce odd columns rather than an error.
 *
 * @param {string} text @returns {Array<Record<string, string>>}
 */
function parseCsv(text) {
  if (typeof text !== 'string' || text.trim() === '') return [];

  var rows = [];
  var row = [];
  var field = '';
  var inQuotes = false;

  for (var i = 0; i < text.length; i++) {
    var char = text[i];

    if (inQuotes) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      // A CRLF pair must not produce an empty row between the lines.
      if (char === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += char;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  if (rows.length === 0) return [];
  var headers = rows[0];
  var out = [];
  for (var r = 1; r < rows.length; r++) {
    // A trailing newline yields one empty cell; that is not a record.
    if (rows[r].length === 1 && rows[r][0] === '') continue;
    var record = {};
    for (var c = 0; c < headers.length; c++) {
      record[headers[c]] = rows[r][c] === undefined ? '' : rows[r][c];
    }
    out.push(record);
  }
  return out;
}

/**
 * Turns a source declaration into usable data.
 *
 * `inline` and `csv` carry their content; `rest` and `asset` are resolved
 * elsewhere and arrive as a snapshot. The snapshot is the fallback for every
 * kind, which is what makes an unreachable endpoint a stale slide rather than
 * an empty one.
 *
 * @param {{ kind: string, content: string, snapshot: unknown }} source
 * @returns {unknown}
 */
function resolveSource(source) {
  if (!source) return undefined;

  if (source.kind === 'inline') {
    if (source.content) {
      try {
        return JSON.parse(source.content);
      } catch (error) {
        void error;
        return source.snapshot;
      }
    }
    return source.snapshot;
  }
  if (source.kind === 'csv') {
    if (source.content) return parseCsv(source.content);
    return source.snapshot;
  }
  return source.snapshot;
}

/** `{ sourceId: resolvedPayload }` for a whole project. */
function resolveSources(sources) {
  var resolved = {};
  for (var i = 0; i < (sources || []).length; i++) {
    resolved[sources[i].id] = resolveSource(sources[i]);
  }
  return resolved;
}

/* ------------------------------------------------------------------ *
 * Bindings
 * ------------------------------------------------------------------ */

/**
 * The values a node's bindings produce.
 *
 * `row` is the repeater row a copy belongs to, if any. A binding inside a
 * repeated node reads from its own row first and falls back to the source —
 * that is what lets one authored card describe every card in a list.
 *
 * @param {{ dataBindings: Array<{ targetPath: string, sourceId: string, sourcePath: string, fallback: unknown }> }} node
 * @param {Record<string, unknown>} resolvedSources
 * @param {unknown} row
 * @returns {Record<string, unknown>}
 */
function resolveNodeBindings(node, resolvedSources, row) {
  var values = {};
  var bindings = (node && node.dataBindings) || [];

  for (var i = 0; i < bindings.length; i++) {
    var binding = bindings[i];
    var value;

    if (row !== undefined && row !== null) {
      value = readDataPath(row, binding.sourcePath);
    }
    if (value === undefined) {
      value = readDataPath(resolvedSources[binding.sourceId], binding.sourcePath);
    }
    if (value === undefined) value = binding.fallback;
    if (value === undefined) continue;

    values[binding.targetPath] = value;
  }
  return values;
}

/**
 * The rows a repeater should produce.
 *
 * A non-array payload yields a single row rather than nothing, so pointing a
 * repeater at an object still renders something the user can see and correct.
 *
 * @param {{ sourceId: string, path: string, limit: number }} repeater
 * @param {Record<string, unknown>} resolvedSources
 * @returns {unknown[]}
 */
function resolveRepeaterRows(repeater, resolvedSources) {
  if (!repeater) return [];
  var payload = readDataPath(resolvedSources[repeater.sourceId], repeater.path);
  if (payload === undefined || payload === null) return [];

  var rows = Array.isArray(payload) ? payload : [payload];
  if (repeater.limit > 0 && rows.length > repeater.limit) {
    return rows.slice(0, repeater.limit);
  }
  return rows;
}

var NexDeckData = {
  readDataPath: readDataPath,
  parseCsv: parseCsv,
  resolveSource: resolveSource,
  resolveSources: resolveSources,
  resolveNodeBindings: resolveNodeBindings,
  resolveRepeaterRows: resolveRepeaterRows,
};

if (typeof globalThis !== 'undefined') {
  globalThis.NexDeckData = NexDeckData;
}

/* NEXDECK_RUNTIME_MODULE_BOUNDARY */
export {
  readDataPath,
  parseCsv,
  resolveSource,
  resolveSources,
  resolveNodeBindings,
  resolveRepeaterRows,
  NexDeckData,
};
