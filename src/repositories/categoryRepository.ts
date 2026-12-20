import type { CategoryGroup, MerchantCategory } from '../domain/types.js';
import type { Db } from './db.js';

export class CategoryRepository {
  constructor(private readonly db: Db) {}

  /** Replaces the local snapshot of the dictionary; the upstream dictionary is authoritative. */
  replaceAll(categories: MerchantCategory[]): void {
    const insert = this.db.prepare('INSERT INTO merchant_categories (code, name, grp) VALUES (?, ?, ?)');
    this.db.prepare('DELETE FROM merchant_categories').run();
    for (const c of categories) insert.run(c.code, c.name, c.group);
  }

  list(): MerchantCategory[] {
    const rows = this.db.prepare('SELECT code, name, grp FROM merchant_categories ORDER BY code').all() as Array<{
      code: string;
      name: string;
      grp: CategoryGroup;
    }>;
    return rows.map((r) => ({ code: r.code, name: r.name, group: r.grp }));
  }
}
