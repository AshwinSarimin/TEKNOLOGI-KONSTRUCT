/**
 * Returns the URL when it is an absolute http: or https: URL, else undefined.
 * Use it before putting a URL from a resource's status into a link, so a
 * `javascript:` or `data:` URL can never run in Headlamp's origin.
 */
export function safeHttpUrl(url?: string): string | undefined {
  if (!url) {
    return undefined;
  }
  try {
    const { protocol } = new URL(url);
    return protocol === 'http:' || protocol === 'https:' ? url : undefined;
  } catch {
    return undefined;
  }
}
