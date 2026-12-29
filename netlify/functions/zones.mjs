import { getStore } from "@netlify/blobs";
import { timingSafeEqual } from "node:crypto";
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
function admin(req){const expected=process.env.VIEWER_TOKEN||"",h=req.headers.get("authorization")||"",given=h.startsWith("Bearer ")?h.slice(7):"";const a=Buffer.from(expected),b=Buffer.from(given);return !!expected&&a.length===b.length&&timingSafeEqual(a,b);}
export default async request=>{
 if(!admin(request))return json({error:"Brak uprawnień."},401);
 const store=getStore("gps-config");
 if(request.method==="GET")return json({zones:await store.get("zones",{type:"json"})||[]});
 if(request.method!=="POST")return json({error:"Niedozwolona metoda."},405);
 const body=await request.json().catch(()=>({})),zones=body.zones;
 if(!Array.isArray(zones)||zones.length>200)return json({error:"Nieprawidłowa lista miejsc."},400);
 const clean=zones.filter(z=>z&&typeof z.id==="string"&&typeof z.name==="string"&&Number.isFinite(Number(z.lat))&&Number.isFinite(Number(z.lon))&&Number.isFinite(Number(z.radius))&&Number(z.radius)>=25&&Number(z.radius)<=50000).map(z=>({id:z.id,name:z.name.slice(0,80),lat:Number(z.lat),lon:Number(z.lon),radius:Number(z.radius),devices:Array.isArray(z.devices)?z.devices.slice(0,100):null,enter:z.enter!==false,exit:z.exit!==false,notify:z.notify==="off"||z.notify==="inapp"?z.notify:"system"}));
 const events=getStore("gps-events"),newIds=new Set(clean.map(z=>z.id)),states=await events.list({prefix:"state:"});
 for(const blob of states.blobs){const state=await events.get(blob.key,{type:"json"});if(state?.zoneId&&!newIds.has(state.zoneId)){if(state.activeEventId){const old=await events.get("event:"+state.activeEventId,{type:"json"});if(old&&old.status==="active"){old.status="completed";old.endedAt=Date.now();await events.setJSON("event:"+state.activeEventId,old);}}await events.delete(blob.key);}}
 await store.setJSON("zones",clean);await store.setJSON("alertsEnabled",body.enabled===true);await store.setJSON("atPlacesEnabled",body.atPlacesEnabled!==false);await store.setJSON("leavePlacesEnabled",body.leavePlacesEnabled!==false);await store.setJSON("deviceSettings",body.deviceSettings&&typeof body.deviceSettings==="object"?body.deviceSettings:{});return json({ok:true,count:clean.length});
};
