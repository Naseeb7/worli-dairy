/** In-memory repository for UI work that does not yet have an approved backend workflow. */
export interface Repository<TItem> {
  list(): Promise<TItem[]>;
}

export class MockRepository<TItem> implements Repository<TItem> {
  constructor(private readonly items: readonly TItem[] = []) {}

  async list(): Promise<TItem[]> {
    return [...this.items];
  }
}
