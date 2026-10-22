import fs from 'node:fs';

export let lastWalMaintenance = null;

export function walCheckpointThresholdBytes(value = process.env.DB_WAL_CHECKPOINT_MB) {
  const number = value === undefined || String(value).trim() === '' ? 64 : Number(value);
  const mb = Number.isSafeInteger(number) && number >= 8 && number <= 4096 ? number : 64;
  return mb * 1024 * 1024;
}

export function runWalMaintenance({ db, walBytes, thresholdBytes = walCheckpointThresholdBytes(), now = () => new Date().toISOString(), log = console.log } = {}) {
  if (!(walBytes > thresholdBytes)) return null;
  try {
    const row = db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
    const result = { at: now(), checkpointed_pages: Number(row?.checkpointed ?? 0), ok: Number(row?.busy ?? 1) === 0 };
    lastWalMaintenance = result;
    log(`SQLite WAL checkpoint: ${result.ok ? 'ok' : 'busy'}, ${result.checkpointed_pages} páginas`);
    return result;
  } catch (error) {
    const result = { at: now(), checkpointed_pages: 0, ok: false };
    lastWalMaintenance = result;
    log(`SQLite WAL checkpoint: error (${error.message})`);
    return result;
  }
}

export function startWalMaintenance({ db, walPath, thresholdBytes = walCheckpointThresholdBytes(), intervalMs = 10 * 60 * 1000 } = {}) {
  const tick = () => {
    let walBytes = 0;
    try { walBytes = fs.statSync(walPath).size; } catch { /* WAL aún no existe */ }
    runWalMaintenance({ db, walBytes, thresholdBytes });
  };
  return setInterval(tick, intervalMs).unref();
}
