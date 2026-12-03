import { expect, it } from 'vitest';
import { paginate } from './PaginationControls';

it('slices pages and clamps out-of-range pages', () => {
  const items = Array.from({ length: 25 }, (_, index) => index);
  expect(paginate(items, 1, 10).pageItems).toHaveLength(10);
  expect(paginate(items, 3, 10)).toMatchObject({ pageCount: 3, currentPage: 3, start: 20 });
  expect(paginate(items, 3, 10).pageItems).toEqual([20, 21, 22, 23, 24]);
  expect(paginate(items, 9, 100)).toMatchObject({ currentPage: 1, pageCount: 1 });
  expect(paginate([], 1, 10).pageCount).toBe(1);
});
