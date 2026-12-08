/* Nightdrive ticket widget. Paste on any website:
 *   <div class="nightdrive-tickets" data-show="SHOW_ID"></div>        one show
 *   <div class="nightdrive-tickets" data-artist="ARTIST_ID"></div>    upcoming shows
 *   <div class="nightdrive-tickets" data-book="ARTIST_ID"></div>      book the artist
 *   <script async src="https://nightdrive.life/embed.js"></script>
 * Options: data-theme="light", data-accent="ff4fa3", data-limit="6", data-photo="0". */
(function () {
  var me = document.currentScript || [].slice.call(document.scripts).filter(function (s) { return /\/embed\.js(\?|$)/.test(s.src); }).pop();
  var origin = me ? new URL(me.src).origin : 'https://nightdrive.life';
  var frames = [];
  function mount(el) {
    if (el.getAttribute('data-nd-ready')) return;
    var kind = el.getAttribute('data-show') ? 'show' : el.getAttribute('data-artist') ? 'artist' : el.getAttribute('data-studio') ? 'studio' : el.getAttribute('data-book') ? 'book' : '';
    var id = el.getAttribute('data-' + kind) || '';
    if (!kind || !/^[A-Za-z0-9_-]{1,64}$/.test(id)) return;
    el.setAttribute('data-nd-ready', '1');
    var q = [];
    ['theme', 'accent', 'limit', 'photo'].forEach(function (k) { var v = el.getAttribute('data-' + k); if (v) q.push(k + '=' + encodeURIComponent(v)); });
    var f = document.createElement('iframe');
    f.src = origin + '/embed/' + kind + '/' + id + (q.length ? '?' + q.join('&') : '');
    f.title = kind === 'show' ? 'Tickets on Nightdrive' : kind === 'studio' ? 'Book a session on Nightdrive' : kind === 'book' ? 'Book an artist on Nightdrive' : 'Upcoming shows on Nightdrive';
    f.loading = 'lazy';
    f.setAttribute('scrolling', 'no');
    f.style.cssText = 'display:block;width:100%;max-width:640px;height:' + (kind === 'show' ? 132 : kind === 'studio' ? 340 : kind === 'book' ? 240 : 300) + 'px;border:0;background:transparent;color-scheme:normal';
    el.innerHTML = '';
    el.appendChild(f);
    frames.push(f);
  }
  window.addEventListener('message', function (e) {
    if (e.origin !== origin || !e.data || e.data.nightdrive !== 'size') return;
    frames.forEach(function (f) { if (f.contentWindow === e.source) f.style.height = Math.min(4000, Math.max(60, +e.data.h || 0)) + 'px'; });
  });
  function scan() { [].forEach.call(document.querySelectorAll('.nightdrive-tickets'), mount); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', scan); else scan();
  window.Nightdrive = { scan: scan };
})();
