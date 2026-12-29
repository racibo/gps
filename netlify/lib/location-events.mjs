import { getStore } from "@netlify/blobs";
import { createHash, randomUUID } from "node:crypto";
import webpush from "web-push";

const hash = value => createHash("sha256").update(String(value)).digest("hex");
const jsonKey = (value) => String(value ?? "").slice(0, 180);
function configurePush(){
  const publicKey=process.env.VAPID_PUBLIC_KEY||"",privateKey=process.env.VAPID_PRIVATE_KEY||"",subject=process.env.VAPID_SUBJECT||"mailto:admin@example.com";
  if(!publicKey||!privateKey||!process.env.VAPID_SUBJECT)return false;
  webpush.setVapidDetails(subject,publicKey,privateKey);return true;
}
async function sendPush(payload){
  if(!configurePush())return;
  const store=getStore("gps-access"),listed=await store.list({prefix:"push:"});
  await Promise.all(listed.blobs.map(async blob=>{
    const sub=await store.get(blob.key,{type:"json"});if(!sub?.endpoint)return;
    try{await webpush.sendNotification(sub,JSON.stringify(payload));}
    catch(error){if(error.statusCode===404||error.statusCode===410)await store.delete(blob.key);else console.error("GPS push delivery failed",error.statusCode||error.message);}
  }));
}
export async function recordLocationEvent(item){
  const settings=getStore("gps-config"),zones=await settings.get("zones",{type:"json"})||[];
  if(!Array.isArray(zones)||!zones.length)return;
  const alertsEnabled=await settings.get("alertsEnabled",{type:"json"})===true,atPlacesEnabled=await settings.get("atPlacesEnabled",{type:"json"})!==false,leavePlacesEnabled=await settings.get("leavePlacesEnabled",{type:"json"})!==false,deviceSettings=await settings.get("deviceSettings",{type:"json"})||{};
  const events=getStore("gps-events"),deviceKey=`${item.device}:${item.trackerId}`;
  for(const zone of zones){
    if(!zone?.id||!Number.isFinite(Number(zone.lat))||!Number.isFinite(Number(zone.lon)))continue;
    const aliases=new Set([deviceKey,`pwa:${item.trackerId}`,`PWA:${item.trackerId}`,`pwa:${String(item.trackerId).slice(0,8)}`]);
    if(Array.isArray(zone.devices)&&!zone.devices.some(key=>aliases.has(key)))continue;
    const saved=aliases.size?[...aliases].map(key=>deviceSettings[key]).find(Boolean)||{}:{};
    const devicePushAllowed=saved.enabled!==false&&saved.places!==false&&saved.notify!=="off"&&zone.notify!=="off"&&zone.notify!=="inapp";
    const stateKey=`state:${hash(zone.id+":"+deviceKey)}`;
    const state=await events.get(stateKey,{type:"json"});
    const distance=distanceMeters(Number(item.lat),Number(item.lon),Number(zone.lat),Number(zone.lon));
    const inside=distance<=Number(zone.radius||200);
    if(!state){
      await events.setJSON(stateKey,{inside,activeEventId:null,deviceKey,zoneId:zone.id,updatedAt:Date.now()});
      if(inside&&zone.enter!==false)await createEvent(events,item,zone,"arrived",stateKey,null,alertsEnabled&&atPlacesEnabled&&devicePushAllowed);
      continue;
    }
    if(state.inside===inside)continue;
    const type=inside?"arrived":"left";
    if((inside&&zone.enter===false)||(!inside&&zone.exit===false)){
      if(state.activeEventId){const old=await events.get("event:"+state.activeEventId,{type:"json"});if(old){old.status="completed";old.endedAt=Date.now();await events.setJSON("event:"+state.activeEventId,old);}}
      await events.setJSON(stateKey,{...state,inside,activeEventId:null,updatedAt:Date.now()});
      continue;
    }
    await createEvent(events,item,zone,type,stateKey,state.activeEventId,alertsEnabled&&(inside?atPlacesEnabled:leavePlacesEnabled)&&devicePushAllowed);
  }
}
function distanceMeters(lat1,lon1,lat2,lon2){
 const r=v=>v*Math.PI/180,dLat=r(lat2-lat1),dLon=r(lon2-lon1),a=Math.sin(dLat/2)**2+Math.cos(r(lat1))*Math.cos(r(lat2))*Math.sin(dLon/2)**2;
 return 6371000*2*Math.atan2(Math.sqrt(a),Math.sqrt(1-a));
}
async function createEvent(store,item,zone,type,stateKey,previousId,pushAllowed){
 const now=Date.now();
 if(previousId){
  const old=await store.get("event:"+previousId,{type:"json"});
  if(old){old.status="completed";old.endedAt=now;await store.setJSON("event:"+previousId,old);}
 }
 const id=randomUUID(),deviceName=jsonKey(item.name||item.trackerId);
 const event={id,type,status:"active",deviceKey:`${item.device}:${item.trackerId}`,deviceName,zoneId:zone.id,zoneName:jsonKey(zone.name||"zapisanym miejscu"),occurredAt:now,endedAt:null,lat:Number(item.lat),lon:Number(item.lon)};
 await store.setJSON("event:"+id,event);
 await store.setJSON(stateKey,{inside:type==="arrived",activeEventId:id,deviceKey:event.deviceKey,zoneId:zone.id,updatedAt:now});
 const body=type==="arrived"?`${deviceName} jest w pobliżu: ${event.zoneName}`:`${deviceName} opuścił(a): ${event.zoneName}`;
 if(pushAllowed){try{await sendPush({title:"GPS · "+(type==="arrived"?"Dotarcie do miejsca":"Opuszczenie miejsca"),body,tag:"gps-"+id,url:"/"});}catch(error){console.error("GPS push setup failed",error);}}
}
