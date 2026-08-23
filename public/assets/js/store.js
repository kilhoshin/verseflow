/**
 * Tiny promise wrapper around IndexedDB.
 *
 * Everything the reader downloads (chapters, cross-references, the manifest)
 * lands here so a second visit — and every offline visit — is served locally.
 * If IndexedDB is unavailable (private mode, ancient browser) the whole module
 * degrades to an in-memory Map and the app keeps working, just without
 * persistence.
 */

const DB_NAME = 'verseflow';
const DB_VERSION = 1;
const STORE = 'kv';

let dbPromise = null;
const memory = new Map();

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve(null);
    let req;
    try {
      req = indexedDB.open(DB_NAME, DB_VERSION);
    } catch {
      return resolve(null);
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });
  return dbPromise;
}

export async function get(key) {
  const db = await openDb();
  if (!db) return memory.get(key);
  return new Promise((resolve) => {
    let req;
    try {
      req = db.transaction(STORE, 'readonly').objectStore(STORE).get(key);
    } catch {
      return resolve(undefined);
    }
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(undefined);
  });
}

export async function set(key, value) {
  const db = await openDb();
  if (!db) {
    memory.set(key, value);
    return;
  }
  return new Promise((resolve) => {
    let tx;
    try {
      tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(value, key);
    } catch {
      return resolve();
    }
    tx.oncomplete = () => resolve();
    // A quota error must never break reading — the network copy still works.
    tx.onerror = () => resolve();
    tx.onabort = () => resolve();
  });
}

export async function clear() {
  memory.clear();
  const db = await openDb();
  if (!db) return;
  return new Promise((resolve) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}
