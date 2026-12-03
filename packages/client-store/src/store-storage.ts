/**
 * The one storage seam for client stores.
 *
 * Every stored value is JSON under one key. Reads tolerate the `{ state, version }` envelope the
 * retired zustand `persist` middleware wrote, so a preference stored before this module existed is
 * still readable; the next write stores the bare value. Every access is guarded: a private window
 * or a full quota degrades to memory instead of throwing into a click handler.
 */

/** `localStorage`, or `null` where there is none (a server render, a blocked-cookies window). */
function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Opt-in checked storage is for recovery-sensitive operations, not best-effort preferences. */
export type StorageMode = "local" | "session";
export type StorageFailureCode =
  | "encoding"
  | "unavailable-storage"
  | "read"
  | "decode"
  | "write"
  | "readback";
export type StorageFailure = {
  readonly ok: false;
  readonly code: StorageFailureCode;
  readonly message: string;
};
export type StorageWriteResult = { readonly ok: true } | StorageFailure;
export type StorageReadResult =
  | { readonly ok: true; readonly present: boolean; readonly value: unknown }
  | StorageFailure;

function checkedStorage(mode: StorageMode): Storage | null {
  try {
    if (typeof window === "undefined") return null;
    return mode === "session" ? window.sessionStorage : window.localStorage;
  } catch {
    return null;
  }
}

function storageFailure(code: StorageFailureCode, key: string): StorageFailure {
  return {
    ok: false,
    code,
    message: `Browser storage ${code} for ${JSON.stringify(key)}. Copy your draft or restore browser storage access before retrying.`,
  };
}

/** Strict recovery read: unlike preferences, corrupt/inaccessible data is not absent data. */
export function readStoredJsonChecked(key: string, mode: StorageMode = "local"): StorageReadResult {
  const store = checkedStorage(mode);
  if (store === null) return storageFailure("unavailable-storage", key);
  let encoded: string | null;
  try {
    encoded = store.getItem(key);
  } catch {
    return storageFailure("read", key);
  }
  if (encoded === null) return { ok: true, present: false, value: null };
  try {
    return { ok: true, present: true, value: JSON.parse(encoded) };
  } catch {
    return storageFailure("decode", key);
  }
}

/** Success acknowledges only exact immediate readback, not future retention or disk durability. */
export function writeStoredJsonChecked(
  key: string,
  value: unknown,
  mode: StorageMode = "local",
): StorageWriteResult {
  let encoded: string | undefined;
  try {
    encoded = JSON.stringify(value);
  } catch {
    return storageFailure("encoding", key);
  }
  if (encoded === undefined) return storageFailure("encoding", key);
  const store = checkedStorage(mode);
  if (store === null) return storageFailure("unavailable-storage", key);
  try {
    store.setItem(key, encoded);
  } catch {
    return storageFailure("write", key);
  }
  try {
    if (store.getItem(key) !== encoded) return storageFailure("readback", key);
  } catch {
    return storageFailure("readback", key);
  }
  return { ok: true };
}

/** Checked removal lets recovery owners retain the old attempt when cleanup is unacknowledged. */
export function removeStoredKeyChecked(
  key: string,
  mode: StorageMode = "local",
): StorageWriteResult {
  const store = checkedStorage(mode);
  if (store === null) return storageFailure("unavailable-storage", key);
  try {
    store.removeItem(key);
  } catch {
    return storageFailure("write", key);
  }
  try {
    if (store.getItem(key) !== null) return storageFailure("readback", key);
  } catch {
    return storageFailure("readback", key);
  }
  return { ok: true };
}

/** The stored value, or `null` when absent or unreadable. Legacy `{ state }` envelopes unwrap. */
export function readStoredJson(key: string): unknown {
  let raw: string | null;
  try {
    raw = storage()?.getItem(key) ?? null;
  } catch {
    return null;
  }
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed) &&
      "state" in parsed
    ) {
      return (parsed as { state?: unknown }).state ?? null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Every stored key that begins with `prefix`, in storage's own order. The drafts store owns one key
 * per session, so it discovers its keys through this helper rather than touching `localStorage`.
 */
export function storedKeysWithPrefix(prefix: string): string[] {
  const store = storage();
  if (store === null) return [];
  const keys: string[] = [];
  try {
    for (let index = 0; index < store.length; index += 1) {
      const key = store.key(index);
      if (key !== null && key.startsWith(prefix)) keys.push(key);
    }
  } catch {
    return [];
  }
  return keys;
}

/** Write one value. A value that cannot be serialized is not persisted; memory still holds it. */
export function writeStoredJson(key: string, value: unknown): void {
  let encoded: string;
  try {
    encoded = JSON.stringify(value);
  } catch {
    return;
  }
  try {
    storage()?.setItem(key, encoded);
  } catch {
    // A full or refused quota is not the store's failure: the value stays live in memory.
  }
}

/** Drop one key. An unreachable or already-absent key is not an error. */
export function removeStoredKey(key: string): void {
  try {
    storage()?.removeItem(key);
  } catch {
    // Nothing to recover: the key is already gone or unreachable.
  }
}

/** Drop every stored key under `prefix`. A partial removal degrades the same way one removal does. */
export function removeStoredKeys(prefix: string): void {
  for (const key of storedKeysWithPrefix(prefix)) removeStoredKey(key);
}

/**
 * Write the snapshot whenever the store changes, so a store using this helper never writes storage
 * from an action itself. This matches what the retired `persist` middleware did (every `set`
 * persisted) but persists only the caller's slice. `isEmpty` removes the key instead of storing an
 * empty payload, so a preference returning to its default leaves no stale value behind.
 */
export function persistOnChange<T>(
  store: { subscribe: (listener: (state: T) => void) => () => void; getState: () => T },
  key: string,
  snapshot: (state: T) => unknown,
  isEmpty?: (value: unknown) => boolean,
): void {
  let last: string | null = null;
  store.subscribe((state) => {
    const value = snapshot(state);
    let encoded: string;
    try {
      encoded = JSON.stringify(value);
    } catch {
      // The encode sits inside the same guard as the write because this runs in the store's
      // subscriber: a throw here would leave the action that changed the store and reach the
      // click handler that called it.
      return;
    }
    if (encoded === last) return;
    last = encoded;
    if (isEmpty?.(value) === true) removeStoredKey(key);
    else writeStoredJson(key, value);
  });
}
