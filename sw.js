// الأول الشبكة (عشان التحديثات توصل فوراً)، ولو مفيش نت يفتح من النسخة المخزنة.
// المسارات هنا مطابقة لشكل المستودع على GitHub (كل الملفات في نفس المستوى، من غير فولدر icons).
var CACHE = 'fq-shell-v7';
var SHELL = ['./', 'index.html', 'config.js', 'manifest.json', 'logo-192.png', 'logo-512.png', 'logo-maskable-512.png'];

self.addEventListener('install', function (e) {
  // نخزّن كل ملف لوحده: لو ملف واحد ناقص ما يوقفش تثبيت النسخة الجديدة كلها
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return Promise.all(SHELL.map(function (u) { return c.add(new Request(u, { cache: 'reload' })).catch(function () { /* تجاهل */ }); }));
  }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  var req = e.request, url = new URL(req.url);
  // بنتعامل مع ملفات التطبيق بس (نفس الموقع + GET). طلبات السيرفر (Apps Script) وأي موقع تاني ما بتتخزنش أبداً.
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(
    fetch(req, { cache: 'no-cache' }).then(function (res) {
      if (res && res.ok) { var copy = res.clone(); caches.open(CACHE).then(function (c) { c.put(req, copy); }); }
      return res;
    }).catch(function () { return caches.match(req).then(function (r) { return r || caches.match('index.html'); }); })
  );
});
// الضغط على إشعار المواعيد يفتح التطبيق
self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (l) {
    for (var i = 0; i < l.length; i++) if ('focus' in l[i]) return l[i].focus();
    return self.clients.openWindow('./');
  }));
});
