// Serverless / Vite middleware handler to create clean short URLs so QR codes stay minimal with big spaced dots
import { sendJson, readJsonBody } from './_utils.js';

export default async function shortenHandler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  try {
    const body = await readJsonBody(req, 64 * 1024);
    const targetUrl = typeof body?.url === 'string' ? body.url.trim() : '';

    if (!targetUrl.startsWith('https://') && !targetUrl.startsWith('http://')) {
      sendJson(res, 400, { error: 'Valid http(s) URL required' });
      return;
    }

    const providers = [
      `https://tinyurl.com/api-create.php?url=${encodeURIComponent(targetUrl)}`,
      `https://clck.ru/--?url=${encodeURIComponent(targetUrl)}`
    ];

    for (const endpoint of providers) {
      try {
        const upstream = await fetch(endpoint, {
          headers: { 'User-Agent': 'Mozilla/5.0 (compatible; QRGenerator/1.0)' },
          signal: AbortSignal.timeout(3500)
        });
        const text = (await upstream.text()).trim();
        if (upstream.ok && text.startsWith('https://') && text.length < targetUrl.length) {
          sendJson(res, 200, { shortUrl: text });
          return;
        }
      } catch {
        // Try next provider
      }
    }

    sendJson(res, 502, { error: 'Shortening unavailable' });
  } catch (err) {
    sendJson(res, 500, { error: err?.message || 'Shorten failed' });
  }
}
