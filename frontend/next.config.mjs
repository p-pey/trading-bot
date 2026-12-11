export default {
  outputFileTracingRoot: new URL('..', import.meta.url).pathname,
  poweredByHeader: false,
  experimental: { cpus: 2, useTypeScriptCli: false },
  turbopack: { root: new URL('..', import.meta.url).pathname },
};
