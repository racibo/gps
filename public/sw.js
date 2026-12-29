const CACHE = "racibo-gps-v12";
const SHELL = ["/", "/index.html", "/style.css", "/app.js", "/device-push.js", "/manifest.webmanifest", "/icon.svg"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin ||
      url.pathname.startsWith("/.netlify/functions/")) return;
  event.respondWith(
    fetch(event.request).then(response => { if(response.ok){const copy=response.clone(); caches.open(CACHE).then(c=>c.put(event.request,copy));} return response; }).catch(()=>caches.match(event.request))
  );
});


self.addEventListener("push",event=>{
 let data={};try{data=event.data?event.data.json():{};}catch{}
 event.waitUntil(self.registration.showNotification(data.title||"GPS · Zdarzenie lokalizacyjne",{body:data.body||"Wykryto nowe zdarzenie.",icon:"/icon.svg",badge:"/icon.svg",tag:data.tag||"gps-event",renotify:true,data:{url:data.url||"/"}}));
});
self.addEventListener("notificationclick",event=>{
 event.notification.close();const target=event.notification.data?.url||"/";
 event.waitUntil(clients.matchAll({type:"window",includeUncontrolled:true}).then(list=>{for(const client of list){if("focus" in client)return client.navigate(target).then(c=>c.focus());}return clients.openWindow(target);}));
});
