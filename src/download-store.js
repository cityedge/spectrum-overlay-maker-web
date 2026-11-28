'use strict';

// file:// supports IndexedDB in Chrome/Edge. Keep MP4 bytes in disk-backed
// Blob pages so muxer header rewrites and the final download need no full copy.
async function createDownloadStore(count) {
  const prefix = 'spectrum-overlay-export-v1-';
  const name = prefix + crypto.randomUUID();
  const pageSize = 1024 * 1024;
  const zeros = new Blob([new Uint8Array(pageSize)]);
  const lengths = Array(count).fill(0);
  const stores = lengths.map((_, i) => String(i));

  // Recover space after a tab crash. IDB defers deletion of a live export's
  // private database until its owning connection closes.
  for (const previous of await indexedDB.databases()) {
    if (previous.name?.startsWith(prefix)) indexedDB.deleteDatabase(previous.name);
  }
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => stores.forEach(store => request.result.createObjectStore(store));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

  function write(index, {position, data}) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(stores[index], 'readwrite');
      const store = tx.objectStore(stores[index]);
      tx.onabort = () => reject(tx.error || new Error('Download storage write aborted'));
      tx.oncomplete = () => {
        lengths[index] = Math.max(lengths[index], position + data.length);
        resolve();
      };
      for (let offset = 0; offset < data.length;) {
        const at = position + offset;
        const page = Math.floor(at / pageSize);
        const start = at % pageSize;
        const size = Math.min(data.length - offset, pageSize - start);
        const update = new Blob([data.subarray(offset, offset + size)]);
        if (size === pageSize) {
          store.put(update, page);
        } else {
          const read = store.get(page);
          read.onsuccess = () => {
            const prior = read.result || new Blob();
            const gap = Math.max(0, start - prior.size);
            store.put(new Blob([prior.slice(0, start), zeros.slice(0, gap), update, prior.slice(start + size)]), page);
          };
        }
        offset += size;
      }
    });
  }

  function file(index) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(stores[index]);
      const read = tx.objectStore(stores[index]).openCursor();
      const parts = [];
      const length = lengths[index];
      tx.onabort = () => reject(tx.error || new Error('Download storage read aborted'));
      tx.oncomplete = () => resolve(new Blob(parts, {type: 'video/mp4'}));
      read.onsuccess = () => {
        const cursor = read.result;
        if (!cursor) return;
        while (parts.length < cursor.key) parts.push(zeros);
        const size = Math.min(pageSize, length - cursor.key * pageSize);
        const blob = cursor.value;
        parts.push(blob.size === size ? blob : new Blob([blob, zeros.slice(0, size - blob.size)]));
        cursor.continue();
      };
    });
  }

  function dispose() {
    db.close();
    return new Promise((resolve, reject) => {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = resolve;
      request.onerror = () => reject(request.error);
    });
  }
  return {write, file, dispose};
}
