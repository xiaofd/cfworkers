const ZUOWEI_PREFIX = '/zuowei';
const CHENGJI_PREFIX = '/chengji';

function getAssetPath(prefix, pathname) {
  if (pathname === prefix || pathname === `${prefix}/`) return `${prefix}/index.html`;
  if (pathname.startsWith(`${prefix}/`)) return pathname;
  return null;
}

function withAssetHeaders(response, pathname) {
  const headers = new Headers(response.headers);
  if (pathname.endsWith('.js')) {
    headers.set('content-type', 'text/javascript; charset=UTF-8');
  } else if (pathname.endsWith('.css')) {
    headers.set('content-type', 'text/css; charset=UTF-8');
  } else if (pathname.endsWith('.webmanifest')) {
    headers.set('content-type', 'application/manifest+json; charset=UTF-8');
  } else if (pathname.endsWith('.html')) {
    headers.set('content-type', 'text/html; charset=UTF-8');
  }
  if (pathname.endsWith('.html')) {
    headers.set('Cache-Control', 'public, max-age=3600, must-revalidate');
  }
  if (pathname.endsWith('.webmanifest')) {
    headers.set('Cache-Control', 'no-store');
  }
  if (pathname.endsWith('/service-worker.js') || pathname.endsWith('/sw.js')) {
    headers.set('Cache-Control', 'no-store');
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function addLine(lines, key, value) {
  if (value === undefined || value === null) return;
  const text = String(value);
  if (text.length === 0) return;
  lines.push(`${key}: ${text}`);
}

function pickPrimaryLanguage(acceptLanguageHeader) {
  if (!acceptLanguageHeader) return undefined;
  return acceptLanguageHeader.split(',')[0]?.trim() || undefined;
}

function getClientIp(request) {
  return (
    request.headers.get('cf-connecting-ip') ||
    request.headers.get('x-forwarded-for') ||
    request.headers.get('x-real-ip') ||
    undefined
  );
}

async function reverseGeocodeNominatim({ lat, lon, acceptLanguage }) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 1800);
  try {
    const apiUrl = new URL('https://nominatim.openstreetmap.org/reverse');
    apiUrl.searchParams.set('format', 'jsonv2');
    apiUrl.searchParams.set('lat', String(lat));
    apiUrl.searchParams.set('lon', String(lon));
    apiUrl.searchParams.set('zoom', '14');
    apiUrl.searchParams.set('addressdetails', '1');

    const resp = await fetch(apiUrl.toString(), {
      signal: controller.signal,
      headers: {
        // Nominatim 使用政策建议提供有效 UA；这里给出明确标识，避免被当成匿名滥用
        'User-Agent': 'my-html-worker/healthcheck (reverse-geocode; no-api-key)',
        ...(acceptLanguage ? { 'Accept-Language': acceptLanguage } : {}),
      },
    });
    if (!resp.ok) return undefined;
    const data = await resp.json();
    return data?.display_name ? String(data.display_name) : undefined;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function buildHealthText(request) {
  const url = new URL(request.url);
  const now = new Date();
  const lines = [];

  addLine(lines, '状态', 'OK');
  addLine(lines, '当前时间（UTC）', now.toISOString());
  addLine(lines, '请求方法', request.method);
  addLine(lines, '请求路径', url.pathname);
  addLine(lines, 'CF-Ray', request.headers.get('cf-ray'));
  addLine(lines, '客户端 IP', getClientIp(request));
  addLine(lines, 'Accept-Language（语言偏好）', request.headers.get('accept-language'));
  addLine(lines, 'User-Agent', request.headers.get('user-agent'));

  const cf = request.cf;
  addLine(lines, '机房（colo）', cf?.colo);
  addLine(lines, '国家/地区', cf?.country);
  addLine(lines, '城市', cf?.city);
  addLine(lines, '地区/省州（region）', cf?.region);
  addLine(lines, '时区（timezone）', cf?.timezone);
  addLine(lines, '邮编（postalCode）', cf?.postalCode);
  addLine(lines, '纬度（latitude）', cf?.latitude);
  addLine(lines, '经度（longitude）', cf?.longitude);
  addLine(lines, '运营商/组织（AS Org）', cf?.asOrganization);
  addLine(lines, 'HTTP 协议', cf?.httpProtocol);
  addLine(lines, 'TLS 版本', cf?.tlsVersion);

  if (cf?.latitude != null && cf?.longitude != null) {
    const visitorLang = pickPrimaryLanguage(request.headers.get('accept-language'));
    const [geoLocal, geoEn] = await Promise.all([
      reverseGeocodeNominatim({ lat: cf.latitude, lon: cf.longitude, acceptLanguage: visitorLang }),
      reverseGeocodeNominatim({ lat: cf.latitude, lon: cf.longitude, acceptLanguage: 'en' }),
    ]);
    addLine(lines, '地理位置（按访问语言）', geoLocal);
    addLine(lines, '地理位置（英文）', geoEn);

    const lat = encodeURIComponent(String(cf.latitude));
    const lon = encodeURIComponent(String(cf.longitude));
    addLine(lines, '地图（OpenStreetMap）', `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=12/${lat}/${lon}`);
    addLine(lines, '地图（Google Maps）', `https://www.google.com/maps?q=${lat},${lon}`);
  }

  return `${lines.join('\n')}\n`;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/hc') {
      return new Response(await buildHealthText(request), {
        headers: {
          'content-type': 'text/plain; charset=UTF-8',
          'Cache-Control': 'no-store',
        },
      });
    }
    if (!env?.ASSETS) {
      return new Response('assets binding not configured', { status: 500 });
    }

    if (url.pathname === '/service-worker.js') {
      const swUrl = new URL('/sw.js', url);
      const swResponse = await env.ASSETS.fetch(new Request(swUrl, request));
      return withAssetHeaders(swResponse, '/sw.js');
    }

    const assetPath =
      getAssetPath(ZUOWEI_PREFIX, url.pathname) || getAssetPath(CHENGJI_PREFIX, url.pathname);
    const resolvedPath = assetPath || (url.pathname === '/' ? '/index.html' : url.pathname);
    const assetUrl = new URL(resolvedPath, url);
    const assetResponse = await env.ASSETS.fetch(new Request(assetUrl, request));
    return withAssetHeaders(assetResponse, resolvedPath);
  },
};
