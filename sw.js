/* خطوة محترف — Service Worker v2 (سرعة):
   - الصفحة: تفتح فوراً من النسخة المحفوظة، ويُجلب الأحدث في الخلفية للفتحة التالية (شريط «تحديث الآن» ينبّه للإصدار الجديد)
   - نسخة واحدة فقط من الصفحة محفوظة دائماً (كان v1 يخزن نسخة كاملة مع كل فحص تحديث)
   - ?v= : من الشبكة أولاً (زر «تحديث الآن»)، وطلبات Range لا تُخزن إطلاقاً */
const SHELL='khotwa-shell-v2', LIBS='khotwa-libs-v1';
const LIB_RE=/^https:\/\/(www\.gstatic\.com\/firebasejs\/|cdnjs\.cloudflare\.com\/|fonts\.gstatic\.com\/)/;
const isPage=r=>r&&r.ok&&r.status===200&&(r.headers.get('content-type')||'').includes('text/html');

async function freshPage(){
  const res=await fetch('./',{cache:'no-cache'});
  if(isPage(res)){const c=await caches.open(SHELL);await c.put('./',res.clone())}
  return res;
}
self.addEventListener('install',e=>{
  self.skipWaiting();
  e.waitUntil((async()=>{
    try{await freshPage()}catch(x){}
    try{const c=await caches.open(SHELL);await c.addAll(['manifest.json','icon-192.png','icon-512.png'])}catch(x){}
  })());
});
self.addEventListener('activate',e=>{
  e.waitUntil((async()=>{
    /* نحذف نسخ الصفحة القديمة فقط، ولا نلمس كاش الصور kh-drive-v1 */
    for(const k of await caches.keys())if(k.startsWith('khotwa-')&&k!==SHELL&&k!==LIBS)await caches.delete(k);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch',e=>{
  const req=e.request;
  if(req.method!=='GET'||req.headers.has('range'))return;
  const url=new URL(req.url);

  if(url.origin!==location.origin){
    if(!LIB_RE.test(req.url))return;
    e.respondWith((async()=>{
      const c=await caches.open(LIBS).catch(()=>null);
      const hit=c&&await c.match(req.url);
      if(hit)return hit;
      try{
        const res=await fetch(req.url,{mode:'cors',credentials:'omit'});
        if(res.ok){if(c)e.waitUntil(c.put(req.url,res.clone()).catch(()=>{}));return res}
      }catch(x){}
      return fetch(req);
    })());
    return;
  }

  const scope=new URL('./',location.href).pathname;
  const page=url.pathname===scope||url.pathname===scope+'index.html';
  if(page){
    if(req.mode!=='navigate')return;
    if(url.searchParams.has('v')){
      e.respondWith(freshPage().catch(()=>caches.match('./').then(r=>r||Response.error())));
      return;
    }
    const fresh=freshPage();
    e.waitUntil(fresh.catch(()=>{}));
    e.respondWith(caches.open(SHELL).then(c=>c.match('./')).catch(()=>null).then(r=>r||fresh));
    return;
  }
  if(/\.(png|json)$/.test(url.pathname)&&!url.search){
    const net=fetch(req).then(async res=>{if(res.ok){const c=await caches.open(SHELL);await c.put(req,res.clone())}return res});
    e.waitUntil(net.catch(()=>{}));
    e.respondWith(caches.match(req).then(r=>r||net));
  }
});
