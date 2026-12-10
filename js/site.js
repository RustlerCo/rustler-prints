/* Rustler Collective draft — small, dependency-free. */
(function () {
  // Mobile navigation toggle
  var toggle = document.querySelector('.nav-toggle');
  var nav = document.getElementById('site-nav');
  if (toggle && nav) {
    toggle.addEventListener('click', function () {
      var open = nav.classList.toggle('open');
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && nav.classList.contains('open')) { toggle.click(); toggle.focus(); }
    });
  }

  // ---- Shared helpers ------------------------------------------------
  function prefersReducedMotion() { return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches; }
  function validEmail(v) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim()); }
  function setInvalid(el, bad) {
    var wrap = el.closest('.field') || el.closest('.fieldset');
    if (wrap) wrap.classList.toggle('invalid', bad);
    if (el.setAttribute) el.setAttribute('aria-invalid', bad ? 'true' : 'false');
    return !bad;
  }
  function clearInvalid(wrap) { if (wrap) wrap.classList.remove('invalid'); }
  function picked(form, name) {
    return Array.prototype.slice.call(form.querySelectorAll('[name=' + name + ']:checked')).map(function (c) { return c.value; });
  }
  function val(form, n) { var el = form.elements[n]; return el && el.value ? el.value.trim() : ''; }
  // Where a form sends to, or '' if nothing is connected yet (a service that needs a key counts only once the key is in).
  function sendTarget(form) {
    var endpoint = form.getAttribute('data-endpoint') || '', key = form.getAttribute('data-key') || '';
    if (form.hasAttribute('data-key') && !key) endpoint = '';
    return { endpoint: endpoint, key: key };
  }
  // POST a form's fields. Resolves when the service says it took them, rejects otherwise.
  function postForm(endpoint, data) {
    var body = data;
    if (/script\.google\.com/.test(endpoint)) {  // the studio's own mailer reads plain form fields
      body = new URLSearchParams();
      data.forEach(function (v, k) { body.append(k, v); });
    }
    var opts = { method: 'POST', body: body, headers: { 'Accept': 'application/json' } }, timer;
    if (window.AbortController) {            // give up after 30 seconds instead of leaving "Sending…" on screen forever
      var stop = new AbortController(); opts.signal = stop.signal;
      timer = setTimeout(function () { stop.abort(); }, 30000);
    }
    return fetch(endpoint, opts)
      .then(function (r) {
        clearTimeout(timer);
        if (!r.ok) throw new Error(String(r.status));
        // Web3Forms answers 200 even when it refuses a message, with success:false in the body
        return r.json ? r.json().then(function (b) { if (b && b.success === false) throw new Error(b.message || 'refused'); }, function () {}) : null;
      });
  }

  // ------------------------------------------------------------------
  // Send-and-finish, shared by the brief form and the print enquiry.
  //
  // If data-endpoint is set (Formspree, Basin, the host's own form handler)
  // the message is POSTed there. If it is empty, the message is handed to
  // the visitor's mail app addressed to the studio and the page says so,
  // with a copy button in case the mail app did not open. Without
  // JavaScript the form itself posts to mailto:, so it never goes nowhere.
  //
  // cfg: validate() -> bool, compose() -> text, subject() -> text, onFinish()
  // ------------------------------------------------------------------
  function wireEnquiry(form, cfg) {
    var box = form.closest('.brief');
    var done = box.querySelector('.brief-done');
    var toEmail = form.getAttribute('data-to') || '';
    var state = { finished: false };

    function mailtoHref(text) {
      return 'mailto:' + toEmail + '?subject=' + encodeURIComponent(cfg.subject()) + '&body=' + encodeURIComponent(text);
    }

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var hp = form.querySelector('.hp input');
      if (hp && hp.value) return; // honeypot filled: silently drop
      if (!cfg.validate()) return;

      var text = cfg.compose();
      var btn = form.querySelector('button[type=submit]');
      var label = btn.textContent;
      var endpoint = form.getAttribute('data-endpoint') || ''; // read at send time so it can be set after load
      // A service that needs a key (data-key is present) is only used once the key is filled in.
      // Until then the form falls back to the visitor's mail app, exactly as before.
      var key = sendTarget(form).key;
      endpoint = sendTarget(form).endpoint;

      if (endpoint) {
        btn.disabled = true; btn.textContent = 'Sending…';
        var data = new FormData(form);
        data.delete('website');                       // the spam trap is not part of the message
        if (key) data.append('access_key', key);      // Web3Forms
        data.append('subject', cfg.subject());        // Web3Forms
        data.append('_subject', cfg.subject());       // Formspree and Basin use this name instead
        data.append('from_name', 'Rustler Collective website');
        data.append('message', text);                 // the whole enquiry as one readable block
        if (cfg.extra) { var ex = cfg.extra(); Object.keys(ex).forEach(function (k) { data.set(k, ex[k]); }); }
        var fail = form.querySelector('.send-fail');
        if (fail) fail.hidden = true;
        postForm(endpoint, data)
          .then(function () { finish('sent', text); })
          .catch(function () {
            btn.disabled = false; btn.textContent = label;
            if (fail) { fail.hidden = false; fail.scrollIntoView({ block: 'nearest' }); }   // say so, and let them try again
            else { window.location.href = mailtoHref(text); finish('mail', text); }
          });
      } else {
        window.location.href = mailtoHref(text);
        finish('mail', text);
      }
    });

    function finish(mode, text) {
      state.finished = true;
      if (cfg.onFinish) cfg.onFinish();
      box.classList.add('sent');
      done.setAttribute('data-mode', mode);
      var refLine = box.querySelector('.done-ref');
      if (refLine) {
        var r = mode === 'sent' && cfg.reference ? cfg.reference() : '';
        refLine.hidden = !r;
        if (r) refLine.querySelector('strong').textContent = r;
      }
      if (mode === 'mail') {
        box.querySelector('.brief-text').textContent = text;
        box.querySelector('.mail-again').setAttribute('href', mailtoHref(text));
      }
      box.scrollIntoView({ block: 'start', behavior: 'instant' });
      done.focus({ preventScroll: true });
      if (cfg.onFinish) cfg.onFinish(); // again: a blur after the focus change can fire a late change event
    }

    var copyBtn = box.querySelector('.copy-brief');
    if (copyBtn) {
      var copyLabel = copyBtn.textContent;
      copyBtn.addEventListener('click', function () {
        var pre = box.querySelector('.brief-text');
        var ok = function () { copyBtn.textContent = 'Copied'; setTimeout(function () { copyBtn.textContent = copyLabel; }, 2500); };
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(pre.textContent).then(ok, fallbackCopy);
        else fallbackCopy();
        function fallbackCopy() {
          var r = document.createRange(); r.selectNodeContents(pre);
          var s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
          try { document.execCommand('copy'); ok(); } catch (err) { copyBtn.textContent = 'Select and copy the text above'; }
        }
      });
    }
    return state;
  }

  // ------------------------------------------------------------------
  // The brief: a three-step enquiry form on the contact page.
  // Without JavaScript every step shows at once. With it: one step at a
  // time, inline validation, autosave, a summary of what has been chosen.
  // ------------------------------------------------------------------
  var briefForm = document.getElementById('brief-form');
  if (briefForm) setupBrief(briefForm);

  function setupBrief(form) {
    var box = form.closest('.brief');
    var panels = Array.prototype.slice.call(form.querySelectorAll('.step-panel'));
    var dots = Array.prototype.slice.call(box.querySelectorAll('.brief-progress li'));
    var count = box.querySelector('.brief-count');
    var summary = document.getElementById('brief-summary');
    var STORE = 'rc-brief-draft';
    var current = 0;
    var state;

    function show(i, focusHeading) {
      current = Math.max(0, Math.min(i, panels.length - 1));
      panels.forEach(function (p, idx) { p.hidden = idx !== current; });
      dots.forEach(function (d, idx) {
        d.classList.toggle('done', idx < current);
        if (idx === current) d.setAttribute('aria-current', 'step'); else d.removeAttribute('aria-current');
      });
      if (count) count.textContent = 'Step ' + (current + 1) + ' of ' + panels.length;
      if (current === panels.length - 1) buildSummary();
      if (focusHeading) {
        var h = panels[current].querySelector('h2');
        if (box.getBoundingClientRect().top < 0) box.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
        if (h) h.focus({ preventScroll: true });
      }
    }

    form.addEventListener('click', function (e) {
      var t = e.target.closest('button');
      if (!t) return;
      if (t.classList.contains('next')) { if (validateStep(current)) show(current + 1, true); }
      if (t.classList.contains('back')) show(current - 1, true);
    });

    // Enter in a text field moves to the next step instead of submitting early.
    form.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      var t = e.target;
      if (t.tagName === 'TEXTAREA' || t.type === 'submit' || t.type === 'button') return;
      if (current < panels.length - 1) { e.preventDefault(); if (validateStep(current)) show(current + 1, true); }
    });

    // "Not sure yet" clears the others, and picking anything else clears it.
    var making = Array.prototype.slice.call(form.querySelectorAll('input[name=making]'));
    var makingSet = form.querySelector('.choice-grid').closest('.fieldset');
    making.forEach(function (cb) {
      cb.addEventListener('change', function () {
        if (!cb.checked) return;
        var unsure = cb.value === 'Not sure yet';
        making.forEach(function (o) { if (o !== cb && (unsure || o.value === 'Not sure yet')) o.checked = false; });
        clearInvalid(makingSet);
      });
    });

    function validateStep(i) {
      var ok = true, first = null;
      function check(el, bad) { if (!setInvalid(el, bad) && !first) first = el; ok = ok && !bad; }
      if (i === 0) {
        var any = making.some(function (c) { return c.checked; });
        makingSet.classList.toggle('invalid', !any);
        if (!any) { ok = false; first = making[0]; }
      }
      if (i === 2) {
        check(form.elements.brief, form.elements.brief.value.trim().length < 10);
        check(form.elements.name, !form.elements.name.value.trim());
        check(form.elements.email, !validEmail(form.elements.email.value));
      }
      if (first) first.focus();
      return ok;
    }

    // Clear an error as soon as the visitor fixes it.
    form.addEventListener('input', function (e) {
      var el = e.target;
      if (el.name === 'brief' && el.value.trim().length >= 10) setInvalid(el, false);
      if (el.name === 'name' && el.value.trim()) setInvalid(el, false);
      if (el.name === 'email' && validEmail(el.value)) setInvalid(el, false);
      save();
    });
    form.addEventListener('change', save);

    function buildSummary() {
      if (!summary) return;
      var bits = [];
      var m = picked(form, 'making'); if (m.length) bits.push(m.join(' + '));
      if (val(form, 'brand')) bits.push(val(form, 'brand'));
      if (val(form, 'where')) bits.push(val(form, 'where'));
      picked(form, 'when').forEach(function (v) { bits.push(v); });
      picked(form, 'budget').forEach(function (v) { bits.push(v.replace(' AUD', '')); });
      summary.innerHTML = '';
      bits.forEach(function (b) { var li = document.createElement('li'); li.textContent = b; summary.appendChild(li); });
      var edit = document.createElement('li'); edit.className = 'edit';
      var btn = document.createElement('button'); btn.type = 'button'; btn.textContent = 'Change'; btn.addEventListener('click', function () { show(0, true); });
      edit.appendChild(btn); summary.appendChild(edit);
    }

    // Autosave, so a phone visitor who gets interrupted loses nothing.
    function save() {
      if (state && state.finished) return; // a blur after sending must not re-save the draft
      try {
        var data = {};
        new FormData(form).forEach(function (v, k) { if (k === 'website') return; if (data[k]) data[k] += '|' + v; else data[k] = v; });
        localStorage.setItem(STORE, JSON.stringify(data));
      } catch (err) { /* storage unavailable: fine */ }
    }
    function restore() {
      try {
        var raw = localStorage.getItem(STORE); if (!raw) return;
        var data = JSON.parse(raw);
        Object.keys(data).forEach(function (k) {
          var vals = String(data[k]).split('|');
          Array.prototype.slice.call(form.querySelectorAll('[name=' + k + ']')).forEach(function (el) {
            if (el.type === 'checkbox' || el.type === 'radio') el.checked = vals.indexOf(el.value) > -1;
            else el.value = data[k];
          });
        });
      } catch (err) { /* ignore a bad or missing draft */ }
    }
    function forget() { try { localStorage.removeItem(STORE); } catch (err) {} }

    function compose() {
      var L = [];
      L.push('Brief for Rustler Collective');
      L.push('----------------------------');
      L.push('Making: ' + (picked(form, 'making').join(', ') || 'Not given'));
      if (val(form, 'brand')) L.push('Brand: ' + val(form, 'brand'));
      if (val(form, 'where')) L.push('Where: ' + val(form, 'where'));
      if (picked(form, 'when').length) L.push('When: ' + picked(form, 'when')[0]);
      if (picked(form, 'budget').length) L.push('Budget: ' + picked(form, 'budget')[0]);
      L.push('');
      L.push('The brief:');
      L.push(val(form, 'brief'));
      if (val(form, 'references')) { L.push(''); L.push('References: ' + val(form, 'references')); }
      L.push('');
      L.push('From: ' + val(form, 'name'));
      L.push('Email: ' + val(form, 'email'));
      if (val(form, 'phone')) L.push('Phone: ' + val(form, 'phone'));
      return L.join('\n');
    }
    function subject() {
      var who = val(form, 'brand') || val(form, 'name');
      var what = picked(form, 'making').filter(function (v) { return v !== 'Not sure yet'; }).join(' + ') || 'enquiry';
      return 'Brief from ' + who + ' — ' + what;
    }

    state = wireEnquiry(form, {
      validate: function () { if (!validateStep(0)) { show(0, true); return false; } return validateStep(2); },
      compose: compose,
      subject: subject,
      onFinish: forget
    });

    restore();
    show(0, false);
  }

  // ------------------------------------------------------------------
  // Print enquiry: one short form on the prints page. The "Enquire about
  // this print" button on each print pre-selects it.
  // ------------------------------------------------------------------
  var printForm = document.getElementById('print-form');
  if (printForm) setupPrintForm(printForm);
  if (printForm) setupEditions(printForm);

  // ------------------------------------------------------------------
  // Edition counter: how many of each print are left.
  // The numbers live in the "Editions" tab of the enquiries spreadsheet and are read through
  // the same script that receives the enquiries, so changing a number there changes the page.
  // If they cannot be read, each card keeps its plain "Edition of 25" line.
  // ------------------------------------------------------------------
  function setupEditions(form) {
    var marks = Array.prototype.slice.call(document.querySelectorAll('.print [data-left]'));
    var endpoint = form.getAttribute('data-endpoint');
    if (!marks.length || !endpoint || !window.fetch) return;
    var KEY = 'rc-editions';
    function show(all) {
      marks.forEach(function (m) {
        var card = m.closest('.print'), name = 'Print ' + card.id.slice(6), e = all && all[name];
        if (!e || !(e.size > 0) || !(e.left >= 0)) return;
        var left = Math.min(e.size, Math.floor(e.left));
        m.textContent = '';
        if (left > 0) {
          var n = document.createElement('strong'); n.textContent = left;
          m.appendChild(n); m.appendChild(document.createTextNode(' of ' + e.size + ' left'));
        } else {
          m.textContent = 'Sold out';
        }
        card.classList.toggle('sold-out', left === 0);
        var pick = form.querySelector('input[name="print"][value="' + name + '"]');
        if (pick) { pick.disabled = left === 0; if (left === 0) pick.checked = false; }
      });
    }
    try { var kept = JSON.parse(sessionStorage.getItem(KEY) || 'null'); if (kept) show(kept); } catch (err) {}
    fetch(endpoint + '?editions=1')
      .then(function (r) { return r.json(); })
      .then(function (b) {
        if (!b || !b.editions) return;
        show(b.editions);
        try { sessionStorage.setItem(KEY, JSON.stringify(b.editions)); } catch (err) {}
      })
      .catch(function () {});
  }

  // ------------------------------------------------------------------
  // Mailing list sign-up. It sends to the same place as the enquiry form, and it
  // only appears once that place is connected, so the box never goes nowhere.
  // ------------------------------------------------------------------
  var listForm = document.getElementById('list-form');
  if (listForm) setupListForm(listForm);

  function setupListForm(form) {
    var section = form.closest('.signup');
    var source = form.getAttribute('data-endpoint') ? form : (document.getElementById('print-form') || document.getElementById('brief-form'));
    if (!source || !sendTarget(source).endpoint) return;   // nothing connected yet: stay hidden
    section.hidden = false;
    var email = form.elements.email, btn = form.querySelector('button[type=submit]');
    var fail = form.querySelector('.signup-fail'), done = section.querySelector('.signup-done');
    email.addEventListener('input', function () { if (validEmail(email.value)) setInvalid(email, false); });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var hp = form.querySelector('.hp input');
      if (hp && hp.value) return; // honeypot filled: silently drop
      if (!setInvalid(email, !validEmail(email.value))) { email.focus(); return; }
      var to = sendTarget(source), label = btn.textContent, data = new FormData();
      data.set('form', 'list');
      data.set('email', email.value.trim());
      if (to.key) data.set('access_key', to.key);
      data.set('subject', 'Mailing list sign-up');
      data.set('_subject', 'Mailing list sign-up');
      data.set('from_name', 'Rustler Collective website');
      data.set('message', 'Please add this address to the prints mailing list: ' + email.value.trim());
      btn.disabled = true; btn.textContent = 'Joining…'; fail.hidden = true;
      postForm(to.endpoint, data).then(function () {
        form.hidden = true; done.hidden = false; done.focus();
      }).catch(function () { btn.disabled = false; btn.textContent = label; fail.hidden = false; });
    });
  }

  function setupPrintForm(form) {
    var prints = Array.prototype.slice.call(form.querySelectorAll('input[name=print]'));
    var printSet = prints[0].closest('.fieldset');

    // Frames are optional tick boxes: tick one, or none. Ticking a second one clears the first.
    var frames = Array.prototype.slice.call(form.querySelectorAll('input[name=frame]'));
    frames.forEach(function (cb) {
      cb.addEventListener('change', function () {
        if (cb.checked) frames.forEach(function (o) { if (o !== cb) o.checked = false; });
      });
    });

    prints.forEach(function (r) {
      r.addEventListener('change', function () {
        clearInvalid(printSet);
        // a print that exists in one version only sets that version for the visitor
        var only = r.getAttribute('data-only');
        if (only) Array.prototype.slice.call(form.querySelectorAll('input[name=version]')).forEach(function (v) { v.checked = v.value === only; });
      });
    });
    form.addEventListener('input', function (e) {
      var el = e.target;
      if (el.name === 'name' && el.value.trim()) setInvalid(el, false);
      if (el.name === 'email' && validEmail(el.value)) setInvalid(el, false);
    });

    function validate() {
      var ok = true, first = null;
      function check(el, bad) { if (!setInvalid(el, bad) && !first) first = el; ok = ok && !bad; }
      var any = prints.some(function (r) { return r.checked; });
      printSet.classList.toggle('invalid', !any);
      if (!any) { ok = false; first = prints[0]; }
      check(form.elements.name, !form.elements.name.value.trim());
      check(form.elements.email, !validEmail(form.elements.email.value));
      if (first) first.focus();
      return ok;
    }
    // The enquiry is written as a quote sheet: who, which print, then the price lines
    // Tom completes (frame and delivery) before he replies.
    var ref = '';
    function two(n) { return (n < 10 ? '0' : '') + n; }
    function makeRef() {
      var d = new Date();
      return 'RCP-' + String(d.getFullYear()).slice(2) + two(d.getMonth() + 1) + two(d.getDate()) + '-' + two(d.getHours()) + two(d.getMinutes());
    }
    function longDate() {
      var d = new Date(), M = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
      return d.getDate() + ' ' + M[d.getMonth()] + ' ' + d.getFullYear();
    }
    function fromPrice() {
      var all = Array.prototype.slice.call(form.querySelectorAll('input[name="size"][data-price]')).map(function (i) { return +i.getAttribute('data-price'); });
      return all.length ? Math.min.apply(null, all) : 0;
    }
    function details() {
      var sizeInput = form.querySelector('input[name="size"]:checked');
      return {
        print: picked(form, 'print')[0] || 'Not sure yet',
        version: picked(form, 'version')[0] || '',
        size: picked(form, 'size')[0] || 'Not chosen',
        border: picked(form, 'border')[0] || '',
        price: sizeInput ? (sizeInput.getAttribute('data-price') || '') : '',
        frame: picked(form, 'frame')[0] || '',
        wall: val(form, 'wall'), deliver: val(form, 'deliver'),
        name: val(form, 'name'), email: val(form, 'email'), phone: val(form, 'phone'), notes: val(form, 'notes'),
        list: !!(form.elements.list && form.elements.list.checked),
        edition: form.getAttribute('data-edition') || ''
      };
    }
    function compose() {
      ref = makeRef();
      var d = details(), L = [];
      L.push('RUSTLER COLLECTIVE');
      L.push('Print enquiry and quote sheet');
      L.push('Ref: ' + ref);
      L.push('Date: ' + longDate());
      L.push('');
      L.push('CUSTOMER');
      L.push('Name: ' + d.name);
      L.push('Email: ' + d.email);
      if (d.phone) L.push('Phone: ' + d.phone);
      L.push('Deliver to: ' + (d.deliver || 'Not given'));
      L.push('Mailing list: ' + (d.list ? 'Yes, add me' : 'No'));
      L.push('');
      L.push('PRINT');
      L.push('Print: ' + d.print);
      if (d.version) L.push('Version: ' + d.version);
      L.push('Size: ' + d.size);
      if (d.border) L.push('Border: ' + d.border);
      if (d.edition) L.push('Edition: ' + d.edition);
      L.push('Frame: ' + (d.frame || 'No frame, print only'));
      if (d.wall) L.push('Where it will hang: ' + d.wall);
      L.push('');
      L.push('QUOTE');
      L.push('Print: ' + (d.price ? '$' + d.price : 'from $' + fromPrice() + ', size not chosen yet'));
      if (d.frame) L.push(d.frame + ': to be quoted');
      L.push('Delivery' + (d.deliver ? ' to ' + d.deliver : '') + ': to be quoted');
      L.push('Total: to be confirmed by Tom');
      if (d.notes) { L.push(''); L.push('NOTES'); L.push(d.notes); }
      L.push('');
      L.push('Sent from the Rustler Collective prints page');
      return L.join('\n');
    }
    function subject() {
      return 'Print enquiry ' + ref + ': ' + (picked(form, 'print')[0] || 'print not chosen') + ', ' + val(form, 'name');
    }
    function extra() {
      var d = details();
      return { form: 'print', ref: ref, price: d.price, from_price: String(fromPrice()), edition: d.edition, list: d.list ? 'Yes' : 'No', replyto: d.email };
    }

    wireEnquiry(form, { validate: validate, compose: compose, subject: subject, extra: extra, reference: function () { return ref; } });

    // The button on each print pre-selects it before the page scrolls to the form.
    Array.prototype.slice.call(document.querySelectorAll('[data-print]')).forEach(function (a) {
      a.addEventListener('click', function () {
        var v = a.getAttribute('data-print');
        prints.forEach(function (r) { r.checked = r.value === v; });
        clearInvalid(printSet);
        // carry across whichever version the card is showing: colour, or black and white
        var card = a.closest('.print');
        var showing = card && card.querySelector('.v:checked');
        var want = showing ? showing.value : (a.getAttribute('data-version') || 'Colour');
        Array.prototype.slice.call(form.querySelectorAll('input[name=version]')).forEach(function (r) { r.checked = r.value === want; });
      });
    });
  }
})();
