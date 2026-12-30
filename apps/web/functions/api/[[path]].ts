interface PagesEnv {
  API_ORIGIN?: string;
}

export async function onRequest(context: { request: Request; env: PagesEnv }): Promise<Response> {
  const apiOrigin = context.env.API_ORIGIN?.replace(/\/+$/, '');
  if (!apiOrigin) {
    return new Response(JSON.stringify({ error: 'API_ORIGIN not configured on Pages' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const reqUrl = new URL(context.request.url);
  const targetUrl = `${apiOrigin}${reqUrl.pathname}${reqUrl.search}`;

  // Preserve WebSocket upgrade handling cleanly
  if (context.request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
    return fetch(new Request(targetUrl, context.request));
  }

  const headers = new Headers(context.request.headers);
  headers.delete('host');

  return fetch(targetUrl, {
    method: context.request.method,
    headers,
    body:
      context.request.method === 'GET' || context.request.method === 'HEAD'
        ? undefined
        : context.request.body,
    redirect: 'manual',
  });
}
