import crypto from 'node:crypto';

function makeBlockId() {
  return `b-${crypto.randomBytes(4).toString('hex')}`;
}

export function isPrivateOrLocalHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h || h === 'localhost' || h === '::1' || h === '0.0.0.0' || h.endsWith('.local')) return true;
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h)) return true;
  const m172 = h.match(/^172\.(\d+)\./);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true;
  if (/^(fc|fd|fe80)/i.test(h)) return true;
  return false;
}

function decodeHtmlEntitiesRaw(text) {
  return String(text || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => {
      const cp = Number(n);
      return cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const cp = parseInt(hex, 16);
      return cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    });
}

function decodeEntities(text) {
  return decodeHtmlEntitiesRaw(text).replace(/\s+/g, ' ').trim();
}

function detectCodeLanguage(preAttrs, innerHtml) {
  const combined = `${preAttrs} ${innerHtml.slice(0, 260)}`;
  const match = combined.match(/(?:language-|lang-|brush:\s*|data-lang(?:uage)?=["'])([a-z0-9#+-]+)/i);
  const raw = (match?.[1] || '').toLowerCase();
  const map = {
    js: 'javascript',
    jsx: 'javascript',
    javascript: 'javascript',
    ts: 'typescript',
    tsx: 'typescript',
    typescript: 'typescript',
    py: 'python',
    python: 'python',
    html: 'html',
    xml: 'html',
    css: 'css',
    scss: 'css',
    sql: 'sql',
    sh: 'bash',
    bash: 'bash',
    shell: 'bash',
    zsh: 'bash',
    json: 'json'
  };
  return map[raw] || 'plain';
}

function extractCodeText(innerHtml) {
  const withoutButtons = innerHtml.replace(/<button[^>]*>[\s\S]*?<\/button>/gi, '');
  const withLines = withoutButtons
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(div|p|tr|li)>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  return decodeHtmlEntitiesRaw(withLines)
    .replace(/\r\n/g, '\n')
    .replace(/^\n+|\n+$/g, '');
}

function resolveHttpUrl(raw, baseUrl) {
  if (!raw) return null;
  const cleaned = String(raw).trim();
  if (!cleaned || cleaned.startsWith('data:') || cleaned.startsWith('javascript:')) return null;
  try {
    const resolved = new URL(cleaned, baseUrl);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return null;
    if (isPrivateOrLocalHost(resolved.hostname)) return null;
    return resolved.toString();
  } catch {
    return null;
  }
}

function isClutterImage(url, tagAttrs) {
  const lower = `${url} ${tagAttrs}`.toLowerCase();
  if (/(doubleclick|googlesyndication|adservice|pixel|spacer|tracking|beacon|favicon|avatar|emoji|icon|logo|badge|sprite|threads-logo)/.test(lower)) {
    return true;
  }
  const wMatch = tagAttrs.match(/\bwidth=["']?(\d+)/i);
  const hMatch = tagAttrs.match(/\bheight=["']?(\d+)/i);
  if ((wMatch && Number(wMatch[1]) > 0 && Number(wMatch[1]) < 48) || (hMatch && Number(hMatch[1]) > 0 && Number(hMatch[1]) < 48)) {
    return true;
  }
  return false;
}

function extractMeta(html, attrName, attrVal) {
  const re1 = new RegExp(`<meta[^>]+${attrName}=["']${attrVal}["'][^>]+content=["']([^"']+)["']`, 'i');
  const re2 = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+${attrName}=["']${attrVal}["']`, 'i');
  const m = html.match(re1) || html.match(re2);
  return m ? decodeEntities(m[1]) : '';
}

function stripClutterHtml(html) {
  // Stash <pre> blocks before noise removal so wrappers like Prism's .code-toolbar never erase code.
  const stashedPre = [];
  let clean = html.replace(/<pre\b[^>]*>[\s\S]*?<\/pre>/gi, (full) => {
    const token = `__PILAH_PRE_${stashedPre.length}__`;
    stashedPre.push(full);
    return token;
  });

  clean = clean
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|template|svg|iframe|form|nav|footer|aside|header|button|select|menu)[^>]*>[\s\S]*?<\/\1>/gi, ' ');

  const noisePattern =
    'ad-|ads-|advert|sponsor|promo|cookie|consent|popup|modal|newsletter|subscribe|sidebar|related|recommend|comment|share|social-bar|breadcrumb|banner';
  const noiseRe = new RegExp(
    `<(div|section|ul)[^>]+(?:class|id)=["'][^"']*(?:${noisePattern})[^"']*["'][^>]*>[\\s\\S]*?<\\/\\1>`,
    'gi'
  );
  for (let pass = 0; pass < 2; pass += 1) {
    clean = clean.replace(noiseRe, ' ');
  }

  clean = clean.replace(/__PILAH_PRE_(\d+)__/g, (_, i) => stashedPre[Number(i)] || '');
  return clean;
}

function extractPrimaryRegion(html) {
  const article = html.match(/<article[^>]*>([\s\S]*?)<\/article>/i);
  if (article && article[1].length > 250) return article[1];
  const main = html.match(/<main[^>]*>([\s\S]*?)<\/main>/i);
  if (main && main[1].length > 250) return main[1];
  const body = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  return body ? body[1] : html;
}

async function clipXPost(parsedUrl, urlStr, blocks) {
  const statusMatch = parsedUrl.pathname.match(/\/([^/]+)\/status\/(\d+)/i);
  if (statusMatch) {
    const [, user, statusId] = statusMatch;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      const fx = await fetch(`https://api.fxtwitter.com/${encodeURIComponent(user)}/status/${encodeURIComponent(statusId)}`, {
        signal: controller.signal,
        headers: { 'User-Agent': 'pilah-bookmark-clipper/1.0' }
      });
      clearTimeout(timer);
      if (fx.ok) {
        const data = await fx.json();
        const tweet = data?.tweet;
        if (tweet) {
          const authorName = tweet.author?.name || user;
          const handle = tweet.author?.screen_name ? `@${tweet.author.screen_name}` : '';
          const title = `X post by ${authorName}${handle ? ` (${handle})` : ''}`;
          const paragraphs = String(tweet.text || '')
            .split(/\n{2,}/)
            .map((p) => p.trim())
            .filter(Boolean);
          for (const p of paragraphs) {
            blocks.push({ id: makeBlockId(), type: 'paragraph', text: p });
          }

          let coverImage = null;
          const photos = Array.isArray(tweet.media?.photos) ? tweet.media.photos : [];
          for (const photo of photos.slice(0, 6)) {
            const imgUrl = resolveHttpUrl(photo?.url, urlStr);
            if (!imgUrl) continue;
            if (!coverImage) coverImage = imgUrl;
            blocks.push({
              id: makeBlockId(),
              type: 'image',
              url: imgUrl,
              caption: String(photo.altText || '').trim()
            });
          }

          if (tweet.quote?.text) {
            const qAuthor = tweet.quote.author?.name || tweet.quote.author?.screen_name || 'Quoted post';
            blocks.push({
              id: makeBlockId(),
              type: 'callout',
              text: `${qAuthor}: ${String(tweet.quote.text).trim()}`
            });
            const qPhotos = Array.isArray(tweet.quote.media?.photos) ? tweet.quote.media.photos : [];
            for (const photo of qPhotos.slice(0, 2)) {
              const imgUrl = resolveHttpUrl(photo?.url, urlStr);
              if (!imgUrl) continue;
              blocks.push({
                id: makeBlockId(),
                type: 'image',
                url: imgUrl,
                caption: String(photo.altText || '').trim()
              });
            }
          }

          return { url: urlStr, title: title.slice(0, 140), coverImage, blocks };
        }
      }
    } catch {}
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  const oe = await fetch(`https://publish.twitter.com/oembed?url=${encodeURIComponent(urlStr)}`, {
    signal: controller.signal
  });
  clearTimeout(timer);
  if (oe.ok) {
    const info = await oe.json();
    const title = info.author_name ? `X post by ${info.author_name}` : 'X Bookmark';
    if (info.html) {
      const text = decodeEntities(String(info.html).replace(/<[^>]+>/g, ' '));
      if (text) blocks.push({ id: makeBlockId(), type: 'paragraph', text });
    }
    return { url: urlStr, title: title.slice(0, 140), coverImage: null, blocks };
  }
  return null;
}

export async function clipWebUrl(rawUrl) {
  let parsedUrl;
  try {
    parsedUrl = new URL(String(rawUrl || '').trim());
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      throw new Error('Invalid protocol');
    }
  } catch {
    throw Object.assign(new Error('Enter a valid http:// or https:// URL.'), { status: 400 });
  }
  if (isPrivateOrLocalHost(parsedUrl.hostname)) {
    throw Object.assign(new Error('Private or local network URLs cannot be clipped.'), { status: 400 });
  }

  const urlStr = parsedUrl.toString();
  const host = parsedUrl.hostname.toLowerCase();
  const isX = host.includes('x.com') || host.includes('twitter.com');
  const isThreads = host.includes('threads.net') || host.includes('threads.com');

  let title = `${parsedUrl.hostname.replace(/^www\./, '')}${parsedUrl.pathname !== '/' ? ` ${parsedUrl.pathname}` : ''}`;
  let coverImage = null;
  const blocks = [{ id: makeBlockId(), type: 'callout', text: `Source: ${urlStr}` }];

  try {
    if (isX) {
      const xClipped = await clipXPost(parsedUrl, urlStr, blocks);
      if (xClipped) return xClipped;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    const resp = await fetch(urlStr, {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (compatible; pilah-web-clipper/1.0)',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
      }
    });
    clearTimeout(timer);

    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }

    const html = await resp.text();
    const ogTitle = extractMeta(html, 'property', 'og:title') || extractMeta(html, 'name', 'twitter:title');
    const titleTag = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const firstH1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
    const resolvedTitle =
      ogTitle ||
      (firstH1 ? decodeEntities(firstH1[1].replace(/<[^>]+>/g, ' ')) : '') ||
      (titleTag ? decodeEntities(titleTag[1]) : '');
    if (resolvedTitle) title = resolvedTitle;

    const ogImg =
      extractMeta(html, 'property', 'og:image') ||
      extractMeta(html, 'name', 'twitter:image') ||
      extractMeta(html, 'name', 'twitter:image:src');
    const resolvedOgImg = resolveHttpUrl(ogImg, urlStr);
    if (resolvedOgImg && !isClutterImage(resolvedOgImg, '')) {
      coverImage = resolvedOgImg;
    }

    const description =
      extractMeta(html, 'property', 'og:description') || extractMeta(html, 'name', 'description');

    if (isThreads) {
      if (description) {
        const lines = description
          .split(/\n{2,}/)
          .map((l) => l.trim())
          .filter(Boolean);
        for (const l of lines) {
          blocks.push({ id: makeBlockId(), type: 'paragraph', text: l });
        }
      }
      if (coverImage) {
        blocks.push({ id: makeBlockId(), type: 'image', url: coverImage, caption: title });
      }
      return { url: urlStr, title: title.slice(0, 140), coverImage, blocks };
    }

    const cleanedRegion = stripClutterHtml(extractPrimaryRegion(html));
    const tokenRe =
      /<(pre)\b([^>]*)>([\s\S]*?)<\/pre>|<(h1|h2|h3|p|li|blockquote)\b[^>]*>([\s\S]*?)<\/\4>|<img\b([^>]*?)\/?>/gi;

    const seenText = new Set();
    const seenImages = new Set(coverImage ? [coverImage] : []);
    let imageCount = 0;

    for (const match of cleanedRegion.matchAll(tokenRe)) {
      if (blocks.length >= 80) break;

      if (match[1]) {
        const preAttrs = match[2] || '';
        const preInner = match[3] || '';
        const codeText = extractCodeText(preInner);
        if (!codeText || seenText.has(codeText)) continue;
        seenText.add(codeText);
        blocks.push({
          id: makeBlockId(),
          type: 'code',
          language: detectCodeLanguage(preAttrs, preInner),
          text: codeText
        });
      } else if (match[4]) {
        const tag = match[4].toLowerCase();
        const inner = match[5] || '';

        if (tag === 'p' && imageCount < 8) {
          for (const imgMatch of inner.matchAll(/<img\b([^>]*?)\/?>/gi)) {
            const attrs = imgMatch[1] || '';
            const srcMatch = attrs.match(/\b(?:data-src|data-original|src)=["']([^"']+)["']/i);
            const resolved = resolveHttpUrl(srcMatch?.[1], urlStr);
            if (!resolved || seenImages.has(resolved) || isClutterImage(resolved, attrs)) continue;
            const altMatch = attrs.match(/\balt=["']([^"']*)["']/i);
            seenImages.add(resolved);
            imageCount += 1;
            blocks.push({
              id: makeBlockId(),
              type: 'image',
              url: resolved,
              caption: decodeEntities(altMatch?.[1] || '')
            });
          }
        }

        const plain = decodeEntities(inner.replace(/<[^>]+>/g, ' '));
        if (!plain || plain.length < 3 || seenText.has(plain)) continue;
        if (tag === 'p' && plain.length < 25) continue;
        if (tag === 'li' && plain.length < 8) continue;
        if (tag === 'h1' && plain.toLowerCase() === title.toLowerCase()) continue;

        seenText.add(plain);
        if (tag === 'h1') blocks.push({ id: makeBlockId(), type: 'h1', text: plain });
        else if (tag === 'h2') blocks.push({ id: makeBlockId(), type: 'h2', text: plain });
        else if (tag === 'h3') blocks.push({ id: makeBlockId(), type: 'h3', text: plain });
        else if (tag === 'li') blocks.push({ id: makeBlockId(), type: 'bullet', text: plain });
        else if (tag === 'blockquote') blocks.push({ id: makeBlockId(), type: 'callout', text: plain });
        else blocks.push({ id: makeBlockId(), type: 'paragraph', text: plain });
      } else if (match[6] && imageCount < 8) {
        const attrs = match[6];
        const srcMatch = attrs.match(/\b(?:data-src|data-original|src)=["']([^"']+)["']/i);
        const resolved = resolveHttpUrl(srcMatch?.[1], urlStr);
        if (!resolved || seenImages.has(resolved) || isClutterImage(resolved, attrs)) continue;
        const altMatch = attrs.match(/\balt=["']([^"']*)["']/i);
        seenImages.add(resolved);
        imageCount += 1;
        blocks.push({
          id: makeBlockId(),
          type: 'image',
          url: resolved,
          caption: decodeEntities(altMatch?.[1] || '')
        });
      }
    }

    if (blocks.length === 1 && description) {
      blocks.push({ id: makeBlockId(), type: 'paragraph', text: description });
    }
  } catch {
    blocks.push({
      id: makeBlockId(),
      type: 'paragraph',
      text: 'Saved web link (source site blocked direct automated fetch).'
    });
  }

  return {
    url: urlStr,
    title: title.slice(0, 140),
    coverImage,
    blocks
  };
}
