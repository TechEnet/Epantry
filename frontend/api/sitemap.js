// Vercel server-side bridge: the browser never supplies an upstream URL.
// VITE_API_URL is the same public backend base already used by the frontend.
export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405
    res.setHeader('Allow', 'GET, HEAD')
    return res.end()
  }
  try {
    const base = new URL(process.env.VITE_API_URL || '')
    if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash ||
        base.pathname.replace(/\/+$/, '') !== '/api/v1') throw new Error('Invalid public API base URL.')
    base.pathname = '/api/v1/seo/sitemap.xml'
    const upstream = await fetch(base, {
      method: 'GET', redirect: 'error', signal: AbortSignal.timeout(25000),
      headers: { Accept: 'application/xml' },
    })
    if (!upstream.ok || !/^(application|text)\/xml\b/i.test(upstream.headers.get('content-type') || '')) {
      throw new Error('Sitemap upstream unavailable.')
    }
    const xml = await upstream.text()
    if (!/^<\?xml\b/.test(xml) || !xml.includes('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">') || !xml.trimEnd().endsWith('</urlset>')) {
      throw new Error('Unexpected sitemap response.')
    }
    res.statusCode = 200
    res.setHeader('Content-Type', 'application/xml; charset=utf-8')
    // No long-lived CDN cache: removed/restricted URLs disappear on next refresh.
    // Vercel response-size limits also apply to this function.
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=60')
    return res.end(req.method === 'HEAD' ? undefined : xml)
  } catch {
    res.statusCode = 503
    res.setHeader('Content-Type', 'text/plain; charset=utf-8')
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Retry-After', '60')
    return res.end(req.method === 'HEAD' ? undefined : 'Sitemap temporarily unavailable.')
  }
}
