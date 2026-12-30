/* Apple Book — interactive snow.
   Falling specks, a snow cap that grows on the input box (or the bottom bar), scooping, throwing,
   rolling snowballs, and a snowman (stack one ball on another) whose face follows the pointer.
   Two canvases: the cap is redrawn only when it changes; the light layer holds specks and balls. */
(function () {
  'use strict';
  if (window.__abSnow) return; window.__abSnow = 1;
  const root = document.documentElement;
  const weak = (navigator.deviceMemory || 8) <= 4 || (navigator.hardwareConcurrency || 8) <= 4;
  const motion = window.matchMedia ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  const DPR = Math.min(window.devicePixelRatio || 1, weak ? 1 : 1.5);
  const STEP = weak ? 6 : 4, TOP = 76, PAD = 8, THIN = 3, GRAVITY = 900, MAX_R = 25, KEY = 'applebook-snow-v1';
  const sky = document.createElement('canvas'), cap = document.createElement('canvas');
  const g = sky.getContext('2d'), c = cap.getContext('2d');
  if (!g || !c) return;
  [cap, sky].forEach((el, i) => {
    el.setAttribute('aria-hidden', 'true'); el.id = i ? 'ab-snow-sky' : 'ab-snow-cap';
    el.style.cssText = 'position:fixed;left:0;top:0;pointer-events:none;z-index:' + (31 + i) + ';display:none';
    document.documentElement.appendChild(el);
  });
  const style = document.createElement('style');
  style.textContent = 'html.ab-snow-grab,html.ab-snow-grab *{cursor:grab!important}html.ab-snow-hold,html.ab-snow-hold *{cursor:grabbing!important;user-select:none!important;-webkit-user-select:none!important}html.ab-winter-on .ab-chat-composer{margin-top:34px}html.ab-snow-hold{touch-action:none}';
  document.head.appendChild(style);

  let VW = 0, VH = 0, box = { x: 0, y: 0, w: 0, h: 0, radius: 0 }, visible = false;
  let h = [], limit = [], capDirty = true, lastCapDraw = 0, saved = null;
  let flakes = [], balls = [], men = [], bits = [], held = null, raf = 0, last = 0, slow = 0, measureAt = 0;
  const ptr = { x: -999, y: -999, trail: [] };
  const rand = (a, b) => a + Math.random() * (b - a);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  try { saved = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (_) {}
  function store() {
    if (!box.w || !h.length) return;
    const s = []; for (let i = 0; i < 48; i++) s.push(Math.round((h[Math.round(i / 47 * (h.length - 1))] || 0) * 10) / 10);
    const snap = { h: s, men: men.map(m => { const edge = m.rb * 1.5 + 4; return { f: clamp(m.x, edge, Math.max(edge, box.w - edge)) / box.w, rb: m.rb, rh: m.rh }; }) };
    saved = snap;
    try { localStorage.setItem(KEY, JSON.stringify(snap)); } catch (_) {}
  }

  /* ---------- geometry ---------- */
  function profile(width) {
    const n = Math.ceil(width / STEP) + 1, out = [];
    for (let i = 0; i < n; i++) {
      const x = Math.min(width, i * STEP);
      const edge = clamp(Math.min(x, width - x) / Math.max(1, box.radius), 0, 1);
      const waves = 27 + 7.5 * Math.sin(x * .018 + .4) + 4.2 * Math.sin(x * .047 + 1.7) + 1.8 * Math.sin(x * .13 + .8);
      // The snow tapers to zero at both rounded corners instead of hanging over them.
      out.push(edge <= 0 ? 0 : Math.sqrt(edge) * waves);
    }
    return out;
  }
  function rebuild(width) {
    const old = h.length ? h : null, src = old || (saved && saved.h) || null;
    limit = profile(width);
    h = limit.map((v, i) => clamp(src ? Math.min(62, src[Math.round(i / (limit.length - 1) * (src.length - 1))] || 0) : v * .48, 0, 62));
    if (!old && saved && saved.men) men = saved.men.slice(0, 3).map(m => ({ x: clamp(m.f * width, m.rb * 1.5 + 4, Math.max(m.rb * 1.5 + 4, width - m.rb * 1.5 - 4)), rb: m.rb, rh: m.rh, drop: 0 }));
    else men.forEach(m => { const edge = m.rb * 1.5 + 4; m.x = clamp(m.x, edge, Math.max(edge, width - edge)); });
    capDirty = true;
  }
  const inside = x => x >= 0 && x <= box.w;
  const depth = x => inside(x) ? (h[Math.round(x / STEP)] || 0) : 0;
  const surface = x => -depth(x); // y relative to the top edge of the ledge
  function addSnow(x, area, radius) {
    let taken = 0;
    for (let i = Math.max(0, Math.floor((x - radius) / STEP)); i <= Math.min(h.length - 1, Math.ceil((x + radius) / STEP)); i++) {
      const k = 1 - Math.abs(i * STEP - x) / radius; if (k <= 0) continue;
      const before = h[i];
      h[i] = clamp(before + area * k, limit[i] || 0, 62);
      taken += before - h[i];
    }
    if (taken) capDirty = true;
    return taken * STEP; // removed cross-section in px²
  }

  function measure() {
    const on = root.classList.contains('ab-winter-on');
    if (VW !== window.innerWidth || VH !== window.innerHeight) {
      VW = window.innerWidth; VH = window.innerHeight;
      sky.width = VW * DPR; sky.height = VH * DPR; sky.style.width = VW + 'px'; sky.style.height = VH + 'px';
      g.setTransform(DPR, 0, 0, DPR, 0, 0); seedFlakes();
    }
    const composer = document.getElementById('ab-chat-composer');
    const dock = document.getElementById('tg-bar');
    const usable = node => {
      if (!node) return false;
      const cs = getComputedStyle(node), rect = node.getBoundingClientRect();
      return cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity || 1) > .02 &&
        rect.width > 40 && rect.height > 24 && rect.bottom > 0 && rect.top < VH;
    };
    // A visible chat composer is the snow ledge only while the user is inside a chat.
    // Hidden composers from other routes must never steal the snow from the bottom dock.
    const inChat = document.documentElement.classList.contains('tg-chat');
    let el = inChat && usable(composer) ? composer : (usable(dock) && !dock.classList.contains('hide') ? dock : null);
    const r = el ? el.getBoundingClientRect() : null;
    sky.style.display = on ? 'block' : 'none';
    visible = !!(on && r && r.width > 40 && r.top > 40 && r.top < VH + 10);
    cap.style.display = visible ? 'block' : 'none';
    if (!visible) { if (held) release(true); return; }
    // Keep the CSS geometry fractional so the ridge follows the dock's exact edges.
    const w = r.width, heightChanged = r.height !== box.h;
    const nextRadius = Math.min(36, Math.max(18, r.height * .44), Math.max(18, w * .1));
    if (w !== box.w || heightChanged || nextRadius !== box.radius) {
      box.w = w; box.h = r.height; box.radius = nextRadius; rebuild(w);
      const capHeight = TOP + box.radius + 8;
      cap.width = Math.ceil((w + PAD * 2) * DPR); cap.height = Math.ceil(capHeight * DPR);
      cap.style.width = (w + PAD * 2) + 'px'; cap.style.height = capHeight + 'px';
      c.setTransform(DPR, 0, 0, DPR, 0, 0);
      grain = null;
    }
    if (r.left !== box.x || r.top !== box.y) {
      box.x = r.left; box.y = r.top;
      // The canvases are attached to <html>, not <body>, so transformed app panels
      // cannot shift the fixed overlay away from the navigation bar.
      cap.style.transform = 'translate3d(' + (r.left - PAD) + 'px,' + (r.top - TOP) + 'px,0)';
    }
  }

  /* ---------- drawing ---------- */
  let grain = null;
  function makeGrain() {
    const t = document.createElement('canvas'); t.width = t.height = 64;
    const x = t.getContext('2d');
    for (let i = 0; i < 260; i++) { x.fillStyle = i % 2 ? 'rgba(255,255,255,.4)' : 'rgba(150,150,162,.12)'; x.fillRect(Math.random() * 64, Math.random() * 64, 1, 1); }
    grain = c.createPattern(t, 'repeat');
  }
  function capBottom(x) {
    const r = box.radius, w = box.w;
    const left = x < r ? r - Math.sqrt(Math.max(0, r * r - (r - x) * (r - x))) : 0;
    const rx = w - x;
    const right = rx < r ? r - Math.sqrt(Math.max(0, r * r - (r - rx) * (r - rx))) : 0;
    return TOP + Math.max(left, right);
  }
  function capPath() {
    const w = box.w;
    let px = PAD, py = capBottom(0) - h[0];
    c.beginPath(); c.moveTo(px, py);
    for (let i = 1; i < h.length; i++) {
      const x = Math.min(w, i * STEP), y = capBottom(x) - h[i];
      c.quadraticCurveTo(px, py, (px + PAD + x) / 2, (py + y) / 2);
      px = PAD + x; py = y;
    }
    c.quadraticCurveTo(px, py, PAD + w, capBottom(w) - h[h.length - 1]);
    c.lineTo(PAD + w, capBottom(w));
    for (let x = w - 12; x > 0; x -= 12) c.lineTo(PAD + x, capBottom(x));
    c.lineTo(PAD, capBottom(0));
    c.closePath();
  }
  function drawCap() {
    const width = box.w + PAD * 2, height = TOP + box.radius + 8;
    c.clearRect(0, 0, width, height);
    if (!grain) makeGrain();

    // Hard-clip the entire snow shape to the measured dock width. The curve's
    // control points intentionally soften the ends, but can never paint outside.
    c.save();
    c.beginPath(); c.rect(PAD, 0, box.w, height); c.clip();
    capPath();
    const snow = c.createLinearGradient(0, TOP - 62, 0, TOP + box.radius + 8);
    snow.addColorStop(0, '#ffffff');
    snow.addColorStop(.34, '#fbfcff');
    snow.addColorStop(.72, '#f0f2f6');
    snow.addColorStop(1, '#dfe3e9');
    c.fillStyle = snow; c.shadowColor = 'rgba(255,255,255,.28)'; c.shadowBlur = 3; c.fill();
    c.shadowBlur = 0;
    c.save(); c.clip();
    c.beginPath();
    for (let i = 0; i < h.length; i++) { const x = PAD + Math.min(box.w, i * STEP), y = capBottom(Math.min(box.w, i * STEP)) - h[i]; if (!i) c.moveTo(x, y + 1.2); else c.lineTo(x, y + 1.2); }
    c.strokeStyle = 'rgba(255,255,255,.94)'; c.lineWidth = 1.35; c.lineJoin = 'round'; c.stroke();
    // A thin cool shadow under the crest gives the snow a soft, packed edge.
    c.beginPath();
    for (let i = 0; i < h.length; i++) {
      const x = Math.min(box.w, i * STEP), y = capBottom(x) - h[i] + 3.2;
      if (!i) c.moveTo(PAD + x, y); else c.lineTo(PAD + x, y);
    }
    c.strokeStyle = 'rgba(139,153,174,.19)'; c.lineWidth = 2.2; c.lineCap = 'round'; c.stroke();
    c.fillStyle = 'rgba(151,158,171,.075)';
    for (let x = box.radius + 12; x < box.w - box.radius; x += 97) {
      const d = depth(x); if (d < 8) continue;
      c.beginPath(); c.ellipse(PAD + x, TOP + 3, 38 + (x % 27), d * .55, -.18, 0, Math.PI * 2); c.fill();
    }
    // Tiny icy glints follow the contour, rather than forming a repeated pattern.
    for (let i = 0; i < 9; i++) {
      const x = box.radius + ((i * 83 + 29) % Math.max(1, box.w - box.radius * 2));
      const d = depth(x); if (d < 5) continue;
      const y = capBottom(x) - d + 4 + (i % 3) * 2;
      c.fillStyle = i % 3 ? 'rgba(255,255,255,.7)' : 'rgba(207,226,245,.78)';
      c.beginPath(); c.arc(PAD + x, y, i % 3 ? .7 : 1.05, 0, Math.PI * 2); c.fill();
      if (i % 3 === 0) { c.strokeStyle = 'rgba(255,255,255,.5)'; c.lineWidth = .65; c.beginPath(); c.moveTo(PAD+x-2.2,y); c.lineTo(PAD+x+2.2,y); c.moveTo(PAD+x,y-2.2); c.lineTo(PAD+x,y+2.2); c.stroke(); }
    }
    if (grain) { c.globalAlpha = .58; c.fillStyle = grain; c.fillRect(PAD, 0, box.w, height); }
    c.restore();
    c.restore();
  }
  function disc(x, y, r, seed) {
    g.save();
    g.shadowColor = 'rgba(5,7,12,.28)'; g.shadowBlur = Math.max(3, r * .34); g.shadowOffsetY = Math.max(1.5, r * .16);
    const grad = g.createRadialGradient(x - r * .36, y - r * .48, Math.max(1, r * .035), x + r * .08, y + r * .08, r * 1.16);
    grad.addColorStop(0, '#ffffff'); grad.addColorStop(.25, '#fbfdff'); grad.addColorStop(.58, '#edf2f8'); grad.addColorStop(.82, '#d9e0e9'); grad.addColorStop(1, '#aeb9c8');
    g.beginPath();
    for (let i = 0; i <= 40; i++) {
      const a = i / 40 * Math.PI * 2;
      const k = r * (1 + .022 * Math.sin(a * 3 + seed) + .012 * Math.sin(a * 7 - seed));
      const px = x + Math.cos(a) * k, py = y + Math.sin(a) * k;
      i ? g.lineTo(px, py) : g.moveTo(px, py);
    }
    g.closePath(); g.fillStyle = grad; g.fill();
    g.shadowColor = 'transparent'; g.shadowBlur = 0; g.shadowOffsetY = 0;
    g.save(); g.clip();
    const sheen = g.createLinearGradient(x - r, y - r, x + r, y + r);
    sheen.addColorStop(0, 'rgba(255,255,255,.22)'); sheen.addColorStop(.42, 'rgba(255,255,255,0)'); sheen.addColorStop(1, 'rgba(95,112,137,.13)');
    g.fillStyle = sheen; g.fillRect(x-r,y-r,r*2,r*2);
    g.beginPath(); g.ellipse(x - r * .25, y - r * .48, r * .34, r * .13, -.28, 0, Math.PI * 2);
    g.fillStyle = 'rgba(255,255,255,.78)'; g.fill();
    g.beginPath(); g.ellipse(x + r * .35, y + r * .38, r * .42, r * .12, -.3, 0, Math.PI * 2);
    g.fillStyle = 'rgba(113,128,148,.09)'; g.fill();
    for (let i = 0; i < 7; i++) {
      const a = seed * .7 + i * 2.399, rr = r * (.18 + (i % 3) * .19);
      g.fillStyle = i % 2 ? 'rgba(255,255,255,.5)' : 'rgba(147,160,178,.18)';
      g.beginPath(); g.arc(x + Math.cos(a) * rr, y + Math.sin(a) * rr, Math.max(.45, r * .025), 0, Math.PI * 2); g.fill();
    }
    g.restore(); g.restore();
  }

  function manGeometry(m) {
    const ground = box.y + surface(m.x);
    const bx = box.x + m.x, by = ground - m.rb * .82 - m.drop;
    return { bx, by, hx: bx, hy: by - m.rb * .82 - m.rh * .82, ground };
  }
  function drawMan(m) {
    const { bx, by, hx, hy, ground } = manGeometry(m), rb = m.rb, rh = m.rh;
    // Grounding shadow and a small pressed-in snow ring make the figure feel seated in the drift.
    g.save();
    g.fillStyle = 'rgba(22,19,29,.18)'; g.beginPath(); g.ellipse(bx, ground + 1, rb * 1.16, Math.max(2, rb * .18), 0, 0, Math.PI * 2); g.fill();
    g.strokeStyle = 'rgba(255,255,255,.48)'; g.lineWidth = 1.15; g.beginPath(); g.ellipse(bx, ground - 1, rb * .94, Math.max(1.5, rb * .12), 0, Math.PI * .08, Math.PI * .92); g.stroke();
    g.restore();
    // Body and a soft icy rim.
    disc(bx, by, rb, 2);
    g.save(); g.strokeStyle = 'rgba(255,255,255,.56)'; g.lineWidth = Math.max(1, rb * .035);
    g.beginPath(); g.arc(bx, by, rb * .91, Math.PI * 1.08, Math.PI * 1.88); g.stroke(); g.restore();
    // Deep garnet knitted scarf, knot and short trailing end.
    g.save(); g.lineCap = 'round'; g.lineJoin = 'round';
    g.strokeStyle = '#7f2946'; g.lineWidth = Math.max(3.5, rh * .25);
    g.beginPath(); g.moveTo(bx - rb * .56, by - rb * .49); g.quadraticCurveTo(bx, by - rb * .22, bx + rb * .56, by - rb * .48); g.stroke();
    g.strokeStyle = 'rgba(255,194,211,.58)'; g.lineWidth = Math.max(.8, rh * .045);
    g.beginPath(); g.moveTo(bx - rb * .44, by - rb * .55); g.quadraticCurveTo(bx, by - rb * .31, bx + rb * .42, by - rb * .53); g.stroke();
    g.fillStyle = '#a84968'; g.beginPath(); g.moveTo(bx + rb * .3, by - rb * .43); g.quadraticCurveTo(bx + rb * .63, by - rb * .1, bx + rb * .45, by + rb * .22); g.lineTo(bx + rb * .22, by + rb * .1); g.closePath(); g.fill();
    g.fillStyle = '#e6a8bb'; g.beginPath(); g.arc(bx + rb * .08, by - rb * .29, Math.max(1.3, rb * .09), 0, Math.PI * 2); g.fill();
    // Three polished coal buttons.
    [-.02, .28, .58].forEach(k => { g.fillStyle = '#4c3c49'; g.beginPath(); g.arc(bx + rb * .02, by + rb * k, Math.max(1.2, rb * .073), 0, Math.PI * 2); g.fill(); g.fillStyle = 'rgba(255,255,255,.55)'; g.beginPath(); g.arc(bx + rb * .0, by + rb * k - .7, Math.max(.45, rb * .025), 0, Math.PI * 2); g.fill(); });
    g.restore();
    // Twig arms with little forked fingers and a subtle wood highlight.
    g.save(); g.strokeStyle = '#70513f'; g.lineWidth = Math.max(1.4, rb * .065); g.lineCap = 'round'; g.lineJoin = 'round';
    [-1, 1].forEach(side => {
      const x0 = bx + side * rb * .78, y0 = by - rb * .2, x1 = x0 + side * rb * .62, y1 = y0 - rb * .38;
      g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.moveTo(x0 + side * rb * .31, y0 - rb * .2); g.lineTo(x0 + side * rb * .36, y0 - rb * .48); g.moveTo(x0 + side * rb * .42, y0 - rb * .27); g.lineTo(x0 + side * rb * .62, y0 - rb * .29); g.stroke();
      g.strokeStyle = 'rgba(238,202,166,.48)'; g.lineWidth = Math.max(.6, rb * .022); g.beginPath(); g.moveTo(x0 + side * rb * .12, y0 - rb * .1); g.lineTo(x1 - side * rb * .08, y1 + rb * .08); g.stroke();
      g.strokeStyle = '#70513f'; g.lineWidth = Math.max(1.4, rb * .065);
    }); g.restore();
    // Head, gentle blush, lively eyes, carrot nose and smile.
    disc(hx, hy, rh, 5);
    const dx0 = ptr.x - hx, dy0 = ptr.y - hy, d = Math.hypot(dx0, dy0) || 1, reach = ptr.x < -900 ? 0 : Math.min(1, d / 90);
    const dx = dx0 / d * reach, dy = dy0 / d * reach, fx = hx + dx * rh * .28, fy = hy + dy * rh * .18;
    g.save();
    g.fillStyle = 'rgba(229,126,143,.24)'; [-1,1].forEach(side => { g.beginPath(); g.ellipse(fx + side * rh * .55, fy + rh * .16, rh * .16, rh * .09, 0, 0, Math.PI * 2); g.fill(); });
    [-1,1].forEach(side => { g.fillStyle = '#37303a'; g.beginPath(); g.arc(fx + side * rh * .32, fy - rh * .16, Math.max(1.25, rh * .085), 0, Math.PI * 2); g.fill(); g.fillStyle = '#fff'; g.beginPath(); g.arc(fx + side * rh * .35, fy - rh * .2, Math.max(.45, rh * .027), 0, Math.PI * 2); g.fill(); });
    g.fillStyle = '#df805b'; g.beginPath(); g.moveTo(fx - rh * .08, fy + rh * .015); g.quadraticCurveTo(fx + rh * .2, fy + rh * .02, fx + rh * .48 + dx * rh * .18, fy + rh * .24 + dy * rh * .12); g.quadraticCurveTo(fx + rh * .18, fy + rh * .29, fx - rh * .08, fy + rh * .08); g.closePath(); g.fill();
    g.strokeStyle = 'rgba(91,64,69,.8)'; g.lineWidth = Math.max(.8, rh * .045); g.beginPath(); g.arc(fx, fy + rh * .22, rh * .2, .15, Math.PI - .15); g.stroke();
    g.restore();
    // A midnight-blue wool cap with a tiny garnet pom and folded brim.
    g.save();
    g.fillStyle = '#29303d'; g.beginPath(); g.moveTo(hx - rh * .68, hy - rh * .78); g.quadraticCurveTo(hx - rh * .7, hy - rh * 1.56, hx + rh * .18, hy - rh * 1.62); g.quadraticCurveTo(hx + rh * .78, hy - rh * 1.55, hx + rh * .62, hy - rh * .78); g.closePath(); g.fill();
    g.fillStyle = '#3a4353'; g.beginPath(); g.ellipse(hx, hy - rh * .8, rh * .78, rh * .17, 0, 0, Math.PI * 2); g.fill();
    g.strokeStyle = 'rgba(255,255,255,.24)'; g.lineWidth = Math.max(.7, rh * .035); g.beginPath(); g.arc(hx - rh * .08, hy - rh * 1.15, rh * .36, Math.PI * 1.1, Math.PI * 1.8); g.stroke();
    g.fillStyle = '#a94763'; g.beginPath(); g.arc(hx + rh * .12, hy - rh * 1.58, Math.max(1.6, rh * .13), 0, Math.PI * 2); g.fill();
    g.restore();
  }

  /* ---------- falling specks ---------- */
  function seedFlakes() {
    const count = motion.matches ? 0 : Math.round(clamp(VW * VH / (weak ? 19500 : 9000), 22, weak ? 42 : 105));
    flakes = Array.from({ length: count }, () => ({ x: rand(0, VW), y: rand(0, VH), r: Math.random() < .88 ? rand(.55, 1.2) : rand(1.25, 1.9), vy: rand(10, 32), phase: rand(0, 6.3), a: Math.random() < .5 ? 0 : 1 }));
  }
  function drawFlakes(dt, t) {
    const light = root.getAttribute('data-theme') === 'light';
    for (let pass = 0; pass < 2; pass++) {
      g.fillStyle = light ? (pass ? 'rgba(105,115,130,.64)' : 'rgba(105,115,130,.34)') : (pass ? 'rgba(238,241,247,.72)' : 'rgba(226,228,234,.32)');
      g.beginPath();
      for (const f of flakes) {
        if (f.a !== pass) continue;
        const prevY = f.y;
        f.y += f.vy * dt;
        f.x += (Math.sin(t / 1300 + f.phase) * 7 + Math.sin(t / 2700 + f.phase * 1.7) * 2.2) * dt;
        if (f.x < -4) f.x = VW + 2; else if (f.x > VW + 4) f.x = -2;
        if (f.y > VH + 3) { f.y = -3; f.x = rand(0, VW); }

        // A flake that crosses the visible snow ridge settles into the drift.
        // Its tiny deposit is added to the same profile used by scooping and rolling.
        if (visible && f.x >= box.x && f.x <= box.x + box.w) {
          const lx = f.x - box.x;
          const ridgeY = box.y - TOP + capBottom(lx) - depth(lx);
          if (prevY <= ridgeY && f.y >= ridgeY && f.vy > 0) {
            addSnow(lx, clamp(f.r * .62, .45, 1.15), Math.max(2.2, f.r * 2.1));
            f.y = -rand(2, 24); f.x = rand(0, VW);
            continue;
          }
        }
        // Snowfall is drawn behind the body of the dock, never over its controls.
        if (visible && f.x > box.x && f.x < box.x + box.w && f.y > box.y - 1 && f.y < box.y + box.h) continue;
        if (f.r > 1.45) {
          g.moveTo(f.x, f.y - f.r * 1.35); g.lineTo(f.x, f.y + f.r * 1.35);
          g.moveTo(f.x - f.r * 1.15, f.y - f.r * .62); g.lineTo(f.x + f.r * 1.15, f.y + f.r * .62);
          g.moveTo(f.x + f.r * 1.15, f.y - f.r * .62); g.lineTo(f.x - f.r * 1.15, f.y + f.r * .62);
        } else {
          g.moveTo(f.x + f.r, f.y); g.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        }
      }
      g.fill();
    }
  }

  /* ---------- balls, crumbs, snowman ---------- */
  function crumbs(x, y, n, power) {
    for (let i = 0; i < n && bits.length < (weak ? 50 : 110); i++) bits.push({ x, y, vx: rand(-power, power), vy: rand(-power * 1.3, -10), r: rand(.9, 2.4), life: rand(.45, .95) });
  }
  function breakMan(i) {
    const m = men[i], q = manGeometry(m);
    men.splice(i, 1);
    crumbs(q.hx - box.x, q.hy - box.y, 26, 130); crumbs(m.x, q.by - box.y, 20, 110);
    addSnow(m.x, (m.rb + m.rh) * .75, m.rb * 2.3);
    store();
  }
  function tryStack(ball, i) {
    for (let j = 0; j < balls.length; j++) {
      const o = balls[j];
      if (o === ball || o === held || !o.rest) continue;
      const dx = ball.x - o.x, dy = o.y - ball.y, reach = ball.r + o.r;
      if (Math.hypot(dx, dy) > reach) continue;
      if (dy > reach * .5 && ball.vy >= 0 && inside(o.x) && men.length < 3) {
        const rb = clamp(Math.max(o.r, ball.r) * 1.12, 18, 27), rh = clamp(Math.min(o.r, ball.r) * 1.1, 12, rb * .78);
        balls.splice(Math.max(i, j), 1); balls.splice(Math.min(i, j), 1);
        men.push({ x: clamp(o.x, rb * 1.5 + 4, Math.max(rb * 1.5 + 4, box.w - rb * 1.5 - 4)), rb, rh, drop: 5 });
        crumbs(o.x, o.y - o.r, 8, 60); store();
        return true;
      }
      // Side hit: the balls push each other apart.
      const push = dx >= 0 ? 1 : -1;
      o.vx -= push * Math.abs(ball.vx) * .45 + push * 12; ball.vx = push * Math.abs(ball.vx) * .35 + push * 12; o.rest = false;
    }
    return false;
  }
  function step(dt) {
    if (held) {
      held.x = clamp(ptr.x - box.x, held.r + 2, Math.max(held.r + 2, box.w - held.r - 2)); held.y = ptr.y - box.y - Math.min(held.r * .45, 9);
    }
    for (let i = balls.length - 1; i >= 0; i--) {
      const b = balls[i]; if (!b || b === held) continue; // a stack removes two balls at once
      if (b.rest) {
        const s = surface(b.x) - b.r * .82;
        if (inside(b.x) && Math.abs(s - b.y) < 6) { b.y = s; continue; }
        b.rest = false;
      }
      const prevBottom = b.y + b.r * .82;
      b.vy += GRAVITY * dt; b.x += b.vx * dt; b.y += b.vy * dt;
      const left = b.r + 2, right = Math.max(left, box.w - b.r - 2);
      if (b.x < left) { b.x = left; b.vx = Math.abs(b.vx) * .34; } else if (b.x > right) { b.x = right; b.vx = -Math.abs(b.vx) * .34; }
      if (tryStack(b, i)) continue;
      const floor = surface(b.x);
      // Only balls coming from above land; one that already fell past the ledge keeps falling.
      if (inside(b.x) && b.y + b.r * .82 >= floor && prevBottom <= floor + Math.max(12, b.vy * dt + 4)) {
        if (b.vy > 260) { crumbs(b.x, floor, 6, 70); b.vy *= -.18; } else b.vy = 0;
        b.y = floor - b.r * .82;
        const slope = (surface(b.x + 7) - surface(b.x - 7)) / 14;
        b.vx += slope * GRAVITY * .22 * dt; b.vx *= Math.exp(-dt * 1.5);
        if (Math.abs(b.vx) > 22 && depth(b.x) > THIN + 1 && b.r < MAX_R) {
          const area = addSnow(b.x, -9 * dt * Math.min(3, Math.abs(b.vx) / 40), b.r);
          b.r = Math.min(MAX_R, Math.sqrt(b.r * b.r + area / 3));
        }
        if (Math.abs(b.vx) < 9 && b.vy === 0) { b.vx = 0; b.rest = true; }
      }
      if (b.y > VH - box.y + 60) balls.splice(i, 1);
    }
    for (let i = bits.length - 1; i >= 0; i--) {
      const p = bits[i]; p.life -= dt; p.vy += GRAVITY * .7 * dt; p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.x < 1 || p.x > box.w - 1) { p.x = clamp(p.x, 1, Math.max(1, box.w - 1)); p.vx *= -.22; }
      if (p.life <= 0) bits.splice(i, 1);
    }
    men.forEach(m => { if (m.drop) m.drop = Math.max(0, m.drop - 40 * dt); });
    // The drift grows only when flakes land or the user rolls snow into it.
  }
  function scoop(dt, moved) {
    const x = ptr.x - box.x, y = ptr.y - box.y;
    if (!inside(x) || y > 14 || y < -depth(x) - 18 || depth(x) <= THIN + .5 || held.r >= MAX_R) return;
    const area = addSnow(x, -(moved * .55 + dt * 22), 15);
    if (area <= 0) return;
    held.r = Math.min(MAX_R, Math.sqrt(held.r * held.r + area / 4));
    if (moved > 1) crumbs(x, surface(x) - 2, 1 + (moved > 7), 75);
  }
  function release(cancel) {
    if (!held) return;
    const b = held; held = null; root.classList.remove('ab-snow-hold');
    const t = ptr.trail, a = t[0], z = t[t.length - 1];
    if (!cancel && a && z && z.t - a.t > 8 && performance.now() - z.t < 90) {
      b.vx = clamp((z.x - a.x) / (z.t - a.t) * 1000, -1100, 1100); b.vy = clamp((z.y - a.y) / (z.t - a.t) * 1000, -1100, 900);
    } else { b.vx = 0; b.vy = 0; }
    // Let go inside the drift: the ball settles on top of the snow instead of sinking through it.
    if (inside(b.x) && b.y < 8 && b.y + b.r * .82 > surface(b.x)) { b.y = surface(b.x) - b.r * .82; if (b.vy > 0) b.vy = 0; }
    if (b.r < 6.5) { balls.splice(balls.indexOf(b), 1); crumbs(b.x, b.y, 8, 55); }
    store(); kick();
  }

  function frame(t) {
    raf = 0;
    if (document.hidden) return;
    const busy = held || bits.length || balls.some(b => !b.rest);
    const gap = 1000 / (busy ? 60 : weak ? 24 : 40);
    if (t - last < gap - 2) { raf = requestAnimationFrame(frame); return; }
    const real = t - last, dt = Math.min(.05, real / 1000 || .016); last = t;
    if (t >= measureAt) { measure(); measureAt = t + 220; }
    // Shed specks if the device cannot keep up.
    if (real < 250 && real > gap + 22) { if (++slow > 30 && flakes.length > 18) { flakes.length = Math.ceil(flakes.length * .65); slow = 0; } } else if (slow) slow--;
    if (!root.classList.contains('ab-winter-on')) { g.clearRect(0, 0, VW, VH); return; }
    g.clearRect(0, 0, VW, VH);
    drawFlakes(motion.matches ? 0 : dt, t);
    if (visible) {
      step(dt);
      if (capDirty) { drawCap(); capDirty = false; lastCapDraw = t; }
      men.forEach(drawMan);
      g.fillStyle = '#ececed';
      balls.forEach(b => disc(box.x + b.x, box.y + b.y, b.r, b.x * .08));
      for (const p of bits) g.fillRect(box.x + p.x - p.r / 2, box.y + p.y - p.r / 2, p.r, p.r);
    }
    if (motion.matches && !busy && !held) return;
    raf = requestAnimationFrame(frame);
  }
  function kick() { if (!raf && !document.hidden) { last = performance.now() - 40; measureAt = 0; raf = requestAnimationFrame(frame); } }

  /* ---------- input ---------- */
  function hit(x, y, finger) {
    if (!visible) return null;
    const pad = finger ? 9 : 2;
    for (let i = balls.length - 1; i >= 0; i--) if (Math.hypot(x - box.x - balls[i].x, y - box.y - balls[i].y) <= balls[i].r + pad) return { ball: balls[i] };
    for (let i = men.length - 1; i >= 0; i--) {
      const q = manGeometry(men[i]);
      if (Math.hypot(x - q.hx, y - q.hy) <= men[i].rh + pad || Math.hypot(x - q.bx, y - q.by) <= men[i].rb + pad) return { man: i };
    }
    const lx = x - box.x, ly = y - box.y;
    if (inside(lx) && depth(lx) > 7 && ly <= 1 && ly >= -depth(lx) - pad) return { cap: true };
    return null;
  }
  let lastFinger = false, swallowClick = 0;
  function onDown(e) {
    ptr.x = e.clientX; ptr.y = e.clientY;
    if (e.button > 0 || !e.isPrimary) return;
    // Never steal taps from menus, sheets or the lock screen that lie above the input box.
    if (e.target.closest?.('.tgp,.tgl,#abx-menu-overlay.open,.ab-chat-pop,.ab-attach-menu,#ab-winter-toggle')) return;
    lastFinger = e.pointerType !== 'mouse';
    const found = hit(e.clientX, e.clientY, lastFinger);
    if (!found) return;
    e.preventDefault(); e.stopPropagation(); swallowClick = performance.now() + 900;
    if (found.man !== undefined) { breakMan(found.man); kick(); return; }
    held = found.ball || { x: e.clientX - box.x, y: e.clientY - box.y, vx: 0, vy: 0, r: 4.5, rest: false };
    if (!found.ball) { if (balls.length >= (weak ? 6 : 10)) balls.shift(); balls.push(held); }
    held.rest = false; ptr.trail = [{ x: e.clientX, y: e.clientY, t: performance.now() }];
    root.classList.add('ab-snow-hold');
    kick();
  }
  let hoverAt = 0;
  function onMove(e) {
    if (!e.isPrimary) return;
    const moved = Math.hypot(e.clientX - ptr.x, e.clientY - ptr.y);
    ptr.x = e.clientX; ptr.y = e.clientY;
    const now = performance.now();
    if (held) {
      ptr.trail.push({ x: e.clientX, y: e.clientY, t: now });
      while (ptr.trail.length > 2 && now - ptr.trail[0].t > 90) ptr.trail.shift();
      scoop(.016, Math.min(moved, 30)); kick(); return;
    }
    if (men.length && motion.matches) kick();
    if (e.pointerType === 'mouse' && now - hoverAt > 60) { hoverAt = now; root.classList.toggle('ab-snow-grab', !!hit(e.clientX, e.clientY, false)); }
  }
  window.addEventListener('pointerdown', onDown, true);
  window.addEventListener('pointermove', onMove, { passive: true });
  window.addEventListener('pointerup', () => release(false), true);
  window.addEventListener('pointercancel', () => release(true), true);
  window.addEventListener('blur', () => release(true));
  window.addEventListener('click', e => { if (performance.now() < swallowClick) { swallowClick = 0; e.preventDefault(); e.stopPropagation(); } }, true);
  // While holding snow a finger must not scroll the page.
  const block = e => { if (held && e.cancelable) e.preventDefault(); };
  window.addEventListener('touchstart', block, { passive: false, capture: true });
  window.addEventListener('touchmove', block, { passive: false, capture: true });
  document.addEventListener('scroll', () => { measureAt = 0; }, { passive: true, capture: true });
  window.addEventListener('resize', () => { measureAt = 0; kick(); }, { passive: true });
  document.addEventListener('visibilitychange', () => { if (document.hidden) { release(true); store(); cancelAnimationFrame(raf); raf = 0; } else kick(); });
  window.addEventListener('pagehide', store);
  window.addEventListener('pageshow', kick);
  setInterval(() => { if (!document.hidden) { if (visible) store(); if (root.classList.contains('ab-winter-on') && !raf && motion.matches) kick(); } }, 4000);
  if (motion.addEventListener) motion.addEventListener('change', () => { seedFlakes(); kick(); });
  window.AppleBookSnow = { redraw: () => { capDirty = true; kick(); }, state: () => ({ balls: balls.length, snowmen: men.length, visible, width: box.w, flakes: flakes.length }) };
  kick();
})();
