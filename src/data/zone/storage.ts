/**
 * Stockage clé → valeur asynchrone, derrière lequel se cache IndexedDB.
 *
 * Le cache des zones ne dépend que de cette interface : IndexedDB dans le navigateur
 * (`createIndexedDbStorage`), une `Map` en mémoire dans les tests (`createMemoryStorage`).
 * Les valeurs sont copiées par l'algorithme de clonage structuré dans les deux cas :
 * `Float32Array`, `Date`, objets et tableaux sont restitués tels quels, les fonctions
 * sont refusées.
 */

export interface KeyValueStorage {
  /** Valeur enregistrée sous `key`, ou `undefined`. */
  get(key: string): Promise<unknown>;
  /** Enregistre (ou remplace) la valeur. */
  set(key: string, value: unknown): Promise<void>;
  /** Efface la valeur, si elle existe. */
  delete(key: string): Promise<void>;
  /** Efface tout. */
  clear(): Promise<void>;
}

/** Stockage en mémoire, avec copie par clonage structuré comme IndexedDB. */
export function createMemoryStorage(): KeyValueStorage & { readonly size: number; keys(): string[] } {
  const entries = new Map<string, unknown>();
  return {
    get: async (key) => (entries.has(key) ? structuredClone(entries.get(key)) : undefined),
    set: async (key, value) => {
      entries.set(key, structuredClone(value));
    },
    delete: async (key) => {
      entries.delete(key);
    },
    clear: async () => {
      entries.clear();
    },
    get size() {
      return entries.size;
    },
    keys: () => [...entries.keys()],
  };
}

export const IDB_DATABASE_NAME = 'gentown';
export const IDB_STORE_NAME = 'zone-cache';
const IDB_VERSION = 1;

export interface IndexedDbStorageOptions {
  readonly databaseName?: string;
  readonly storeName?: string;
  /** Fabrique IndexedDB ; celle du navigateur par défaut. */
  readonly indexedDB?: IDBFactory;
}

/**
 * Stockage dans IndexedDB (base `gentown`, magasin `zone-cache`, clés hors ligne).
 * La base est ouverte à la première opération. Les erreurs (navigation privée,
 * quota dépassé…) sont renvoyées telles quelles : c'est au cache de les ignorer.
 */
export function createIndexedDbStorage(options: IndexedDbStorageOptions = {}): KeyValueStorage {
  const databaseName = options.databaseName ?? IDB_DATABASE_NAME;
  const storeName = options.storeName ?? IDB_STORE_NAME;
  let opening: Promise<IDBDatabase> | null = null;

  const open = (): Promise<IDBDatabase> => {
    if (opening) return opening;
    opening = new Promise<IDBDatabase>((resolve, reject) => {
      const factory = options.indexedDB ?? globalThis.indexedDB;
      if (!factory) {
        reject(new Error('IndexedDB est indisponible dans ce navigateur.'));
        return;
      }
      const request = factory.open(databaseName, IDB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(storeName)) db.createObjectStore(storeName);
      };
      request.onsuccess = () => {
        const db = request.result;
        // Une autre version de la page veut mettre la base à jour : on la libère.
        db.onversionchange = () => {
          db.close();
          opening = null;
        };
        resolve(db);
      };
      request.onerror = () => reject(request.error ?? new Error('Ouverture d’IndexedDB impossible.'));
      request.onblocked = () => reject(new Error('Ouverture d’IndexedDB bloquée par un autre onglet.'));
    });
    // Un échec d'ouverture n'est pas définitif : on réessaiera à la prochaine opération.
    opening.catch(() => {
      opening = null;
    });
    return opening;
  };

  const run = async <T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest): Promise<T> => {
    const db = await open();
    return new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(storeName, mode);
      const request = action(transaction.objectStore(storeName));
      let result: T;
      request.onsuccess = () => {
        result = request.result as T;
      };
      transaction.oncomplete = () => resolve(result);
      transaction.onabort = () => reject(transaction.error ?? request.error ?? new Error('Transaction IndexedDB annulée.'));
      transaction.onerror = () => reject(transaction.error ?? request.error ?? new Error('Erreur IndexedDB.'));
    });
  };

  return {
    get: (key) => run<unknown>('readonly', (store) => store.get(key)),
    set: async (key, value) => {
      await run('readwrite', (store) => store.put(value, key));
    },
    delete: async (key) => {
      await run('readwrite', (store) => store.delete(key));
    },
    clear: async () => {
      await run('readwrite', (store) => store.clear());
    },
  };
}
