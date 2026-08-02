/**
 * The presentation runtime that ships inside an exported deck.
 *
 * Written as a plain string of ES5-compatible JavaScript rather than as a
 * bundled module, for one reason: an exported deck must be a single file that
 * opens from `file://` with no build step, no server and no dependencies. A few
 * hundred lines of hand-written script is the price of that guarantee.
 *
 * It is deliberately structured around a `steps` array that is currently always
 * length 1 per slide. The animation phase fills that in; nothing here will need
 * to change shape when it does.
 */
export function playerScript(): string {
  return String.raw`
(function () {
  'use strict';

  var deck = window.__NEXDECK__;
  if (!deck) return;

  var root = document.querySelector('.nd-deck');
  var stage = document.querySelector('.nd-stage');
  var slides = Array.prototype.slice.call(document.querySelectorAll('.nd-slide'));
  var progress = document.querySelector('.nd-progress__bar');
  var counter = document.querySelector('.nd-counter');
  if (!root || !stage || slides.length === 0) return;

  var index = 0;
  var step = 0;
  var playing = false;
  var slideStartedAt = 0;
  var frameHandle = 0;
  var animation = window.NexDeckAnimation;
  var animationCss = window.NexDeckAnimationCss;
  var interactions = window.NexDeckInteraction;
  var state = interactions ? interactions.createState(deck.variables || []) : { vars: {} };
  var timers = [];

  // Node elements are looked up once per slide rather than per frame: a
  // querySelector per node per frame is the difference between a smooth deck
  // and a stuttering one on a slide with 200 layers.
  var nodeCache = {};
  for (var s = 0; s < slides.length; s++) {
    var map = {};
    var elements = slides[s].querySelectorAll('[data-node-id]');
    for (var e = 0; e < elements.length; e++) {
      map[elements[e].getAttribute('data-node-id')] = elements[e];
    }
    nodeCache[s] = map;
  }

  /**
   * Scales the fixed-size stage to fit the window.
   *
   * The deck is authored at a fixed pixel size, so everything inside can use
   * absolute coordinates. Fitting is one transform on the stage rather than a
   * responsive layout: it keeps the exported deck pixel-identical to the editor
   * at any window size, which is the whole point of a presentation.
   */
  function fit() {
    var scale = Math.min(
      window.innerWidth / deck.viewport.width,
      window.innerHeight / deck.viewport.height
    );
    stage.style.transform =
      'translate(' +
      ((window.innerWidth - deck.viewport.width * scale) / 2) + 'px,' +
      ((window.innerHeight - deck.viewport.height * scale) / 2) + 'px) scale(' + scale + ')';
  }

  function stepsOn(i) {
    var slide = deck.slides[i];
    return slide && slide.steps && slide.steps.length > 0 ? slide.steps.length : 1;
  }

  function timelineOf(i) {
    return deck.slides[i] ? deck.slides[i].timeline : null;
  }

  /**
   * Writes sampled values onto the DOM for the current slide.
   *
   * Only the properties the evaluator returned are touched, so a node with one
   * animated property keeps every other value it was exported with.
   */
  function applyAnimationAt(i, timeMs) {
    var timeline = timelineOf(i);
    if (!timeline || !animation || !animationCss) return;

    var sampled = animation.sampleTimeline(timeline, timeMs);
    var elements = nodeCache[i] || {};

    for (var nodeId in sampled) {
      if (!Object.prototype.hasOwnProperty.call(sampled, nodeId)) continue;
      var element = elements[nodeId];
      if (!element) continue;

      var result = animationCss.animatedValuesToCss(sampled[nodeId], {
        x: element.__ndBaseX || 0,
        y: element.__ndBaseY || 0,
        transform: element.__ndBaseTransform || ''
      });

      for (var property in result.declarations) {
        if (!Object.prototype.hasOwnProperty.call(result.declarations, property)) continue;
        element.style[property] = result.declarations[property];
      }

      // Properties that need the node's other values to render (a fill, one
      // corner of a radius) are reported rather than half-applied. They are
      // rare in practice and warning once beats writing something wrong.
      if (result.unsupported.length > 0 && !element.__ndWarned) {
        element.__ndWarned = true;
        if (window.console && console.warn) {
          console.warn(
            '[nexdeck] These animated properties are not applied by the player yet: ' +
              result.unsupported.join(', ')
          );
        }
      }
    }
  }

  /** Records each node's exported box so animation can offset from it. */
  function captureBases(i) {
    var elements = nodeCache[i] || {};
    for (var nodeId in elements) {
      if (!Object.prototype.hasOwnProperty.call(elements, nodeId)) continue;
      var element = elements[nodeId];
      if (element.__ndBaseTransform === undefined) {
        element.__ndBaseTransform = element.style.transform || '';
        element.__ndBaseX = parseFloat(element.style.left) || 0;
        element.__ndBaseY = parseFloat(element.style.top) || 0;
        element.__ndBaseOpacity = element.style.opacity;
      }
    }
  }

  function tick(now) {
    if (!playing) return;
    var elapsed = now - slideStartedAt;
    var timeline = timelineOf(index);
    var duration = timeline && animation ? animation.timelineDuration(timeline) : 0;

    applyAnimationAt(index, elapsed);

    if (elapsed >= duration && (!timeline || timeline.loop === 'none')) {
      playing = false;
      return;
    }
    frameHandle = requestAnimationFrame(tick);
  }

  var autoAdvanceHandle = 0;

  function scheduleAutoAdvance() {
    if (autoAdvanceHandle) clearTimeout(autoAdvanceHandle);
    var slide = deck.slides[index];
    var current = slide && slide.steps ? slide.steps[step] : null;
    if (current && current.autoAdvanceMs) {
      autoAdvanceHandle = setTimeout(next, current.autoAdvanceMs);
    }
  }

  function startAnimation() {
    if (frameHandle) cancelAnimationFrame(frameHandle);
    scheduleAutoAdvance();
    captureBases(index);

    var timeline = timelineOf(index);
    if (!timeline || !animation) return;

    // Steps are bookmarks into the timeline: entering a step means running up
    // to its time, so the slide arrives at exactly the state the author saw.
    var target = animation.stepTime(deck.slides[index], step);

    if (step === 0) {
      playing = true;
      slideStartedAt = performance.now();
      frameHandle = requestAnimationFrame(tick);
    } else {
      playing = false;
      applyAnimationAt(index, target);
    }
  }

  /**
   * Applies the incoming slide's authored transition.
   *
   * The transition belongs to the slide being entered, and it is written as CSS
   * on the element rather than baked into a stylesheet, because a deck can use
   * a different transition per slide and the player only knows which one when
   * the move happens.
   */
  function applyTransition(element, previousIndex) {
    var transition = deck.slides[index] ? deck.slides[index].transition : null;
    var kind = transition ? transition.kind : 'fade';
    var duration = transition ? transition.durationMs : 400;
    var direction = transition ? transition.direction : 'left';
    var forward = previousIndex === null || index >= previousIndex;

    // A reader who asked for less motion gets a plain cut, not a slower slide.
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      element.style.transition = 'none';
      element.style.transform = '';
      element.style.filter = '';
      return;
    }

    element.style.transition = 'none';

    var offset = forward ? 1 : -1;
    if (direction === 'right') offset = -offset;

    if (kind === 'none') {
      element.style.transform = '';
      element.style.filter = '';
      return;
    }
    if (kind === 'slide' || kind === 'push') {
      var axis = direction === 'up' || direction === 'down' ? 'translateY' : 'translateX';
      var sign = direction === 'up' ? -offset : offset;
      element.style.transform = axis + '(' + sign * 100 + '%)';
    } else if (kind === 'zoom') {
      element.style.transform = 'scale(' + (forward ? 0.9 : 1.1) + ')';
    } else if (kind === 'blur-dissolve') {
      element.style.filter = 'blur(12px)';
    }

    // Forcing a reflow before clearing the offset is what makes the browser
    // animate from it rather than skipping straight to the end state.
    void element.offsetWidth;
    element.style.transition =
      'opacity ' + duration + 'ms ease-in-out, transform ' + duration +
      'ms ease-in-out, filter ' + duration + 'ms ease-in-out';
    element.style.transform = '';
    element.style.filter = '';
  }

  var previousIndex = null;

  function render() {
    for (var i = 0; i < slides.length; i++) {
      var active = i === index;
      slides[i].classList.toggle('is-active', active);
      // The inert attribute keeps offscreen slides out of the tab order and
      // away from screen readers; without it a 40-slide deck is 40 slides deep
      // to a keyboard user.
      if ('inert' in slides[i]) slides[i].inert = !active;
      slides[i].setAttribute('aria-hidden', active ? 'false' : 'true');
    }
    if (progress) {
      progress.style.width = ((index + 1) / slides.length * 100) + '%';
    }
    if (counter) {
      counter.textContent = (index + 1) + ' / ' + slides.length;
    }
    var id = deck.slides[index] && deck.slides[index].id;
    if (id && window.location.hash.slice(1) !== id) {
      // replaceState, not a hash assignment: a deck should not fill the user's
      // back button with one entry per slide advance.
      try {
        window.history.replaceState(null, '', '#' + id);
      } catch (error) {
        void error;
      }
    }
    document.title = (deck.slides[index] && deck.slides[index].name)
      ? deck.title + ' — ' + deck.slides[index].name
      : deck.title;

    if (previousIndex !== index) {
      applyTransition(slides[index], previousIndex);
      previousIndex = index;
    }

    startAnimation();
    bindSlideInteractions();
  }

  /**
   * The context every condition and parameter is evaluated against.
   *
   * Rebuilt per event rather than kept around: slide index and step change
   * constantly, and a stale context is the kind of bug that only shows up on
   * the third click during a live talk.
   */
  function evaluationContext(extra) {
    var context = {
      vars: state.vars,
      slide: {
        id: deck.slides[index] ? deck.slides[index].id : "",
        index: index,
        stepIndex: step
      }
    };
    if (extra) {
      for (var key in extra) {
        if (Object.prototype.hasOwnProperty.call(extra, key)) context[key] = extra[key];
      }
    }
    return context;
  }

  /** Performs one intent. Deciding already happened in the shared evaluator. */
  function performIntent(intent) {
    if (interactions.isVariableIntent(intent.type)) {
      interactions.applyVariableIntent(state, intent);
      return;
    }

    var params = intent.params || {};
    switch (intent.type) {
      case "goToSlide":
        for (var i = 0; i < deck.slides.length; i++) {
          if (deck.slides[i].id === params.slideId) {
            goTo(i, 0);
            return;
          }
        }
        return;
      case "goToStep":
        goTo(index, Number(params.stepIndex) || 0);
        return;
      case "nextSlide":
        next();
        return;
      case "previousSlide":
        previous();
        return;
      case "showNode":
      case "hideNode":
      case "toggleNode": {
        var element = (nodeCache[index] || {})[params.nodeId];
        if (!element) return;
        var hidden = element.style.display === "none";
        var shouldHide =
          intent.type === "hideNode" ? true : intent.type === "showNode" ? false : !hidden;
        element.style.display = shouldHide ? "none" : "";
        return;
      }
      case "playAnimation":
        playing = true;
        slideStartedAt = performance.now() - (Number(params.fromMs) || 0);
        if (frameHandle) cancelAnimationFrame(frameHandle);
        frameHandle = requestAnimationFrame(tick);
        return;
      case "seekAnimation":
        playing = false;
        if (frameHandle) cancelAnimationFrame(frameHandle);
        applyAnimationAt(index, Number(params.timeMs) || 0);
        return;
      case "openUrl": {
        // Only http(s). A deck is a file people open from anywhere, and other
        // protocols are how "open a link" becomes local code execution.
        var url = String(params.url || "");
        // Parsed rather than pattern-matched: "https:evil" passes a naive
        // prefix test but is not a web address, and a deck opened from a
        // stranger is exactly where that distinction matters.
        var parsed = null;
        try {
          parsed = new URL(url, window.location.href);
        } catch (error) {
          void error;
        }
        if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')) {
          if (window.console && console.warn) {
            console.warn("[nexdeck] Refused to open a non-http link: " + url);
          }
          return;
        }
        window.open(url, params.newTab === false ? "_self" : "_blank", "noopener");
        return;
      }
      default:
        if (window.console && console.warn) {
          console.warn("[nexdeck] Unknown interaction action: " + intent.type);
        }
    }
  }

  // A named factory rather than a closure inside the loop: var is
  // function-scoped, so capturing the loop variable would run the last intent
  // N times instead of each one once.
  function makeIntentRunner(intent) {
    return function () {
      performIntent(intent);
    };
  }

  function fire(eventType, nodeId, extra) {
    if (!interactions) return false;
    var slideInteractions = deck.slides[index] ? deck.slides[index].interactions : [];
    var matched = interactions.matchInteractions(slideInteractions, eventType, nodeId || null);
    if (matched.length === 0) return false;

    var context = evaluationContext(extra);
    var acted = false;

    for (var i = 0; i < matched.length; i++) {
      var intents = interactions.resolveIntents(matched[i], context);
      for (var j = 0; j < intents.length; j++) {
        acted = true;
        if (intents[j].delayMs > 0) {
          timers.push(setTimeout(makeIntentRunner(intents[j]), intents[j].delayMs));
        } else {
          performIntent(intents[j]);
        }
      }
    }
    return acted;
  }

  function makeTimerRunner(interactionId, delay) {
    return function () {
      var slideInteractions = deck.slides[index] ? deck.slides[index].interactions : [];
      for (var i = 0; i < slideInteractions.length; i++) {
        if (slideInteractions[i].id !== interactionId) continue;
        var intents = interactions.resolveIntents(slideInteractions[i], evaluationContext());
        for (var j = 0; j < intents.length; j++) performIntent(intents[j]);
        if (slideInteractions[i].event.config.repeat) {
          timers.push(setTimeout(makeTimerRunner(interactionId, delay), delay));
        }
      }
    };
  }

  /** Attaches the listeners and timers a slide needs, and fires its entry events. */
  function bindSlideInteractions() {
    for (var t = 0; t < timers.length; t++) clearTimeout(timers[t]);
    timers = [];
    if (!interactions) return;

    var slideInteractions = deck.slides[index] ? deck.slides[index].interactions : [];
    for (var j = 0; j < slideInteractions.length; j++) {
      var interaction = slideInteractions[j];
      if (interaction.enabled === false) continue;
      if (interaction.event.type !== "timer") continue;
      var delay = Number(interaction.event.config.delayMs) || 1000;
      timers.push(setTimeout(makeTimerRunner(interaction.id, delay), delay));
    }

    fire("slideEnter", null);
    fire("stepEnter", null);
  }

  function nodeIdFrom(target) {
    if (!target || !target.closest) return null;
    var element = target.closest("[data-node-id]");
    return element ? element.getAttribute("data-node-id") : null;
  }
  function goTo(nextIndex, nextStep) {
    index = Math.max(0, Math.min(slides.length - 1, nextIndex));
    step = Math.max(0, Math.min(stepsOn(index) - 1, nextStep || 0));
    render();
  }

  function next() {
    if (step + 1 < stepsOn(index)) {
      goTo(index, step + 1);
    } else if (index + 1 < slides.length) {
      goTo(index + 1, 0);
    }
  }

  function previous() {
    if (step > 0) {
      goTo(index, step - 1);
    } else if (index > 0) {
      goTo(index - 1, stepsOn(index - 1) - 1);
    }
  }

  function toggleFullscreen() {
    if (document.fullscreenElement) {
      if (document.exitFullscreen) document.exitFullscreen();
    } else if (document.documentElement.requestFullscreen) {
      document.documentElement.requestFullscreen();
    }
  }

  document.addEventListener("keydown", function (event) {
    // Interactions see the key first: a deck that binds a key expects it to
    // do that, not to also advance the slide.
    if (fire("key", null, { event: { key: event.key } })) {
      event.preventDefault();
      return;
    }
    switch (event.key) {
      case 'ArrowRight':
      case 'PageDown':
      case ' ':
        event.preventDefault();
        next();
        break;
      case 'ArrowLeft':
      case 'PageUp':
        event.preventDefault();
        previous();
        break;
      case 'Home':
        event.preventDefault();
        goTo(0, 0);
        break;
      case 'End':
        event.preventDefault();
        goTo(slides.length - 1, 0);
        break;
      case 'f':
      case 'F':
        toggleFullscreen();
        break;
      case 'n':
      case 'N':
        root.classList.toggle('nd-deck--notes');
        break;
      default:
        break;
    }
  });

  root.addEventListener("click", function (event) {
    // Clicking a link inside a slide should follow the link, not advance.
    if (event.target && event.target.closest && event.target.closest("a")) return;

    // An interaction that handled the click wins over advancing: a button
    // that also skipped the slide would be unusable.
    var nodeId = nodeIdFrom(event.target);
    if (nodeId && fire("click", nodeId)) return;
    if (fire("click", null)) return;

    next();
  });

  root.addEventListener("dblclick", function (event) {
    fire("doubleClick", nodeIdFrom(event.target));
  });

  root.addEventListener("pointerover", function (event) {
    var nodeId = nodeIdFrom(event.target);
    if (nodeId) fire("pointerEnter", nodeId);
  });

  root.addEventListener("pointerout", function (event) {
    var nodeId = nodeIdFrom(event.target);
    if (nodeId) fire("pointerLeave", nodeId);
  });

  root.addEventListener('contextmenu', function (event) {
    event.preventDefault();
    previous();
  });

  window.addEventListener('resize', fit);
  window.addEventListener('hashchange', function () {
    var id = window.location.hash.slice(1);
    for (var i = 0; i < deck.slides.length; i++) {
      if (deck.slides[i].id === id) {
        goTo(i, 0);
        return;
      }
    }
  });

  // Deep link support: opening the file with #slide-id starts there.
  var initialId = window.location.hash.slice(1);
  for (var i = 0; i < deck.slides.length; i++) {
    if (deck.slides[i].id === initialId) index = i;
  }

  // Exposed so a host page, or a future presenter window, can drive the deck.
  window.NexDeckPlayer = {
    goTo: goTo,
    next: next,
    previous: previous,
    get index() {
      return index;
    },
    get step() {
      return step;
    },
    get slideCount() {
      return slides.length;
    },
  };

  fit();
  render();
})();
`.trim();
}

/** Styles for the exported deck's own chrome, separate from slide content. */
export function playerStyles(): string {
  return String.raw`
* { box-sizing: border-box; }
html, body {
  margin: 0;
  height: 100%;
  overflow: hidden;
  background: #000;
  font-family: 'Segoe UI', system-ui, -apple-system, sans-serif;
}
.nd-deck { position: fixed; inset: 0; cursor: pointer; }
.nd-stage { position: absolute; top: 0; left: 0; transform-origin: 0 0; }
.nd-slide {
  position: absolute;
  inset: 0;
  opacity: 0;
  visibility: hidden;
  transition: opacity 400ms ease-in-out;
  overflow: hidden;
}
.nd-slide.is-active { opacity: 1; visibility: visible; }
.nd-slide { transform-origin: 50% 50%; will-change: opacity, transform; }
.nd-node { position: absolute; transform-origin: 0 0; }
.nd-notes { display: none; }
.nd-deck--notes .nd-slide.is-active .nd-notes {
  display: block;
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  max-height: 30%;
  overflow: auto;
  padding: 24px;
  background: rgba(0, 0, 0, 0.85);
  color: #fff;
  font-size: 20px;
  line-height: 1.5;
  white-space: pre-wrap;
}
.nd-progress {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  height: 3px;
  background: rgba(255, 255, 255, 0.12);
}
.nd-progress__bar {
  height: 100%;
  width: 0;
  background: rgba(255, 255, 255, 0.65);
  transition: width 300ms ease-out;
}
.nd-counter {
  position: fixed;
  right: 16px;
  bottom: 12px;
  color: rgba(255, 255, 255, 0.45);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
}
/* Respect a reader who has asked for less motion. */
@media (prefers-reduced-motion: reduce) {
  .nd-slide, .nd-progress__bar { transition: none; }
}
@media print {
  .nd-progress, .nd-counter { display: none; }
  .nd-slide { position: relative; opacity: 1; visibility: visible; page-break-after: always; }
}
`.trim();
}
