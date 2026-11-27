// The local best for the Capung hop, per field, in localStorage. Storage can be missing, blocked
// (private windows, file:// pages, sandboxed frames) or full; every call is guarded, the game keeps
// a session-only best in memory whatever happens, and `status` says which of the two the HUD shows.
import { HOP } from '../core/config.js';

export function createRecords(storage = (() => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
})()) {
  const session = {};
  let status = storage ? 'saved' : 'session only';

  function readAll() {
    if (!storage) return {};
    try {
      const raw = storage.getItem(HOP.storageKey);
      const data = raw ? JSON.parse(raw) : {};
      return data && typeof data === 'object' ? data : {};
    } catch {
      status = 'session only';
      return {};
    }
  }

  return {
    get status() {
      return status;
    },
    best(field) {
      const stored = readAll()[field];
      const mem = session[field];
      const valid = stored && Number.isFinite(stored.score) ? stored : null;
      if (valid && (!mem || valid.score >= mem.score)) return valid;
      return mem || null;
    },
    // Keep a finished run if it beats the best; returns true when it did.
    offer(field, result) {
      const prev = this.best(field);
      if (prev && prev.score >= result.score) return false;
      const entry = { score: result.score, time: Math.round(result.time * 10) / 10, rings: result.threaded };
      session[field] = entry;
      if (storage) {
        try {
          const all = readAll();
          all[field] = entry;
          storage.setItem(HOP.storageKey, JSON.stringify(all));
          status = 'saved';
        } catch {
          status = 'session only';
        }
      }
      return true;
    },
  };
}
