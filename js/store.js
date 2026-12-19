// Stockage local (IndexedDB). Tout ce qui est enregistré ici est déjà chiffré,
// sauf l'en-tête du coffre, qui ne contient que des clés chiffrées.

const DB_NAME = 'super-app-familiale';
const DB_VERSION = 1;

let dbPromise = null;

function openDB() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
        if (!db.objectStoreNames.contains('records')) db.createObjectStore('records', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs', { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

async function run(storeNames, mode, fn) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeNames, mode);
    let result;
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
    const stores = Array.isArray(storeNames) ? storeNames.map((n) => tx.objectStore(n)) : [tx.objectStore(storeNames)];
    const out = fn(...stores);
    if (out && typeof out.onsuccess !== 'undefined') {
      out.onsuccess = () => {
        result = out.result;
      };
    }
  });
}

export const getHeader = () => run('meta', 'readonly', (s) => s.get('header'));
export const setHeader = (header) => run('meta', 'readwrite', (s) => s.put(header, 'header'));

export const putRecord = (rec) => run('records', 'readwrite', (s) => s.put(rec));
export const deleteRecord = (id) => run('records', 'readwrite', (s) => s.delete(id));
export const allRecords = () => run('records', 'readonly', (s) => s.getAll());

export const putBlob = (blob) => run('blobs', 'readwrite', (s) => s.put(blob));
export const getBlob = (id) => run('blobs', 'readonly', (s) => s.get(id));
export const deleteBlob = (id) => run('blobs', 'readwrite', (s) => s.delete(id));
export const allBlobs = () => run('blobs', 'readonly', (s) => s.getAll());

export function clearAll() {
  return run(['meta', 'records', 'blobs'], 'readwrite', (m, r, b) => {
    m.clear();
    r.clear();
    b.clear();
  });
}

export function replaceAll({ header, records, blobs }) {
  return run(['meta', 'records', 'blobs'], 'readwrite', (m, r, b) => {
    m.clear();
    r.clear();
    b.clear();
    m.put(header, 'header');
    for (const rec of records) r.put(rec);
    for (const blob of blobs) b.put(blob);
  });
}
