/** Photos captured without a connection, kept on the device (IndexedDB) until they can be sent. */

const DB = 'aicser-capture';
const STORE = 'pending';
export type Pending = { id: number; file: File; what: string; at: number };

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const req = fn(db.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export const add = (file: File, what: string) => run('readwrite', (s) => s.add({ file, what, at: Date.now() }));
export const all = () => run<Pending[]>('readonly', (s) => s.getAll() as IDBRequest<Pending[]>).catch(() => [] as Pending[]);
export const remove = (id: number) => run('readwrite', (s) => s.delete(id));
export const count = () => run<number>('readonly', (s) => s.count()).catch(() => 0);
