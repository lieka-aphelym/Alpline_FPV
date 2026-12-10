// Alpline online: hands the viewer the places built in this browser. online/store.js keeps their files in Cache
// Storage under the address the viewer asks for (../scenes/web-<id>/<file>); this script, loaded by the online copy of
// the viewer before its modules, answers those requests from there:
//   fetch('../scenes/web-*/...')     the file from the browser's store (404 when it is gone)
//   fetch('../scenes/index.json')    the places built here, then the ready-made ones of the site
//   <img src="../scenes/web-*/...">  the photo, through a local blob address
// A service worker would do the same more neatly, but some browsers refuse them (private windows, embedded
// browsers): this works wherever Cache Storage does. Plain script on purpose: it must run before the viewer's modules.
(function () {
  if (!window.caches) return;
  var CACHE = 'alpline-web-places';
  var WEB = /\/scenes\/web-[^/]+\//, INDEX = /\/scenes\/index\.json$/;
  var realFetch = window.fetch.bind(window);
  function fromStore(u) {
    return caches.open(CACHE).then(function (c) { return c.match(u.origin + u.pathname); });
  }
  window.fetch = function (input, init) {
    var u;
    try { u = new URL(typeof input === 'string' || input instanceof URL ? String(input) : input.url, location.href); } catch (e) { return realFetch(input, init); }
    if (u.origin !== location.origin) return realFetch(input, init);
    if (WEB.test(u.pathname)) {
      return fromStore(u).then(function (r) { return r || new Response('This place is no longer kept in this browser.', { status: 404 }); });
    }
    if (INDEX.test(u.pathname)) {
      var site = realFetch(input, init).then(function (r) { return r.ok ? r.json() : []; }).catch(function () { return []; });
      var mine = fromStore(new URL('web-index.json', u)).then(function (r) { return r ? r.json() : []; }).catch(function () { return []; });
      return Promise.all([mine, site]).then(function (both) {
        var list = both[0].map(function (p) { return { name: p.name, title: p.title, tracks: 0 }; }).concat(both[1]);
        return new Response(JSON.stringify(list), { headers: { 'Content-Type': 'application/json' } });
      });
    }
    return realFetch(input, init);
  };
  var desc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
  Object.defineProperty(HTMLImageElement.prototype, 'src', {
    configurable: true, enumerable: desc.enumerable,
    get: function () { return desc.get.call(this); },
    set: function (v) {
      var img = this, u;
      try { u = new URL(String(v), location.href); } catch (e) { desc.set.call(img, v); return; }
      if (u.origin !== location.origin || !WEB.test(u.pathname)) { desc.set.call(img, v); return; }
      fromStore(u).then(function (r) { return r ? r.blob() : null; }).then(function (b) {
        desc.set.call(img, b ? URL.createObjectURL(b) : String(v));
      });
    },
  });
})();
