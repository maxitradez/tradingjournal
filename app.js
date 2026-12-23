/* Emergency restore: load last known-good app.js so the journal boots and login works. */
(function () {
  var s = document.createElement('script');
  s.src = 'https://cdn.jsdelivr.net/gh/maxitradez/tradingjournal@06a33296cd54185a8510eaba6224721e52d49df6/app.js';
  s.onerror = function () {
    console.error('Failed to load app.js from CDN fallback');
  };
  document.head.appendChild(s);
})();
