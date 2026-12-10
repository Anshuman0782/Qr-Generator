// Helper functions for Multi-Link Bio page data handling, compression, and encoding

export const compressImage = (file, maxSize = 180, quality = 0.85, outputType = 'image/png') => {
  return new Promise((resolve, reject) => {
    if (!file) return resolve('');
    const reader = new FileReader();
    reader.onerror = reject;
    reader.onload = (e) => {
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
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  });
};

// Produces an ultra-compact inline data URL fallback when cloud upload is unavailable
export const compressInlineFallback = async (file) => {
  if (!file) return '';
  let result = await compressImage(file, 40, 0.55, 'image/webp');
  if (!result || !result.startsWith('data:image/webp')) {
    result = await compressImage(file, 36, 0.5, 'image/jpeg');
  }
  if (result.length > 900) {
    result = await compressImage(file, 28, 0.45, 'image/webp');
  }
  return result.length <= 1200 ? result : '';
};

// Uploads image through same-origin /api/upload (permanent catbox.moe host without CORS issues)
export const uploadImageToCloud = async (fileOrDataUrl, filename = 'logo.png') => {
  if (!fileOrDataUrl) return null;
  try {
    const dataUrl = typeof fileOrDataUrl === 'string'
      ? fileOrDataUrl
      : await compressImage(fileOrDataUrl, 180, 0.85, 'image/png');

    if (!dataUrl) return null;

    const response = await fetch('/api/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dataUrl, filename }),
    });
    if (!response.ok) return null;
    const result = await response.json();
    if (result?.url && typeof result.url === 'string' && result.url.startsWith('https://')) {
      return result.url;
    }
  } catch {
    // If offline or upload fails, caller handles compact fallback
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

const encodeCompactObj = (compact) => {
  const jsonStr = JSON.stringify(compact);
  const utf8Bytes = unescape(encodeURIComponent(jsonStr));
  return btoa(utf8Bytes)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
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
      compact.a = stripProtocol(rawAvatar);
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
          item.c = stripProtocol(rawCustom);
        }
        return item;
      });
    }

    // If any image only exists as a compact data: URI (offline fallback), include it only if QR length stays safe
    const MAX_ENCODED_LEN = 1750;
    if (rawAvatar && rawAvatar.startsWith('data:') && rawAvatar.length <= 1200) {
      const candidate = { ...compact, a: rawAvatar };
      if (encodeCompactObj(candidate).length <= MAX_ENCODED_LEN) {
        compact.a = rawAvatar;
      }
    }

    if (validLinks.length > 0 && Array.isArray(compact.l)) {
      validLinks.forEach((l, idx) => {
        const rawCustom = l.customIcon ? l.customIcon.trim() : '';
        if (rawCustom && rawCustom.startsWith('data:') && rawCustom.length <= 1200) {
          const prevC = compact.l[idx].c;
          compact.l[idx].c = rawCustom;
          if (encodeCompactObj(compact).length > MAX_ENCODED_LEN) {
            if (prevC !== undefined) {
              compact.l[idx].c = prevC;
            } else {
              delete compact.l[idx].c;
            }
          }
        }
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
    let base64 = encodedStr.replace(/-/g, '+').replace(/_/g, '/');
    while (base64.length % 4) {
      base64 += '=';
    }

    let jsonStr = '';
    try {
      const binaryStr = atob(base64);
      try {
        jsonStr = decodeURIComponent(escape(binaryStr));
      } catch {
        jsonStr = decodeURIComponent(binaryStr);
      }
    } catch {
      // Fallback for legacy decodeURIComponent(atob(...))
      jsonStr = decodeURIComponent(atob(encodedStr));
    }

    const compact = JSON.parse(jsonStr);

    if (compact.t !== undefined || compact.l !== undefined || compact.b !== undefined || compact.s !== undefined || compact.a !== undefined) {
      return {
        title: Object.prototype.hasOwnProperty.call(compact, 't') ? compact.t : 'My Links',
        subtitle: compact.s || '',
        bannerColor: compact.b || '#3866d1',
        avatar: restoreProtocol(compact.a || ''),
        links: (compact.l || []).map((link, idx) => {
          const icon = link.i || 'web';
          const title = link.t || (icon.charAt(0).toUpperCase() + icon.slice(1));
          return {
            id: `link_${idx}_${Date.now()}`,
            icon,
            title,
            url: restoreProtocol(link.u || ''),
            customIcon: restoreProtocol(link.c || '')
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

// Generates the full shareable URL to view the landing page
// If customBaseUrl is provided or running on localhost, uses the live public domain so mobile scanners work worldwide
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
  return `${base}/?bio=${encoded}`;
};
