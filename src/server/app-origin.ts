/**
 * Beyond loopback without APP_ORIGIN: a request must come from a page on the host it was sent to. Only
 * hosts are compared, because HTTPS ends at the proxy in front.
 */
export const SAME_HOST = 'same-host';
export function resolveAppOrigins(
  appOrigin: string | undefined,
  nodeEnv: string | undefined,
): string[] | undefined {
  if (appOrigin)
    return appOrigin
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);
  return nodeEnv === 'development'
    ? ['http://localhost:5173', 'http://127.0.0.1:5173']
    : undefined;
}
/** The origins a Clerk session may have been made on; undefined does not check them. */
export function sessionOrigins(
  url: string,
  origin: string[] | typeof SAME_HOST | undefined,
) {
  if (origin !== SAME_HOST) return origin;
  const { host } = new URL(url);
  return [`https://${host}`, `http://${host}`];
}
/**
 * Why a browser request to ``/api`` is refused (an unknown host, another origin, a cross-site
 * request), or undefined when it may go on. The Clerk session is checked separately. Plain requests,
 * Clerk's webhook (no Origin) and the terminal's WebSocket upgrade all go through here.
 */
export function originProblem(
  request: {
    url: string;
    origin?: string | null;
    secFetchSite?: string | null;
  },
  origin: string | string[] | undefined,
) {
  const requestUrl = new URL(request.url);
  if (origin === SAME_HOST) origin = sessionOrigins(request.url, origin);
  const origins = origin
    ? Array.isArray(origin)
      ? origin
      : [origin]
    : undefined;
  const originHostnames = origins
    ? origins
        .map((o) => {
          try {
            return new URL(o).hostname;
          } catch {
            return '';
          }
        })
        .filter(Boolean)
    : [];
  const allowedHosts = new Set([
    'localhost',
    '127.0.0.1',
    '[::1]',
    ...originHostnames,
  ]);
  if (!allowedHosts.has(requestUrl.hostname)) return 'Unrecognized host.';
  const allowedOrigins = new Set(origins ?? [requestUrl.origin]);
  if (request.origin && !allowedOrigins.has(request.origin))
    return 'Cross-origin requests are not allowed.';
  if (request.secFetchSite === 'cross-site')
    return 'Cross-site requests are not allowed.';
  return undefined;
}
