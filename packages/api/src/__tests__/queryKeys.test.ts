import { describe, expect, it } from 'vitest';
import { hashKey } from '@tanstack/react-query';
import { queryKeys } from '../queryKeys';

const startsWith = (key: readonly unknown[], prefix: readonly unknown[]) => prefix.every((p, i) => key[i] === p);

describe('queryKeys', () => {
  it('are stable (same input → same hash, param order irrelevant)', () => {
    expect(hashKey(queryKeys.cases.list('all', { page: 1, search: 'x' }))).toBe(hashKey(queryKeys.cases.list('all', { search: 'x', page: 1 })));
    expect(queryKeys.cases.detail('a')).toEqual(queryKeys.cases.detail('a'));
    expect(queryKeys.dashboard()).toEqual(['cms', 'dashboard']);
  });

  it('are hierarchical so prefix invalidation works', () => {
    expect(startsWith(queryKeys.cases.list('archived', { page: 2 }), queryKeys.cases.lists())).toBe(true);
    expect(startsWith(queryKeys.cases.list('archived'), queryKeys.cases.queue('archived'))).toBe(true);
    expect(startsWith(queryKeys.cases.search({ query: 'x' }), queryKeys.cases.all)).toBe(true);
    expect(startsWith(queryKeys.documents.list('c1', { includeDeleted: true }), queryKeys.documents.byCase('c1'))).toBe(true);
    expect(startsWith(queryKeys.notifications.unreadCount(), queryKeys.notifications.all)).toBe(true);
    for (const k of [queryKeys.settings(), queryKeys.reports.data({ report: 'ageing' }), queryKeys.companies.detail('x')]) {
      expect(startsWith(k, queryKeys.all)).toBe(true);
    }
  });

  it('distinguishes different entities', () => {
    expect(hashKey(queryKeys.cases.detail('a'))).not.toBe(hashKey(queryKeys.cases.detail('b')));
    expect(hashKey(queryKeys.cases.detail('a'))).not.toBe(hashKey(queryKeys.cases.activity('a')));
    expect(hashKey(queryKeys.cases.list('all'))).not.toBe(hashKey(queryKeys.cases.list('my_allocated')));
  });
});
