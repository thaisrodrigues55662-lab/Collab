// Service worker mínimo: o app só funciona com internet; aqui só garantimos uma mensagem amigável quando a rede cai.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  if (e.request.mode !== 'navigate') return;
  e.respondWith(fetch(e.request).catch(() => new Response(
    '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Collab</title><body style="font-family:system-ui;text-align:center;padding:48px 20px"><h2>Sem conexão</h2><p>O Collab precisa de internet. Confira sua conexão e tente de novo.</p><button onclick="location.reload()" style="padding:12px 20px;font-size:16px">Tentar de novo</button>',
    { headers: { 'Content-Type': 'text/html; charset=utf-8' } })));
});
