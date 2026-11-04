import { inspect } from 'node:util';
import { Worker } from 'node:worker_threads';
import { HttpError } from '../lib.js';

function bounded(value, fallback, min = 1, max = 2147483647) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= min && number <= max ? number : fallback;
}

export function createReportPool({
  dbPath,
  workerUrl = new URL('./report-worker.js', import.meta.url),
  workers = process.env.REPORT_WORKERS,
  queueMax = process.env.REPORT_QUEUE_MAX,
  companyMax = process.env.REPORT_COMPANY_MAX,
  timeoutMs = process.env.REPORT_TIMEOUT_MS,
  heapMb = process.env.REPORT_WORKER_HEAP_MB,
} = {}) {
  const size = bounded(workers, 1, 1, 2);
  const maxQueue = bounded(queueMax, 32);
  // El tablero simple pide receivables en cada carga y 4 producía 429 con varios usuarios de la misma empresa.
  const maxCompany = bounded(companyMax, 8);
  const timeout = bounded(timeoutMs, 60000);
  // 256 MB deja margen para serializar reportes grandes sin retener todas las filas.
  const heap = bounded(heapMb, 256, 64, 1024);
  const slots = new Set();
  const terminating = new Set();
  const queue = [];
  const counts = new Map();
  let sequence = 0;
  let closed = false;
  function terminate(slot) {
    const pending = slot.worker.terminate();
    terminating.add(pending);
    const finished = () => {
      terminating.delete(pending);
      dispatch();
    };
    pending.then(finished, finished);
    return pending;
  }
  function settle(job, error, result) {
    clearTimeout(job.timer);
    const count = counts.get(job.params?.cid) - 1;
    if (count) counts.set(job.params?.cid, count); else counts.delete(job.params?.cid);
    if (error) job.reject(error); else job.resolve(result);
  }
  function fail(slot, status, cause) {
    if (!slots.delete(slot)) return;
    const error = new HttpError(status, status === 503
      ? 'Se agotó el tiempo para generar el reporte. Inténtalo nuevamente.'
      : 'No se pudo generar el reporte.');
    if (cause) {
      const name = ['receivables', 'payables', 'dgii-606', 'dgii-607', 'dgii-608'].includes(slot.job?.name) ? slot.job.name : 'unknown';
      const diagnostic = `[report-worker] report=${name} cause=${cause}`;
      // El manejador HTTP registra este error una sola vez, sin pila ni datos de empresa.
      error[inspect.custom] = () => diagnostic;
      if (!slot.job) console.error(diagnostic);
    }
    if (slot.job) settle(slot.job, error);
    slot.job = null;
    terminate(slot);
    dispatch();
  }
  function spawn() {
    const worker = new Worker(workerUrl, { workerData: { dbPath }, resourceLimits: { maxOldGenerationSizeMb: heap } });
    const slot = { worker, job: null };
    slots.add(slot);
    worker.on('message', (message) => {
      if (!slots.has(slot) || message.jobId !== slot.job?.jobId) return;
      const job = slot.job;
      slot.job = null;
      settle(job, message.error ? new HttpError(500, 'No se pudo generar el reporte.') : null,
        { json: message.json, total: message.total });
      dispatch();
    });
    worker.on('error', (error) => fail(slot, 500, error.code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'ERR_WORKER_OUT_OF_MEMORY' : 'worker error'));
    worker.on('exit', (code) => fail(slot, 500, code !== 0 ? `exit code ${code}` : undefined));
    worker.unref();
    return slot;
  }
  function dispatch() {
    if (closed) return;
    while (queue.length) {
      let slot = [...slots].find((item) => !item.job);
      if (!slot && slots.size + terminating.size >= size) return;
      if (!slot) {
        try { slot = spawn(); }
        catch { settle(queue.shift(), new HttpError(500, 'No se pudo generar el reporte.')); continue; }
      }
      const job = queue.shift();
      slot.job = job;
      try { slot.worker.postMessage({ jobId: job.jobId, name: job.name, params: job.params }); }
      catch { fail(slot, 500); }
    }
  }
  return {
    stats() {
      return { live: slots.size, terminating: terminating.size, queued: queue.length };
    },
    run(name, params) {
      if (closed) return Promise.reject(new HttpError(503, 'El servicio de reportes no está disponible.'));
      let error;
      if ((counts.get(params?.cid) || 0) >= maxCompany) error = new HttpError(429, 'Hay demasiados reportes pendientes para esta empresa.');
      else if (queue.length >= maxQueue && slots.size + terminating.size >= size && [...slots].every((slot) => slot.job)) error = new HttpError(503, 'La cola de reportes está llena. Inténtalo nuevamente.');
      if (error) { error.retryAfter = 5; return Promise.reject(error); }
      return new Promise((resolve, reject) => {
        const job = { jobId: ++sequence, name, params, resolve, reject };
        counts.set(params?.cid, (counts.get(params?.cid) || 0) + 1);
        job.timer = setTimeout(() => {
          const index = queue.indexOf(job);
          if (index >= 0) {
            queue.splice(index, 1);
            settle(job, new HttpError(503, 'Se agotó el tiempo para generar el reporte. Inténtalo nuevamente.'));
          } else {
            const slot = [...slots].find((item) => item.job === job);
            if (slot) fail(slot, 503);
          }
        }, timeout);
        queue.push(job);
        dispatch();
      });
    },
    async close() {
      closed = true;
      for (const job of queue.splice(0)) settle(job, new HttpError(503, 'El servicio de reportes no está disponible.'));
      for (const slot of [...slots]) {
        slots.delete(slot);
        if (slot.job) settle(slot.job, new HttpError(503, 'El servicio de reportes no está disponible.'));
        slot.job = null;
        terminate(slot);
      }
      const results = await Promise.allSettled([...terminating]);
      const failure = results.find((result) => result.status === 'rejected');
      if (failure) throw failure.reason;
    },
  };
}
