// Helper functions for Multi-Link Bio page data handling, compression, and encoding

export const compressDataUrl = (sourceDataUrl, maxSize = 180, quality = 0.85, outputType = 'image/png') => {
  return new Promise((resolve, reject) => {
    if (!sourceDataUrl) return resolve('');
    const img = new Image();
    img.onerror = reject;
    img.onload = () => {
      const canvas = document.createElement('canvas');
      let width = img.width || maxSize;
      let height = img.height || maxSize;

      if (width > height) {
        if (width > maxSize) {
          height = Math.max(1, Math.round((height * maxSize) / width));
          width = maxSize;
        }
      } else {
        if (height > maxSize) {
          width = Math.max(1, Math.round((width * maxSize) / height));
          height = maxSize;
        }
      }

      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      resolve(canvas.toDataURL(outputType, quality));
    };
    img.src = sourceDataUrl;
  });
};

export const readFileAsDataUrl = (file) => {
  return new Promise((resolve, reject) => {
    if (!file) return resolve('');
    const reader = new FileReader();
    reader.onerror = reject;
    reader.onload = (e) => resolve(e.target?.result ? String(e.target.result) : '');
    reader.readAsDataURL(file);
  });
};

export const compressImage = async (file, maxSize = 400, quality = 0.9, outputType = 'image/webp') => {
  if (!file) return '';
  const sourceDataUrl = await readFileAsDataUrl(file);
  return compressDataUrl(sourceDataUrl, maxSize, quality, outputType);
};

// Adaptively compresses any image (photo or logo) to fit cleanly inside a QR code URL as an inline fallback
export const compressInlineFallback = async (fileOrDataUrl, maxDataUrlLen = 1350) => {
  if (!fileOrDataUrl) return '';
  const sourceDataUrl = typeof fileOrDataUrl === 'string'
    ? fileOrDataUrl
    : await readFileAsDataUrl(fileOrDataUrl);

  if (!sourceDataUrl) return '';

  const steps = [
    [56, 0.58, 'image/webp'],
    [48, 0.50, 'image/webp'],
    [40, 0.45, 'image/webp'],
    [36, 0.40, 'image/webp'],
    [32, 0.35, 'image/jpeg'],
    [28, 0.30, 'image/jpeg'],
    [24, 0.28, 'image/jpeg']
  ];

  let smallest = '';
  for (const [size, quality, mime] of steps) {
    try {
      const candidate = await compressDataUrl(sourceDataUrl, size, quality, mime);
      if (!candidate) continue;
      if (!smallest || candidate.length < smallest.length) {
        smallest = candidate;
      }
      if (candidate.length <= maxDataUrlLen) {
        return candidate;
      }
    } catch {
      // Try next step
    }
  }
  return smallest;
};

// Uploads HD image through same-origin /api/upload (pixhost.to primary, catbox.moe fallback)
export const uploadImageToCloud = async (fileOrDataUrl, filename = 'logo.webp') => {
  if (!fileOrDataUrl) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8500);
  try {
    const dataUrl = typeof fileOrDataUrl === 'string'
      ? fileOrDataUrl
      : await compressImage(fileOrDataUrl, 400, 0.9, 'image/webp');

    if (!dataUrl) return null;

    const response = await fetch('/api/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dataUrl, filename }),
      signal: controller.signal
    });
    if (!response.ok) return null;
    const result = await response.json();
    if (result?.url && typeof result.url === 'string' && result.url.startsWith('https://')) {
      return result.url;
    }
  } catch {
    // If offline, blocked, or timeout, caller keeps inline fallback
  } finally {
    clearTimeout(timer);
  }
  return null;
};

const shortUrlMemoryCache = new Map();

export const getCachedShortUrl = (longUrl) => {
  if (!longUrl) return '';
  if (shortUrlMemoryCache.has(longUrl)) return shortUrlMemoryCache.get(longUrl);
  try {
    const raw = localStorage.getItem('qrcadia_short_urls');
    if (raw) {
      const map = JSON.parse(raw);
      if (map && typeof map[longUrl] === 'string') {
        shortUrlMemoryCache.set(longUrl, map[longUrl]);
        return map[longUrl];
      }
    }
  } catch {
    // Ignore storage errors
  }
  return '';
};

export const shortenBioUrl = async (longUrl) => {
  if (!longUrl) return null;
  const cached = getCachedShortUrl(longUrl);
  if (cached) return cached;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch('/api/shorten', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: longUrl }),
      signal: controller.signal
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (data?.shortUrl && typeof data.shortUrl === 'string' && data.shortUrl.startsWith('https://')) {
      shortUrlMemoryCache.set(longUrl, data.shortUrl);
      try {
        const raw = localStorage.getItem('qrcadia_short_urls');
        const map = raw ? JSON.parse(raw) : {};
        const keys = Object.keys(map);
        if (keys.length > 25) delete map[keys[0]];
        map[longUrl] = data.shortUrl;
        localStorage.setItem('qrcadia_short_urls', JSON.stringify(map));
      } catch {
        // Ignore storage errors
      }
      return data.shortUrl;
    }
  } catch {
    // Ignore shortening error
  } finally {
    clearTimeout(timer);
  }
  return null;
};

const stripProtocol = (url) => {
  if (!url) return '';
  return url.replace(/^https?:\/\//i, '');
};

const restoreProtocol = (url) => {
  if (!url) return '';
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(url)) return url;
  return `https://${url}`;
};

const stripImageUrl = (url) => {
  if (!url) return '';
  const ph = url.match(/^https:\/\/img(\d+)\.pixhost\.to\/images\/(.+)$/i);
  if (ph) return `ph:${ph[1]}/${ph[2]}`;
  const cb = url.match(/^https:\/\/files\.catbox\.moe\/(.+)$/i);
  if (cb) return `cb:${cb[1]}`;
  return stripProtocol(url);
};

const restoreImageUrl = (val) => {
  if (!val) return '';
  if (val.startsWith('ph:')) {
    const rest = val.slice(3);
    const slashIdx = rest.indexOf('/');
    if (slashIdx > 0) {
      return `https://img${rest.slice(0, slashIdx)}.pixhost.to/images/${rest.slice(slashIdx + 1)}`;
    }
  }
  if (val.startsWith('cb:')) {
    return `https://files.catbox.moe/${val.slice(3)}`;
  }
  return restoreProtocol(val);
};

const toUrlSafeBase64 = (b64) => b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const fromUrlSafeBase64 = (uB64) => {
  let b64 = uB64.replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4) b64 += '=';
  return b64;
};

const splitInlineImage = (dataUrl) => {
  if (!dataUrl || !dataUrl.startsWith('data:')) return null;
  const match = dataUrl.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/);
  if (!match) return null;
  const sub = match[1].toLowerCase();
  const code = sub === 'webp' ? 'w' : sub === 'png' ? 'p' : 'j';
  return { code, payload: toUrlSafeBase64(match[2]) };
};

const joinInlineImage = (code, payload) => {
  if (!payload) return '';
  const mime = code === 'w' ? 'image/webp' : code === 'p' ? 'image/png' : 'image/jpeg';
  return `data:${mime};base64,${fromUrlSafeBase64(payload)}`;
};

const encodeCompactObj = (compact) => {
  const jsonStr = JSON.stringify(compact);
  const utf8Bytes = unescape(encodeURIComponent(jsonStr));
  return toUrlSafeBase64(btoa(utf8Bytes));
};

export const encodeBioData = (data) => {
  if (!data) return '';
  try {
    const compact = {};
    const trimmedTitle = typeof data.title === 'string' ? data.title.trim() : 'My Links';
    if (trimmedTitle !== 'My Links') {
      compact.t = trimmedTitle;
    }
    if (data.subtitle && data.subtitle.trim()) {
      compact.s = data.subtitle.trim();
    }
    if (data.bannerColor && data.bannerColor.toLowerCase() !== '#3866d1') {
      compact.b = data.bannerColor;
    }

    const rawAvatar = data.avatar ? data.avatar.trim() : '';
    if (rawAvatar && !rawAvatar.startsWith('data:')) {
      compact.a = stripImageUrl(rawAvatar);
    }

    const rawLinks = Array.isArray(data.links) ? data.links : [];
    const validLinks = rawLinks.filter(l => (l.url && l.url.trim()) || (l.title && l.title.trim()));

    if (validLinks.length > 0) {
      compact.l = validLinks.map(l => {
        const item = {
          u: stripProtocol(l.url ? l.url.trim() : '')
        };
        if (l.icon && l.icon !== 'web') {
          item.i = l.icon;
        }
        if (l.title && l.title.trim().toLowerCase() !== (l.icon || 'web').toLowerCase()) {
          item.t = l.title.trim();
        }
        const rawCustom = l.customIcon ? l.customIcon.trim() : '';
        if (rawCustom && !rawCustom.startsWith('data:')) {
          item.c = stripImageUrl(rawCustom);
        }
        return item;
      });
    }

    return encodeCompactObj(compact);
  } catch (err) {
    console.error('Error encoding bio data:', err);
    return '';
  }
};

export const decodeBioData = (encodedStr) => {
  if (!encodedStr) return null;
  try {
    const base64 = fromUrlSafeBase64(encodedStr);

    let jsonStr = '';
    try {
      const binaryStr = atob(base64);
      try {
        jsonStr = decodeURIComponent(escape(binaryStr));
      } catch {
        jsonStr = decodeURIComponent(binaryStr);
      }
    } catch {
      jsonStr = decodeURIComponent(atob(encodedStr));
    }

    const compact = JSON.parse(jsonStr);

    if (compact.t !== undefined || compact.l !== undefined || compact.b !== undefined || compact.s !== undefined || compact.a !== undefined) {
      return {
        title: Object.prototype.hasOwnProperty.call(compact, 't') ? compact.t : 'My Links',
        subtitle: compact.s || '',
        bannerColor: compact.b || '#3866d1',
        avatar: restoreImageUrl(compact.a || ''),
        links: (compact.l || []).map((link, idx) => {
          const icon = link.i || 'web';
          const title = link.t || (icon.charAt(0).toUpperCase() + icon.slice(1));
          return {
            id: `link_${idx}_${Date.now()}`,
            icon,
            title,
            url: restoreProtocol(link.u || ''),
            customIcon: restoreImageUrl(link.c || '')
          };
        })
      };
    }

    return compact;
  } catch (err) {
    console.error('Error decoding bio data:', err);
    return null;
  }
};

export const decodeBioFromSearch = (searchStr) => {
  if (!searchStr) return null;
  try {
    const params = new URLSearchParams(searchStr);
    const bioParam = params.get('bio');
    if (!bioParam) return null;

    const decoded = decodeBioData(bioParam);
    if (!decoded) return null;

    // Restore single-encoded inline avatar (&aw=, &aj=, &ap=) if present
    for (const code of ['w', 'j', 'p']) {
      const val = params.get(`a${code}`);
      if (val) {
        decoded.avatar = joinInlineImage(code, val);
        break;
      }
    }

    // Restore single-encoded inline link logos (&lw0=, &lj0=, &lp0=, ...) if present
    if (Array.isArray(decoded.links)) {
      decoded.links = decoded.links.map((link, idx) => {
        for (const code of ['w', 'j', 'p']) {
          const val = params.get(`l${code}${idx}`);
          if (val) {
            return { ...link, customIcon: joinInlineImage(code, val) };
          }
        }
        return link;
      });
    }

    return decoded;
  } catch (err) {
    console.error('Error decoding bio search params:', err);
    return null;
  }
};

// Generates the full shareable URL to view the landing page
// Encodes inline images as single-base64 query params (&aw= / &lw0=) to avoid +33% double-base64 bloat
export const generateBioUrl = (bioData, customBaseUrl) => {
  const encoded = encodeBioData(bioData);
  if (!encoded) return '';
  let base = customBaseUrl;
  if (!base) {
    if (typeof window !== 'undefined') {
      const isLocal = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
      base = isLocal ? 'https://qr-generator0782.vercel.app' : window.location.origin;
    } else {
      base = 'https://qr-generator0782.vercel.app';
    }
  }
  base = base.replace(/\/+$/, '');

  let fullUrl = `${base}/?bio=${encoded}`;
  const MAX_QR_URL_LEN = 1950;

  const inlineAvatar = splitInlineImage(bioData?.avatar?.trim());
  if (inlineAvatar) {
    const param = `&a${inlineAvatar.code}=${inlineAvatar.payload}`;
    if (fullUrl.length + param.length <= MAX_QR_URL_LEN) {
      fullUrl += param;
    }
  }

  const rawLinks = Array.isArray(bioData?.links) ? bioData.links : [];
  const validLinks = rawLinks.filter(l => (l.url && l.url.trim()) || (l.title && l.title.trim()));
  validLinks.forEach((l, idx) => {
    const inlineCustom = splitInlineImage(l.customIcon?.trim());
    if (inlineCustom) {
      const param = `&l${inlineCustom.code}${idx}=${inlineCustom.payload}`;
      if (fullUrl.length + param.length <= MAX_QR_URL_LEN) {
        fullUrl += param;
      }
    }
  });

  return fullUrl;
};
