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
    gargona.asset(absPath)      URL of a local file (passed in params, in the composition's folder or project)

  anime.js 4 (optional, <meta name="gargona-libs" content="anime"> or import from "animejs"): every
  autoplaying animate() / createTimeline() / createTimer() follows composition time like GSAP does.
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

  // Seeks are serialized and coalesced: while one frame renders, only the latest requested time is
  // kept (live preview posts a time every display frame; the renderer awaits each seek anyway).
  var running = null;
  var wanted = null;
  var wantedMark = null;
  function seek(nt, mark) {
    wanted = nt;
    wantedMark = mark == null ? null : mark;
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
  async function doSeek(nt, mark) {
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
        window.gsap.globalTimeline.totalTime(t, false);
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
    if (errors.length) report(errors[0]);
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
    report("blocked " + (e.blockedURI || "a request") + " (" + e.effectiveDirective + "): compositions have no network access except web fonts and public CDNs; use local files via gargona.asset(path)");
  });

  window.__gargonaSeek = seek;
  window.__gargonaReady = ready;
  window.__gargonaError = function () { return lastError; };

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
