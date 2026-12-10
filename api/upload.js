// Serverless / Vite middleware handler for permanent HD image hosting
// Priority 1: Cloudinary (permanent CDN, when CLOUDINARY_* env vars are set)
// Priority 2: api.pixhost.to (zero-config fallback)
// Priority 3: catbox.moe (secondary fallback)

import { createHash } from 'node:crypto';
import { sendJson, readJsonBody } from './_utils.js';

const MIME_TO_EXT = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif'
};

async function uploadToCloudinary(dataUrl) {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME || process.env.VITE_CLOUDINARY_CLOUD_NAME;
  if (!cloudName) return null;

  const uploadPreset = process.env.CLOUDINARY_UPLOAD_PRESET || process.env.VITE_CLOUDINARY_UPLOAD_PRESET;
  const apiKey = process.env.CLOUDINARY_API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET;

  const formData = new FormData();
  formData.append('file', dataUrl);

  if (apiKey && apiSecret) {
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const folder = 'qr-links';
    const toSign = `folder=${folder}&timestamp=${timestamp}${apiSecret}`;
    const signature = createHash('sha1').update(toSign).digest('hex');

    formData.append('api_key', apiKey);
    formData.append('timestamp', timestamp);
    formData.append('folder', folder);
    formData.append('signature', signature);
  } else if (uploadPreset) {
    formData.append('upload_preset', uploadPreset);
  } else {
    return null;
  }

  const res = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/upload`, {
    method: 'POST',
    body: formData,
    signal: AbortSignal.timeout(7000)
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Cloudinary HTTP ${res.status}: ${errText}`);
  }

  const data = await res.json();
  if (data?.secure_url && typeof data.secure_url === 'string') {
    return data.secure_url;
  }
  throw new Error('Cloudinary missing secure_url');
}

async function uploadToPixhost(bytes, mimeType, fileName) {
  const formData = new FormData();
  formData.append('img', new Blob([bytes], { type: mimeType }), fileName);
  formData.append('content_type', '0');
  formData.append('max_th_size', '420');

  const res = await fetch('https://api.pixhost.to/images', {
    method: 'POST',
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; QRGenerator/1.0)' },
    body: formData,
    signal: AbortSignal.timeout(5500)
  });

  if (!res.ok) throw new Error(`Pixhost HTTP ${res.status}`);
  const data = await res.json();

  if (data?.th_url && typeof data.th_url === 'string') {
    const derived = data.th_url.replace(/^https:\/\/t(\d+)\.pixhost\.to\/thumbs\//, 'https://img$1.pixhost.to/images/');
    if (derived.includes('/images/')) {
      return derived;
    }
  }

  if (data?.show_url) {
    const htmlRes = await fetch(data.show_url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; QRGenerator/1.0)' },
      signal: AbortSignal.timeout(3500)
    });
    if (htmlRes.ok) {
      const html = await htmlRes.text();
      const match = html.match(/https:\/\/img\d+\.pixhost\.to\/images\/[^"'\s<>]+/);
      if (match) return match[0];
    }
  }

  throw new Error('Pixhost missing image URL');
}

async function uploadToCatbox(bytes, mimeType, fileName) {
  const formData = new FormData();
  formData.append('reqtype', 'fileupload');
  formData.append('fileToUpload', new Blob([bytes], { type: mimeType }), fileName);

  const res = await fetch('https://catbox.moe/user/api.php', {
    method: 'POST',
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; QRGenerator/1.0)' },
    body: formData,
    signal: AbortSignal.timeout(3500)
  });

  const text = (await res.text()).trim();
  if (!res.ok || !text.startsWith('https://')) {
    throw new Error('Catbox upload rejected');
  }
  return text;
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

    // 1. Try Cloudinary first if configured
    try {
      const cloudinaryUrl = await uploadToCloudinary(dataUrl);
      if (cloudinaryUrl) {
        sendJson(res, 200, { url: cloudinaryUrl, provider: 'cloudinary' });
        return;
      }
    } catch {
      // Fall through to free zero-config hosts
    }

    const mimeType = match[1].toLowerCase();
    const ext = MIME_TO_EXT[mimeType] || 'png';
    const base64Data = match[2];

    const binaryStr = atob(base64Data);
    const bytes = new Uint8Array(binaryStr.length);
    for (let i = 0; i < binaryStr.length; i += 1) {
      bytes[i] = binaryStr.charCodeAt(i);
    }

    const fileName = `a.${ext}`;

    // 2. Try Pixhost
    try {
      const url = await uploadToPixhost(bytes, mimeType, fileName);
      sendJson(res, 200, { url, provider: 'pixhost' });
      return;
    } catch {
      // Fall through to catbox
    }

    // 3. Fallback to Catbox
    const fallbackUrl = await uploadToCatbox(bytes, mimeType, fileName);
    sendJson(res, 200, { url: fallbackUrl, provider: 'catbox' });
  } catch (err) {
    sendJson(res, 502, { error: err?.message || 'Upload failed' });
  }
}
