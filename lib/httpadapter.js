// The webserver's `resource` routes only answer GET/HEAD: anything else is
// refused by the carrier with 405 before the route factory runs. POST routes
// (tree tap, settings save, log clear) therefore register as a plain node
// `handler`, and this adapter turns the node request into the Fetch Request
// the route factories already speak.

/**
 * @param {any} route one of the route objects built by lib/*routes.js
 * @param {(error: unknown) => void} [onError]
 * @returns {(req: any, res: any) => Promise<void>}
 */
export function nodeHandlerForRoute(route, onError) {
  return async (req, res) => {
    try {
      if (!route.methods.includes(req.method)) {
        res.writeHead(405, { allow: route.methods.join(', ') })
        res.end('method not allowed')
        return
      }
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const chunks = []
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)))
      }
      const body = chunks.length > 0 ? Buffer.concat(chunks) : null
      const headers = new Headers()
      for (const [key, value] of Object.entries(req.headers ?? {})) {
        if (Array.isArray(value)) for (const item of value) headers.append(key, String(item))
        else if (value !== undefined) headers.set(key, String(value))
      }
      const request = new Request(url, {
        method: req.method,
        headers,
        body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body,
      })
      const response = await route.fetch(request)
      const responseHeaders = {}
      response.headers.forEach((value, key) => { responseHeaders[key] = value })
      res.writeHead(response.status, responseHeaders)
      if (req.method === 'HEAD' || response.body === null) {
        res.end()
        return
      }
      res.end(Buffer.from(await response.arrayBuffer()))
    } catch (error) {
      const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
      onError?.(error)
      if (!res.headersSent) {
        res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ ok: false, error: `${route.path}: ${message}` }))
      } else {
        res.destroy()
      }
    }
  }
}
