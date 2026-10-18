/*
  Gargona motion runtime.
  Injected first into every motion composition. It virtualizes time so a composition written with
  any web technique (GSAP, anime.js, CSS animations / Web Animations, requestAnimationFrame loops,
  canvas, WebGL / three.js, Lottie, <video>) renders frame-exactly at any time t, both in the live
  viewer and in the offline renderer. The same t always gives the same picture: Math.random is
  seeded per frame and the wall clock is fixed for the day.

  Composition API (window.gargona):
    gargona.time, .duration, .fps, .width, .height, .params, .progress
    gargona.onFrame(fn(t, g))   called on every frame with the composition time in seconds (may be async)
    gargona.ready(promise)      the renderer waits for these before the first frame (models, data)
    gargona.ease.*, lerp, clamp, mapRange, smooth, stagger(i, each), seeded random(seed)
    gargona.asset(url)          returns a gargona://asset/<assetId> URL unchanged (project files are named by asset id)

  anime.js 4 (optional, <meta name="gargona-libs" content="anime"> or import from "animejs"): every
  autoplaying animate() / createTimeline() / createTimer() follows composition time like GSAP does.

  Animation map (read-only, see src/craft/docs/anim-map.md):
    await gargona.animMap({ frames: { fps, start, end, glyphs } })
      a neutral JSON map (gargona.anim-map/1) of every layer, animated property, start, duration,
      easing and values, from GSAP (calls are noted, not changed), CSS animations and Web
      Animations; with `frames`, per-frame layer boxes in composition pixels; `look`, the style tells
      (glow, frosted glass, blobs, blur, the ground) read from computed styles at a few times.
    gargona.layerBoxes({ glyphs })   the layer boxes at the current time
*/
(function () {
  "use strict";
  var cfg = window.__GARGONA_CONFIG__ || {};
  var realRAF = window.requestAnimationFrame.bind(window);
  var realDateNow = Date.now.bind(Date);
  // The wall clock starts at midnight UTC of the current day: separate render windows agree on Date.now().
  var wall0 = Math.floor(realDateNow() / 86400000) * 86400000;
  var t = 0;
  var rafQueue = [];
  var rafId = 0;
  var frameCbs = [];
  var pending = [];

  // ---- virtual clock -------------------------------------------------------------------------
  window.requestAnimationFrame = function (cb) {
    var id = ++rafId;
    rafQueue.push({ id: id, cb: cb });
    return id;
  };
  window.cancelAnimationFrame = function (id) {
    rafQueue = rafQueue.filter(function (x) {
      return x.id !== id;
    });
  };
  try {
    var perfNow = function () {
      return t * 1000;
    };
    Object.defineProperty(performance, "now", { value: perfNow, configurable: true, writable: true });
  } catch (e) {
    /* ignore */
  }
  Date.now = function () {
    return wall0 + t * 1000;
  };

  // ---- deterministic Math.random ---------------------------------------------------------------
  // Load-time calls (layouts, particle fields) get one fixed sequence. GSAP initializes tweens lazily
  // (random() values, stagger from:"random") in timeline order, so those draw from that same sequence
  // whichever frame a window starts at. Everything else that runs while a frame renders is reseeded
  // from the frame time: any window renders the same frame identically.
  var rngState = 0x9e3779b9;
  var initStream = 0;
  function rngSeed(n) {
    var h = (n ^ 0x85ebca6b) >>> 0;
    h = Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 0;
    h = Math.imul(h ^ (h >>> 15), 0x846ca68b) >>> 0;
    rngState = (h ^ (h >>> 16)) >>> 0 || 1;
  }
  Math.random = function () {
    // xorshift32
    var s = rngState;
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    rngState = s || 1;
    return s / 4294967296;
  };

  // GSAP plugins that draw randomness on every render (ScrambleText) take it per frame instead.
  var frameCalls = 0;
  function patchGsap() {
    instrumentGsap(window.gsap);
    // GSAP's global timeline drops tweens and timelines once they finish; the runtime scrubs that
    // timeline backwards too, and a dropped tween would stay at its end state (t = 1.2 after t = 3
    // showed the badge already turned). Every child stays, so the same t gives the same picture.
    try { if (window.gsap && window.gsap.globalTimeline) window.gsap.globalTimeline.autoRemoveChildren = false; } catch (e) { /* ignore */ }
    var P = window.gsap && window.gsap.plugins;
    if (!P || P.__gargona) return;
    try { P.__gargona = true; } catch (e) { return; }
    ["scrambleText"].forEach(function (name) {
      var Plugin = P[name];
      if (!Plugin || !Plugin.prototype || typeof Plugin.prototype.render !== "function") return;
      var orig = Plugin.prototype.render;
      Plugin.prototype.render = function () {
        var saved = rngState;
        rngSeed(Math.round(t * 1000) * 977 + ++frameCalls);
        try { return orig.apply(this, arguments); } finally { rngState = saved; }
      };
    });
  }

  // ---- GSAP call notes (for the animation map) -------------------------------------------------
  // Read-only: each gsap.to/from/fromTo/set (also on timelines) is noted by its vars object (GSAP
  // keeps that object as tween.vars) with the method, the call order and the keys the code wrote
  // itself, before GSAP merges timeline defaults into it. Arguments and results pass through as is,
  // except a set made while a frame renders (immediateArgs below).
  var gsapCalls = typeof WeakMap === "function" ? new WeakMap() : null;
  var gsapCallSeq = 0;
  function plainValue(x, depth) {
    if (x == null || typeof x === "number" || typeof x === "boolean") return x;
    if (typeof x === "string") return x.length > 200 ? x.slice(0, 200) : x;
    if (typeof x === "function") return "ƒ";
    if (Array.isArray(x)) return depth ? "[array]" : x.slice(0, 16).map(function (v) { return plainValue(v, 1); });
    if (typeof x === "object") {
      if (depth || (typeof Node !== "undefined" && x instanceof Node)) return "[object]";
      var o = {};
      for (var k in x) if (Object.prototype.hasOwnProperty.call(x, k)) o[k] = plainValue(x[k], 1);
      return o;
    }
    return String(x);
  }
  function noteGsapCall(method, args) {
    if (!gsapCalls) return;
    try {
      var legacy = typeof args[1] === "number";
      var vi = (legacy ? 2 : 1) + (method === "fromTo" ? 1 : 0);
      var vars = args[vi];
      if (!vars || typeof vars !== "object" || gsapCalls.has(vars)) return;
      var declared = plainValue(vars, 0);
      if (legacy) declared.duration = args[1];
      gsapCalls.set(vars, { method: method, seq: gsapCallSeq++, declared: declared, from: method === "fromTo" ? plainValue(args[vi - 1], 0) : null });
    } catch (e) { /* never in the way of the composition */ }
  }
  // gsap.set (and a zero-duration gsap.to / fromTo) renders at once in GSAP unless an ancestor is
  // paused. The runtime pauses the global timeline to drive it, so a set made while a frame renders
  // (in onFrame) would wait for the next frame and draw the previous frame's value, then linger as a
  // future tween after a scrub back. Such calls get immediateRender, as GSAP gives them on a running
  // timeline; a copy of the vars carries it (the code's own object is left alone). Timeline sets are
  // positions on their timeline and stay as they are.
  function immediateArgs(method, args) {
    if (!seeked) return args;
    var legacy = typeof args[1] === "number";
    var vi = (legacy ? 2 : 1) + (method === "fromTo" ? 1 : 0);
    var vars = args[vi];
    if (!vars || typeof vars !== "object" || "immediateRender" in vars || vars.delay || vars.keyframes || vars.repeat) return args;
    if (!(method === "set" || (legacy ? args[1] === 0 : vars.duration === 0))) return args;
    var copy = {};
    for (var k in vars) if (Object.prototype.hasOwnProperty.call(vars, k)) copy[k] = vars[k];
    copy.immediateRender = true;
    var out = Array.prototype.slice.call(args);
    out[vi] = copy;
    return out;
  }
  function wrapGsapMethod(obj, name, global) {
    var orig = obj && obj[name];
    if (typeof orig !== "function" || orig.__gargonaNote) return;
    var wrapped = function () {
      var args = global && name !== "from" ? immediateArgs(name, arguments) : arguments;
      // GSAP's own per-target tweens of a stagger or keyframes go through timeline.to too: not the code's calls.
      if (!(this && this.data === "nested")) noteGsapCall(name, args);
      return orig.apply(this, args);
    };
    wrapped.__gargonaNote = true;
    try { obj[name] = wrapped; } catch (e) { /* frozen: the map still reads the GSAP tree */ }
  }
  function instrumentGsap(gs) {
    if (!gs || typeof gs.to !== "function" || !gs.core || !gs.core.Timeline || gs.__gargonaNotes) return;
    try { Object.defineProperty(gs, "__gargonaNotes", { value: true }); } catch (e) { return; }
    ["to", "from", "fromTo", "set"].forEach(function (m) {
      wrapGsapMethod(gs, m, true);
      wrapGsapMethod(gs.core.Timeline.prototype, m, false);
    });
  }
  // GSAP (ours, or a copy a composition loads from a CDN) is noted the moment it defines window.gsap.
  (function () {
    var current = window.gsap;
    try {
      Object.defineProperty(window, "gsap", {
        configurable: true,
        enumerable: true,
        get: function () { return current; },
        set: function (v) { current = v; try { instrumentGsap(v); } catch (e) { /* ignore */ } },
      });
    } catch (e) { /* patchGsap() instruments it later */ }
  })();

  // ---- no ways out ---------------------------------------------------------------------------
  // Compositions are rendered offline; peer connections would bypass the page's network policy.
  try { window.RTCPeerConnection = undefined; window.webkitRTCPeerConnection = undefined; } catch (e) { /* ignore */ }

  // ---- helpers -------------------------------------------------------------------------------
  function clamp(v, a, b) {
    return Math.min(b, Math.max(a, v));
  }
  function lerp(a, b, k) {
    return a + (b - a) * k;
  }
  function mapRange(v, a, b, c, d, clampIt) {
    var k = (v - a) / (b - a || 1);
    if (clampIt !== false) k = clamp(k, 0, 1);
    return c + (d - c) * k;
  }
  var ease = {
    linear: function (x) { return x; },
    inQuad: function (x) { return x * x; },
    outQuad: function (x) { return 1 - (1 - x) * (1 - x); },
    inOutQuad: function (x) { return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2; },
    inCubic: function (x) { return x * x * x; },
    outCubic: function (x) { return 1 - Math.pow(1 - x, 3); },
    inOutCubic: function (x) { return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; },
    outQuart: function (x) { return 1 - Math.pow(1 - x, 4); },
    outQuint: function (x) { return 1 - Math.pow(1 - x, 5); },
    outExpo: function (x) { return x === 1 ? 1 : 1 - Math.pow(2, -10 * x); },
    inOutExpo: function (x) { return x === 0 ? 0 : x === 1 ? 1 : x < 0.5 ? Math.pow(2, 20 * x - 10) / 2 : (2 - Math.pow(2, -20 * x + 10)) / 2; },
    outBack: function (x) { var c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); },
    outElastic: function (x) { var c4 = (2 * Math.PI) / 3; return x === 0 ? 0 : x === 1 ? 1 : Math.pow(2, -10 * x) * Math.sin((x * 10 - 0.75) * c4) + 1; },
  };
  function smooth(t0, t1, x) {
    return ease.inOutCubic(clamp((x - t0) / (t1 - t0 || 1), 0, 1));
  }
  /**
   * URL of a local file for <img>/<video>/fetch/loaders. Served through gargona://motion, the host
   * that applies the composition's file policy (its folder, its project, files passed in params) in
   * the live viewer and the renderer alike. URLs and relative paths are returned unchanged.
   */
  function asset(p) {
    var s = String(p == null ? "" : p);
    if (!/^(?:[a-zA-Z]:[\\/]|\\\\|\/)/.test(s)) return s;
    s = s.replace(/\\/g, "/");
    return "gargona://motion/" + s.split("/").map(encodeURIComponent).join("/").replace(/^([A-Za-z])%3A/, "$1:");
  }
  function random(seed) {
    var s = (seed >>> 0) || 1;
    return function () {
      s ^= s << 13; s >>>= 0;
      s ^= s >> 17;
      s ^= s << 5; s >>>= 0;
      return s / 4294967296;
    };
  }

  var g = {
    get time() { return t; },
    duration: Number(cfg.duration) || 5,
    fps: Number(cfg.fps) || 30,
    width: Number(cfg.width) || 1920,
    height: Number(cfg.height) || 1080,
    params: cfg.params || {},
    mode: cfg.mode || "preview",
    get progress() { return this.duration ? clamp(t / this.duration, 0, 1) : 0; },
    onFrame: function (fn) { frameCbs.push(fn); },
    ready: function (p) { if (isAsync(p)) pending.push(p); return p; },
    ease: ease,
    clamp: clamp,
    lerp: lerp,
    mapRange: mapRange,
    smooth: smooth,
    stagger: function (i, each) { return i * (each == null ? 0.05 : each); },
    random: random,
    asset: asset,
  };
  window.gargona = g;

  /** A real promise to wait for: not a GSAP tween/timeline, a Lottie animation or an anime.js instance (all thenables). */
  function isAsync(r) {
    return !!r && typeof r.then === "function" && typeof r.totalTime !== "function" && typeof r.goToAndStop !== "function" && !(typeof r.seek === "function" && typeof r.pause === "function");
  }

  // ---- anime.js ------------------------------------------------------------------------------
  // anime's engine ticks on requestAnimationFrame + Date.now (both virtual here), but finished
  // animations leave the engine and scrubbing backwards would not bring them back. So the engine's
  // own loop is switched off and every autoplaying instance is seeked to composition time instead.
  var animeLibs = [];
  var animeTracked = [];
  var seeked = false;
  function trackAnime(inst, eng) {
    if (!inst || typeof inst.seek !== "function" || inst.__gargonaBorn !== undefined) return;
    if (inst.paused || inst.parent) return; // autoplay:false (the composition drives it) or a timeline child
    inst.__gargonaBorn = seeked ? t : 0;
    inst.__gargonaEngine = eng;
    animeTracked.push(inst);
    try { inst.pause(); } catch (e) { /* ignore */ }
  }
  function sweepAnime() {
    for (var i = 0; i < animeLibs.length; i++) {
      var eng = animeLibs[i].engine;
      var node = eng && eng._head;
      var guard = 0;
      while (node && guard++ < 100000) {
        var next = node._next;
        trackAnime(node, eng);
        node = next;
      }
    }
  }
  function adoptAnime(a) {
    if (!a || (typeof a !== "object" && typeof a !== "function") || !a.engine) return a;
    if (animeLibs.indexOf(a) >= 0) return a;
    animeLibs.push(a);
    var eng = a.engine;
    try { eng.useDefaultMainLoop = false; } catch (e) { /* ignore */ }
    try { eng.pauseOnDocumentHidden = false; } catch (e) { /* ignore */ }
    try { eng.pause(); } catch (e) { /* ignore */ }
    ["animate", "createTimeline", "createTimer"].forEach(function (name) {
      var orig = a[name];
      if (typeof orig !== "function" || orig.__gargona) return;
      var wrapped = function () {
        var inst = orig.apply(this, arguments);
        trackAnime(inst, eng);
        return inst;
      };
      wrapped.__gargona = true;
      try { a[name] = wrapped; } catch (e) { /* ES module namespace: sweepAnime() finds its instances */ }
    });
    sweepAnime();
    return a;
  }
  function adoptGlobalAnime() {
    if (window.anime && window.anime.engine && animeLibs.indexOf(window.anime) < 0) adoptAnime(window.anime);
  }
  g.__adoptAnime = adoptAnime;
  g.__patchGsap = patchGsap;
  // A composition that loads gargona://lib/anime.js itself is adopted right after the script runs.
  document.addEventListener("load", function (e) {
    var el = e && e.target;
    if (el && el.tagName === "SCRIPT" && /anime/i.test(el.src || "")) adoptGlobalAnime();
  }, true);
  function seekAnime(errors) {
    adoptGlobalAnime();
    if (!animeLibs.length) return;
    sweepAnime();
    for (var i = 0; i < animeTracked.length; i++) {
      var a = animeTracked[i];
      try {
        var engSpeed = a.__gargonaEngine && a.__gargonaEngine._speed != null ? a.__gargonaEngine._speed : 1;
        // The engine would tick it at (now - start) * speed * engineSpeed; seek() adds the delay. With
        // engine.timeUnit = "s" the engine speed carries the 0.001, so this is in seconds there too.
        var local = Math.max(0, t - a.__gargonaBorn) * 1000 * (a._speed != null ? a._speed : 1) * engSpeed;
        a.seek(local - (a._delay || 0));
      } catch (e) { errors.push(e); }
    }
  }

  // ---- seek ----------------------------------------------------------------------------------
  function syncVideo(v) {
    var offset = Number(v.getAttribute("data-offset") || 0);
    var rate = Number(v.getAttribute("data-rate") || 1);
    var target = offset + t * rate;
    if (v.duration && v.loop) target = target % v.duration;
    try { v.pause(); } catch (e) { /* ignore */ }
    if (Math.abs(v.currentTime - target) < 0.5 / g.fps) return Promise.resolve();
    return new Promise(function (resolve) {
      var finished = false;
      var finish = function () { if (!finished) { finished = true; resolve(); } };
      var done = function () {
        v.removeEventListener("seeked", done);
        // Wait until the seeked picture is handed to the compositor, not just decoded.
        if (MARKER && v.requestVideoFrameCallback) { v.requestVideoFrameCallback(function () { finish(); }); setTimeout(finish, 500); }
        else finish();
      };
      v.addEventListener("seeked", done);
      try { v.currentTime = target; } catch (e) { finish(); }
      setTimeout(finish, 1500);
    });
  }

  // ---- GSAP root housekeeping ------------------------------------------------------------------
  // Every child stays on the global timeline (see patchGsap). Zero-duration tweens a composition
  // makes while frames render (gsap.set in onFrame, a delayedCall from a callback) would then pile
  // up there frame after frame; once rendered they are removed, as GSAP itself does, and killing a
  // rendered set keeps its values. Tweens that existed before the first frame always stay.
  var rootKeep = typeof WeakSet === "function" ? new WeakSet() : null;
  var rootMarked = false;
  function markRoot(gt) {
    rootMarked = true;
    if (!rootKeep) return;
    try { gt.getChildren(false, true, true).forEach(function (c) { rootKeep.add(c); }); } catch (e) { /* ignore */ }
  }
  function pruneRoot() {
    var gs = window.gsap;
    if (!rootKeep || !gs || !gs.globalTimeline || typeof gs.globalTimeline.getChildren !== "function") return;
    try {
      var kids = gs.globalTimeline.getChildren(false, true, false);
      for (var i = 0; i < kids.length; i++) {
        var c = kids[i];
        if (rootKeep.has(c) || c.paused() || c.totalDuration() !== 0) continue;
        if (c.totalProgress() >= 1) c.kill();
      }
    } catch (e) { /* ignore */ }
  }

  // Seeks are serialized and coalesced: while one frame renders, only the latest requested time is
  // kept (live preview posts a time every display frame; the renderer awaits each seek anyway).
  var running = null;
  var wanted = null;
  var wantedMark = null;
  // While the animation map holds the page (exclusive), a seek waits for it and resolves once the
  // frame it asked for is rendered (the seek runs right after the map).
  var locked = false;
  var lockDone = null;
  function seek(nt, mark) {
    wanted = nt;
    wantedMark = mark == null ? null : mark;
    if (locked) return lockDone;
    if (!running) {
      running = (async function () {
        try {
          while (wanted !== null) {
            var x = wanted;
            var m = wantedMark;
            wanted = null;
            await doSeek(x, m);
          }
        } finally {
          running = null;
        }
        return true;
      })();
    }
    return running;
  }
  // quiet: a measurement seek (animation map, layer boxes): the state of frame t is computed and laid
  // out and nothing waits for the compositor to paint. GSAP callbacks on the way are suppressed
  // unless `events` (sampling frames must show what a render shows: onUpdate may write the text).
  async function doSeek(nt, mark, quiet, events) {
    // anime.js instances made since the last frame (page load, ES modules, onFrame) were born at the previous time.
    adoptGlobalAnime();
    if (animeLibs.length) sweepAnime();
    t = Math.max(0, Number(nt) || 0);
    if (!seeked) initStream = rngState;
    seeked = true;
    frameCalls = 0;
    patchGsap();
    var errors = [];
    // GSAP: drive the global timeline directly (tweens created at load start at time 0).
    rngState = initStream;
    if (window.gsap) {
      try {
        window.gsap.ticker.lagSmoothing(0);
        window.gsap.globalTimeline.paused(true);
        if (!rootMarked) markRoot(window.gsap.globalTimeline);
        window.gsap.globalTimeline.totalTime(t, !!quiet && !events);
      } catch (e) { errors.push(e); }
    }
    initStream = rngState;
    rngSeed(Math.round(t * 1000));
    // anime.js (when the composition uses it)
    seekAnime(errors);
    // CSS animations, transitions and Web Animations.
    try {
      document.getAnimations().forEach(function (a) {
        try { a.pause(); a.currentTime = t * 1000; } catch (e) { /* ignore */ }
      });
    } catch (e) { /* ignore */ }
    // Lottie
    if (window.lottie && window.lottie.getRegisteredAnimations) {
      try {
        window.lottie.getRegisteredAnimations().forEach(function (a) { a.goToAndStop(t * 1000, false); });
      } catch (e) { errors.push(e); }
    }
    // <video> inside the composition
    var vids = Array.prototype.slice.call(document.querySelectorAll("video"));
    if (vids.length) await Promise.all(vids.map(syncVideo));
    // frame callbacks
    for (var i = 0; i < frameCbs.length; i++) {
      try {
        var r = frameCbs[i](t, g);
        // Only real async work is awaited: GSAP/anime instances are thenables that resolve on completion.
        if (isAsync(r)) await Promise.race([r, new Promise(function (res) { setTimeout(res, 15000); })]);
      } catch (e) { errors.push(e); }
    }
    // one batch of requestAnimationFrame callbacks (render loops re-queue themselves)
    var q = rafQueue;
    rafQueue = [];
    for (var j = 0; j < q.length; j++) {
      try { q[j].cb(t * 1000); } catch (e) { errors.push(e); }
    }
    // not after a seek with callbacks suppressed: a delayed call passed there has not fired yet
    if (!quiet || events) pruneRoot();
    if (errors.length) report(errors[0]);
    if (quiet) {
      if (document.fonts && document.fonts.status === "loading") await Promise.race([document.fonts.ready, new Promise(function (r) { setTimeout(r, 5000); })]);
      return true;
    }
    if (MARKER && mark != null) {
      // Offline renderer: finish everything this frame needs (web fonts, images), then paint the
      // seek number into the marker rows. The renderer takes the first paint that shows it.
      try { document.documentElement.getBoundingClientRect(); } catch (e) { /* ignore */ }
      if (document.fonts && document.fonts.status === "loading") await Promise.race([document.fonts.ready, new Promise(function (r) { setTimeout(r, 5000); })]);
      var imgs = Array.prototype.filter.call(document.images || [], function (im) { return !im.complete && im.decode; });
      if (imgs.length) await Promise.race([Promise.all(imgs.map(function (im) { return im.decode().catch(function () {}); })), new Promise(function (r) { setTimeout(r, 5000); })]);
      paintMarker(mark);
      return true;
    }
    // let the compositor paint this state (and finish any web font that this frame started using)
    await new Promise(function (r) { realRAF(function () { realRAF(r); }); });
    if (document.fonts && document.fonts.status === "loading") {
      await Promise.race([document.fonts.ready, new Promise(function (r) { setTimeout(r, 5000); })]);
      await new Promise(function (r) { realRAF(function () { realRAF(r); }); });
    }
    return true;
  }

  // ---- frame marker (offline renderer only) ----------------------------------------------------
  // Render windows are a few pixel rows taller than the composition; 8 black/white cells there carry
  // the seek number so the renderer never captures a frame that is not drawn yet. Cropped off.
  var MARKER = Number(cfg.marker) || 0;
  var markerEl = null;
  var markerCells = [];
  function paintMarker(n) {
    if (!markerEl) {
      markerEl = document.createElement("div");
      markerEl.setAttribute("aria-hidden", "true");
      markerEl.setAttribute("data-gargona-marker", "");
      markerEl.style.cssText = "all:initial;position:fixed;left:0;top:" + g.height + "px;width:32px;height:" + MARKER + "px;display:flex;z-index:2147483647;pointer-events:none;";
      for (var i = 0; i < 8; i++) {
        var c = document.createElement("div");
        c.style.cssText = "all:initial;display:block;flex:none;width:4px;height:" + MARKER + "px;";
        markerEl.appendChild(c);
        markerCells.push(c);
      }
    }
    if (!markerEl.isConnected) document.documentElement.appendChild(markerEl);
    for (var k = 0; k < 8; k++) markerCells[k].style.background = (n >> k) & 1 ? "#fff" : "#000";
  }

  // One shared wait: every caller (the page's own start, the offline renderer) waits for all of it.
  var readyRun = null;
  function ready() {
    if (!readyRun) {
      readyRun = runReady().then(function (v) { readyRun = null; return v; }, function (e) { readyRun = null; throw e; });
    }
    return readyRun;
  }
  async function runReady() {
    adoptGlobalAnime();
    // Force a layout so the fonts the page uses start loading, then wait for them.
    try { if (document.body) document.body.getBoundingClientRect(); } catch (e) { /* ignore */ }
    await new Promise(function (r) { realRAF(function () { r(); }); });
    try { if (document.fonts && document.fonts.ready) await Promise.race([document.fonts.ready, new Promise(function (r) { setTimeout(r, 8000); })]); } catch (e) { /* ignore */ }
    var imgs = Array.prototype.slice.call(document.images || []);
    await Promise.all(imgs.map(function (im) { return im.decode ? im.decode().catch(function () {}) : null; }));
    var vids = Array.prototype.slice.call(document.querySelectorAll("video"));
    await Promise.all(vids.map(function (v) {
      if (v.readyState >= 2) return null;
      return new Promise(function (r) { v.addEventListener("loadeddata", r, { once: true }); setTimeout(r, 5000); });
    }));
    var start = realDateNow();
    while (pending.length) {
      var p = pending.splice(0);
      // A failed load is reported (Claude sees it) but never blocks rendering.
      var settled = p.map(function (x) { return Promise.resolve(x).catch(function (e) { report(e); }); });
      await Promise.race([Promise.all(settled), new Promise(function (r) { setTimeout(r, 30000); })]);
      if (realDateNow() - start > 30000) break;
    }
    return true;
  }

  var lastError = null;
  function report(e) {
    lastError = String((e && (e.stack || e.message)) || e).slice(0, 2000);
    try { console.error("[gargona motion]", lastError); } catch (x) { /* ignore */ }
  }
  window.addEventListener("error", function (e) {
    var el = e && e.target;
    if (el && el !== window && (el.src || el.href)) report("failed to load " + (el.src || el.href));
    else report(e.error || e.message);
  }, true);
  window.addEventListener("unhandledrejection", function (e) { report(e.reason); });
  // Blocked network requests and local files explain themselves to whoever wrote the composition.
  document.addEventListener("securitypolicyviolation", function (e) {
    report("blocked " + (e.blockedURI || "a request") + " (" + e.effectiveDirective + "): compositions have no network access except web fonts and public CDNs; name project files by gargona://asset/<assetId> (assets_register)");
  });

  // ---- animation map (gargona.anim-map/1) -----------------------------------------------------
  // A neutral description of what moves, read by the craft judge and by the layer editor's own
  // preview engine; neither depends on GSAP. Built on demand only, rendering never pays for it.
  // Values are observed through the engines' public APIs: GSAP timelines are scrubbed with callbacks
  // suppressed and put back, then the composition is seeked back to the time it showed.
  var MAP_SCHEMA = "gargona.anim-map/1";
  var MAP_LIMIT = 5000;
  var EASE_STEPS = 40;
  var GSAP_RESERVED = {};
  ("duration delay ease repeat repeatDelay repeatRefresh yoyo yoyoEase easeReverse stagger overwrite immediateRender lazy " +
    "paused reversed runBackwards startAt parent inherit id data defaults keyframes snap modifiers scrollTrigger autoRound " +
    "force3D svgOrigin smoothOrigin callbackScope stringFilter clearProps roundProps inertia onStart onStartParams onUpdate " +
    "onUpdateParams onComplete onCompleteParams onRepeat onRepeatParams onReverseComplete onReverseCompleteParams onInterrupt " +
    "onInterruptParams").split(" ").forEach(function (k) { GSAP_RESERVED[k] = 1; });
  // GSAP property → [neutral channel, unit, name gsap.getProperty reads]
  var GSAP_CHANNELS = {
    x: ["x", "px", "x"], y: ["y", "px", "y"], z: ["z", "px", "z"], xPercent: ["xPercent", "%", "xPercent"], yPercent: ["yPercent", "%", "yPercent"],
    rotation: ["rotate", "deg", "rotation"], rotate: ["rotate", "deg", "rotation"], rotationZ: ["rotate", "deg", "rotation"], rotateZ: ["rotate", "deg", "rotation"],
    rotationX: ["rotateX", "deg", "rotationX"], rotateX: ["rotateX", "deg", "rotationX"], rotationY: ["rotateY", "deg", "rotationY"], rotateY: ["rotateY", "deg", "rotationY"],
    scale: ["scale", null, "scaleX"], scaleX: ["scaleX", null, "scaleX"], scaleY: ["scaleY", null, "scaleY"], skewX: ["skewX", "deg", "skewX"], skewY: ["skewY", "deg", "skewY"],
    opacity: ["opacity", null, "opacity"], autoAlpha: ["opacity", null, "opacity"], alpha: ["opacity", null, "opacity"],
  };
  // Plugin properties a generic preview engine cannot interpolate (the editor routes them to «Доделай»).
  var GSAP_OPAQUE = { drawSVG: 1, morphSVG: 1, motionPath: 1, physics2D: 1, physicsProps: 1, scrambleText: 1, endArray: 1 };

  function round(v, k) { var p = Math.pow(10, k); return Math.round(v * p) / p; }
  function kebab(s) { return String(s).replace(/[A-Z]/g, function (c) { return "-" + c.toLowerCase(); }); }
  function parseValue(raw) {
    if (raw == null) return null;
    if (typeof raw === "number") return isFinite(raw) ? { v: round(raw, 4), u: null } : null;
    var s = String(raw).trim();
    var mm = s.match(/^(-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)(px|%|deg|rad|turn|em|rem|vw|vh|s|ms)?$/i);
    if (mm) return { v: round(parseFloat(mm[1]), 4), u: mm[2] ? mm[2].toLowerCase() : null };
    return { v: s.length > 300 ? s.slice(0, 300) : s, u: null };
  }
  function isElement(x) { return !!x && x.nodeType === 1 && typeof x.getBoundingClientRect === "function"; }

  // ---- CSS easing → function (for CSS animations and Web Animations) ----
  function cubicBezier(x1, y1, x2, y2) {
    function at(a1, a2, s) { return ((1 - 3 * a2 + 3 * a1) * s + (3 * a2 - 6 * a1)) * s * s + 3 * a1 * s; }
    return function (x) {
      if (x <= 0 || x >= 1) return x <= 0 ? 0 : 1;
      var lo = 0, hi = 1, s = x;
      for (var i = 0; i < 40; i++) { var v = at(x1, x2, s); if (Math.abs(v - x) < 1e-7) break; if (v < x) lo = s; else hi = s; s = (lo + hi) / 2; }
      return at(y1, y2, s);
    };
  }
  var CSS_EASES = { linear: [0, 0, 1, 1], ease: [0.25, 0.1, 0.25, 1], "ease-in": [0.42, 0, 1, 1], "ease-out": [0, 0, 0.58, 1], "ease-in-out": [0.42, 0, 0.58, 1] };
  function cssEase(str) {
    var s = String(str || "linear").trim().toLowerCase();
    if (CSS_EASES[s]) return cubicBezier.apply(null, CSS_EASES[s]);
    var m = s.match(/^cubic-bezier\(([^)]*)\)$/);
    if (m) { var a = m[1].split(",").map(Number); if (a.length === 4 && a.every(isFinite)) return cubicBezier(a[0], a[1], a[2], a[3]); }
    if (s === "step-start") s = "steps(1, jump-start)";
    if (s === "step-end") s = "steps(1, jump-end)";
    m = s.match(/^steps\(\s*(\d+)\s*(?:,\s*([a-z-]+))?\s*\)$/);
    if (m) {
      var n = Math.max(1, +m[1]), pos = m[2] || "jump-end";
      return function (x) {
        var jumps = pos === "jump-both" ? n + 1 : pos === "jump-none" ? n - 1 : n;
        var k = Math.floor(x * n) + (pos === "jump-start" || pos === "start" || pos === "jump-both" ? 1 : 0);
        if (x >= 1) k = pos === "jump-none" ? n - 1 : n;
        return Math.min(1, Math.max(0, k / Math.max(1, jumps)));
      };
    }
    m = s.match(/^linear\((.*)\)$/);
    if (m) {
      var pts = [], items = m[1].split(",");
      items.forEach(function (it, i) {
        var parts = it.trim().split(/\s+/), y = parseFloat(parts[0]);
        var xs = parts.slice(1).map(function (p) { return parseFloat(p) / 100; });
        if (!xs.length) xs = [i === 0 ? 0 : i === items.length - 1 ? 1 : NaN];
        xs.forEach(function (x) { pts.push([x, y]); });
      });
      for (var i = 0; i < pts.length; i++) if (isNaN(pts[i][0])) { var j = i; while (j < pts.length && isNaN(pts[j][0])) j++; var x0 = pts[i - 1][0], x1 = pts[Math.min(j, pts.length - 1)][0]; for (var k = i; k < j; k++) pts[k][0] = x0 + ((x1 - x0) * (k - i + 1)) / (j - i + 1); i = j; }
      return function (x) {
        if (!pts.length) return x;
        if (x <= pts[0][0]) return pts[0][1];
        for (var q = 1; q < pts.length; q++) if (x <= pts[q][0]) { var a0 = pts[q - 1], a1 = pts[q]; return a0[1] + ((a1[1] - a0[1]) * (x - a0[0])) / (a1[0] - a0[0] || 1); }
        return pts[pts.length - 1][1];
      };
    }
    return null;
  }

  // ---- the map under construction ----
  function newMap() {
    return {
      schema: MAP_SCHEMA,
      composition: { width: g.width, height: g.height, fps: g.fps, duration: g.duration },
      time: round(t, 4),
      engines: { gsap: window.gsap && window.gsap.version ? String(window.gsap.version) : null, waapi: typeof document.getAnimations === "function" },
      layers: [], targets: [], timelines: [], groups: [], animations: [], eases: {}, labels: [], events: [],
      warnings: [], truncated: false,
      _layerOf: new Map(), _targetOf: new Map(), _layerEl: new Map(), _ids: {}, _easeKeyOf: new Map(), _customEases: 0,
      _type: new Map(), _typeSig: new Map(),
    };
  }
  function cssPath(el) {
    var parts = [];
    while (el && el.nodeType === 1 && el !== document.body && el !== document.documentElement) {
      if (el.id) {
        var sel = "#" + (window.CSS && CSS.escape ? CSS.escape(el.id) : el.id);
        parts.unshift(sel);
        if (document.querySelectorAll(sel).length === 1) return parts.join(" > ");
      } else {
        var i = 1, s = el;
        while ((s = s.previousElementSibling)) i++;
        parts.unshift(el.tagName.toLowerCase() + ":nth-child(" + i + ")");
      }
      el = el.parentElement;
    }
    if (el === document.body) parts.unshift("body");
    return parts.join(" > ");
  }
  function textOf(el) {
    var s = String(el.textContent || "").replace(/\s+/g, " ").trim();
    return s ? s.slice(0, 120) : null;
  }
  // A SplitText char/word/line or a similar small text fragment belongs to the text block around it.
  function isTextFragment(el) {
    var s = String(el.textContent || "").trim();
    return s.length > 0 && s.length <= 40 && el.getElementsByTagName("*").length <= 3 && !/^(IMG|VIDEO|CANVAS|SVG|svg)$/.test(el.tagName);
  }
  function layerHost(el) {
    var host = el.closest ? el.closest("[data-layer]") : null;
    if (host) return host;
    if (el.id) return el;
    if (isTextFragment(el)) {
      for (var a = el.parentElement, k = 0; a && k < 3 && a !== document.body && a !== document.documentElement; a = a.parentElement, k++) {
        if (a.id) return a;
      }
    }
    return el;
  }
  function uniqueId(m, base) {
    var id = base, n = 2;
    while (m._ids[id]) id = base + "~" + n++;
    m._ids[id] = 1;
    return id;
  }
  function elementKind(el) {
    var tag = el.tagName.toLowerCase();
    if (tag === "canvas") return "canvas";
    if (tag === "video") return "video";
    if (tag === "img" || tag === "picture") return "image";
    if (typeof SVGElement !== "undefined" && el instanceof SVGElement) return (tag === "text" || tag === "tspan" || tag === "textpath") && textOf(el) ? "text" : "svg";
    return textOf(el) ? "text" : "element";
  }
  function fontOf(el) {
    try {
      var cs = getComputedStyle(el);
      return {
        family: String(cs.fontFamily || "").split(",")[0].replace(/["']/g, "").trim() || null,
        weight: Number(cs.fontWeight) || cs.fontWeight || null,
        style: cs.fontStyle || null,
        size: round(parseFloat(cs.fontSize) || 0, 2),
        letterSpacing: cs.letterSpacing === "normal" ? 0 : round(parseFloat(cs.letterSpacing) || 0, 3),
      };
    } catch (e) { return null; }
  }
  function ensureLayer(m, host) {
    if (m._layerOf.has(host)) return m._layerOf.get(host);
    var contract = host.hasAttribute("data-layer");
    var id = uniqueId(m, contract ? String(host.getAttribute("data-layer")) || "layer" : host.id ? "#" + host.id : "el" + m.layers.length);
    var kind = elementKind(host);
    var edit = host.getAttribute("data-edit");
    m.layers.push({
      id: id,
      name: host.getAttribute("data-name") || null,
      contract: contract,
      role: host.getAttribute("data-role") || null,
      edit: edit ? edit.split(/[\s,]+/).filter(Boolean) : null,
      kind: kind,
      selector: cssPath(host),
      tag: host.tagName.toLowerCase(),
      text: kind === "text" ? textOf(host) : null,
      font: kind === "text" ? fontOf(host) : null,
      parent: null,
    });
    m._layerOf.set(host, id);
    m._layerEl.set(id, host);
    return id;
  }
  function targetFor(m, obj) {
    if (m._targetOf.has(obj)) return m._targetOf.get(obj);
    var rec = { id: "t" + m.targets.length, layer: null, kind: "object", selector: null, part: false, keys: null };
    if (isElement(obj)) {
      var host = layerHost(obj);
      rec.layer = ensureLayer(m, host);
      rec.kind = "element";
      rec.selector = cssPath(obj);
      rec.part = host !== obj;
    } else {
      // Plain objects (counters, three.js vectors): a layer of their own, without a box.
      var lid = uniqueId(m, "obj" + m.layers.length);
      var keys = [];
      try { for (var k in obj) { if (keys.length >= 8) break; if (typeof obj[k] === "number") keys.push(k); } } catch (e) { /* ignore */ }
      m.layers.push({ id: lid, name: null, contract: false, role: null, edit: null, kind: "object", selector: null, tag: null, text: null, font: null, parent: null });
      rec.layer = lid;
      rec.keys = keys;
    }
    m.targets.push(rec);
    m._targetOf.set(obj, rec);
    return rec;
  }
  function easeKey(m, name, fn) {
    var key = name;
    if (!key) {
      if (fn && m._easeKeyOf.has(fn)) return m._easeKeyOf.get(fn);
      key = "custom:" + ++m._customEases;
    }
    if (!m.eases[key]) {
      var samples = [], lo = 0, hi = 1;
      for (var i = 0; i <= EASE_STEPS; i++) {
        var y = 0;
        try { y = fn ? Number(fn(i / EASE_STEPS)) : i / EASE_STEPS; } catch (e) { y = i / EASE_STEPS; }
        if (!isFinite(y)) y = i / EASE_STEPS;
        samples.push(round(y, 4));
        lo = Math.min(lo, y);
        hi = Math.max(hi, y);
      }
      var parsed = String(name || "").match(/^([a-z]+?)(\d)?\.(inOut|in|out)\b/i);
      m.eases[key] = {
        family: parsed ? parsed[1].toLowerCase() + (parsed[2] || "") : name && /^(none|linear)$/i.test(name) ? "linear" : null,
        direction: parsed ? parsed[3] : null,
        overshoot: hi > 1.0005 || lo < -0.0005,
        samples: samples,
      };
    }
    if (fn) m._easeKeyOf.set(fn, key);
    return key;
  }

  // ---- GSAP ----
  function rootTime(anim, local, rootAnim) {
    var time = local;
    while (anim && anim !== rootAnim) {
      time = anim.startTime() + time / (Math.abs(anim.timeScale()) || 1);
      anim = anim.parent;
    }
    return time;
  }
  function compTime(root, local) {
    var c = root.clock;
    return c ? (local - c.offset) / c.scale : local;
  }
  function gsapEase(tween) {
    var gs = window.gsap, v = tween.vars || {};
    var fn = typeof tween._ease === "function" ? tween._ease : null;
    var name = typeof v.ease === "string" ? v.ease : null;
    if (!fn) { try { fn = gs.parseEase(name || "power1.out"); } catch (e) { fn = null; } }
    if (!name && typeof v.ease !== "function") {
      var def = gs.defaults && gs.defaults().ease;
      name = typeof def === "string" ? def : !def || def === gs.parseEase("power1.out") ? "power1.out" : null;
    }
    return { name: name, fn: fn };
  }
  // The animated properties of one tween's vars: [{ key, property, unit, read }]
  function gsapProps(vars, startAt) {
    var out = [], seen = {};
    function add(key, property, unit, read, opaque) {
      if (seen[property]) return;
      seen[property] = 1;
      out.push({ key: key, property: property, unit: unit, read: read, opaque: !!opaque });
    }
    function scan(v) {
      for (var k in v) {
        if (!Object.prototype.hasOwnProperty.call(v, k) || GSAP_RESERVED[k] || k.charAt(0) === "_") continue;
        if (k === "css" && v[k] && typeof v[k] === "object") { scan(v[k]); continue; }
        if (k === "attr" && v[k] && typeof v[k] === "object") {
          for (var a in v[k]) if (Object.prototype.hasOwnProperty.call(v[k], a)) add("attr." + a, "attr:" + a, null, { kind: "attr", name: a });
          continue;
        }
        if (GSAP_CHANNELS[k]) { var c = GSAP_CHANNELS[k]; add(k, c[0], c[1], { kind: "channel", name: c[2] }); continue; }
        if (k === "text") { add(k, "text", null, { kind: "text" }); continue; }
        if (GSAP_OPAQUE[k]) { add(k, k, null, null, true); continue; }
        add(k, k, null, { kind: "prop", name: k });
      }
    }
    scan(vars || {});
    if (startAt) scan(startAt);
    return out;
  }
  function readGsapValue(target, read) {
    if (!read) return null;
    try {
      if (read.kind === "channel") return isElement(target) ? parseValue(Number(window.gsap.getProperty(target, read.name))) : parseValue(target[read.name]);
      if (read.kind === "attr") return isElement(target) ? parseValue(target.getAttribute(read.name)) : null;
      if (read.kind === "text") return isElement(target) ? { v: String(target.textContent || "").slice(0, 300), u: null } : null;
      if (isElement(target)) return parseValue(getComputedStyle(target).getPropertyValue(kebab(read.name)) || window.gsap.getProperty(target, read.name));
      var raw = target[read.name];
      return typeof raw === "number" || typeof raw === "string" ? parseValue(raw) : null;
    } catch (e) { return null; }
  }
  function staticDeclared(raw) {
    if (typeof raw === "number") return isFinite(raw) ? raw : null;
    if (typeof raw === "string" && !/[=(]/.test(raw)) { var p = parseValue(raw); return p && typeof p.v === "number" ? p.v : null; }
    return null;
  }

  async function probeClocks(m, roots) {
    // A paused timeline follows whatever the composition does with it, usually tl.totalTime(t) in
    // gargona.onFrame (or progress, or an offset). Measurement seeks across the composition show the
    // mapping composition time → timeline time; samples clamped at its start or end do not count.
    var D = g.duration;
    roots.forEach(function (r) { r.samples = []; });
    async function probe(times) {
      times = times.filter(function (x, i) { return times.indexOf(x) === i; }).sort(function (a, b) { return a - b; });
      for (var i = 0; i < times.length; i++) {
        await doSeek(times[i], null, true);
        roots.forEach(function (r) { r.samples.push([times[i], r.anim.totalTime()]); });
      }
    }
    function inside(r) {
      var total = r.anim.totalDuration();
      return r.samples.filter(function (s) { return s[1] > 1e-6 && s[1] < total - 1e-6; }).sort(function (a, b) { return a[0] - b[0]; });
    }
    await probe([1, 2, 3, 4, 5, 6, 7].map(function (k) { return round((D * k) / 8, 4); }));
    // A short timeline between two probes: probe again inside the bracket it moved in.
    var more = [];
    roots.forEach(function (r) {
      if (inside(r).length >= 2 || !r.anim.totalDuration()) return;
      var lo = 0, hi = D, total = r.anim.totalDuration();
      r.samples.forEach(function (s) {
        if (s[1] <= 1e-6) lo = Math.max(lo, s[0]);
        else if (s[1] >= total - 1e-6) hi = Math.min(hi, s[0]);
      });
      if (hi <= lo) { lo = 0; hi = D; }
      for (var k = 1; k <= 6; k++) more.push(round(lo + ((hi - lo) * k) / 7, 4));
    });
    if (more.length) await probe(more);
    roots.forEach(function (r) {
      var s = inside(r);
      var a = null, b = null;
      if (s.length >= 2) {
        var s0 = s[0], s1 = s[s.length - 1];
        a = (s1[1] - s0[1]) / (s1[0] - s0[0] || 1);
        b = s0[1] - a * s0[0];
      } else if (s.length === 1) {
        a = 1;
        b = s[0][1] - s[0][0];
      }
      var what = "a paused " + (typeof r.anim.getChildren === "function" ? "timeline" : "tween") + (r.anim.vars && r.anim.vars.id ? " (" + r.anim.vars.id + ")" : "");
      if (a === null || !isFinite(a) || Math.abs(a) < 1e-6) {
        m.warnings.push(what + " does not follow composition time; its times are its own");
        r.clock = null;
        return;
      }
      // The line through the first and last probe must hold for every probe in between: a
      // composition that drives the timeline through an ease or a remap has no such clock.
      var tol = Math.max(1e-3, Math.abs(a) / g.fps), worst = 0;
      s.forEach(function (x) { worst = Math.max(worst, Math.abs(x[1] - (a * x[0] + b))); });
      if (worst > tol) {
        m.warnings.push(what + " follows composition time unevenly (off a straight clock by " + round(worst, 3) + " s of its time); its times are its own");
        r.clock = null;
        return;
      }
      if (Math.abs(a - 1) < 1e-4) a = 1;
      if (Math.abs(b) < 1e-4) b = 0;
      r.clock = { scale: round(a, 6), offset: round(b, 6), driver: "composition" };
    });
  }

  // root: { anim, clock, isGlobal }: the animation whose own time is the time base of what is under
  // it (the global timeline, driven by the runtime, or a paused animation the composition drives).
  function visitTimeline(m, root, tla, ctx, leaves) {
    var start = compTime(root, rootTime(tla, 0, root.anim));
    var tl = {
      id: "tl" + m.timelines.length,
      parent: ctx.timeline,
      name: tla.vars && typeof tla.vars.id === "string" ? tla.vars.id : null,
      start: round(start, 4),
      duration: round(compTime(root, rootTime(tla, tla.duration(), root.anim)) - start, 4),
      repeat: tla.repeat(),
      yoyo: !!tla.yoyo(),
      paused: !!tla.paused(),
      clock: tla === root.anim ? root.clock : null,
    };
    m.timelines.push(tl);
    try {
      for (var lbl in tla.labels) m.labels.push({ name: lbl, time: round(compTime(root, rootTime(tla, tla.labels[lbl], root.anim)), 4), timeline: tl.id });
    } catch (e) { /* ignore */ }
    walkChildren(m, root, tla, { timeline: tl.id, group: null, repeated: ctx.repeated || (tla.repeat() !== 0 ? tl.id : null) }, leaves);
  }
  function walkChildren(m, root, anim, ctx, leaves) {
    var kids;
    try { kids = anim.getChildren(false, true, true); } catch (e) { return; }
    for (var i = 0; i < kids.length; i++) {
      var c = kids[i];
      if (root.isGlobal && anim === root.anim && c.paused()) continue; // a root of its own
      if (typeof c.getChildren === "function") visitTimeline(m, root, c, ctx, leaves);
      else visitTween(m, root, c, ctx, leaves);
    }
  }
  function visitTween(m, root, tw, ctx, leaves) {
    var tg = typeof tw.targets === "function" ? tw.targets() : [];
    if (tg.length === 1 && typeof tg[0] === "function") {
      m.events.push({ time: round(compTime(root, rootTime(tw, 0, root.anim)), 4), kind: "call", timeline: ctx.timeline });
      return;
    }
    var group = ctx.group || gsapGroup(m, root, tw, ctx);
    // stagger and keyframes: GSAP builds one nested tween per target or keyframe inside the tween
    if (tw.timeline && typeof tw.timeline.getChildren === "function") {
      walkChildren(m, root, tw.timeline, { timeline: ctx.timeline, group: group, repeated: ctx.repeated || (tw.repeat() !== 0 ? group : null) }, leaves);
      return;
    }
    leaves.push({ tween: tw, root: root, group: group, repeated: ctx.repeated, targets: tg, vars: tw.vars || {} });
  }
  function gsapGroup(m, root, tween, ctx) {
    var v = tween.vars || {};
    var note = gsapCalls && gsapCalls.get(v);
    var e = gsapEase(tween);
    var start = compTime(root, rootTime(tween, 0, root.anim));
    var grp = {
      id: "g" + m.groups.length,
      engine: "gsap",
      method: note ? note.method : v.startAt ? "fromTo" : v.runBackwards ? "from" : tween.duration() ? "to" : "set",
      call: note ? note.seq : null,
      timeline: ctx.timeline,
      start: round(start, 4),
      duration: round(compTime(root, rootTime(tween, tween.duration(), root.anim)) - start, 4),
      repeat: tween.repeat(),
      yoyo: !!tween.yoyo(),
      ease: easeKey(m, e.name, e.fn),
      stagger: !!v.stagger,
      keyframes: !!v.keyframes,
      declared: note ? note.declared : null,
      declaredFrom: note ? note.from : null,
      offClock: !root.clock,
    };
    m.groups.push(grp);
    return grp.id;
  }

  function readGsapValues(roots, items) {
    var saved = rngState;
    rngState = initStream;
    roots.forEach(function (root) {
      var mine = items.filter(function (it) { return it.root === root; });
      if (!mine.length) return;
      var at = {};
      function want(time, fn) { var k = round(time, 7); (at[k] || (at[k] = [])).push(fn); }
      mine.forEach(function (it) {
        if (it.duration > 0) {
          want(it.start, function () { it.fromRaw = readGsapValue(it.target, it.read); });
          it.readAt = it.end - Math.min(0.01, it.duration * 0.05);
          want(it.readAt, function () { it.toRaw = readGsapValue(it.target, it.read); });
        } else {
          if (it.start > 1e-4) want(it.start - 1e-4, function () { it.fromRaw = readGsapValue(it.target, it.read); });
          want(it.start, function () { it.toRaw = readGsapValue(it.target, it.read); });
        }
      });
      var prev = root.anim.totalTime();
      Object.keys(at).map(Number).sort(function (a, b) { return a - b; }).forEach(function (time) {
        try { root.anim.totalTime(Math.max(0, time), true); } catch (e) { /* ignore */ }
        at[String(time)].forEach(function (fn) { fn(); });
      });
      try { root.anim.totalTime(prev, true); } catch (e) { /* ignore */ }
    });
    initStream = rngState;
    rngState = saved;
  }

  async function collectGsap(m) {
    var gs = window.gsap;
    if (!gs || !gs.globalTimeline || typeof gs.globalTimeline.getChildren !== "function") return;
    var roots = [{ anim: gs.globalTimeline, isGlobal: true, clock: { scale: 1, offset: 0, driver: "runtime" } }];
    gs.globalTimeline.getChildren(false, true, true).forEach(function (c) { if (c.paused()) roots.push({ anim: c, isGlobal: false, clock: null }); });
    if (roots.length > 1) await probeClocks(m, roots.slice(1));
    var leaves = [], top = { timeline: null, group: null, repeated: null };
    roots.forEach(function (r) {
      if (r.isGlobal) walkChildren(m, r, r.anim, top, leaves);
      else if (typeof r.anim.getChildren === "function") visitTimeline(m, r, r.anim, top, leaves);
      else visitTween(m, r, r.anim, top, leaves);
    });
    var items = [];
    for (var i = 0; i < leaves.length && items.length < MAP_LIMIT; i++) {
      var L = leaves[i], tw = L.tween, root = L.root;
      var S = rootTime(tw, 0, root.anim), E = rootTime(tw, tw.duration(), root.anim);
      var e = gsapEase(tw);
      var props = gsapProps(L.vars, L.vars.startAt);
      for (var j = 0; j < L.targets.length; j++) {
        var tgt = targetFor(m, L.targets[j]);
        for (var k = 0; k < props.length; k++) {
          var p = props[k];
          if (tgt.kind === "object" && p.read && p.read.kind !== "prop" && p.read.kind !== "channel") continue;
          items.push({
            root: root, target: L.targets[j], read: p.read, start: S, end: E, duration: E - S, easeFn: e.fn,
            rec: {
              id: "a" + items.length,
              key: null,
              group: L.group,
              layer: tgt.layer,
              target: tgt.id,
              property: tgt.kind === "object" && p.read && p.read.kind === "channel" ? p.key : p.property,
              unit: p.unit,
              start: round(compTime(root, S), 4),
              duration: round(compTime(root, E) - compTime(root, S), 4),
              end: tw.repeat() < 0 ? null : round(compTime(root, rootTime(tw, tw.totalDuration(), root.anim)), 4),
              ease: easeKey(m, e.name, e.fn),
              from: null,
              to: null,
              repeat: tw.repeat(),
              yoyo: !!tw.yoyo(),
              repeatDelay: round(tw.repeatDelay(), 4),
              engine: "gsap",
              opaque: p.opaque,
              declared: plainValue(p.key.indexOf("attr.") === 0 ? (L.vars.attr || {})[p.key.slice(5)] : L.vars.css && p.key in L.vars.css ? L.vars.css[p.key] : L.vars[p.key], 1),
              approx: false,
              overlap: false,
              offClock: !root.clock,
              repeatedBy: L.repeated || null,
            },
          });
          if (items.length >= MAP_LIMIT) { m.truncated = true; break; }
        }
      }
    }
    readGsapValues(roots, items);
    // Values: observed at the start and just before the end of the first iteration, the end solved
    // through the tween's own ease (another tween starting on the same property exactly at the end
    // would otherwise be read instead).
    items.forEach(function (it) {
      var r = it.rec, from = it.fromRaw, to = it.toRaw;
      r.from = from ? from.v : null;
      r.to = to ? to.v : null;
      if (!r.unit) r.unit = (to && to.u) || (from && from.u) || null;
      if (it.duration > 0 && typeof r.from === "number" && typeof r.to === "number" && it.easeFn) {
        var p = (it.readAt - it.start) / it.duration, ev = Number(it.easeFn(p));
        if (isFinite(ev) && Math.abs(ev) > 0.2) r.to = round(r.from + (r.to - r.from) / ev, 4);
        else r.approx = true;
      }
    });
    // Overlaps: a later tween on the same property starting before this one ends wins the render,
    // so this one's end value was not observable; the value written in the code stands in for it.
    var byProp = {};
    items.forEach(function (it) { var k = it.rec.target + "|" + it.rec.property; (byProp[k] || (byProp[k] = [])).push(it.rec); });
    Object.keys(byProp).forEach(function (k) {
      var list = byProp[k].sort(function (a, b) { return a.start - b.start; });
      for (var i2 = 0; i2 < list.length - 1; i2++) {
        var a = list[i2];
        for (var j2 = i2 + 1; j2 < list.length; j2++) {
          var b = list[j2];
          if (b.start >= a.start + a.duration - 1e-6) break;
          if (b.start > a.start + 1e-6 || b.group !== a.group) {
            a.overlap = true;
            a.approx = true;
            var d = staticDeclared(a.declared);
            var grp = m.groups[Number(String(a.group).slice(1))];
            if (d != null && grp && grp.method === "to") a.to = d;
            break;
          }
        }
      }
    });
    items.forEach(function (it) { m.animations.push(it.rec); });
  }

  // ---- CSS animations and Web Animations ----
  // One entry per property and keyframe interval (CSS applies the timing function per interval).
  // Transitions are reactions to style changes, not authored motion, and are left out.
  function collectWaapi(m) {
    if (typeof document.getAnimations !== "function") return;
    var list = [], skipped = 0;
    try { list = document.getAnimations(); } catch (e) { return; }
    list.forEach(function (a) {
      var kind = a.constructor && a.constructor.name;
      if (kind === "CSSTransition") { skipped++; return; }
      var eff = a.effect;
      if (!eff || typeof eff.getKeyframes !== "function" || !isElement(eff.target) || m.animations.length >= MAP_LIMIT) return;
      var timing = eff.getComputedTiming ? eff.getComputedTiming() : eff.getTiming();
      var dur = Number(timing.duration) / 1000;
      if (!isFinite(dur) || dur <= 0) return;
      var delay = (Number(timing.delay) || 0) / 1000;
      var iters = timing.iterations === Infinity ? -1 : Math.max(0, (Number(timing.iterations) || 1) - 1);
      var yoyo = /alternate/.test(String(timing.direction || ""));
      var wholeEase = String(timing.easing || "linear");
      var tgt = targetFor(m, eff.target);
      var grp = {
        id: "g" + m.groups.length,
        engine: kind === "CSSAnimation" ? "css" : "waapi",
        method: kind === "CSSAnimation" ? "css-animation" : "animate",
        call: null,
        timeline: null,
        name: a.animationName || a.id || null,
        start: round(delay, 4),
        duration: round(dur, 4),
        repeat: iters,
        yoyo: yoyo,
        ease: easeKey(m, wholeEase, cssEase(wholeEase)),
        stagger: false,
        keyframes: true,
        declared: null,
        declaredFrom: null,
        offClock: false,
      };
      m.groups.push(grp);
      var kfs = [];
      try { kfs = eff.getKeyframes(); } catch (e) { return; }
      var props = {};
      kfs.forEach(function (kf, i) {
        var off = kf.computedOffset != null ? kf.computedOffset : kf.offset != null ? kf.offset : kfs.length > 1 ? i / (kfs.length - 1) : 0;
        for (var p in kf) {
          if (p === "offset" || p === "computedOffset" || p === "easing" || p === "composite") continue;
          (props[p] || (props[p] = [])).push({ off: off, value: kf[p], easing: kf.easing || "linear" });
        }
      });
      Object.keys(props).forEach(function (p) {
        var frames = props[p];
        for (var i = 0; i < frames.length - 1; i++) {
          var f0 = frames[i], f1 = frames[i + 1];
          if (f1.off <= f0.off) continue;
          var v0 = parseValue(f0.value), v1 = parseValue(f1.value);
          m.animations.push({
            id: "a" + m.animations.length,
            key: null,
            group: grp.id,
            layer: tgt.layer,
            target: tgt.id,
            property: p === "cssFloat" ? "float" : kebab(p),
            unit: (v1 && v1.u) || (v0 && v0.u) || null,
            start: round(delay + f0.off * dur, 4),
            duration: round((f1.off - f0.off) * dur, 4),
            end: iters < 0 ? null : round(delay + dur * (iters + 1), 4),
            ease: easeKey(m, f0.easing, cssEase(f0.easing)),
            from: v0 ? v0.v : null,
            to: v1 ? v1.v : null,
            repeat: iters,
            yoyo: yoyo,
            repeatDelay: 0,
            engine: grp.engine,
            opaque: false,
            declared: null,
            approx: wholeEase !== "linear" || !cssEase(f0.easing),
            overlap: false,
            offClock: false,
            repeatedBy: null,
          });
        }
      });
    });
    if (skipped) m.warnings.push(skipped + " CSS transition(s) left out");
  }

  // Overrides of the layer editor address a tween on a layer: "anim:<layer>:<k>", k counting that
  // layer's tweens (groups) in time order.
  function assignKeys(m) {
    var perLayer = {};
    m.animations.forEach(function (a) { (perLayer[a.layer] || (perLayer[a.layer] = [])).push(a); });
    Object.keys(perLayer).forEach(function (layer) {
      var order = [], seen = {};
      perLayer[layer].slice().sort(function (a, b) { return a.start - b.start || (a.group > b.group ? 1 : -1); }).forEach(function (a) {
        if (!seen[a.group]) { seen[a.group] = 1; order.push(a.group); }
      });
      perLayer[layer].forEach(function (a) { a.key = "anim:" + layer + ":" + order.indexOf(a.group); });
    });
    m.animations.sort(function (a, b) { return a.start - b.start || (a.layer < b.layer ? -1 : a.layer > b.layer ? 1 : 0); });
    m.animations.forEach(function (a, i) { a.id = "a" + i; });
  }

  // ---- layer boxes ----
  function effectiveOpacity(el) {
    var o = 1;
    try {
      if (getComputedStyle(el).visibility === "hidden") return 0;
      for (var e = el; e && e.nodeType === 1; e = e.parentElement) {
        o *= Number(getComputedStyle(e).opacity);
        if (!o) return 0;
      }
    } catch (x) { /* ignore */ }
    return round(o, 3);
  }
  function boxOf(el) {
    if (!el || !el.isConnected) return null;
    var r = el.getBoundingClientRect();
    if (!r.width && !r.height) return null;
    return [round(r.left, 1), round(r.top, 1), round(r.width, 1), round(r.height, 1), effectiveOpacity(el)];
  }
  function glyphsOf(el, limit) {
    var chars = "", rects = [];
    try {
      var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), range = document.createRange(), node;
      while ((node = walker.nextNode()) && rects.length < limit * 4) {
        var s = node.nodeValue || "";
        for (var i = 0; i < s.length && rects.length < limit * 4; i++) {
          var c = s.charCodeAt(i), len = c >= 0xd800 && c <= 0xdbff && i + 1 < s.length ? 2 : 1;
          if (/\s/.test(s.charAt(i))) continue;
          range.setStart(node, i);
          range.setEnd(node, i + len);
          var r = range.getBoundingClientRect();
          chars += s.substr(i, len);
          rects.push(round(r.left, 1), round(r.top, 1), round(r.width, 1), round(r.height, 1));
          i += len - 1;
        }
      }
    } catch (e) { /* ignore */ }
    return { chars: chars, rects: rects };
  }
  // Text the composition shows without the layer contract and without an engine moving it (a static
  // title, captions an onFrame writes) is a layer too: the text checks need its boxes and glyphs.
  // Its host is the block around the text (inline elements and SplitText fragments belong to it; a
  // short pure-text block with an id a little higher wins, like layerHost does for fragments).
  var TEXT_SKIP = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEMPLATE: 1, TITLE: 1, HEAD: 1, TEXTAREA: 1, OPTION: 1 };
  function isPureText(el) {
    var s = String(el.textContent || "").trim();
    return s.length > 0 && s.length <= 160 && !el.querySelector("img,video,canvas,svg,iframe,picture,object");
  }
  function textHost(el) {
    var host = el.closest ? el.closest("[data-layer]") : null;
    if (host) return host;
    if (typeof SVGElement !== "undefined" && el instanceof SVGElement) return (el.closest && el.closest("text")) || el;
    var b = el;
    try {
      while (b.parentElement && b.parentElement !== document.body && b.parentElement !== document.documentElement && /^inline/.test(getComputedStyle(b).display)) b = b.parentElement;
    } catch (e) { /* ignore */ }
    if (b.id || !isTextFragment(b)) return b;
    for (var a = b.parentElement, k = 0; a && k < 3 && a !== document.body && a !== document.documentElement; a = a.parentElement, k++) {
      if (a.id) return isPureText(a) ? a : b;
    }
    return b;
  }
  // ---- look: style tells of the cliché motion look (17 §5.5 М4) and the blur that hides strobing (М11).
  // Read-only computed styles, merged (largest value) over a few sampled times.
  function px(s) { var v = parseFloat(s); return isFinite(v) ? v : 0; }
  function blurOf(filter) {
    var m = String(filter || "").match(/blur\(\s*([\d.]+)px\s*\)/);
    return m ? Number(m[1]) : 0;
  }
  function rgba(s) {
    var m = String(s || "").match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+%?))?\s*\)/);
    if (!m) return null;
    var a = m[4] == null ? 1 : /%$/.test(m[4]) ? parseFloat(m[4]) / 100 : Number(m[4]);
    return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: a };
  }
  function luminance(c) {
    function ch(v) { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
    return 0.2126 * ch(c.r) + 0.7152 * ch(c.g) + 0.0722 * ch(c.b);
  }
  // A glow is a shadow with a wide blur in a colour that is not a dark drop shadow (light or saturated).
  function glowOf(shadows) {
    var best = 0, s = String(shadows || "");
    if (!s || s === "none") return 0;
    var parts = s.split(/,(?![^(]*\))/);
    for (var i = 0; i < parts.length; i++) {
      var c = rgba(parts[i]);
      var nums = parts[i].replace(/rgba?\([^)]*\)/, "").match(/-?[\d.]+px/g) || [];
      var blur = nums.length >= 3 ? px(nums[2]) : 0;
      if (!c || c.a < 0.15 || blur < 4) continue;
      var max = Math.max(c.r, c.g, c.b), min = Math.min(c.r, c.g, c.b);
      if (luminance(c) >= 0.25 || max - min >= 80) best = Math.max(best, blur);
    }
    return best;
  }
  function dropGlowOf(filter) {
    var best = 0, re = /drop-shadow\(([^()]*(?:\([^)]*\))?[^()]*)\)/g, m;
    while ((m = re.exec(String(filter || "")))) best = Math.max(best, glowOf(m[1]));
    return best;
  }
  function lookOf(el) {
    try {
      var cs = getComputedStyle(el);
      var bg = rgba(cs.backgroundColor);
      var r = el.getBoundingClientRect();
      var radius = px(cs.borderTopLeftRadius);
      return {
        blur: round(blurOf(cs.filter), 1),
        backdrop: round(blurOf(cs.backdropFilter || cs.webkitBackdropFilter), 1),
        glow: round(Math.max(glowOf(cs.boxShadow), glowOf(cs.textShadow), dropGlowOf(cs.filter)), 1),
        radial: (String(cs.backgroundImage || "").match(/radial-gradient/g) || []).length,
        round: r.width > 0 && r.height > 0 && (radius >= 0.5 * Math.min(r.width, r.height) || /%/.test(cs.borderTopLeftRadius) && px(cs.borderTopLeftRadius) >= 50),
        translucent: !!bg && bg.a > 0.02 && bg.a < 0.9,
      };
    } catch (e) { return null; }
  }
  function mergeLook(a, b) {
    if (!a) return b;
    if (!b) return a;
    return { blur: Math.max(a.blur, b.blur), backdrop: Math.max(a.backdrop, b.backdrop), glow: Math.max(a.glow, b.glow), radial: Math.max(a.radial, b.radial), round: a.round || b.round, translucent: a.translucent || b.translucent };
  }
  // The ground under the composition: the last opaque background among html, body and the elements that
  // cover the frame (in document order). Null for a transparent overlay (the picture under it is unknown).
  function groundOf() {
    var found = null, radial = 0;
    var els = [document.documentElement, document.body];
    try {
      Array.prototype.forEach.call(document.body ? document.body.querySelectorAll("*") : [], function (el) {
        if (els.length > 400) return;
        var r = el.getBoundingClientRect();
        if (r.width * r.height >= 0.9 * g.width * g.height) els.push(el);
      });
    } catch (e) { /* ignore */ }
    els.forEach(function (el) {
      if (!el) return;
      try {
        var cs = getComputedStyle(el), c = rgba(cs.backgroundColor);
        radial += (String(cs.backgroundImage || "").match(/radial-gradient/g) || []).length;
        if (c && c.a >= 0.9) found = c;
      } catch (e) { /* ignore */ }
    });
    if (!found) return { color: null, luminance: null, radial: radial };
    function hex(v) { return ("0" + Math.round(v).toString(16)).slice(-2); }
    return { color: "#" + hex(found.r) + hex(found.g) + hex(found.b), luminance: round(luminance(found), 4), radial: radial };
  }
  function sampleLook(m) {
    m.layers.forEach(function (l) {
      var el = m._layerEl.get(l.id);
      if (el) l.look = mergeLook(l.look || null, lookOf(el));
    });
    // decoration that is not a layer (a blurred blob, a glow behind the title): elements with a tell
    var decor = (m.look && m.look.decor) || [];
    try {
      var all = document.body ? document.body.querySelectorAll("*") : [];
      for (var i = 0; i < all.length && i < 2000; i++) {
        var el = all[i];
        if (m._layerOf.has(el) || TEXT_SKIP[el.tagName]) continue;
        var k = lookOf(el);
        if (!k || !(k.glow >= 4 || k.backdrop >= 4 || k.radial || (k.round && k.blur >= 8))) continue;
        var sel = cssPath(el), box = boxOf(el), hit = null;
        for (var d = 0; d < decor.length; d++) if (decor[d].selector === sel) hit = decor[d];
        if (hit) { hit.look = mergeLook(hit.look, k); if (!hit.box && box) hit.box = box; }
        else if (decor.length < 40) decor.push({ selector: sel, look: k, box: box });
      }
    } catch (e) { /* ignore */ }
    var gr = groundOf();
    var prev = m.look && m.look.ground;
    // the darkest opaque ground seen (a scene that starts light and turns dark is a dark scene too)
    var pick = !prev || (gr.luminance != null && (prev.luminance == null || gr.luminance < prev.luminance)) ? gr : prev;
    m.look = {
      ground: { color: pick.color, luminance: pick.luminance, radial: Math.max(gr.radial, prev ? prev.radial : 0) },
      decor: decor,
      times: ((m.look && m.look.times) || []).concat([round(t, 4)]),
    };
  }
  function inLayer(m, el) {
    for (var e = el; e && e.nodeType === 1; e = e.parentElement) if (m._layerOf.has(e)) return true;
    return false;
  }
  function discoverText(m) {
    var root = document.body;
    if (!root) return;
    try {
      var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), node, n = 0;
      while ((node = walker.nextNode()) && n++ < 5000) {
        if (!/\S/.test(node.nodeValue || "")) continue;
        var el = node.parentElement;
        if (!el || TEXT_SKIP[el.tagName] || (el.closest && el.closest("[data-gargona-marker],script,style,template,noscript"))) continue;
        if (inLayer(m, el) || !el.getClientRects().length) continue;
        var host = textHost(el);
        if (!m._layerOf.has(host) && !inLayer(m, host)) ensureLayer(m, host);
      }
    } catch (e) { /* ignore */ }
  }
  // Layers are the contract's [data-layer] elements, every element an engine animates, and text.
  function discoverLayers(m) {
    Array.prototype.forEach.call(document.querySelectorAll("[data-layer]"), function (el) { ensureLayer(m, el); });
    var gs = window.gsap;
    if (gs && gs.globalTimeline && typeof gs.globalTimeline.getChildren === "function") {
      try {
        gs.globalTimeline.getChildren(true, true, false).forEach(function (tw) {
          var tg = typeof tw.targets === "function" ? tw.targets() : [];
          tg.forEach(function (x) { if (isElement(x)) targetFor(m, x); });
        });
      } catch (e) { /* ignore */ }
    }
    try {
      document.getAnimations().forEach(function (a) { if (a.effect && isElement(a.effect.target) && a.constructor.name !== "CSSTransition") targetFor(m, a.effect.target); });
    } catch (e) { /* ignore */ }
    discoverText(m);
  }
  // ---- typography (17 §5.9 Н6, Н8, Н9; plan 18 E18.2) -------------------------------------------
  // Per text layer and text it shows: the characters a font of the layer lacks (Н8), and once the text
  // stands still, its rendered lines (Н9) and its letter pairs against the font's own spacing (Н6).
  // Facts only: src/craft/core/typography.ts decides. Coverage by canvas metrics: a character the
  // first family lacks is drawn exactly like the generic family behind it, and that for two generics
  // that draw it differently; when every generic draws it alike, only a web font is called lacking.
  var TYPE_GENERIC = /^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-serif|ui-sans-serif|ui-monospace|ui-rounded|emoji|math|fangsong|-apple-system|blinkmacsystemfont|inherit|initial)$/i;
  // Letters, digits, punctuation and currency only: emoji and pictographic symbols are meant to come
  // from another font (an emoji font), marks ride on their base letter.
  var TYPE_CHECK = /^[\p{L}\p{N}\p{P}\p{Sc}]$/u;
  var TYPE_LIMIT = 300, TYPE_PAIRS = 160;
  var typeCtx = null, typeCover = new Map(), typeWeb = null;
  function typeMetrics(font, s) {
    if (!typeCtx) { var c = document.createElement("canvas"); c.width = c.height = 4; typeCtx = c.getContext("2d"); }
    typeCtx.font = font;
    try { typeCtx.fontKerning = "normal"; } catch (e) { /* older engines */ }
    var mt = typeCtx.measureText(s);
    return [mt.width, mt.actualBoundingBoxLeft || 0, mt.actualBoundingBoxRight || 0, mt.actualBoundingBoxAscent || 0, mt.actualBoundingBoxDescent || 0];
  }
  function typeSame(a, b) { for (var i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 0.02) return false; return true; }
  function typeQuote(f) { return '"' + String(f).replace(/["\\]/g, "") + '"'; }
  function typeFont(el) {
    try {
      var cs = getComputedStyle(el);
      var list = String(cs.fontFamily || "");
      var primary = (list.split(",")[0] || "").trim().replace(/^["']|["']$/g, "") || null;
      var w = Number(cs.fontWeight) || 400;
      var italic = /italic|oblique/.test(cs.fontStyle);
      var base = (italic ? "italic" : "normal") + " " + w + " ";
      // what canvas cannot draw the same way: small caps, variation axes, a stretch (pairs are not measured then)
      var odd = (cs.fontVariantCaps && cs.fontVariantCaps !== "normal") || (cs.fontVariationSettings && cs.fontVariationSettings !== "normal") || (cs.fontStretch && cs.fontStretch !== "100%" && cs.fontStretch !== "normal");
      // may the browser fake a bold or an italic the family lacks (font-synthesis: weight, style)
      var fs = String(cs.fontSynthesis || "");
      var synthBold = cs.fontSynthesisWeight ? cs.fontSynthesisWeight !== "none" : !fs || /weight/.test(fs);
      var synthItalic = cs.fontSynthesisStyle ? cs.fontSynthesisStyle !== "none" : !fs || /style/.test(fs);
      return { primary: primary, generic: !primary || TYPE_GENERIC.test(primary), base: base, weight: w, italic: italic, synthBold: synthBold, synthItalic: synthItalic, list: list || "sans-serif", size: parseFloat(cs.fontSize) || 0, ls: cs.letterSpacing === "normal" ? 0 : parseFloat(cs.letterSpacing) || 0, tt: cs.textTransform || "none", odd: !!odd, key: base + (primary || "") };
    } catch (e) { return null; }
  }
  function typeIsWeb(family) {
    if (!typeWeb) {
      typeWeb = {};
      try { document.fonts.forEach(function (f) { typeWeb[String(f.family).replace(/^["']|["']$/g, "").toLowerCase()] = 1; }); } catch (e) { /* ignore */ }
    }
    return !!typeWeb[String(family).toLowerCase()];
  }
  // Н7: the faces a web font family declares ({ min, max, slanted }), by its @font-face rules or FontFace
  // objects. A system font's faces cannot be listed: it is not judged.
  var typeFaceCache = {};
  function typeFaces(family) {
    var k = String(family).toLowerCase();
    if (typeFaceCache[k]) return typeFaceCache[k];
    var out = [];
    try {
      document.fonts.forEach(function (ff) {
        if (String(ff.family).replace(/^["']|["']$/g, "").toLowerCase() !== k) return;
        var ws = String(ff.weight || "normal").trim().split(/\s+/).map(function (x) { return x === "bold" ? 700 : x === "normal" ? 400 : Number(x); }).filter(function (x) { return isFinite(x); });
        if (!ws.length) ws = [400];
        out.push({ min: Math.min.apply(null, ws), max: Math.max.apply(null, ws), slanted: /italic|oblique/.test(String(ff.style || "")) });
      });
    } catch (e) { /* ignore */ }
    typeFaceCache[k] = out;
    return out;
  }
  // The bold or italic the browser draws itself (CSS font matching: style first, then weight; Chromium
  // emboldens when the matched faces stop under 600 and a weight of 600 or more is asked, and slants when
  // no italic or oblique face is there). Facts for src/craft/core/typography.ts (syntheticStyles).
  function typeSynthetic(f) {
    if (!f || f.generic || !f.primary || !typeIsWeb(f.primary)) return null;
    var faces = typeFaces(f.primary);
    if (!faces.length) return null;
    var slanted = faces.filter(function (x) { return x.slanted; });
    var upright = faces.filter(function (x) { return !x.slanted; });
    var pool = f.italic ? (slanted.length ? slanted : upright) : (upright.length ? upright : slanted);
    var max = Math.max.apply(null, pool.map(function (x) { return x.max; }));
    var bold = f.synthBold && f.weight >= 600 && max < 600;
    var slant = f.synthItalic && f.italic && !slanted.length;
    if (!bold && !slant) return null;
    var seen = {}, list = [];
    faces.forEach(function (x) { var s = (x.min === x.max ? String(x.min) : x.min + "–" + x.max) + (x.slanted ? " italic" : ""); if (!seen[s]) { seen[s] = 1; list.push(s); } });
    return { family: f.primary, weight: f.weight, italic: f.italic, bold: !!bold, slant: !!slant, faces: list.join(", ") };
  }
  function typeHas(f, c) {
    var k = f.key + "\u0000" + c;
    if (typeCover.has(k)) return typeCover.get(k);
    var b = f.base + "100px ", p = typeQuote(f.primary) + ", ", gens = ["monospace", "serif", "cursive", "fantasy"];
    var g0 = typeMetrics(b + gens[0], c), has = null;
    // the family draws it differently from the generic behind it: it has it
    if (!typeSame(typeMetrics(b + p + gens[0], c), g0)) has = true;
    for (var i = 1; i < gens.length && has === null; i++) {
      var gi = typeMetrics(b + gens[i], c);
      if (!typeSame(gi, g0)) has = !typeSame(typeMetrics(b + p + gens[i], c), gi);
    }
    if (has === null) has = !typeIsWeb(f.primary);
    typeCover.set(k, has);
    return has;
  }
  // innerText keeps a <br> and block boundaries as breaks (textContent would glue the words around them)
  function typeCase(s, tt) {
    if (tt === "uppercase") return s.toUpperCase();
    if (tt === "lowercase") return s.toLowerCase();
    if (tt === "capitalize") return s.replace(/(^|[\s\-])(\p{L})/gu, function (m, a, b) { return a + b.toUpperCase(); });
    return s;
  }
  function typeText(el) { return String((typeof el.innerText === "string" ? el.innerText : el.textContent) || "").replace(/\s+/g, " ").trim(); }
  async function typeCoverage(el, rec) {
    var byFont = new Map(), walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), node;
    while ((node = walker.nextNode())) {
      var f = typeFont(node.parentElement || el);
      if (!f || f.generic) continue;
      var e = byFont.get(f.key) || { f: f, text: "" };
      e.text += typeCase(node.nodeValue || "", f.tt) + " ";
      byFont.set(f.key, e);
    }
    var list = Array.from(byFont.values());
    for (var i = 0; i < list.length; i++) {
      var x = list[i], seen = {}, lacking = "", total = 0;
      var synth = typeSynthetic(x.f);
      if (synth) (rec.synthetic || (rec.synthetic = [])).push(synth);
      // the faces this text needs (unicode-range subsets included) are loaded before measuring
      try { await Promise.race([document.fonts.load(x.f.base + "100px " + typeQuote(x.f.primary), x.text + "Ha0Ж"), new Promise(function (r) { setTimeout(r, 3000); })]); } catch (err) { /* ignore */ }
      for (var ch of x.text) {
        if (seen[ch] || !TYPE_CHECK.test(ch)) continue;
        seen[ch] = 1;
        total++;
        if (!typeHas(x.f, ch)) lacking += ch;
      }
      // the family itself is missing when it draws none of its text and no Latin letter, digit or Cyrillic letter
      if (lacking) rec.missing.push({ family: x.f.primary, chars: lacking, all: [...lacking].length === total && ["H", "a", "0", "Ж"].every(function (c) { return !typeHas(x.f, c); }) });
    }
  }
  // The characters of a layer in reading order with their rects and fonts; null is a word break
  // (whitespace, or a boundary between text nodes other than the letters of one split word).
  function typeChars(el) {
    var seq = [], walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), range = document.createRange(), node, prev = null;
    var single = function (n) { return [...String(n.nodeValue || "").trim()].length === 1; };
    var gp = function (n) { return n.parentElement && n.parentElement.parentElement; };
    while ((node = walker.nextNode()) && seq.length < 400) {
      var s = node.nodeValue || "";
      if (!s.trim()) { if (seq.length && seq[seq.length - 1]) seq.push(null); continue; }
      if (prev && seq.length && seq[seq.length - 1] && !(single(prev) && single(node) && gp(prev) === gp(node))) seq.push(null);
      var f = typeFont(node.parentElement || el);
      for (var i = 0; i < s.length && seq.length < 400; i++) {
        var cc = s.charCodeAt(i), len = cc >= 0xd800 && cc <= 0xdbff && i + 1 < s.length ? 2 : 1, ch = s.substr(i, len);
        if (/\s/.test(ch)) { if (seq.length && seq[seq.length - 1]) seq.push(null); continue; }
        range.setStart(node, i);
        range.setEnd(node, i + len);
        var r = range.getBoundingClientRect();
        // the letter as shown: text-transform applies (canvas measures the shown letter)
        var shown = f && (f.tt === "uppercase" || (f.tt === "capitalize" && !(seq.length && seq[seq.length - 1]))) ? ch.toUpperCase() : f && f.tt === "lowercase" ? ch.toLowerCase() : ch;
        seq.push(r.width > 0 && r.height > 0 && f ? { c: shown, x: r.left, y: r.top, w: r.width, h: r.height, f: f } : null);
        i += len - 1;
      }
      prev = node;
    }
    return seq;
  }
  function typeRest(el, time) {
    var seq = typeChars(el), lines = [], line = null, word = "", lineY = null, lineH = 0;
    var endWord = function () { if (word) { line.push(word); word = ""; } };
    for (var i = 0; i < seq.length; i++) {
      var a = seq[i];
      if (!a) { if (line) endWord(); continue; }
      if (line === null || Math.abs(a.y - lineY) > 0.5 * Math.max(lineH, a.h)) {
        if (line) { endWord(); lines.push(line.join(" ")); }
        line = [];
        lineY = a.y;
        lineH = a.h;
      }
      word += a.c;
    }
    if (line) { endWord(); if (line.length) lines.push(line.join(" ")); }
    // The layer's scale on screen: a letter's rect height (the font's ascent + descent) over the font's
    // own, median over the letters. Not by widths: kerned letters are narrower, and a short kerned word
    // would read as a smaller scale.
    var host = typeFont(el), ratios = [], adv = {}, lineOf = {};
    var advOf = function (f, c) { var k = f.base + f.list + "\u0000" + c; if (!adv[k]) adv[k] = typeMetrics(f.base + "100px " + f.list, c); return adv[k]; };
    var lineH = function (f) {
      var k = f.base + f.list;
      if (lineOf[k] == null) {
        typeMetrics(f.base + "100px " + f.list, "M");
        var mt = typeCtx.measureText("M");
        lineOf[k] = (mt.fontBoundingBoxAscent || 0) + (mt.fontBoundingBoxDescent || 0);
      }
      return lineOf[k];
    };
    for (var j = 0; j < seq.length; j++) {
      var g = seq[j];
      if (!g || !(g.f.size > 0)) continue;
      var lh = lineH(g.f) * g.f.size / 100;
      if (lh > 0.5) ratios.push(g.h / lh);
      else { var w = advOf(g.f, g.c)[0] * g.f.size / 100 + g.f.ls; if (w > 0.5) ratios.push(g.w / w); }
    }
    ratios.sort(function (p, q) { return p - q; });
    var s = ratios.length ? ratios[Math.floor(ratios.length / 2)] : 1;
    var pairs = [];
    if (s > 0.05 && isFinite(s)) {
      for (var k = 0; k + 1 < seq.length && pairs.length < TYPE_PAIRS; k++) {
        var p = seq[k], q = seq[k + 1];
        if (!p || !q || p.f.key !== q.f.key || p.f.list !== q.f.list || p.f.odd || q.f.odd || p.c.length !== q.c.length || Math.abs(q.y - p.y) > 0.3 * Math.max(p.h, q.h)) continue;
        if (!p.f.generic && (!typeHas(p.f, p.c) || !typeHas(q.f, q.c))) continue;
        var size = p.f.size, em = size * s, d = q.x - p.x;
        if (!(em > 0) || d <= 0) continue;
        var ap = advOf(p.f, p.c)[0], aq = advOf(p.f, q.c)[0], apq = typeMetrics(p.f.base + "100px " + p.f.list, p.c + q.c)[0];
        var kern = ((apq - ap - aq) / 100) * size;
        var kerned = (ap / 100 * size + p.f.ls + kern) * s;
        pairs.push([p.c + q.c, round(kern / size, 3), round((d - kerned) / em, 3)]);
      }
    }
    return { at: round(time, 4), size: round((host ? host.size : 0) * s, 1), lines: lines.slice(0, 12), pairs: pairs };
  }
  // One frame (or the map time without frames): new texts get their coverage; a text whose glyph rects
  // did not move since the last frame gets its layout measured once.
  async function typeFrame(m, now, time, step) {
    if (!m.typography) m.typography = { samples: [] };
    var texts = m.layers.filter(function (l) { return l.kind === "text" && m._layerEl.has(l.id); });
    for (var i = 0; i < texts.length; i++) {
      var l = texts[i], el = m._layerEl.get(l.id), x = now ? now[l.id] : null;
      if (now && !(x && x.box && x.box[4] > 0.05)) { m._typeSig.delete(l.id); continue; }
      var text = typeText(el);
      if (!text) continue;
      var key = l.id + "\u0000" + text, rec = m._type.get(key);
      if (!rec) {
        if (m.typography.samples.length >= TYPE_LIMIT) { m.typography.truncated = true; continue; }
        rec = { layer: l.id, text: text.slice(0, 200), from: round(time, 4), to: round(time + step, 4), missing: [], rest: null };
        m._type.set(key, rec);
        m.typography.samples.push(rec);
        await typeCoverage(el, rec);
      } else rec.to = round(time + step, 4);
      if (!x || !x.glyphs) continue;
      var sig = text + "|" + x.glyphs.chars + "|" + x.glyphs.rects.join(",");
      var prev = m._typeSig.get(l.id);
      m._typeSig.set(l.id, sig);
      if (!rec.rest && prev === sig) {
        try { rec.rest = typeRest(el, time); } catch (e) { m.warnings.push("typography " + l.id + ": " + String((e && e.message) || e)); }
      }
    }
  }
  function boxesNow(m, glyphs) {
    var out = {};
    m.layers.forEach(function (l) {
      var el = m._layerEl.get(l.id);
      if (!el) return;
      var b = boxOf(el);
      out[l.id] = { box: b };
      if (glyphs && l.kind === "text" && b) out[l.id].glyphs = glyphsOf(el, 400);
    });
    return out;
  }
  async function sampleFrames(m, opt) {
    var fps = Math.max(0.1, Math.min(240, Number(opt.fps) || g.fps));
    var start = clamp(Number(opt.start) || 0, 0, g.duration);
    var end = clamp(opt.end == null ? g.duration : Number(opt.end), start, g.duration);
    var times = [];
    for (var i = 0; start + i / fps <= end + 1e-9 && times.length < 5000; i++) times.push(round(start + i / fps, 4));
    var fr = { fps: fps, times: times, boxes: {}, glyphs: opt.glyphs ? {} : null };
    m.layers.forEach(function (l) { if (m._layerEl.has(l.id)) fr.boxes[l.id] = []; });
    for (var k = 0; k < times.length; k++) {
      // callbacks run as in a render: an onUpdate that writes a counter's text must have written it
      await doSeek(times[k], null, true, true);
      // text that appears later (captions an onFrame writes) becomes a layer from this frame on
      var before = m.layers.length;
      discoverText(m);
      for (var nl = before; nl < m.layers.length; nl++) {
        var lid = m.layers[nl].id;
        if (m._layerEl.has(lid) && !fr.boxes[lid]) fr.boxes[lid] = times.slice(0, k).map(function () { return null; });
      }
      var now = boxesNow(m, !!opt.glyphs);
      // style tells at five times spread over the window (start, quarters, end)
      var n = times.length - 1;
      if (k === 0 || k === n || (n >= 4 && (k === Math.round(n / 4) || k === Math.round(n / 2) || k === Math.round((3 * n) / 4)))) sampleLook(m);
      Object.keys(fr.boxes).forEach(function (id) {
        var x = now[id];
        fr.boxes[id].push(x ? x.box : null);
        if (fr.glyphs && x && x.glyphs) (fr.glyphs[id] || (fr.glyphs[id] = times.map(function () { return null; })))[k] = x.glyphs;
      });
      await typeFrame(m, now, times[k], 1 / fps);
    }
    return fr;
  }

  // Map work never interleaves with frame seeks: seeks asked for meanwhile run right after it, and
  // their promises resolve once that frame is rendered.
  async function exclusive(fn) {
    while (running || locked) { try { await (running || lockDone); } catch (e) { /* ignore */ } }
    var release, done;
    locked = true;
    lockDone = new Promise(function (r) { done = r; });
    running = new Promise(function (r) { release = r; });
    try {
      return await fn();
    } finally {
      running = null;
      locked = false;
      release(true);
      var after = wanted !== null ? seek(wanted, wantedMark) : Promise.resolve(true);
      after.then(function () { done(true); }, function () { done(true); });
    }
  }
  function finishMap(m) {
    // the layer tree: each layer's nearest enclosing layer in the DOM (a panel around a name and a role)
    m.layers.forEach(function (l) {
      var el = m._layerEl.get(l.id);
      for (var a = el && el.parentElement; a && a.nodeType === 1; a = a.parentElement) {
        if (m._layerOf.has(a)) { l.parent = m._layerOf.get(a); break; }
      }
    });
    delete m._layerOf; delete m._targetOf; delete m._layerEl; delete m._ids; delete m._easeKeyOf; delete m._customEases; delete m._type; delete m._typeSig;
    return m;
  }
  async function animMap(opts) {
    opts = opts || {};
    await ready();
    return exclusive(async function () {
      var t0 = t;
      var m = newMap();
      try {
        discoverLayers(m);
        await collectGsap(m);
        collectWaapi(m);
        assignKeys(m);
        if (opts.frames) m.frames = await sampleFrames(m, opts.frames === true ? {} : opts.frames);
        else {
          sampleLook(m);
          await typeFrame(m, null, t, 0);
        }
      } catch (e) {
        m.warnings.push("map incomplete: " + String((e && e.message) || e));
      } finally {
        // Back to the frame it showed, callbacks running as in any scrub back (the frames sampled
        // with them on left their text behind: an onUpdate writes it again), then a normal seek in
        // the live viewer so that frame is painted again.
        await doSeek(t0, null, true, true);
        if (!MARKER) await doSeek(t0, null, false);
      }
      return finishMap(m);
    });
  }
  function layerBoxes(opts) {
    var m = newMap();
    discoverLayers(m);
    var now = boxesNow(m, !!(opts && opts.glyphs));
    return {
      schema: "gargona.layer-boxes/1",
      time: round(t, 4),
      layers: m.layers.filter(function (l) { return now[l.id]; }).map(function (l) {
        var x = now[l.id];
        return { id: l.id, kind: l.kind, box: x.box, glyphs: x.glyphs || null };
      }),
    };
  }
  g.animMap = animMap;
  g.layerBoxes = layerBoxes;

  window.__gargonaSeek = seek;
  window.__gargonaReady = ready;
  window.__gargonaError = function () { return lastError; };
  window.__gargonaAnimMap = animMap;

  // live viewer: the editor posts seek messages into the iframe
  window.addEventListener("message", function (e) {
    var d = e.data;
    if (d && d.type === "gargona-seek") seek(d.t);
  });
  // Live viewer: get ready and show the first frame by itself. The offline renderer drives both
  // steps (ready, then marked seeks) and must be the only one seeking.
  if (!MARKER) {
    document.addEventListener("DOMContentLoaded", function () {
      ready().then(function () { return seek(Number(cfg.initialTime) || 0); }).then(function () {
        try { window.parent.postMessage({ type: "gargona-ready", error: lastError }, "*"); } catch (e) { /* ignore */ }
      });
    });
  }
})();
