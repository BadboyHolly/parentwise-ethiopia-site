/* ParentWise first-party visit counter. Matches POST /api/v1/analytics/events on the admin backend.
   Sends only: random per-tab ids, a fixed event name, page type, coarse source, the ad campaign/creative
   labels from the link, coarse device and in-app-browser class. No cookies, IP, user agent, names,
   phone numbers, order codes or payment details. Dormant unless
   <meta name="pw-events-endpoint" content="https://.../api/v1/analytics/events"> is present.
   Respects Do Not Track and Global Privacy Control. Never touches the order or payment code. */
(function () {
  'use strict';
  try {
    var meta = document.querySelector('meta[name="pw-events-endpoint"]');
    var endpoint = meta && meta.content;
    if (!endpoint || !/^https:\/\//.test(endpoint)) return;
    if (navigator.doNotTrack === '1' || navigator.globalPrivacyControl === true) return;
    var store = {};
    function get(k) { try { return sessionStorage.getItem(k); } catch (e) { return store[k] || null; } }
    function set(k, v) { try { sessionStorage.setItem(k, v); } catch (e) { store[k] = v; } }
    function uuid() {
      var c = window.crypto || window.msCrypto;
      if (c.randomUUID) return c.randomUUID();
      var b = new Uint8Array(16); c.getRandomValues(b);
      b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
      var h = Array.prototype.map.call(b, function (x) { return ('0' + x.toString(16)).slice(-2); }).join('');
      return h.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
    }
    function clean(v, re) { return String(v || '').toLowerCase().replace(re, '').slice(0, 64); }

    var sid = get('pw_sid');
    if (!sid || sid.length !== 36) { sid = uuid(); set('pw_sid', sid); }

    // Attribution is read once from the landing URL and kept for the checkout page.
    var attr = get('pw_attr');
    if (attr === null) {
      var q = new URLSearchParams(location.search);
      var src = clean(q.get('utm_source'), /[^a-z0-9_-]/g);
      src = { fb: 'facebook', msg: 'facebook', ig: 'instagram' }[src] || src; // Meta's {{site_source_name}} sends short codes
      if (!src && document.referrer) {
        var host = '';
        try { host = new URL(document.referrer).hostname.toLowerCase(); } catch (e) {}
        if (host && host !== location.hostname) src = /(^|\.)(facebook|fb)\.com$|(^|\.)fb\.me$/.test(host) ? 'facebook'
          : /(^|\.)instagram\.com$/.test(host) ? 'instagram'
          : /(^|\.)(t\.me|telegram\.org|telegram\.me)$/.test(host) ? 'telegram'
          : /(^|\.)google\./.test(host) ? 'google' : 'other';
      }
      var medium = clean(q.get('utm_medium'), /[^a-z0-9_-]/g);
      attr = JSON.stringify({
        source: ['facebook', 'instagram', 'telegram', 'google'].indexOf(src) > -1 ? src : (src ? 'other' : 'direct'),
        campaign: clean(q.get('utm_campaign'), /[^a-z0-9_.-]/g),
        creative: clean(q.get('utm_content'), /[^a-z0-9_.-]/g),
        paid: ['paid', 'cpc', 'ads', 'paid_social'].indexOf(medium) > -1
      });
      set('pw_attr', attr);
    }
    attr = JSON.parse(attr);
    var paid = attr.paid && !!attr.campaign;

    var w = window.innerWidth || 0;
    var viewport = w < 768 ? 'mobile' : w < 1100 ? 'tablet' : 'desktop';
    var ua = navigator.userAgent || '';
    var browser = /FBAN|FBAV|FB_IAB|FBIOS/.test(ua) ? 'facebook_in_app' : /Instagram/.test(ua) ? 'instagram_in_app' : 'other';
    var onCheckout = /order(\.html)?$/.test(location.pathname);
    var page = onCheckout ? 'checkout' : 'sales';

    function track(event, evPage) {
      if (get('pw_ev_' + event)) return;
      set('pw_ev_' + event, '1');
      send(JSON.stringify({ event_id: uuid(), session_id: sid, event: event, page: evPage || page,
        source: attr.source, campaign: attr.campaign, creative: attr.creative,
        viewport: viewport, browser_kind: browser, paid_traffic: paid }), 0);
    }

    // Two retries on a dropped connection or a busy server; the same event_id is resent, so the server stores it once.
    function send(body, n) {
      function again() { if (n < 2) setTimeout(function () { send(body, n + 1); }, 2000 * (n + 1) * (n + 1)); }
      try {
        fetch(endpoint, {
          method: 'POST', mode: 'cors', credentials: 'omit', keepalive: true,
          headers: { 'Content-Type': 'application/json' }, body: body
        }).then(function (r) { if (r.status >= 500 || r.status === 429) again(); }, again);
      } catch (e) {}
    }

    function onVisible(id, event) {
      var el = document.getElementById(id);
      if (!el) return;
      function check() { if (!el.hidden && el.offsetParent !== null) { track(event); mo.disconnect(); } }
      var mo = new MutationObserver(check);
      mo.observe(el, { attributes: true, attributeFilter: ['hidden', 'class', 'style'] });
      check();
    }

    // Which buy button was tapped (position, not text). Once per session, like every other event.
    var CTA = [['.pwn-cta', 'cta_top'], ['.v2-btn', 'cta_hero'], ['.pwa-cta', 'cta_middle'], ['.pw10x-cta', 'cta_offer'], ['.pwc-btn', 'cta_bottom'], ['.pw-fab-btn', 'cta_float']];
    function ctaEvent(target) {
      for (var i = 0; i < CTA.length; i++) if (target.closest(CTA[i][0])) return CTA[i][1];
      return null;
    }

    // How people behave on the sales page. Fixed event names only: no text, no positions in pixels, nothing personal.
    function behaviour() {
      // Scroll depth: how far down the page the visitor has seen.
      var marks = [[0.25, 'scroll_25'], [0.5, 'scroll_50'], [0.75, 'scroll_75'], [0.98, 'scroll_100']], ticking = false;
      function depth() {
        ticking = false;
        var h = document.documentElement.scrollHeight || 1;
        var f = ((window.pageYOffset || 0) + (window.innerHeight || 0)) / h;
        for (var i = 0; i < marks.length; i++) if (f >= marks[i][0]) track(marks[i][1], 'sales');
      }
      window.addEventListener('scroll', function () {
        if (!ticking) { ticking = true; (window.requestAnimationFrame || setTimeout)(depth); }
      }, { passive: true });

      // Time on page: seconds the page was actually visible, reported as thresholds (works where unload events do not).
      var seconds = 0, stops = [[5, 'time_5'], [30, 'time_30'], [90, 'time_90']];
      setInterval(function () {
        if (document.visibilityState === 'hidden') return;
        seconds++;
        for (var i = 0; i < stops.length; i++) if (seconds >= stops[i][0]) track(stops[i][1], 'sales');
      }, 1000);

      // Key sections seen: enough of the section is on screen.
      var SECTIONS = [['hero', 'sec_hero'], ['section-02', 'sec_problem'], ['pw-intro', 'sec_inside'], ['section-05', 'sec_previews'],
        ['section-10', 'sec_price'], ['section-11', 'sec_faq'], ['pw-closing', 'sec_final']], byId = {};
      if ('IntersectionObserver' in window) {
        var io = new IntersectionObserver(function (entries) {
          entries.forEach(function (en) {
            if (!en.isIntersecting) return;
            if (en.intersectionRect.height >= 240 || en.intersectionRatio >= 0.25) { track(byId[en.target.id], 'sales'); io.unobserve(en.target); }
          });
        }, { threshold: [0.1, 0.25, 0.5] });
        SECTIONS.forEach(function (x) {
          var el = document.getElementById(x[0]);
          if (el) { byId[x[0]] = x[1]; io.observe(el); }
        });
      }

      // Explainer video: started, and how much was really watched (seeking forward does not count).
      var v = document.getElementById('v2video');
      if (v) {
        var watched = 0, last = null;
        v.addEventListener('play', function () { track('vid_play', 'sales'); last = v.currentTime; });
        v.addEventListener('timeupdate', function () {
          if (v.paused || v.seeking) { last = v.currentTime; return; }
          var d = v.currentTime - (last === null ? v.currentTime : last);
          last = v.currentTime;
          if (d > 0 && d < 1.5) watched += d;
          var dur = v.duration;
          if (dur && isFinite(dur)) {
            var f = watched / dur;
            if (f >= 0.25) track('vid_25', 'sales');
            if (f >= 0.5) track('vid_50', 'sales');
            if (f >= 0.75) track('vid_75', 'sales');
            if (f >= 0.95) track('vid_100', 'sales');
          }
        });
      }
    }

    document.addEventListener('click', function (e) {
      var t = e.target && e.target.closest;
      if (!t) return;
      if (e.target.closest('#telegram-handoff')) track('telegram_open', 'checkout');  // only the checkout hand-off; contact links elsewhere are not sales steps
      else if (e.target.closest('a[href*="order"]')) { track('buy_click', 'sales'); var c = ctaEvent(e.target); if (c) track(c, 'sales'); }
      else if (e.target.closest('#paid-action')) track('paid_clicked', 'checkout');
    }, true);

    if (onCheckout) {
      track('checkout_view');
      onVisible('payment-section', 'payment_view');
      onVisible('telegram-section', 'proof_view');
    } else if (!/\/policies\//.test(location.pathname)) {
      track('sales_view');
      behaviour();
    }
  } catch (e) { /* analytics must never break the page */ }
})();
