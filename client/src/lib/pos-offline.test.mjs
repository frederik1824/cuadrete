import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

test('worker de retirada: sin fetch/cache y limpia solo cachés del POS antes de salir', async () => {
  const handlers={}, removed=[]; let claimed=false, unregistered=false, skipped=false;
  vm.runInNewContext(fs.readFileSync(new URL('../../public/sw.js', import.meta.url),'utf8'), {
    self:{addEventListener:(event,fn)=>handlers[event]=fn,skipWaiting:()=>{skipped=true;},clients:{claim:async()=>{claimed=true;}},registration:{unregister:async()=>{unregistered=true;}}},
    caches:{keys:async()=>['devs-erp-pos-v1','other-app'],delete:async key=>removed.push(key)},
  });
  assert.equal(handlers.fetch,undefined); handlers.install(); assert.equal(skipped,true);
  let done; handlers.activate({waitUntil:p=>{done=p;}}); await done;
  assert.deepEqual(removed,['devs-erp-pos-v1']); assert.equal(claimed,true); assert.equal(unregistered,true);
});

test('POS offline no guarda datos; purga confirmada al borrar y después de sincronizar', async () => {
  const source=fs.readFileSync(new URL('./pos-offline.ts',import.meta.url),'utf8');
  const js=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText;
  const mod=await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);
  let deletions=0;
  globalThis.window={indexedDB:{}};
  globalThis.indexedDB={deleteDatabase(name){assert.equal(name,'devs_erp_pos_offline');deletions++;const req={};queueMicrotask(()=>req.onsuccess());return req;},open(){assert.fail('no se debe abrir almacenamiento offline');}};
  try {
    assert.equal(mod.POS_OFFLINE_ENABLED,false);
    await mod.cacheCatalogOffline(1,{customer:'privado',price:100});
    assert.equal(await mod.getCachedCatalogOffline(1),null);
    assert.deepEqual(await mod.getPendingSalesOffline(),[]);
    await assert.rejects(()=>mod.savePendingSaleOffline({offline_id:'x'}),/deshabilitadas/);
    await mod.clearOfflineData(); await mod.markSaleSyncedOffline('x',{invoice_id:1,number:'1'});
    assert.equal(deletions,2);
    globalThis.indexedDB.deleteDatabase=()=>{const req={};queueMicrotask(()=>req.onblocked());return req;};
    await assert.rejects(()=>mod.clearOfflineData(),/Cierra otras pestañas/);
  } finally {delete globalThis.window;delete globalThis.indexedDB;}
});
