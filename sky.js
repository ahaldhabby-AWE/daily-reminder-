/* Animated starfield behind the page. Pauses when the tab is hidden and stays still
   when the system asks for reduced motion. */
(function () {
  "use strict";

  var canvas = document.getElementById("sky");
  if (!canvas || !canvas.getContext) return;
  var ctx = canvas.getContext("2d");
  if (!ctx) return;

  var reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var palette = ["#7dbd98", "#f5d78e", "#9ec5ff", "#f0a6ca"];
  var stars = [];
  var width = 0;
  var height = 0;
  var rafId = 0;

  function isDark() {
    var explicit = document.documentElement.getAttribute("data-theme");
    if (explicit) return explicit === "dark";
    return !!(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
  }

  function resize() {
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Star count scales with screen area, within sensible limits.
    var count = Math.max(40, Math.min(160, Math.round((width * height) / 5000)));
    stars = [];
    for (var i = 0; i < count; i++) {
      stars.push({
        x: Math.random() * width,
        y: Math.random() * height,
        r: 0.4 + Math.random() * 1.6,
        drift: 0.02 + Math.random() * 0.12,
        phase: Math.random() * Math.PI * 2,
        twinkle: 0.6 + Math.random() * 1.6,
        color: palette[i % palette.length]
      });
    }
  }

  function draw(time) {
    ctx.clearRect(0, 0, width, height);
    var dark = isDark();
    var base = dark ? 0.9 : 0.4;

    for (var i = 0; i < stars.length; i++) {
      var s = stars[i];
      if (!reduceMotion) {
        s.y += s.drift;
        if (s.y > height + 2) {
          s.y = -2;
          s.x = Math.random() * width;
        }
      }
      var twinkle = 0.5 + 0.5 * Math.sin(time / 1000 * s.twinkle + s.phase);
      ctx.globalAlpha = base * (0.25 + 0.75 * twinkle);
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    if (!reduceMotion && !document.hidden) {
      rafId = requestAnimationFrame(draw);
    }
  }

  function start() {
    cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(draw);
  }

  var resizeTimer = null;
  window.addEventListener("resize", function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      resize();
      if (reduceMotion) draw(0);
    }, 150);
  });

  document.addEventListener("visibilitychange", function () {
    if (!document.hidden && !reduceMotion) start();
  });

  resize();
  if (reduceMotion) {
    draw(0);
  } else {
    start();
  }
})();
