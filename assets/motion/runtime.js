/*
  Gargona motion runtime.
  Injected first into every motion composition. It virtualizes time so a composition written with
  any web technique (GSAP, CSS animations / Web Animations, requestAnimationFrame loops, canvas,
  WebGL / three.js, Lottie, <video>) renders frame-exactly at any time t, both in the live viewer
  and in the offline renderer.

  Composition API (window.gargona):
    gargona.time, .duration, .fps, .width, .height, .params, .progress
    gargona.onFrame(fn(t, g))   called on every frame with the composition time in seconds (may be async)
    gargona.ready(promise)      the renderer waits for these before the first frame (models, data)
    gargona.ease.*, lerp, clamp, mapRange, smooth, stagger(i, each), seeded random(seed)
*/
(function () {
  "use strict";
  var cfg = window.__GARGONA_CONFIG__ || {};
  var realRAF = window.requestAnimationFrame.bind(window);
  var realDateNow = Date.now.bind(Date);
  var wall0 = realDateNow();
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
    asset: function (p) { return "gargona://file/" + encodeURIComponent(p); },
  };
  window.gargona = g;

  function isAsync(r) {
    return !!r && typeof r.then === "function" && typeof r.totalTime !== "function" && typeof r.goToAndStop !== "function";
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
      var done = function () { v.removeEventListener("seeked", done); resolve(); };
      v.addEventListener("seeked", done);
      try { v.currentTime = target; } catch (e) { resolve(); }
      setTimeout(done, 1500);
    });
  }

  // Seeks are serialized and coalesced: while one frame renders, only the latest requested time is
  // kept (live preview posts a time every display frame; the renderer awaits each seek anyway).
  var running = null;
  var wanted = null;
  function seek(nt) {
    wanted = nt;
    if (!running) {
      running = (async function () {
        try {
          while (wanted !== null) {
            var x = wanted;
            wanted = null;
            await doSeek(x);
          }
        } finally {
          running = null;
        }
        return true;
      })();
    }
    return running;
  }
  async function doSeek(nt) {
    t = Math.max(0, Number(nt) || 0);
    var errors = [];
    // GSAP: drive the global timeline directly (tweens created at load start at time 0).
    if (window.gsap) {
      try {
        window.gsap.ticker.lagSmoothing(0);
        window.gsap.globalTimeline.paused(true);
        window.gsap.globalTimeline.totalTime(t, false);
      } catch (e) { errors.push(e); }
    }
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
        // Only real async work is awaited: GSAP tweens/timelines are thenables that resolve on completion.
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
    // let the compositor paint this state (and finish any web font that this frame started using)
    await new Promise(function (r) { realRAF(function () { realRAF(r); }); });
    if (document.fonts && document.fonts.status === "loading") {
      await Promise.race([document.fonts.ready, new Promise(function (r) { setTimeout(r, 5000); })]);
      await new Promise(function (r) { realRAF(function () { realRAF(r); }); });
    }
    return true;
  }

  async function ready() {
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
      await Promise.race([Promise.all(p), new Promise(function (r) { setTimeout(r, 30000); })]);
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

  window.__gargonaSeek = seek;
  window.__gargonaReady = ready;
  window.__gargonaError = function () { return lastError; };

  // live viewer: the editor posts seek messages into the iframe
  window.addEventListener("message", function (e) {
    var d = e.data;
    if (d && d.type === "gargona-seek") seek(d.t);
  });
  document.addEventListener("DOMContentLoaded", function () {
    ready().then(function () { return seek(Number(cfg.initialTime) || 0); }).then(function () {
      try { window.parent.postMessage({ type: "gargona-ready", error: lastError }, "*"); } catch (e) { /* ignore */ }
    });
  });
})();
