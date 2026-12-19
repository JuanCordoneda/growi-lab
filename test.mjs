import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';
const base=process.env.API || 'http://127.0.0.1:3000';
const submit=(key,topic='reservas',tone='neutral')=>fetch(base+'/drafts',{
  method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':key},
  body:JSON.stringify({topic,tone})
});
test('dos solicitudes simultáneas producen un solo identificador',async()=>{
  const key=randomUUID();
  const responses=await Promise.all([submit(key),submit(key)]);
  for(const res of responses)assert.equal(res.status,202);
  const [a,b]=await Promise.all(responses.map(r=>r.json()));
  assert.equal(a.id,b.id);
});
test('otra carga con la misma clave da 409',async()=>{
  const key=randomUUID();
  assert.equal((await submit(key)).status,202);
  assert.equal((await submit(key,'pagos')).status,409);
});
test('rechaza tema vacío, tono inválido y clave vacía',async()=>{
  for(const args of [[randomUUID(),' '],[randomUUID(),'x','otro'],['']])
    assert.equal((await submit(...args)).status,400);
});
test('un trabajo inexistente da 404',async()=>{
  assert.equal((await fetch(base+'/drafts/'+'0'.repeat(64))).status,404);
});
test('el worker completa un borrador vía Python',async()=>{
  const {statusUrl}=await (await submit(randomUUID(),'cambios de horario','cercano')).json();
  for(let i=0;i<100;i++){
    const data=await (await fetch(base+statusUrl)).json();
    if(data.state==='completed'){
      assert.ok(data.result.draft);
      assert.ok(['demo','ollama'].includes(data.result.source));
      return;
    }
    assert.notEqual(data.state,'failed');
    await wait(300);
  }
  assert.fail('No se completó a tiempo');
});
