import { getStore } from "@netlify/blobs";
import { createHash, timingSafeEqual } from "node:crypto";
import { recordLocationEvent } from "../lib/location-events.mjs";
const hash=v=>createHash("sha256").update(String(v)).digest("hex");
const equal=(a,b)=>{const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y);};
const reply=(body,status=200)=>new Response(body,{status,headers:{"Cache-Control":"no-store","Content-Type":"application/json"}});
export function makeOwnTracksHandler({getStore,recordLocationEvent}) { return async request=>{
 if(request.method!=="POST")return reply("{}",405);
 let id="",password="";try{const h=request.headers.get("authorization")||"";if(!h.startsWith("Basic "))throw 0;const decoded=Buffer.from(h.slice(6),"base64").toString("utf8");const i=decoded.indexOf(":");if(i<0)throw 0;id=decoded.slice(0,i);password=decoded.slice(i+1);}catch{return reply("{}",401);}
 if(!/^[a-f0-9-]{36}$/i.test(id)||!password)return reply("{}",401);
 const db=getStore({ name: "gps-access", consistency: "strong" });try{
 const device=await db.get("device:"+id,{type:"json"});if(!device||device.revokedAt||device.platform!=="OwnTracks"||!equal(hash(password),device.tokenHash))return reply("{}",401);
 const p=await request.json();if(p?._type!=="location")return reply("[]");
 if(!Number.isFinite(p.lat)||!Number.isFinite(p.lon)||Math.abs(p.lat)>90||Math.abs(p.lon)>180)return reply("{}",400);
 const now=Date.now();await getStore({ name: "gps-locations", consistency: "strong" }).setJSON("location:pwa:"+id,{device:"pwa",trackerId:id,name:device.name,lat:p.lat,lon:p.lon,accuracy:p.acc??null,altitude:p.alt??null,velocity:p.vel??null,battery:p.batt??null,reportedAt:Number.isFinite(p.tst)?p.tst*1000:now,receivedAt:now});await recordLocationEvent({device:"pwa",trackerId:id,name:device.name,lat:p.lat,lon:p.lon,receivedAt:now});return reply("[]");
 }catch(e){console.error("OwnTracks device update failed",e);return reply("{}",500);}
}; }
export default makeOwnTracksHandler({getStore,recordLocationEvent});
