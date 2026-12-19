const localHosts = new Set(['localhost', '127.0.0.1', '[::1]']);

export function localLmStudioBaseUrl(value = 'http://127.0.0.1:1234/v1') {
  const url = new URL(value);
  if (url.protocol !== 'http:' || !localHosts.has(url.hostname.toLowerCase()) ||
    url.username || url.password || url.search || url.hash ||
    !/^\/(?:[A-Za-z0-9_-]+\/?)*$/.test(url.pathname)) {
    throw new Error('LM_STUDIO_BASE_URL must point to a local HTTP address such as http://127.0.0.1:1234/v1.');
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}
