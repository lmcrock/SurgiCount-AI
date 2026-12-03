/**
 * SurgiCount AI — IndexedDB persistence layer (no localStorage).
 *
 * Database:     surgicount-ai (v1)
 * Object store: inspections   keyPath "id" (auto-increment)
 * Indexes:      createdAt, trayName
 *
 * Each record stores the original image, edge preview and annotated result as
 * Blobs, plus settings, counts, the measured processing time and a timestamp.
 */
const DB_NAME = 'surgicount-ai';
const DB_VERSION = 1;
const STORE = 'inspections';

let dbPromise = null;

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) { reject(new Error('IndexedDB is not supported in this browser.')); return; }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
        store.createIndex('createdAt', 'createdAt');
        store.createIndex('trayName', 'trayName');
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Could not open IndexedDB.'));
    req.onblocked = () => reject(new Error('IndexedDB upgrade blocked by another open tab.'));
  });
  dbPromise.catch(() => { dbPromise = null; });
  return dbPromise;
}

function tx(mode, fn) {
  return openDB().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const store = t.objectStore(STORE);
    let result;
    Promise.resolve(fn(store, (r) => { result = r; })).catch(reject);
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('Transaction aborted (storage quota may be exceeded).'));
  }));
}

export function addInspection(record) {
  return tx('readwrite', (store, done) => {
    const req = store.add(record);
    req.onsuccess = () => done(req.result);
  });
}

export function getInspection(id) {
  return tx('readonly', (store, done) => {
    const req = store.get(id);
    req.onsuccess = () => done(req.result);
  });
}

/** All inspections, newest first (walks the createdAt index backwards). */
export function listInspections() {
  return tx('readonly', (store, done) => {
    const out = [];
    const req = store.index('createdAt').openCursor(null, 'prev');
    req.onsuccess = () => {
      const cur = req.result;
      if (cur) { out.push(cur.value); cur.continue(); } else done(out);
    };
  });
}

export function deleteInspection(id) {
  return tx('readwrite', (store) => { store.delete(id); });
}

export function clearInspections() {
  return tx('readwrite', (store) => { store.clear(); });
}

export async function storageEstimate() {
  if (navigator.storage && navigator.storage.estimate) {
    try { return await navigator.storage.estimate(); } catch (_) { return null; }
  }
  return null;
}
