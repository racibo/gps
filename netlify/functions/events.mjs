import { getStore } from "@netlify/blobs";
import { timingSafeEqual } from "node:crypto";
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
function admin(req){const expected=process.env.VIEWER_TOKEN||"",h=req.headers.get("authorization")||"",given=h.startsWith("Bearer ")?h.slice(7):"";const a=Buffer.from(expected),b=Buffer.from(given);return !!expected&&a.length===b.length&&timingSafeEqual(a,b);}
export default async request=>{
 if(request.method!=="GET")return json({error:"Niedozwolona metoda."},405);
 if(!admin(request))return json({error:"Brak uprawnień."},401);
 try{const store=getStore("gps-events"),listed=await store.list({prefix:"event:"}),events=(await Promise.all(listed.blobs.map(b=>store.get(b.key,{type:"json"})))).filter(Boolean).sort((a,b)=>b.occurredAt-a.occurredAt).slice(0,500);return json({events});}
 catch(e){console.error("GPS event history failed",e);return json({error:"Nie udało się odczytać historii."},500);}
};
