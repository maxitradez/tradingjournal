/* Boot polyfill + load known-good app.js */
(function () {
  function ensure(id, tag) {
    if (document.getElementById(id)) return;
    var el = document.createElement(tag || 'div');
    el.id = id;
    if (tag === 'input') el.type = 'hidden';
    if (tag === 'select' || tag === 'datalist') el.hidden = true;
    if (tag === 'button') { el.type = 'button'; el.hidden = true; }
    document.body.appendChild(el);
  }
  ['f-emotion','f-pb','f-date','f-asset','f-pnl','form-msg','trade-quick-save','trade-success-view','trade-success-dashboard','trade-next','trade-back','btn-another','f-shotfile','pb-form','dl-assets'].forEach(function (id) {
    var tag = 'div';
    if (id === 'dl-assets') tag = 'datalist';
    else if (id.indexOf('f-') === 0 && id !== 'f-shotfile') tag = id === 'f-emotion' || id === 'f-pb' ? 'select' : 'input';
    else if (id === 'f-shotfile') tag = 'input';
    else if (id.indexOf('btn') === 0 || id.indexOf('trade-') === 0) tag = 'button';
    else if (id === 'pb-form' || id === 'form-msg') tag = id === 'pb-form' ? 'form' : 'p';
    ensure(id, tag);
  });
  var s = document.createElement('script');
  s.src = 'https://cdn.jsdelivr.net/gh/maxitradez/tradingjournal@18cf8bc6f06da60103db96e228ccd70cad101fbd/app.js';
  s.onerror = function () { console.error('Failed to load core app.js'); };
  document.head.appendChild(s);
})();
