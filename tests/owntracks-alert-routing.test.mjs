import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {makeOwnTracksHandler} from '../netlify/functions/owntracks-device.mjs';

const id='12345678-1234-1234-1234-123456789abc', token='test-token';
const device={name:'Tata',platform:'OwnTracks',tokenHash:createHash('sha256').update(token).digest('hex')};
function setup() {
 const positions=new Map(), calls=[];
 const getStore=({name})=>({get:async()=>device,setJSON:async(k,v)=>positions.set(k,v)});
 const handler=makeOwnTracksHandler({getStore,recordLocationEvent:async item=>calls.push(item)});
 const request=(body,pass=token)=>new Request('https://example.test',{method:'POST',headers:{authorization:'Basic '+Buffer.from(id+':'+pass).toString('base64')},body:JSON.stringify(body)});
 return {positions,calls,handler,request};
}
test('OwnTracks position is saved and forwarded to shared alert engine',async()=>{
 const x=setup(), res=await x.handler(x.request({_type:'location',lat:54.4,lon:18.6,tst:1700000000}));
 assert.equal(res.status,200);assert.deepEqual(await res.json(),[]);
 assert.equal(x.positions.get('location:pwa:'+id).lat,54.4);
 assert.equal(x.calls.length,1);assert.equal(x.calls[0].trackerId,id);
 assert.equal(x.calls[0].name,'Tata');assert.equal(x.calls[0].device,'pwa');
});
test('non-location messages and invalid credentials do not trigger alerts',async()=>{
 const x=setup();
 assert.equal((await x.handler(x.request({_type:'transition'}))).status,200);
 assert.equal((await x.handler(x.request({_type:'location',lat:54,lon:18},'wrong'))).status,401);
 assert.equal((await x.handler(x.request({_type:'location',lat:100,lon:18}))).status,400);
 assert.equal(x.calls.length,0);assert.equal(x.positions.size,0);
});
