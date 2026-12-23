/* Boot: ensure required DOM nodes, clear SW cache, load known-good app.js */
(function () {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.getRegistrations().then(function (regs) {
      regs.forEach(function (r) { r.unregister(); });
    });
  }
  if (window.caches && caches.keys) {
    caches.keys().then(function (keys) {
      keys.forEach(function (k) { caches.delete(k); });
    });
  }
  function ensure(id, tag) {
    if (document.getElementById(id)) return;
    var el = document.createElement(tag || 'div');
    el.id = id;
    if (tag === 'input') { el.type = 'hidden'; }
    if (tag === 'select' || tag === 'datalist') el.hidden = true;
    if (tag === 'button') { el.type = 'button'; el.hidden = true; el.textContent = id; }
    document.body.appendChild(el);
  }
  ['f-emotion','f-pb','f-date','f-asset','f-pnl','form-msg','trade-quick-save','trade-success-view','trade-success-dashboard','trade-next','trade-back','btn-another','f-shotfile','pb-form','dl-assets'].forEach(function (id) {
    var tag = 'div';
    if (id === 'dl-assets') tag = 'datalist';
    else if (id === 'f-emotion' || id === 'f-pb') tag = 'select';
    else if (id.indexOf('f-') === 0) tag = 'input';
    else if (id.indexOf('btn') === 0 || id.indexOf('trade-') === 0) tag = 'button';
    else if (id === 'pb-form') tag = 'form';
    else if (id === 'form-msg') tag = 'p';
    ensure(id, tag);
  });
  var s = document.createElement('script');
  s.src = 'https://cdn.jsdelivr.net/gh/maxitradez/tradingjournal@18cf8bc6f06da60103db96e228ccd70cad101fbd/app.js?v=2';
  s.async = false;
  s.onerror = function () { console.error('PIPBOOK: failed to load core app.js from CDN'); };
  document.head.appendChild(s);
})();
