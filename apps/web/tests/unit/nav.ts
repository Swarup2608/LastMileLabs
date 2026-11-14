import { vi } from 'vitest';

export const nav = {
  path: '/',
  search: '',
  params: {} as Record<string, string>,
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
  reset() {
    this.path = '/';
    this.search = '';
    this.params = {};
    for (const f of Object.values(this.router)) f.mockReset();
  },
  at(path: string, search = '', params: Record<string, string> = {}) {
    this.path = path;
    this.search = search;
    this.params = params;
  },
};
