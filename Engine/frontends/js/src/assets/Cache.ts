import { warnOnce } from '../utils.js';

/** What has been loaded, by name. */
export class CacheClass {
    private readonly entries = new Map<unknown, unknown>();

    has(key: unknown): boolean {
        return this.entries.has(key);
    }

    get<T = any>(key: unknown): T {
        if (!this.entries.has(key)) warnOnce(`Asset id ${String(key)} was not found in the Cache`);
        return this.entries.get(key) as T;
    }

    set<T>(key: unknown | unknown[], value: T): void {
        for (const name of Array.isArray(key) ? key : [key]) this.entries.set(name, value);
    }

    remove(key: unknown): void {
        // A file is filed under its address and its aliases: all of them go.
        const value = this.entries.get(key);
        if (value === undefined) return;
        for (const [name, other] of this.entries) if (other === value) this.entries.delete(name);
    }

    reset(): void {
        this.entries.clear();
    }
}

export const Cache = new CacheClass();
