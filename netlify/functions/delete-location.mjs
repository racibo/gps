import { getStore } from "@netlify/blobs";
import { timingSafeEqual } from "node:crypto";
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
const equal=(a,b)=>{const x=Buffer.from(String(a??"")),y=Buffer.from(String(b??""));return x.length===y.length&&timingSafeEqual(x,y);};
export default async request=>{
 if(request.method!=="DELETE")return json({error:"Niedozwolona metoda."},405);
 const expected=process.env.VIEWER_TOKEN||"",auth=request.headers.get("authorization")||"",supplied=auth.startsWith("Bearer ")?auth.slice(7):"";
 if(!expected||!equal(expected,supplied))return json({error:"Brak uprawnień."},401);
 let body;try{body=await request.json();}catch{return json({error:"Nieprawidłowe dane."},400);}
 const device=String(body.device||"").toLowerCase(),trackerId=String(body.trackerId||"");
 if(!device||!trackerId||device.length>40||trackerId.length>128)return json({error:"Brak identyfikatora urządzenia."},400);
 try{
  const store=getStore("gps-locations"),listed=await store.list({prefix:"location:"});let deleted=0;
  for(const blob of listed.blobs){const item=await store.get(blob.key,{type:"json"});if(item&&String(item.device||"").toLowerCase()===device&&String(item.trackerId||"")===trackerId){await store.delete(blob.key);deleted++;}}
  return json({ok:true,deleted});
 }catch(error){console.error("Could not delete GPS location",error);return json({error:"Nie udało się usunąć lokalizacji z bazy."},500);}
};
