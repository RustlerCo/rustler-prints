/* Rustler Collective: see it on your wall.

   A visitor adds a photo of their room, marks something of a known length on the wall
   (a sheet of A4, a door, anything they measured), and the page shows a print on that
   wall at its real size. They can swap prints, sizes and frames, save the picture, or
   carry their choice straight into the enquiry form.

   The photo is read in the visitor's own browser. Nothing in this file sends it anywhere.

   The prints, sizes, prices and frames are read from the page itself (the print cards and
   the enquiry form), so this tool cannot drift out of step with what the page says. */
(function () {
  'use strict';

  var dlg = document.getElementById('wall-view');
  var form = document.getElementById('print-form');
  if (!dlg || !form || typeof dlg.showModal !== 'function' || !window.PointerEvent || !window.URL || !URL.createObjectURL) return;
  var probe = document.createElement('canvas');
  if (!probe.getContext || !probe.getContext('2d') || !probe.toBlob) return;

  // A hidden test. When the page is marked data-private="wall=test", the tool only switches on
  // at an address that ends with that tag (…/?wall=test). Everyone else sees the page as it was.
  // The mark is added by tools/build_public_prints.py (WALL_PRIVATE), never by hand.
  var gate = dlg.getAttribute('data-private');
  if (gate && location.search.slice(1).split('&').indexOf(gate) < 0) return;

  var MAX_SIDE = 2000;   // the photo is worked on at this size at most, which keeps phones quick
  var FRAME_CM = 2;      // width of the drawn frame edge. A stand-in until the real frames are measured.
  var BORDER_CM = 2.5;   // least white paper around the picture when a white border is chosen. A stand-in until Tom gives the real width.
  var PAPER = '#FAF8F2'; // the paper's white
  var ZOOM = 3;          // how far the round magnifier enlarges
  var FILE_NAME = 'rustler-collective-on-my-wall.jpg';

  function all(sel, root) { return Array.prototype.slice.call((root || dlg).querySelectorAll(sel)); }
  function one(sel, root) { return (root || dlg).querySelector(sel); }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }

  /* ---------- what the page sells, read from the page ---------- */

  var prints = all('article.print[id^="print-"]', document).map(function (card) {
    var num = card.id.slice(6), value = 'Print ' + num;
    var radio = one('input[name="print"][value="' + value + '"]', form);
    if (!radio) return null;
    var thumb = radio.parentNode.querySelector('img');
    var switches = all('.v', card), versions = [];
    function add(name, img) {
      if (img) versions.push({ name: name, src: img.getAttribute('src'), w: +img.getAttribute('width') || 3, h: +img.getAttribute('height') || 4 });
    }
    if (switches.length > 1) {
      add(switches[0].value, one('.frame .img-c', card));
      add(switches[1].value, one('.frame .img-b', card));
    } else {
      var img = one('.frame img', card);
      add(radio.getAttribute('data-only') || (img && /-bw/.test(img.getAttribute('src')) ? 'Black and white' : 'Colour'), img);
    }
    if (!versions.length) return null;
    var h = one('h3', card), title = h ? h.textContent.replace(/\s+/g, ' ').trim() : '';   // the print's title, shown to the visitor. "Print 01" stays the name the form sends.
    return { value: value, title: title || value, num: num, card: card, thumb: thumb ? thumb.getAttribute('src') : versions[0].src, versions: versions };
  }).filter(Boolean);

  var sizes = all('input[name="size"][data-price]', form).map(function (i) {
    var m = i.value.match(/(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)\s*cm/i);
    if (!m) return null;
    return { value: i.value, short: Math.min(+m[1], +m[2]), long: Math.max(+m[1], +m[2]), price: +i.getAttribute('data-price'), label: m[1] + ' × ' + m[2] + ' cm' };
  }).filter(Boolean);

  var frames = [{ value: '', label: 'No frame', colour: '' }].concat(all('input[name="frame"]', form).map(function (i) {
    var sw = i.parentNode.querySelector('.swatch');
    return { value: i.value, label: i.value.replace(/\s*frame$/i, ''), colour: (sw && sw.style.backgroundColor) || '#333' };
  }));

  // white border or edge to edge: the two real choices from the enquiry form ("Not sure yet" is not something to draw)
  var borders = all('input[name="border"]', form).filter(function (i) { return !/not sure/i.test(i.value); }).map(function (i) {
    return { value: i.value, white: /border/i.test(i.value) };
  });
  var edge = borders.filter(function (x) { return !x.white; })[0] || null;

  if (!prints.length || !sizes.length) return;

  /* ---------- the pieces of the tool ---------- */

  var steps = all('.wv-step'), count = one('.wv-count'), body = one('.wv-body');
  var file = one('#wv-file'), pickLabel = one('label[for="wv-file"]'), pickText = pickLabel.textContent, keep = one('[data-wv-keep]');
  var mStage = one('[data-stage="measure"]'), pStage = one('[data-stage="place"]');
  var dots = { a: one('[data-dot="a"]'), b: one('[data-dot="b"]') };
  var lines = all('.wv-line line'), loupe = one('.wv-loupe');
  var refs = all('input[name="wv-ref"]'), how = one('[data-wv-how]');
  var cmInput = one('#wv-cm'), cmField = one('.wv-cm'), readout = one('.wv-readout');
  var pEl = one('.wv-print'), pSheet = one('.wv-print .sheet'), pImg = one('.wv-print img'), summary = one('.wv-summary'), versionSet = one('[data-wv-versions]');
  var resImg = one('.wv-result img'), dl = one('[data-wv-download]'), shareBtn = one('[data-wv-share]');

  var state = {
    work: null, w: 0, h: 0, shown: '',            // the photo, as a canvas, and the address of the copy on screen
    a: { x: .5, y: .4 }, b: { x: .5, y: .6 },     // the two dots, as fractions of the photo
    pxPerCm: 0,                                    // photo pixels to one centimetre of wall
    print: prints[0], version: 0, size: sizes[Math.min(1, sizes.length - 1)], frame: frames[0],
    border: edge || borders[0] || null, borderPicked: false,   // edge to edge until the visitor chooses
    cx: .5, cy: .42,                               // centre of the print, as fractions of the photo
    result: '', shareFile: null
  };
  var current = 1;

  loupe.width = loupe.height = 264;                // drawn at twice its screen size so it stays sharp

  /* ---------- steps, opening and closing ---------- */

  function show(n) {
    current = n;
    steps.forEach(function (s) { s.hidden = +s.getAttribute('data-step') !== n; });
    count.textContent = n > 3 ? 'Your picture' : 'Step ' + n + ' of 3';
    body.scrollTop = 0;
    if (n === 1) keep.hidden = !state.work;
    if (n === 2) drawMeasure();
    if (n === 3) drawPlace();
    var h = one('.wv-step[data-step="' + n + '"] h2');
    if (h) { try { h.focus({ preventScroll: true }); } catch (e) { h.focus(); } }
  }

  function oops(n, msg) {
    var box = one('[data-wv-error="' + n + '"]');
    if (typeof msg === 'string') box.textContent = msg;
    box.hidden = !msg;
  }

  // A print whose edition has sold out (the page's edition counter marks its card) is not offered here either.
  function soldOut(p) { return p.card.classList.contains('sold-out'); }
  function offer() {
    printInputs.forEach(function (i, n) { i.disabled = soldOut(prints[n]); i.parentNode.hidden = i.disabled; });
    if (!soldOut(state.print)) return;
    var next = prints.filter(function (p) { return !soldOut(p); })[0];
    if (next) choosePrint(next);
  }

  function open() {
    offer();
    dlg.showModal();
    document.documentElement.classList.add('wv-open');
    show(state.work ? (state.pxPerCm ? 3 : 2) : 1);
  }

  function unlock() { document.documentElement.classList.remove('wv-open'); loupe.hidden = true; }
  function shut() { dlg.close(); unlock(); }
  dlg.addEventListener('close', unlock);            // also covers the Escape key
  all('[data-wv-close]').forEach(function (b) { b.addEventListener('click', shut); });

  all('[data-wv-go]').forEach(function (b) {
    b.addEventListener('click', function () {
      var n = +b.getAttribute('data-wv-go');
      if (n === 3 && current === 2 && !setScale()) return;
      show(n);
    });
  });

  // the buttons on the page that open the tool. They stay hidden unless this script is running.
  all('[data-wall-open]', document).forEach(function (btn) {
    btn.hidden = false;
    btn.addEventListener('click', function () {
      var want = btn.getAttribute('data-wall-open');
      var p = want && prints.filter(function (x) { return x.value === want; })[0];
      if (p) {
        var showing = one('.v:checked', p.card);     // carry across the version the card is showing
        choosePrint(p, showing ? showing.value : '');
      }
      open();
    });
  });
  var cta = document.querySelector('[data-wall-cta]');
  if (cta) cta.hidden = false;
  document.documentElement.classList.add('wall-on');   // lets the page lay out the extra buttons

  /* ---------- step 1: the photo ---------- */

  function opening(on) {
    pickLabel.textContent = on ? 'Opening your photo…' : pickText;
    pickLabel.classList.toggle('busy', on);
  }

  file.addEventListener('change', function () {
    var f = file.files && file.files[0];
    if (!f) return;
    oops(1, false);
    opening(true);
    var url = URL.createObjectURL(f), img = new Image();
    function fail() { URL.revokeObjectURL(url); file.value = ''; opening(false); oops(1, true); }
    img.onerror = fail;
    img.onload = function () {
      var W = img.naturalWidth, H = img.naturalHeight;
      if (!W || !H) return fail();
      var k = Math.min(1, MAX_SIDE / Math.max(W, H));
      var c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(W * k)); c.height = Math.max(1, Math.round(H * k));
      try { c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); } catch (e) { return fail(); }
      URL.revokeObjectURL(url);
      file.value = '';                               // so choosing the same photo again still counts
      c.toBlob(function (blob) {
        if (!blob) { opening(false); return oops(1, true); }
        if (state.shown) URL.revokeObjectURL(state.shown);
        state.work = c; state.w = c.width; state.h = c.height;
        state.shown = URL.createObjectURL(blob);
        state.a = { x: .5, y: .4 }; state.b = { x: .5, y: .6 };
        state.pxPerCm = 0; state.cx = .5; state.cy = .42;
        var ar = (state.w / state.h).toFixed(4);
        [mStage, pStage].forEach(function (s) { s.style.setProperty('--ar', ar); s.querySelector('img').src = state.shown; });
        opening(false);
        show(2);
      }, 'image/jpeg', .9);
    };
    img.src = url;
  });

  /* ---------- step 2: how big things are ---------- */

  function reading() {
    var dx = (state.a.x - state.b.x) * state.w, dy = (state.a.y - state.b.y) * state.h;
    var px = Math.sqrt(dx * dx + dy * dy), cm = parseFloat(cmInput.value);
    return { px: px, cm: cm, cmOk: isFinite(cm) && cm >= 5 && cm <= 1000, close: px < Math.max(state.w, state.h) * .015 };
  }

  function metres(cm) { return cm >= 100 ? (Math.round(cm / 10) / 10).toFixed(1) + ' m' : Math.round(cm) + ' cm'; }

  function drawMeasure() {
    ['a', 'b'].forEach(function (k) { dots[k].style.left = state[k].x * 100 + '%'; dots[k].style.top = state[k].y * 100 + '%'; });
    lines.forEach(function (l) {
      l.setAttribute('x1', state.a.x * 100); l.setAttribute('y1', state.a.y * 100);
      l.setAttribute('x2', state.b.x * 100); l.setAttribute('y2', state.b.y * 100);
    });
    var m = reading();
    readout.textContent = (m.cmOk && !m.close && state.w)
      ? 'By that measure your photo shows about ' + metres(state.w / (m.px / m.cm)) + ' of wall, side to side. If that sounds wrong, check the dots.'
      : '';
  }

  function drawLoupe(k) {
    var p = state[k], L = loupe.width, ctx = loupe.getContext('2d'), r = mStage.getBoundingClientRect();
    if (!state.work || !r.width) return;
    var half = (132 / 2) / (ZOOM * (r.width / state.w));     // half the side of the patch of photo shown, in photo pixels
    var sx = p.x * state.w - half, sy = p.y * state.h - half, side = half * 2;
    ctx.fillStyle = '#1F211C'; ctx.fillRect(0, 0, L, L);
    // keep the patch inside the photo: some browsers draw nothing if it hangs off the edge
    var x0 = Math.max(0, sx), y0 = Math.max(0, sy), x1 = Math.min(state.w, sx + side), y1 = Math.min(state.h, sy + side);
    if (x1 > x0 && y1 > y0) ctx.drawImage(state.work, x0, y0, x1 - x0, y1 - y0, (x0 - sx) / side * L, (y0 - sy) / side * L, (x1 - x0) / side * L, (y1 - y0) / side * L);
    var c = L / 2;
    [['rgba(0,0,0,.65)', 6], ['#fff', 2]].forEach(function (pen) {
      ctx.strokeStyle = pen[0]; ctx.lineWidth = pen[1]; ctx.beginPath();
      ctx.moveTo(c - 44, c); ctx.lineTo(c - 10, c); ctx.moveTo(c + 10, c); ctx.lineTo(c + 44, c);
      ctx.moveTo(c, c - 44); ctx.lineTo(c, c - 10); ctx.moveTo(c, c + 10); ctx.lineTo(c, c + 44);
      ctx.stroke();
    });
    loupe.classList.toggle('right', p.x < .5 && p.y < .5);   // sit in the corner the finger is not in
    loupe.hidden = false;
  }

  function drag(move, end) {
    function up() {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
      if (end) end();
    }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  }

  ['a', 'b'].forEach(function (k) {
    var dot = dots[k];
    dot.addEventListener('pointerdown', function (e) {
      if (e.button) return;
      e.preventDefault();
      try { dot.focus({ preventScroll: true }); } catch (err) { dot.focus(); }
      var r = mStage.getBoundingClientRect();
      var offX = e.clientX - (r.left + state[k].x * r.width), offY = e.clientY - (r.top + state[k].y * r.height);
      drag(function (ev) {
        var q = mStage.getBoundingClientRect();
        if (!q.width || !q.height) return;
        state[k].x = clamp((ev.clientX - offX - q.left) / q.width, 0, 1);
        state[k].y = clamp((ev.clientY - offY - q.top) / q.height, 0, 1);
        oops(2, false); drawMeasure(); drawLoupe(k);
      }, function () { loupe.hidden = true; });
      drawLoupe(k);
    });
    dot.addEventListener('keydown', function (e) {
      var d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (!d) return;
      e.preventDefault();
      var s = e.shiftKey ? .02 : .002;
      state[k].x = clamp(state[k].x + d[0] * s, 0, 1); state[k].y = clamp(state[k].y + d[1] * s, 0, 1);
      oops(2, false); drawMeasure(); drawLoupe(k);
    });
    dot.addEventListener('blur', function () { loupe.hidden = true; });
  });

  refs.forEach(function (r) {
    r.addEventListener('change', function () {
      how.textContent = r.getAttribute('data-how');
      cmInput.value = r.value;
      cmField.hidden = r.hasAttribute('data-fixed');   // a sheet of A4 is always 29.7 cm, so there is nothing to type
      cmField.classList.remove('invalid');
      if (!r.value) cmInput.focus();
      drawMeasure();
    });
  });
  cmInput.addEventListener('input', function () {
    if (reading().cmOk) cmField.classList.remove('invalid');
    drawMeasure();
  });

  function setScale() {
    var m = reading();
    cmField.classList.toggle('invalid', !m.cmOk);
    if (!m.cmOk) { cmInput.focus(); return false; }
    if (m.close) { oops(2, 'The two dots are almost on top of each other. Drag one to each end of what you measured.'); return false; }
    oops(2, false);
    state.pxPerCm = m.px / m.cm;
    return true;
  }

  /* ---------- step 3: the print on the wall ---------- */

  var cache = {};
  function picture(v) {       // the print's image, loaded once and kept
    if (!cache[v.src]) {
      var i = new Image();
      i.onload = function () { v.w = i.naturalWidth; v.h = i.naturalHeight; if (current === 3) drawPlace(); };
      i.src = v.src;
      cache[v.src] = i;
    }
    return cache[v.src];
  }

  function sheet() {          // the paper in centimetres, turned to suit the picture
    var v = state.print.versions[state.version];
    return v.w > v.h ? { w: state.size.long, h: state.size.short } : { w: state.size.short, h: state.size.long };
  }
  function box() {            // the print with its frame, in photo pixels
    var p = sheet(), f = state.frame.value ? FRAME_CM : 0, k = state.pxPerCm;
    return { w: (p.w + 2 * f) * k, h: (p.h + 2 * f) * k, f: f * k };
  }

  function onSheet() {        // where the picture sits on the paper, as fractions of the sheet
    if (!state.border || !state.border.white) return { x: 0, y: 0, w: 1, h: 1 };   // edge to edge: it fills the paper and the overhang is trimmed
    var v = state.print.versions[state.version], p = sheet();
    var k = Math.min((p.w - 2 * BORDER_CM) / v.w, (p.h - 2 * BORDER_CM) / v.h), w = v.w * k, h = v.h * k;   // the whole picture, with white paper all round
    return { x: (p.w - w) / 2 / p.w, y: (p.h - h) / 2 / p.h, w: w / p.w, h: h / p.h };
  }

  function describe() {
    var v = state.print.versions[state.version];
    return [state.print.title, v.name, state.size.label].concat(state.border ? [state.border.value] : [], [state.frame.value || 'No frame']);
  }

  function drawPlace() {
    if (!state.pxPerCm) return;
    var v = state.print.versions[state.version], b = box();
    var wf = b.w / state.w, hf = b.h / state.h;
    state.cx = wf < 1 ? clamp(state.cx, wf / 2, 1 - wf / 2) : .5;      // keep it on the photo
    state.cy = hf < 1 ? clamp(state.cy, hf / 2, 1 - hf / 2) : .5;
    pEl.style.left = (state.cx - wf / 2) * 100 + '%'; pEl.style.top = (state.cy - hf / 2) * 100 + '%';
    pEl.style.width = wf * 100 + '%'; pEl.style.height = hf * 100 + '%';
    pEl.style.background = state.frame.colour || 'transparent';
    pEl.classList.toggle('framed', !!state.frame.value);
    pSheet.style.left = b.f / b.w * 100 + '%'; pSheet.style.top = b.f / b.h * 100 + '%';
    pSheet.style.width = (1 - 2 * b.f / b.w) * 100 + '%'; pSheet.style.height = (1 - 2 * b.f / b.h) * 100 + '%';
    var pic = onSheet();
    pImg.style.left = pic.x * 100 + '%'; pImg.style.top = pic.y * 100 + '%';
    pImg.style.width = pic.w * 100 + '%'; pImg.style.height = pic.h * 100 + '%';
    if (pImg.getAttribute('src') !== v.src) pImg.setAttribute('src', v.src);
    picture(v);

    var d = describe();
    summary.textContent = '';
    summary.appendChild(el('span', 'what', d.join(' · ')));
    var price = el('span', 'cost');
    price.appendChild(el('strong', '', '$' + state.size.price));
    price.appendChild(document.createTextNode(' for the print. ' + (state.frame.value ? 'The frame and delivery are' : 'Delivery is') + ' quoted in Tom’s reply.'));
    summary.appendChild(price);
    versionSet.hidden = state.print.versions.length < 2;
    sync();
  }

  function choosePrint(p, versionName) {
    var keepName = versionName || state.print.versions[state.version].name;
    state.print = p;
    state.version = 0;
    p.versions.forEach(function (v, i) { if (v.name === keepName) state.version = i; });
    buildVersions();
  }

  // the choices: built once from what the page offers
  function pill(holder, name, label, swatch, onPick) {
    var l = el('label', 'pill'), i = el('input'), s = el('span');
    i.type = 'radio'; i.name = name;
    if (swatch) { var sw = el('i', 'sw'); sw.style.background = swatch; s.appendChild(sw); }
    s.appendChild(document.createTextNode(label));
    l.appendChild(i); l.appendChild(s); holder.appendChild(l);
    i.addEventListener('change', function () { if (i.checked) { onPick(); drawPlace(); } });
    return i;
  }

  var printInputs = [], versionInputs = [], sizeInputs = [], borderInputs = [], frameInputs = [];
  (function () {
    var holder = one('[data-wv-pick="print"]');
    prints.forEach(function (p) {
      var l = el('label', 'wv-thumb'), i = el('input'), pic = el('span', 'pic'), img = el('img');
      i.type = 'radio'; i.name = 'wv-print';
      img.src = p.thumb; img.alt = ''; img.loading = 'lazy';
      pic.appendChild(img);
      l.appendChild(i); l.appendChild(pic); l.appendChild(el('span', 'n', p.num));
      i.setAttribute('aria-label', p.title === p.value ? p.value : p.value + ', ' + p.title);
      holder.appendChild(l);
      i.addEventListener('change', function () { if (i.checked) { choosePrint(p); drawPlace(); } });
      printInputs.push(i);
    });
    var sh = one('[data-wv-pick="size"]');
    sizes.forEach(function (s) { sizeInputs.push(pill(sh, 'wv-size', s.label, '', function () { state.size = s; })); });
    var bh = one('[data-wv-pick="border"]');
    borders.forEach(function (x) { borderInputs.push(pill(bh, 'wv-border', x.value, '', function () { state.border = x; state.borderPicked = true; })); });
    one('[data-wv-borders]').hidden = borders.length < 2;
    var fh = one('[data-wv-pick="frame"]');
    frames.forEach(function (f) { frameInputs.push(pill(fh, 'wv-frame', f.label, f.colour, function () { state.frame = f; })); });
  })();

  function buildVersions() {
    var holder = one('[data-wv-pick="version"]');
    holder.textContent = ''; versionInputs = [];
    state.print.versions.forEach(function (v, idx) {
      versionInputs.push(pill(holder, 'wv-version', v.name === 'Black and white' ? 'Black & white' : v.name, '', function () { state.version = idx; }));
    });
    sync();
  }
  function sync() {           // make the chosen pills match what is on the wall
    printInputs.forEach(function (i, n) { i.checked = prints[n] === state.print; });
    versionInputs.forEach(function (i, n) { i.checked = n === state.version; });
    sizeInputs.forEach(function (i, n) { i.checked = sizes[n] === state.size; });
    borderInputs.forEach(function (i, n) { i.checked = borders[n] === state.border; });
    frameInputs.forEach(function (i, n) { i.checked = frames[n] === state.frame; });
  }
  buildVersions();

  pEl.addEventListener('pointerdown', function (e) {
    if (e.button) return;
    e.preventDefault();
    try { pEl.focus({ preventScroll: true }); } catch (err) { pEl.focus(); }
    var r = pStage.getBoundingClientRect();
    var offX = e.clientX - (r.left + state.cx * r.width), offY = e.clientY - (r.top + state.cy * r.height);
    pEl.classList.add('moving');
    drag(function (ev) {
      var q = pStage.getBoundingClientRect();
      if (!q.width || !q.height) return;
      state.cx = (ev.clientX - offX - q.left) / q.width;
      state.cy = (ev.clientY - offY - q.top) / q.height;
      drawPlace();
    }, function () { pEl.classList.remove('moving'); });
  });
  pEl.addEventListener('keydown', function (e) {
    var d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!d) return;
    e.preventDefault();
    var s = e.shiftKey ? .05 : .01;
    state.cx += d[0] * s; state.cy += d[1] * s;
    drawPlace();
  });

  /* ---------- carry the choice into the enquiry form ---------- */

  function setRadio(name, value) {
    var hit = null;
    all('input[name="' + name + '"]', form).forEach(function (r) { r.checked = r.value === value; if (r.checked) hit = r; });
    return hit;
  }

  all('[data-wv-enquire]').forEach(function (b) {
    b.addEventListener('click', function () {
      var v = state.print.versions[state.version];
      var chosen = setRadio('print', state.print.value);
      if (chosen) chosen.dispatchEvent(new Event('change', { bubbles: true }));   // lets the form clear its own "pick a print" warning
      setRadio('version', v.name);
      setRadio('size', state.size.value);
      if (state.borderPicked) setRadio('border', state.border.value);   // only if they chose one here: a default is not a choice
      all('input[name="frame"]', form).forEach(function (c) { c.checked = c.value === state.frame.value; });
      var notes = form.elements.notes, line = 'I tried this on my wall with the wall preview.';
      if (notes && !notes.value.trim()) notes.value = line;
      shut();
      var section = document.getElementById('enquire'), title = document.getElementById('enquire-title');
      // jump, do not glide: the visitor has just left a full-screen view and should land on the form
      if (section) { try { section.scrollIntoView({ behavior: 'instant', block: 'start' }); } catch (err) { section.scrollIntoView(); } }
      if (title) { try { title.focus({ preventScroll: true }); } catch (err) { title.focus(); } }
    });
  });

  /* ---------- save the picture ---------- */

  function compose(done) {
    var v = state.print.versions[state.version], img = picture(v);
    if (!img.complete || !img.naturalWidth) {
      var again = function () { img.removeEventListener('load', again); compose(done); };
      img.addEventListener('load', again);
      img.addEventListener('error', function () { done(null); });
      return;
    }
    var W = state.w, H = state.h, b = box();
    var fs = clamp(Math.round(W * .021), 13, 30), pad = Math.round(fs * 1.1), bar = Math.round(fs * 3.7);
    var c = document.createElement('canvas'); c.width = W; c.height = H + bar;
    var ctx = c.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(state.work, 0, 0);

    var x = state.cx * W - b.w / 2, y = state.cy * H - b.h / 2;
    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();                 // the print never runs into the caption
    ctx.shadowColor = 'rgba(0,0,0,.42)'; ctx.shadowBlur = Math.max(6, b.w * .07); ctx.shadowOffsetY = Math.max(3, b.w * .03);
    ctx.fillStyle = state.frame.colour || PAPER;
    ctx.fillRect(x, y, b.w, b.h);
    ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
    var ix = x + b.f, iy = y + b.f, iw = b.w - 2 * b.f, ih = b.h - 2 * b.f;
    ctx.fillStyle = PAPER; ctx.fillRect(ix, iy, iw, ih);                                         // the paper
    var pic = onSheet(), px = ix + pic.x * iw, py = iy + pic.y * ih, pw = pic.w * iw, ph = pic.h * ih;
    var k = Math.max(pw / img.naturalWidth, ph / img.naturalHeight), sw = pw / k, sh = ph / k;   // fill that box, trimming any overhang evenly
    ctx.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh, px, py, pw, ph);
    if (b.f) {
      ctx.lineWidth = Math.max(1, b.f * .08);
      ctx.strokeStyle = 'rgba(0,0,0,.28)'; ctx.strokeRect(ix, iy, iw, ih);
      ctx.strokeStyle = 'rgba(0,0,0,.2)'; ctx.strokeRect(x + ctx.lineWidth / 2, y + ctx.lineWidth / 2, b.w - ctx.lineWidth, b.h - ctx.lineWidth);
    }
    ctx.restore();

    // caption: what is on the wall, and where it came from
    ctx.fillStyle = '#292B23'; ctx.fillRect(0, H, W, bar);
    ctx.fillStyle = '#F5EFDF'; ctx.textBaseline = 'alphabetic';
    function line(text, size, yy, alpha) {
      var s = size;
      do { ctx.font = '600 ' + s + 'px ui-monospace, "SF Mono", Menlo, "Courier New", monospace'; s -= 1; } while (ctx.measureText(text).width > W - 2 * pad && s > 8);
      ctx.globalAlpha = alpha; ctx.fillText(text, pad, yy); ctx.globalAlpha = 1;
    }
    var site = dlg.getAttribute('data-site') || '';
    line(describe().join(' · '), fs, H + Math.round(fs * 1.6), 1);
    line('Rustler Collective' + (site ? ' · ' + site : '') + ' · a guide to size, not an exact match', Math.round(fs * .78), H + Math.round(fs * 2.95), .78);

    try { c.toBlob(function (blob) { done(blob); }, 'image/jpeg', .92); } catch (e) { done(null); }
  }

  one('[data-wv-save]').addEventListener('click', function () {
    var btn = this, label = btn.textContent;
    oops(3, false);
    btn.disabled = true; btn.textContent = 'Making your picture…';
    compose(function (blob) {
      btn.disabled = false; btn.textContent = label;
      if (!blob) return oops(3, true);
      if (state.result) URL.revokeObjectURL(state.result);
      state.result = URL.createObjectURL(blob);
      resImg.src = state.result;
      dl.href = state.result; dl.setAttribute('download', FILE_NAME);
      state.shareFile = null; shareBtn.hidden = true;
      try {
        var f = new File([blob], FILE_NAME, { type: 'image/jpeg' });
        if (navigator.canShare && navigator.canShare({ files: [f] })) { state.shareFile = f; shareBtn.hidden = false; }
      } catch (e) {}
      show(4);
    });
  });
  shareBtn.addEventListener('click', function () {
    if (!state.shareFile || !navigator.share) return;
    navigator.share({ files: [state.shareFile], title: 'Rustler Collective print on my wall' }).catch(function () {});
  });
})();
