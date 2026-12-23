// الأول الشبكة (عشان التحديثات توصل فوراً)، ولو مفيش نت يفتح من النسخة المخزنة.
// التطبيق الجديد (app.html وملفاته): لو الشبكة اتأخرت أكتر من 3 ثواني نفتح من النسخة المخزنة فوراً، والتحديث بيتحمّل في الخلفية.
// باقي الملفات (التطبيق القديم) شغالة زي ما كانت بالظبط.
var CACHE = 'fq-shell-v10';
var SHELL = ['./', 'index.html', 'config.js', 'manifest.json', 'logo-192.png', 'logo-512.png', 'logo-maskable-512.png', 'app.html', 'fb-backend.js', 'firebase-config.js'];

var FAST = /(^|\/)(app\.html|fb-backend\.js|firebase-config\.js)$/;

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return Promise.all(SHELL.map(function (u) { return c.add(new Request(u, FAST.test(u) ? {} : { cache: 'reload' })).catch(function () { /* تجاهل */ }); }));
  }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  var req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  var net = fetch(req, { cache: 'no-cache' }).then(function (res) {
    if (res && res.ok) { var copy = res.clone(); caches.open(CACHE).then(function (c) { c.put(req, copy); }); }
    return res;
  });
  if (FAST.test(url.pathname)) {
    e.waitUntil(net.catch(function () { /* تجاهل */ }));
    e.respondWith(caches.match(req).then(function (hit) {
      if (!hit) return net;
      return Promise.race([net.catch(function () { return hit; }), new Promise(function (r) { setTimeout(function () { r(hit); }, 3000); })]);
    }));
    return;
  }
  e.respondWith(net.catch(function () { return caches.match(req).then(function (r) { return r || caches.match('index.html'); }); }));
});
// الضغط على إشعار المواعيد يفتح التطبيق
self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (l) {
    for (var i = 0; i < l.length; i++) if ('focus' in l[i]) return l[i].focus();
    return self.clients.openWindow('./app.html');
  }));
});

// إشعارات الدفع من Firebase (رسائل data بس: title/body/tag). بتظهر حتى لو التطبيق مقفول.
self.addEventListener('push', function (e) {
  var d = {}; try { var j = e.data ? e.data.json() : {}; d = j.data || j.notification || j || {}; } catch (err) { d = { body: e.data ? e.data.text() : '' }; }
  var title = d.title || 'محطة 5';
  e.waitUntil(self.registration.showNotification(title, { body: d.body || '', tag: d.tag || undefined, icon: 'logo-192.png', badge: 'logo-192.png', dir: 'rtl', lang: 'ar', requireInteraction: false }));
});
