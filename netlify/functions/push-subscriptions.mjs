import { getStore } from "@netlify/blobs";
import { timingSafeEqual,createHash } from "node:crypto";
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
function admin(req){const expected=process.env.VIEWER_TOKEN||"",h=req.headers.get("authorization")||"",given=h.startsWith("Bearer ")?h.slice(7):"";const a=Buffer.from(expected),b=Buffer.from(given);return !!expected&&a.length===b.length&&timingSafeEqual(a,b);}
export default async request=>{
 if(!admin(request))return json({error:"Brak uprawnień."},401);
 const publicKey=process.env.VAPID_PUBLIC_KEY||"",privateKey=process.env.VAPID_PRIVATE_KEY||"",subject=process.env.VAPID_SUBJECT||"";
 if(request.method==="GET")return json({publicKey:publicKey&&privateKey&&subject?publicKey:"",configured:!!(publicKey&&privateKey&&subject)});
 if(request.method!=="POST")return json({error:"Niedozwolona metoda."},405);
 const body=await request.json().catch(()=>({})),sub=body.subscription;
 if(!sub?.endpoint||!sub?.keys?.p256dh||!sub?.keys?.auth)return json({error:"Nieprawidłowa subskrypcja."},400);
 const key="push:"+createHash("sha256").update(sub.endpoint).digest("hex");
 await getStore("gps-access").setJSON(key,sub);return json({ok:true});
};
