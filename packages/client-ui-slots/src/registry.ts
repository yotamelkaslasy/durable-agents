/**
 * A typed, React-free slot registry.
 *
 * Ported from upstream's `ui-slots` requirements without the Cordis plugin platform:
 * declaration-as-authorization, the
 * `single`/`list`/`keyed` cardinalities, `root`/`session` scopes, stable ordering. A
 * consumer package declares the slots it renders by merging `SlotMap`; a declaration is
 * the authorization to register and an undeclared key is a programming error.
 *
 * Not ported: chain cardinality, owner-dispatched `entryKey`, `select(owner)` election,
 * store seats, locale sections and inject faces. There is no plugin lifetime here, so
 * `register` returns its own unregister and the caller owns disposal.
 */

/** The typed slot catalogue. Consumer packages merge their keys into this interface. */
export interface SlotMap {}

/** A declared slot key. An empty `SlotMap` means no slot exists yet. */
export type SlotKey = keyof SlotMap;

/**
 * `single` renders one cell, `list` renders ordered cells, `keyed` renders one cell per
 * declared key (the conversation target roster is the first keyed consumer).
 */
export type SlotKind = "single" | "list" | "keyed";

/** `session` is bound to an open session; `root` is app-wide. Metadata, not a lifetime. */
export type SlotScope = "root" | "session";

export type SlotDeclaration = {
  readonly kind: SlotKind;
  readonly scope: SlotScope;
};

export type SlotEntry<K extends SlotKey = SlotKey> = {
  /** Stable identity used for ordering and de-duplication diagnostics. */
  readonly id: string;
  /** The registering package. Used in error messages; not a permission model. */
  readonly owner: string;
  /** Ascending position; ties fall back to `id`, never to registration order. */
  readonly order?: number | undefined;
  /** Required for `keyed` slots, forbidden otherwise. */
  readonly key?: string | undefined;
  readonly value: SlotMap[K];
};

function byOrder(
  left: { id: string; order?: number | undefined },
  right: { id: string; order?: number | undefined },
): number {
  const order = (left.order ?? 0) - (right.order ?? 0);
  return order !== 0 ? order : left.id.localeCompare(right.id);
}

export class SlotRegistry {
  readonly #declarations = new Map<string, SlotDeclaration>();
  readonly #entries = new Map<string, SlotEntry[]>();

  /** Establish one slot. A second declaration of the same key is a programming error. */
  declare<K extends SlotKey>(key: K, declaration: SlotDeclaration): void {
    if (this.#declarations.has(key)) throw new Error(`Slot "${key}" is already declared`);
    this.#declarations.set(key, declaration);
    this.#entries.set(key, []);
  }

  /** Whether the key was declared by its owning surface. */
  declared(key: SlotKey): boolean {
    return this.#declarations.has(key);
  }

  declaration(key: SlotKey): SlotDeclaration | undefined {
    return this.#declarations.get(key);
  }

  /**
   * Register one entry. The key must be declared first; `single` refuses a second entry and
   * `keyed` refuses a second entry with the same key. Returns the unregister function.
   */
  register<K extends SlotKey>(key: K, entry: SlotEntry<K>): () => void {
    const declaration = this.#declarations.get(key);
    if (declaration === undefined) throw new Error(`Slot "${key}" is not declared`);
    const entries = this.#entries.get(key);
    if (entries === undefined) throw new Error(`Slot "${key}" has no entry list`);
    if (declaration.kind === "single" && entries.length > 0) {
      throw new Error(`Slot "${key}" is single and already has an entry`);
    }
    if (declaration.kind === "keyed") {
      if (entry.key === undefined || entry.key.length === 0) {
        throw new Error(`Slot "${key}" is keyed and needs an entry key`);
      }
      if (entries.some((existing) => existing.key === entry.key)) {
        throw new Error(`Slot "${key}" already has an entry with key "${entry.key}"`);
      }
    } else if (entry.key !== undefined) {
      throw new Error(`Slot "${key}" is not keyed and cannot take an entry key`);
    }
    if (entries.some((existing) => existing.id === entry.id)) {
      throw new Error(`Slot "${key}" already has an entry with id "${entry.id}"`);
    }
    entries.push(entry);
    entries.sort(byOrder);
    return () => {
      const index = entries.indexOf(entry);
      if (index >= 0) entries.splice(index, 1);
    };
  }

  /** Ordered entries for a declared slot. The list is a copy; mutation cannot reach the registry. */
  entries<K extends SlotKey>(key: K): readonly SlotEntry<K>[] {
    if (!this.#declarations.has(key)) throw new Error(`Slot "${key}" is not declared`);
    return [...(this.#entries.get(key) ?? [])] as unknown as readonly SlotEntry<K>[];
  }

  /** The one entry of a `single` slot, if any. */
  single<K extends SlotKey>(key: K): SlotEntry<K> | undefined {
    if (this.#declarations.get(key)?.kind !== "single") {
      throw new Error(`Slot "${key}" is not single`);
    }
    return this.entries(key)[0];
  }

  /** The keyed entries of a `keyed` slot, in entry order. */
  keyed<K extends SlotKey>(key: K): ReadonlyMap<string, SlotEntry<K>> {
    if (this.#declarations.get(key)?.kind !== "keyed") {
      throw new Error(`Slot "${key}" is not keyed`);
    }
    return new Map(this.entries(key).map((entry) => [entry.key as string, entry]));
  }
}

export function createSlotRegistry(): SlotRegistry {
  return new SlotRegistry();
}
