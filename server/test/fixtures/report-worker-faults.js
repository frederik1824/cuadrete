import { parentPort } from 'node:worker_threads';

parentPort?.on('message', ({ jobId, name, params }) => {
  if (name === 'crash') throw new Error('PRIVATE SQL password=/private/database.db');
  if (name === 'hang') return;
  if (name === 'error') return parentPort.postMessage({ jobId, error: 'PRIVATE SQL password=/private/database.db' });
  setTimeout(() => parentPort.postMessage({ jobId, json: JSON.stringify([{ cid: params.cid }]), total: 1 }), params.delay || 0);
});
