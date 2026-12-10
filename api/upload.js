// Serverless / Vite middleware handler for permanent image hosting via catbox.moe
// Accepts JSON { dataUrl, filename } and returns { url } without browser CORS restrictions.

const MIME_TO_EXT = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg'
};

function sendJson(res, statusCode, payload) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') {
    return req.body;
  }
  if (typeof req.body === 'string') {
    return JSON.parse(req.body);
  }
  const chunks = [];
  let totalBytes = 0;
  const maxBytes = 2 * 1024 * 1024; // 2MB limit for compressed logos/avatars

  for await (const chunk of req) {
    totalBytes += chunk.length;
    if (totalBytes > maxBytes) {
      throw new Error('Payload too large');
    }
    chunks.push(chunk);
  }

  const raw = new TextDecoder().decode(
    chunks.reduce((acc, chunk) => {
      const next = new Uint8Array(acc.length + chunk.length);
      next.set(acc, 0);
      next.set(chunk, acc.length);
      return next;
    }, new Uint8Array(0))
  );
  return raw ? JSON.parse(raw) : {};
}

export default async function uploadHandler(req, res) {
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
    const body = await readJsonBody(req);
    const dataUrl = typeof body?.dataUrl === 'string' ? body.dataUrl : '';
    const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);

    if (!match) {
      sendJson(res, 400, { error: 'Invalid image data URL' });
      return;
    }

    const mimeType = match[1].toLowerCase();
    const ext = MIME_TO_EXT[mimeType] || 'png';
    const base64Data = match[2];

    const binaryStr = atob(base64Data);
    const bytes = new Uint8Array(binaryStr.length);
    for (let i = 0; i < binaryStr.length; i += 1) {
      bytes[i] = binaryStr.charCodeAt(i);
    }

    const safeBase = String(body?.filename || 'logo')
      .replace(/\.[^.]+$/, '')
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 24) || 'logo';

    const formData = new FormData();
    formData.append('reqtype', 'fileupload');
    formData.append('fileToUpload', new Blob([bytes], { type: mimeType }), `${safeBase}.${ext}`);

    const upstream = await fetch('https://catbox.moe/user/api.php', {
      method: 'POST',
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; QRGenerator/1.0)'
      },
      body: formData,
      signal: AbortSignal.timeout(4500)
    });

    const text = (await upstream.text()).trim();
    if (!upstream.ok || !text.startsWith('https://')) {
      sendJson(res, 502, { error: 'Upstream image host rejected upload' });
      return;
    }

    sendJson(res, 200, { url: text });
  } catch (err) {
    sendJson(res, 500, { error: err?.message || 'Upload failed' });
  }
}
