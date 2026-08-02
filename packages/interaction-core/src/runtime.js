/**
 * The interaction evaluator.
 *
 * Plain, dependency-free JavaScript for the same reason as the animation
 * evaluator: the editor imports this file and the exporter inlines its source,
 * so a condition that is true in the preview is true in the exported deck.
 *
 * The split that shapes everything here: this module **decides**, the host
 * **acts**. `resolveIntents` returns a list of things to do — "go to slide X",
 * "set variable Y" — and never touches the DOM, the document or the router.
 * Deciding is identical everywhere; acting is not, because the editor previews
 * an interaction while the exported deck really navigates.
 *
 * @typedef {{ type: string, config: Record<string, unknown> }} InteractionEvent
 * @typedef {{ id: string, type: string, params: Record<string, unknown>, delayMs: number }} InteractionAction
 * @typedef {{ id: string, name: string, enabled: boolean, targetNodeId: string|null, event: InteractionEvent, condition: unknown, actions: InteractionAction[] }} Interaction
 */

/* ------------------------------------------------------------------ *
 * State
 * ------------------------------------------------------------------ */

/**
 * Builds the mutable state bag interactions read and write.
 *
 * Variables are seeded from their declared initial values rather than from
 * whatever they held last time: a deck must present the same way twice, and a
 * variable that survived a previous run would make the second run differ.
 *
 * @param {Array<{ name: string, initialValue: unknown }>} variables
 * @returns {{ vars: Record<string, unknown> }}
 */
function createState(variables) {
  var vars = {};
  for (var i = 0; i < (variables || []).length; i++) {
    var variable = variables[i];
    vars[variable.name] = variable.initialValue;
  }
  return { vars: vars };
}

/**
 * Reads a dotted path out of the evaluation context.
 *
 * `vars.score`, `slide.index`, `node.visible`. Returns undefined for anything
 * missing rather than throwing, because a condition referencing a variable the
 * user later renamed should evaluate to false, not break the deck mid-talk.
 *
 * @param {unknown} context @param {string} path @returns {unknown}
 */
function readPath(context, path) {
  if (typeof path !== 'string' || path.length === 0) return undefined;
  var segments = path.split('.');
  var cursor = context;
  for (var i = 0; i < segments.length; i++) {
    if (cursor === null || typeof cursor !== 'object') return undefined;
    cursor = cursor[segments[i]];
  }
  return cursor;
}

/* ------------------------------------------------------------------ *
 * Conditions
 * ------------------------------------------------------------------ */

function compare(left, operator, right) {
  switch (operator) {
    case 'eq':
      // Loose on purpose: a variable bound from a text field holds "3", and a
      // condition authored as 3 should still match. Strict equality here would
      // make numeric conditions fail for reasons invisible in the UI.
      return left == right; // eslint-disable-line eqeqeq
    case 'neq':
      return left != right; // eslint-disable-line eqeqeq
    case 'gt':
      return Number(left) > Number(right);
    case 'gte':
      return Number(left) >= Number(right);
    case 'lt':
      return Number(left) < Number(right);
    case 'lte':
      return Number(left) <= Number(right);
    case 'contains':
      if (Array.isArray(left)) return left.indexOf(right) >= 0;
      return String(left == null ? '' : left).indexOf(String(right)) >= 0;
    case 'in':
      return Array.isArray(right) ? right.indexOf(left) >= 0 : false;
    case 'exists':
      return left !== undefined && left !== null && left !== '';
    default:
      return false;
  }
}

/**
 * Evaluates a condition tree. A missing condition means "always".
 * @param {unknown} condition @param {unknown} context @returns {boolean}
 */
function evaluateCondition(condition, context) {
  if (!condition || typeof condition !== 'object') return true;

  if (condition.kind === 'compare') {
    return compare(readPath(context, condition.left), condition.operator, condition.right);
  }
  if (condition.kind === 'and') {
    var children = condition.children || [];
    for (var i = 0; i < children.length; i++) {
      if (!evaluateCondition(children[i], context)) return false;
    }
    return true;
  }
  if (condition.kind === 'or') {
    var options = condition.children || [];
    for (var j = 0; j < options.length; j++) {
      if (evaluateCondition(options[j], context)) return true;
    }
    return options.length === 0;
  }
  if (condition.kind === 'not') {
    return !evaluateCondition(condition.child, context);
  }
  return true;
}

/* ------------------------------------------------------------------ *
 * Intents
 * ------------------------------------------------------------------ */

/**
 * Substitutes `{{ path }}` references in a string parameter.
 *
 * Lets an action say `Score: {{ vars.score }}` without a template language.
 * Only strings are interpolated; a numeric parameter stays a number so that
 * `setVariable` can store one.
 *
 * @param {unknown} value @param {unknown} context @returns {unknown}
 */
function interpolateParam(value, context) {
  if (typeof value !== 'string') return value;
  return value.replace(/\{\{\s*([^}]+?)\s*\}\}/g, function (match, path) {
    var resolved = readPath(context, path);
    return resolved === undefined || resolved === null ? '' : String(resolved);
  });
}

function interpolateParams(params, context) {
  var out = {};
  for (var key in params) {
    if (!Object.prototype.hasOwnProperty.call(params, key)) continue;
    out[key] = interpolateParam(params[key], context);
  }
  return out;
}

/**
 * Decides what an interaction should do, without doing any of it.
 *
 * Returns `[]` when the interaction is disabled or its condition is false, so
 * a caller can treat "nothing happened" and "not applicable" the same way.
 *
 * @param {Interaction} interaction @param {unknown} context
 * @returns {Array<{ type: string, params: Record<string, unknown>, delayMs: number, actionId: string }>}
 */
function resolveIntents(interaction, context) {
  if (!interaction || interaction.enabled === false) return [];
  if (!evaluateCondition(interaction.condition, context)) return [];

  var intents = [];
  var actions = interaction.actions || [];
  for (var i = 0; i < actions.length; i++) {
    intents.push({
      actionId: actions[i].id,
      type: actions[i].type,
      params: interpolateParams(actions[i].params || {}, context),
      delayMs: actions[i].delayMs || 0,
    });
  }
  return intents;
}

/**
 * Every interaction on a slide that a given event should fire.
 *
 * Matching on both the event type and the target node here — rather than
 * attaching one DOM listener per interaction — keeps the host's binding simple
 * and means an interaction added at runtime needs no new listener.
 *
 * @param {Interaction[]} interactions @param {string} eventType
 * @param {string|null} nodeId @returns {Interaction[]}
 */
function matchInteractions(interactions, eventType, nodeId) {
  var matched = [];
  for (var i = 0; i < (interactions || []).length; i++) {
    var interaction = interactions[i];
    if (!interaction || interaction.enabled === false) continue;
    if (!interaction.event || interaction.event.type !== eventType) continue;
    // A null target means the slide itself, which a node event must not trigger.
    if ((interaction.targetNodeId || null) !== (nodeId || null)) continue;
    matched.push(interaction);
  }
  return matched;
}

/**
 * Applies a `setVariable` or `incrementVariable` intent to a state bag.
 *
 * Variable mutation lives here rather than in the host because it is pure and
 * both hosts need identical semantics — particularly the numeric coercion,
 * which is where "increment a variable bound from a text field" would otherwise
 * quietly concatenate instead of adding.
 *
 * @param {{ vars: Record<string, unknown> }} state
 * @param {{ type: string, params: Record<string, unknown> }} intent
 * @returns {boolean} whether the state changed
 */
function applyVariableIntent(state, intent) {
  var name = intent.params.name;
  if (typeof name !== 'string' || name.length === 0) return false;

  if (intent.type === 'setVariable') {
    if (state.vars[name] === intent.params.value) return false;
    state.vars[name] = intent.params.value;
    return true;
  }
  if (intent.type === 'incrementVariable') {
    var by = Number(intent.params.by);
    if (!isFinite(by)) by = 1;
    state.vars[name] = Number(state.vars[name] || 0) + by;
    return true;
  }
  if (intent.type === 'toggleVariable') {
    state.vars[name] = !state.vars[name];
    return true;
  }
  return false;
}

/** Intent types this module resolves itself; everything else is the host's. */
var VARIABLE_INTENTS = ['setVariable', 'incrementVariable', 'toggleVariable'];

function isVariableIntent(type) {
  return VARIABLE_INTENTS.indexOf(type) >= 0;
}

var NexDeckInteraction = {
  createState: createState,
  readPath: readPath,
  evaluateCondition: evaluateCondition,
  resolveIntents: resolveIntents,
  matchInteractions: matchInteractions,
  applyVariableIntent: applyVariableIntent,
  isVariableIntent: isVariableIntent,
  interpolateParam: interpolateParam,
};

if (typeof globalThis !== 'undefined') {
  globalThis.NexDeckInteraction = NexDeckInteraction;
}

/* NEXDECK_RUNTIME_MODULE_BOUNDARY */
export {
  createState,
  readPath,
  evaluateCondition,
  resolveIntents,
  matchInteractions,
  applyVariableIntent,
  isVariableIntent,
  interpolateParam,
  NexDeckInteraction,
};
