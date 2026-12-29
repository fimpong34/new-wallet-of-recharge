const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3000;
const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, 'data');
const PROFILES_FILE = path.join(DATA_DIR, 'profiles.json');

// Read local development settings without adding a dotenv dependency.
try {
  for (const line of fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split(/\r?\n/)) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (match && !process.env[match[1]]) process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
  }
} catch {}

const SUPABASE_URL = String(process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SUPABASE_PUBLISHABLE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || '';
const WALLET_AUTH_URL = SUPABASE_URL ? `${SUPABASE_URL}/functions/v1/wallet-auth` : '';
const SESSION_COOKIE = 'wallet_session';

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use((req, res, next) => {
  const cookie = String(req.headers.cookie || '').split(';').map((part) => part.trim())
    .find((part) => part.startsWith(SESSION_COOKIE + '='));
  const value = cookie ? decodeURIComponent(cookie.slice(SESSION_COOKIE.length + 1)) : '';
  req.session = /^[0-9a-f-]{36}$/i.test(value) ? { supabaseAuth: { sessionId: value } } : {};
  next();
});

function setSessionCookie(res, sessionId) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.append('Set-Cookie', `${SESSION_COOKIE}=${encodeURIComponent(sessionId)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${secure}`);
}

function clearSessionCookie(res) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.append('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`);
}

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

function seedData() {
  ensureDataDir();
  const profilesData = readJson(PROFILES_FILE, { profiles: {} });
  if (!profilesData.profiles || typeof profilesData.profiles !== 'object') {
    writeJson(PROFILES_FILE, { profiles: {} });
  }
}

seedData();

async function walletAuth(action, payload = {}) {
  if (!WALLET_AUTH_URL || !SUPABASE_PUBLISHABLE_KEY) {
    return { ok: false, status: 503, data: { error: 'Supabase Auth is not configured on this server' } };
  }
  try {
    const response = await fetch(WALLET_AUTH_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        apikey: SUPABASE_PUBLISHABLE_KEY,
        authorization: `Bearer ${payload.accessToken || SUPABASE_PUBLISHABLE_KEY}`
      },
      body: JSON.stringify({ action, ...payload })
    });
    const data = await response.json().catch(() => ({}));
    return { ok: response.ok, status: response.status, data };
  } catch {
    return { ok: false, status: 502, data: { error: 'Could not reach Supabase Auth' } };
  }
}

async function loadAuthenticatedUser(req, res) {
  const auth = req.session.supabaseAuth;
  if (!auth) return { ok: false, status: 401, data: { authenticated: false, error: 'Not logged in' } };
  const result = await walletAuth('status', auth);
  if (!result.ok) return { ok: false, status: result.status, data: result.data };
  return { ok: true, user: result.data.user };
}

function clearSession(req, res) {
  req.session = {};
  clearSessionCookie(res);
}

async function requireAuth(req, res, next) {
  try {
    const result = await loadAuthenticatedUser(req, res);
    if (!result.ok) {
      clearSession(req, res);
      return res.status(result.status).json({ authenticated: false, error: result.data.error || 'Session expired' });
    }
    req.user = result.user;
    next();
  } catch {
    return res.status(502).json({ authenticated: false, error: 'Could not validate Supabase session' });
  }
}

async function requireAdmin(req, res, next) {
  await requireAuth(req, res, () => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin access required' });
    next();
  });
}

function loadProfilesMap() {
  const data = readJson(PROFILES_FILE, { profiles: {} });
  return data.profiles || {};
}

function formatFollowers(seed) {
  const hash = crypto.createHash('sha1').update(seed).digest('hex');
  const base = parseInt(hash.slice(0, 8), 16);
  if (base % 5 === 0) return `${(base % 900 + 100).toLocaleString('en-US')}K`;
  return `${((base % 9000) / 100 + 10).toFixed(1)}M`;
}

function titleCaseHandle(handle) {
  return String(handle || '')
    .replace(/[._-]+/g, ' ')
    .replace(/\b\w/g, (m) => m.toUpperCase());
}

function normalizeHandle(username) {
  return String(username || '').trim().replace(/^@+/, '').toLowerCase();
}

function isValidHandle(clean) {
  return /^[a-z0-9._]{2,24}$/i.test(clean);
}

function buildProfile(username) {
  const clean = normalizeHandle(username);
  if (!isValidHandle(clean)) return null;
  const profiles = loadProfilesMap();
  const preset = profiles[clean] || {};
  return {
    username: clean,
    nickname: preset.nickname || titleCaseHandle(clean),
    followers: preset.followers ?? null,
    avatar: preset.avatar || `/api/tiktok/avatar?seed=${encodeURIComponent(clean)}`
  };
}

/* ======== IN-MEMORY PROFILE CACHE (5 min TTL) ======== */
const profileCache = new Map();
const CACHE_TTL_MS = 5 * 60 * 1000;

function cacheGet(key) {
  const entry = profileCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.ts > CACHE_TTL_MS) { profileCache.delete(key); return null; }
  return entry.data;
}

function cacheSet(key, data) {
  profileCache.set(key, { ts: Date.now(), data });
  // Cap cache size at 200 entries
  if (profileCache.size > 200) {
    const oldest = [...profileCache.entries()].sort((a, b) => a[1].ts - b[1].ts)[0];
    if (oldest) profileCache.delete(oldest[0]);
  }
}

/* ======== SHARED FETCH HEADERS ======== */
const BROWSER_HEADERS = {
  'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
  'accept-language': 'en-US,en;q=0.9',
  'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'accept-encoding': 'gzip, deflate, br',
  'cache-control': 'no-cache',
  'pragma': 'no-cache',
  'sec-fetch-dest': 'document',
  'sec-fetch-mode': 'navigate',
  'sec-fetch-site': 'none',
};

function extractJsonAfter(label, html) {
  const idx = html.indexOf(label);
  if (idx === -1) return null;
  const start = html.indexOf('{', idx);
  if (start === -1) return null;
  let depth = 0;
  let inString = false;
  let escape = false;
  for (let i = start; i < html.length; i += 1) {
    const ch = html[i];
    if (inString) {
      if (escape) escape = false;
      else if (ch === '\\') escape = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{') depth += 1;
    if (ch === '}') {
      depth -= 1;
      if (depth === 0) return html.slice(start, i + 1);
    }
  }
  return null;
}

function decodeHtml(text) {
  return String(text || '')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function findFirstObjectWithKeys(input, keys) {
  const seen = new Set();
  const stack = [input];
  while (stack.length) {
    const cur = stack.pop();
    if (!cur || typeof cur !== 'object') continue;
    if (seen.has(cur)) continue;
    seen.add(cur);
    const hasAll = keys.every((k) => Object.prototype.hasOwnProperty.call(cur, k));
    if (hasAll) return cur;
    if (Array.isArray(cur)) stack.push(...cur);
    else stack.push(...Object.values(cur));
  }
  return null;
}

function parseFollowerCount(raw) {
  if (typeof raw === 'string') {
    const text = raw.trim().replace(/,/g, '').toUpperCase();
    const match = text.match(/^([\d.]+)\s*([KMB])?$/);
    if (match) {
      const multiplier = match[2] === 'B' ? 1e9 : match[2] === 'M' ? 1e6 : match[2] === 'K' ? 1e3 : 1;
      raw = Number(match[1]) * multiplier;
    }
  }
  const num = Number(raw);
  if (!Number.isFinite(num)) return null;
  if (num >= 1000000) return `${(num / 1000000).toFixed(1)}M`;
  if (num >= 1000) return `${(num / 1000).toFixed(1)}K`;
  return `${num}`;
}

function normalizeProviderProfile(rawUser, rawStats, requestedHandle) {
  if (!rawUser || typeof rawUser !== 'object') return null;
  const username = String(rawUser.uniqueId || rawUser.unique_id || rawUser.username || rawUser.handle_name || '').replace(/^@+/, '');
  if (!username || username.toLowerCase() !== requestedHandle.toLowerCase()) return null;
  const stats = rawUser.stats || rawUser.statistics || rawStats || {};
  const avatar = firstImageUrl(
    rawUser.avatarLarger, rawUser.avatarMedium, rawUser.avatarThumb, rawUser.avatar,
    rawUser.avatar_url, rawUser.avatarUrl, rawUser.avatar_larger, rawUser.avatar_medium
  );
  const followerRaw = rawUser.followerCount ?? rawUser.follower_count ?? rawUser.followersCount ?? rawUser.followers_count ??
    stats.followerCount ?? stats.follower_count ?? stats.followersCount ?? stats.followers_count;
  return {
    username,
    nickname: rawUser.nickname || rawUser.display_name || rawUser.handle_name || username,
    followers: followerRaw === undefined || followerRaw === null ? null : parseFollowerCount(followerRaw),
    avatar,
  };
}

function findProviderProfile(value, username, visited = new Set()) {
  if (!value || typeof value !== 'object' || visited.has(value)) return null;
  visited.add(value);
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findProviderProfile(item, username, visited);
      if (found) return found;
    }
    return null;
  }
  const candidate = value.user || value.userInfo?.user || value.user_info?.user || value;
  const stats = value.stats || value.userInfo?.stats || value.user_info?.stats;
  const normalized = normalizeProviderProfile(candidate, stats, username);
  if (normalized) return normalized;
  for (const child of Object.values(value)) {
    const found = findProviderProfile(child, username, visited);
    if (found) return found;
  }
  return null;
}

async function fetchTikApiProfile(username) {
  const key = process.env.TIKAPI_KEY;
  if (!key) return null;
  try {
    const url = new URL('https://api.tikapi.io/public/check');
    url.searchParams.set('username', username);
    const response = await fetch(url, {
      headers: { 'X-API-KEY': key, 'accept': 'application/json' },
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) return null;
    return findProviderProfile(await response.json(), username);
  } catch {
    return null;
  }
}

async function fetchTikWmProfile(username) {
  try {
    const url = new URL('https://www.tikwm.com/api/user/info');
    url.searchParams.set('unique_id', username);
    const response = await fetch(url, {
      headers: { ...BROWSER_HEADERS, 'referer': 'https://www.tikwm.com/' },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return null;
    const payload = await response.json();
    if (payload.code !== 0) return null;
    return findProviderProfile(payload.data, username);
  } catch {
    return null;
  }
}

function firstImageUrl(...values) {
  for (const value of values) {
    if (typeof value === 'string' && /^https:\/\//i.test(value)) return value;
    if (value && typeof value === 'object') {
      const candidates = value.urlList || value.url_list || value.urls || [];
      if (Array.isArray(candidates)) {
        const found = candidates.find((item) => typeof item === 'string' && /^https:\/\//i.test(item));
        if (found) return found;
      }
      if (typeof value.url === 'string' && /^https:\/\//i.test(value.url)) return value.url;
    }
  }
  return null;
}

function profileAvatarForClient(avatar, username) {
  if (typeof avatar !== 'string' || !avatar) return `/api/tiktok/avatar?seed=${encodeURIComponent(username)}`;
  if (avatar.startsWith('/')) return avatar;
  try {
    const url = new URL(avatar);
    const host = url.hostname.toLowerCase();
    const allowed = ['tiktokcdn.com', 'tiktokcdn-us.com', 'tiktokcdn-eu.com', 'ibytedtos.com', 'byteimg.com'];
    if (url.protocol !== 'https:' || !allowed.some((domain) => host === domain || host.endsWith('.' + domain))) {
      return `/api/tiktok/avatar?seed=${encodeURIComponent(username)}`;
    }
    return `/api/tiktok/avatar-proxy?url=${encodeURIComponent(url.href)}&seed=${encodeURIComponent(username)}`;
  } catch {
    return `/api/tiktok/avatar?seed=${encodeURIComponent(username)}`;
  }
}

/* ======== STRATEGY 1: Mobile web scrape (best success rate) ======== */
async function strategyMobileWeb(clean) {
  const url = `https://www.tiktok.com/@${clean}`;
  let response;
  try {
    response = await fetch(url, {
      headers: BROWSER_HEADERS,
      redirect: 'follow',
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    return null;
  }

  if (!response.ok) return null;

  const finalUrl = response.url || url;
  const finalMatch = finalUrl.match(/tiktok\.com\/@([^/?#]+)/i);
  if (finalMatch && normalizeHandle(finalMatch[1]) !== clean) return null;

  const html = await response.text();

  // --- Extract og: meta tags ---
  const metaTitle = decodeHtml((html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i) || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i) || [])[1] || '');
  const metaImage = decodeHtml((html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i) || [])[1] || '');
  const metaDesc  = decodeHtml((html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i) || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:description["']/i) || [])[1] || '');

  // Verify the handle appears somewhere in the page
  const titleHandle = normalizeHandle((metaTitle.match(/@([A-Za-z0-9._]+)/) || [])[1] || '');
  if (titleHandle && titleHandle !== clean) return null;

  // --- Try to parse embedded JSON state ---
  let parsed = null;
  for (const label of ['__UNIVERSAL_DATA_FOR_REHYDRATION__', 'SIGI_STATE', '__DEFAULT_SCOPE__', 'window.__INIT_PROPS__']) {
    const jsonText = extractJsonAfter(label, html);
    if (!jsonText) continue;
    try { parsed = JSON.parse(jsonText); break; } catch { /* keep trying */ }
  }

  let userObj = null, statsObj = null;
  if (parsed) {
    userObj  = findFirstObjectWithKeys(parsed, ['uniqueId'])      || findFirstObjectWithKeys(parsed, ['unique_id']);
    statsObj = findFirstObjectWithKeys(parsed, ['followerCount']) || findFirstObjectWithKeys(parsed, ['follower_count']);
  }

  // Verify uniqueId if we found a user object
  if (userObj) {
    const foundId = normalizeHandle(userObj.uniqueId || userObj.unique_id || '');
    if (foundId && foundId !== clean) return null;
  }
  // Only return profile data when TikTok itself confirms the exact handle.
  if ((!titleHandle || titleHandle !== clean) && !userObj) return null;

  // Extract follower count from description as fallback: "123.4K Followers"
  let followers = null;
  const followerRaw = userObj?.stats?.followerCount ?? userObj?.stats?.follower_count ??
    userObj?.statsV2?.followerCount ?? userObj?.statsV2?.follower_count ??
    statsObj?.followerCount ?? statsObj?.follower_count ?? null;
  if (followerRaw !== null) {
    followers = parseFollowerCount(followerRaw);
  }
  if (followers === null) {
    const descMatch = metaDesc.match(/([\d,.]+[KMB]?)\s*Follower/i);
    if (descMatch) followers = descMatch[1];
  }

  // Nickname
  const nickname =
    userObj?.nickname || userObj?.nickName ||
    (metaTitle ? metaTitle.replace(/\s*\(@[^)]+\).*$/, '').replace(/\s*@[^@]+.*$/, '').trim() : '') ||
    titleCaseHandle(clean);

  // Avatar — prefer JSON data, fallback to og:image
  const avatar = firstImageUrl(userObj?.avatarLarger, userObj?.avatarMedium, userObj?.avatarThumb, userObj?.avatar_url, metaImage);

  if (!nickname && !avatar) return null;

  return {
    username: clean,
    nickname: nickname || titleCaseHandle(clean),
    followers,
    avatar,
    source: 'mobile-web',
  };
}

/* ======== STRATEGY 2: oEmbed endpoint (public, no auth needed) ======== */
async function strategyOEmbed(clean) {
  const url = `https://www.tiktok.com/oembed?url=${encodeURIComponent('https://www.tiktok.com/@' + clean)}`;
  try {
    const res = await fetch(url, {
      headers: { 'user-agent': BROWSER_HEADERS['user-agent'] },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const data = await res.json();
    // oEmbed has author_name, author_url, thumbnail_url
    const handle = normalizeHandle((data.author_url || '').split('@').pop() || '');
    if (!handle || handle !== clean || !data.author_name) return null;
    return {
      username: clean,
      nickname: data.author_name || titleCaseHandle(clean),
      followers: null, // TikTok oEmbed does not expose follower counts.
      avatar: data.thumbnail_url || null,
      source: 'oembed',
    };
  } catch {
    return null;
  }
}

/* ======== STRATEGY 3: Desktop web scrape (different UA, different response) ======== */
async function strategyDesktopWeb(clean) {
  const url = `https://www.tiktok.com/@${clean}`;
  try {
    const res = await fetch(url, {
      headers: {
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        'accept-language': 'en-US,en;q=0.9',
        'accept': 'text/html,application/xhtml+xml',
        'sec-ch-ua': '"Chromium";v="124", "Google Chrome";v="124"',
        'sec-ch-ua-mobile': '?0',
        'sec-ch-ua-platform': '"Windows"',
        'sec-fetch-dest': 'document',
        'sec-fetch-mode': 'navigate',
        'sec-fetch-site': 'none',
        'upgrade-insecure-requests': '1',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const html = await res.text();

    // Quick check the username appears in the page
    if (!html.includes('@' + clean) && !html.includes('"uniqueId":"' + clean + '"')) return null;

    // Try JSON state blobs
    let parsed = null;
    for (const label of ['__UNIVERSAL_DATA_FOR_REHYDRATION__', 'SIGI_STATE', '__DEFAULT_SCOPE__']) {
      const jsonText = extractJsonAfter(label, html);
      if (!jsonText) continue;
      try { parsed = JSON.parse(jsonText); break; } catch { /* keep */ }
    }
    if (!parsed) return null;

    const userObj  = findFirstObjectWithKeys(parsed, ['uniqueId'])      || findFirstObjectWithKeys(parsed, ['unique_id']);
    const statsObj = findFirstObjectWithKeys(parsed, ['followerCount']) || findFirstObjectWithKeys(parsed, ['follower_count']);
    if (!userObj) return null;

    const foundId = normalizeHandle(userObj.uniqueId || userObj.unique_id || '');
    if (foundId && foundId !== clean) return null;

    const followerRaw = userObj.stats?.followerCount ?? userObj.stats?.follower_count ??
      userObj.statsV2?.followerCount ?? userObj.statsV2?.follower_count ??
      statsObj?.followerCount ?? statsObj?.follower_count ?? null;
    const followers   = followerRaw !== null ? parseFollowerCount(followerRaw) : null;
    const avatar      = firstImageUrl(userObj.avatarLarger, userObj.avatarMedium, userObj.avatarThumb, userObj.avatar_url);
    const nickname    = userObj.nickname || userObj.nickName || titleCaseHandle(clean);

    return {
      username: clean,
      nickname,
      followers,
      avatar,
      source: 'desktop-web',
    };
  } catch {
    return null;
  }
}

/* ======== MAIN ORCHESTRATOR: try strategies in order, cache result ======== */
async function fetchTikTokProfile(username) {
  const clean = normalizeHandle(username);
  if (!isValidHandle(clean)) return { ok: false, error: 'Enter a valid TikTok username' };

  // 1. Check in-memory cache
  const cached = cacheGet(clean);
  if (cached) return { ok: true, data: cached, source: 'cache' };

  // 2. Check local preset profiles (admin-configured)
  const presetMap = loadProfilesMap();
  if (presetMap[clean]) {
    const data = buildProfile(clean);
    data.avatar = profileAvatarForClient(data.avatar, clean);
    cacheSet(clean, data);
    return { ok: true, data, source: 'local-preset' };
  }

  // 3. Run strategies in parallel with a 500 ms stagger so mobile goes first
  //    but we don't wait forever for the slower ones
  let result = await fetchTikApiProfile(clean);
  if (result) result.source = 'tikapi';
  const mergeProfile = (primary, secondary) => {
    if (!secondary || normalizeHandle(secondary.username || '') !== clean) return primary;
    if (!primary) return secondary;
    return {
      ...primary,
      nickname: primary.nickname || secondary.nickname,
      avatar: primary.avatar || secondary.avatar,
      followers: primary.followers ?? secondary.followers,
      source: primary.source || secondary.source,
    };
  };

  const runWithTimeout = (fn, ms) =>
    Promise.race([fn(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

  // Try TikTok's public profile markup to fill fields absent from the provider.
  if (!result || !result.avatar || result.followers === null || result.followers === undefined) {
    try {
      result = mergeProfile(result, await runWithTimeout(() => strategyMobileWeb(clean), 9000));
    } catch { /* fall through */ }
  }

  // If mobile web missed, try oEmbed (very fast)
  if (!result) {
    try {
      result = mergeProfile(result, await runWithTimeout(() => strategyOEmbed(clean), 6000));
    } catch { /* fall through */ }
  }

  // If still nothing, try desktop scrape
  if (!result || !result.avatar || result.followers === null || result.followers === undefined) {
    try {
      result = mergeProfile(result, await runWithTimeout(() => strategyDesktopWeb(clean), 9000));
    } catch { /* fall through */ }
  }

  // TikWM is the public profile data fallback bundled with the supplied project.
  if (!result || !result.avatar || result.followers === null || result.followers === undefined) {
    result = mergeProfile(result, await fetchTikWmProfile(clean));
  }

  if (result) {
    result.avatar = profileAvatarForClient(result.avatar, clean);
    cacheSet(clean, result);
    return { ok: true, data: result, source: result.source };
  }

  return { ok: false, error: 'TikTok username not found or could not be reached right now' };
}

app.get('/health', (req, res) => {
  res.json({ ok: true });
});

app.post('/api/auth/login', async (req, res) => {
  const result = await walletAuth('login', req.body || {});
  if (!result.ok) return res.status(result.status).json(result.data);
  req.session.supabaseAuth = {
    sessionId: result.data.sessionId
  };
  setSessionCookie(res, result.data.sessionId);
  res.json({ success: true, user: result.data.user });
});

app.get('/api/auth/status', async (req, res) => {
  const result = await loadAuthenticatedUser(req, res);
  if (!result.ok) {
    clearSession(req, res);
    return res.status(result.status).json({ authenticated: false, error: result.data.error || 'Session expired' });
  }
  res.json({ authenticated: true, user: result.user });
});

app.post('/api/auth/logout', async (req, res) => {
  if (req.session.supabaseAuth) await walletAuth('logout', req.session.supabaseAuth);
  clearSession(req, res);
  res.json({ success: true });
});

app.get('/api/users', requireAdmin, async (req, res) => {
  const result = await walletAuth('users.list', req.session.supabaseAuth);
  res.status(result.status).json(result.data);
});

app.post('/api/users', requireAdmin, async (req, res) => {
  const result = await walletAuth('users.create', { ...req.session.supabaseAuth, ...(req.body || {}) });
  res.status(result.status).json(result.data);
});

app.patch('/api/users/:id', requireAdmin, async (req, res) => {
  const result = await walletAuth('users.password', {
    ...req.session.supabaseAuth, userId: req.params.id, password: req.body?.password
  });
  res.status(result.status).json(result.data);
});

app.delete('/api/users/expired', requireAdmin, async (req, res) => {
  const result = await walletAuth('users.delete-expired', req.session.supabaseAuth);
  res.status(result.status).json(result.data);
});

app.delete('/api/users/:id', requireAdmin, async (req, res) => {
  const result = await walletAuth('users.delete', { ...req.session.supabaseAuth, userId: req.params.id });
  res.status(result.status).json(result.data);
});

app.patch('/api/users/:id/extend', requireAdmin, async (req, res) => {
  const deltaMinutes = Number(req.body?.days || 0) * 1440 + Number(req.body?.hours || 0) * 60;
  const result = await walletAuth('users.adjust', { ...req.session.supabaseAuth, userId: req.params.id, deltaMinutes });
  res.status(result.status).json(result.data);
});

app.patch('/api/users/:id/reduce', requireAdmin, async (req, res) => {
  const deltaMinutes = -(Number(req.body?.days || 0) * 1440 + Number(req.body?.hours || 0) * 60);
  const result = await walletAuth('users.adjust', { ...req.session.supabaseAuth, userId: req.params.id, deltaMinutes });
  res.status(result.status).json(result.data);
});

app.get('/api/tiktok/profile/:username', async (req, res) => {
  const clean = normalizeHandle(req.params.username);
  if (!isValidHandle(clean)) return res.status(400).json({ error: 'Enter a valid TikTok username' });

  const result = await fetchTikTokProfile(clean);
  if (result.ok) return res.json({ success: true, data: result.data, source: result.source });

  return res.status(404).json({
    error: result.error || 'TikTok username not found',
    fallbackAvatar: `/api/tiktok/avatar?seed=${encodeURIComponent(clean)}`
  });
});

/* ======== CACHE INVALIDATION ENDPOINT (admin only) ======== */
app.delete('/api/tiktok/cache/:username?', requireAdmin, (req, res) => {
  if (req.params.username) {
    const clean = normalizeHandle(req.params.username);
    profileCache.delete(clean);
    return res.json({ success: true, message: `Cache cleared for @${clean}` });
  }
  profileCache.clear();
  res.json({ success: true, message: 'Full profile cache cleared' });
});

app.get('/api/tiktok/avatar-proxy', async (req, res) => {
  const source = String(req.query.url || '');
  let url;
  try { url = new URL(source); } catch { return res.redirect(302, `/api/tiktok/avatar?seed=${encodeURIComponent(req.query.seed || 'user')}`); }
  const host = url.hostname.toLowerCase();
  const allowed = ['tiktokcdn.com', 'tiktokcdn-us.com', 'tiktokcdn-eu.com', 'ibytedtos.com', 'byteimg.com'];
  if (url.protocol !== 'https:' || !allowed.some((domain) => host === domain || host.endsWith('.' + domain))) {
    return res.redirect(302, `/api/tiktok/avatar?seed=${encodeURIComponent(req.query.seed || 'user')}`);
  }
  try {
    const response = await fetch(url, {
      headers: { 'user-agent': BROWSER_HEADERS['user-agent'], 'accept': 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8' },
      signal: AbortSignal.timeout(7000),
    });
    const contentType = response.headers.get('content-type') || '';
    if (!response.ok || !contentType.startsWith('image/')) {
      return res.redirect(302, `/api/tiktok/avatar?seed=${encodeURIComponent(req.query.seed || 'user')}`);
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    res.set('Content-Type', contentType);
    res.set('Cache-Control', 'public, max-age=3600');
    res.send(bytes);
  } catch {
    res.redirect(302, `/api/tiktok/avatar?seed=${encodeURIComponent(req.query.seed || 'user')}`);
  }
});

app.get('/api/tiktok/avatar', (req, res) => {
  const seed = String(req.query.url || req.query.seed || 'tiktok').replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 24) || 'tiktok';
  const initials = seed.replace(/[._-]+/g, ' ').split(' ').filter(Boolean).slice(0, 2).map((s) => s[0]?.toUpperCase()).join('') || 'TT';
  const svg = `<?xml version="1.0" encoding="UTF-8"?>
  <svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256" role="img" aria-label="${seed}">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#25F4EE"/>
        <stop offset="50%" stop-color="#111111"/>
        <stop offset="100%" stop-color="#FE2C55"/>
      </linearGradient>
    </defs>
    <rect width="256" height="256" rx="128" fill="url(#g)"/>
    <circle cx="128" cy="108" r="42" fill="rgba(255,255,255,0.92)"/>
    <rect x="60" y="156" width="136" height="54" rx="27" fill="rgba(255,255,255,0.92)"/>
    <text x="128" y="236" text-anchor="middle" font-family="Arial, sans-serif" font-size="28" font-weight="700" fill="#ffffff">${initials}</text>
  </svg>`;
  res.setHeader('Content-Type', 'image/svg+xml');
  res.send(svg);
});

// Keep the legacy local JSON store out of the static file server.
app.use('/data', (req, res) => res.sendStatus(404));
app.use(express.static(ROOT));

app.get('*', (req, res) => {
  res.sendFile(path.join(ROOT, 'index.html'));
});

app.listen(PORT, () => {
  console.log(`TikTok Wallet Demo running on http://localhost:${PORT}`);
});
