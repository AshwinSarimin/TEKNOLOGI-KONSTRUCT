import { describe, expect, it } from 'vitest';
import { safeHttpUrl } from './urls';

describe('safeHttpUrl', () => {
  it.each(['https://git.example.com/state/pull/42', 'http://git.example.com/pull/1'])(
    'keeps %s',
    url => {
      expect(safeHttpUrl(url)).toBe(url);
    }
  );

  it.each([
    'javascript:alert(1)',
    'JAVASCRIPT:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'ftp://example.com/file',
    'not a url',
    '/relative/path',
    '',
    undefined,
  ])('drops %s', url => {
    expect(safeHttpUrl(url)).toBeUndefined();
  });
});
