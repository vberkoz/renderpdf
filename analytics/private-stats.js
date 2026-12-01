'use strict';

const crypto = require('node:crypto');
const { queryDay } = require('./public-stats');

const DEFAULT_DAYS = 14;
const MIN_DAYS = 1;
const MAX_DAYS = 90;
const TOKEN_TTL_SECONDS = 12 * 3600;
const TOP_LIMIT = 12;
const RECENT_LIMIT = 50;

function privateStatsResponse(statusCode, payload) {
  return {
    statusCode,
    body: payload == null ? '' : JSON.stringify(payload),
    headers: {
      'Access-Control-Allow-Origin': 'https://renderpdf.vberkoz.com',
      'Access-Control-Allow-Headers': 'Content-Type,Authorization',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store, max-age=0',
    },
  };
}

function getConfiguredCredentials() {
  const user = String(process.env.STATS_AUTH_USER || '').trim();
  const password = String(process.env.STATS_AUTH_PASSWORD || '');
  if (!user || !password.trim()) {
    return null;
  }
  return { user, password };
}

function sha256Digest(value) {
  return crypto.createHash('sha256').update(String(value)).digest();
}

function safeEqual(a, b) {
  return crypto.timingSafeEqual(sha256Digest(a), sha256Digest(b));
}

function deriveSigningKey(creds) {
  return crypto
    .createHash('sha256')
    .update(`renderpdf-private-stats:${creds.user}:${creds.password}`)
    .digest();
}

function createSessionToken(creds, nowSec = Math.floor(Date.now() / 1000)) {
  const exp = nowSec + TOKEN_TTL_SECONDS;
  const payload = Buffer.from(JSON.stringify({ u: creds.user, exp }), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', deriveSigningKey(creds))
    .update(payload)
    .digest('base64url');
  return { token: `${payload}.${sig}`, expiresAt: exp };
}

function verifySessionToken(token, creds, nowSec = Math.floor(Date.now() / 1000)) {
  const parts = String(token || '').split('.');
  if (parts.length !== 2) return false;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return false;

  const expectedSig = crypto
    .createHmac('sha256', deriveSigningKey(creds))
    .update(payloadB64)
    .digest('base64url');
  if (!safeEqual(sigB64, expectedSig)) return false;

  let payload;
  try {
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    return false;
  }
  if (!payload || typeof payload !== 'object') return false;
  if (!Number.isFinite(payload.exp) || payload.exp <= nowSec) return false;
  return safeEqual(payload.u || '', creds.user);
}

function verifyPrivateStatsAuth(event) {
  const creds = getConfiguredCredentials();
  if (!creds) {
    return {
      ok: false,
      response: privateStatsResponse(503, { error: 'Private stats authentication is not configured' }),
    };
  }

  const headers = event?.headers || {};
  const authHeader = String(headers.Authorization || headers.authorization || '').trim();
  if (!authHeader) {
    return { ok: false, response: privateStatsResponse(401, { error: 'Unauthorized' }) };
  }

  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (verifySessionToken(token, creds)) {
      return { ok: true, creds };
    }
    return { ok: false, response: privateStatsResponse(401, { error: 'Unauthorized' }) };
  }

  if (authHeader.startsWith('Basic ')) {
    let decoded = '';
    try {
      decoded = Buffer.from(authHeader.slice(6).trim(), 'base64').toString('utf8');
    } catch {
      return { ok: false, response: privateStatsResponse(401, { error: 'Unauthorized' }) };
    }
    const colonIdx = decoded.indexOf(':');
    if (colonIdx === -1) {
      return { ok: false, response: privateStatsResponse(401, { error: 'Unauthorized' }) };
    }
    const providedUser = decoded.slice(0, colonIdx);
    const providedPass = decoded.slice(colonIdx + 1);
    if (safeEqual(providedUser, creds.user) && safeEqual(providedPass, creds.password)) {
      return { ok: true, creds };
    }
    return { ok: false, response: privateStatsResponse(401, { error: 'Unauthorized' }) };
  }

  return { ok: false, response: privateStatsResponse(401, { error: 'Unauthorized' }) };
}

async function handlePrivateStatsLogin(event) {
  if (event?.httpMethod === 'OPTIONS') return privateStatsResponse(204);
  if (event?.httpMethod !== 'POST') return privateStatsResponse(405, { error: 'Method not allowed' });

  const creds = getConfiguredCredentials();
  if (!creds) {
    return privateStatsResponse(503, { error: 'Private stats authentication is not configured' });
  }

  let body;
  try {
    body = JSON.parse(event.body || '');
  } catch {
    return privateStatsResponse(400, { error: 'Invalid JSON body' });
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return privateStatsResponse(400, { error: 'Invalid JSON body' });
  }

  const providedUser = String(body.username ?? body.login ?? '').trim();
  const providedPass = String(body.password ?? '');
  if (!safeEqual(providedUser, creds.user) || !safeEqual(providedPass, creds.password)) {
    return privateStatsResponse(401, { error: 'Invalid credentials' });
  }

  const session = createSessionToken(creds);
  return privateStatsResponse(200, session);
}

function dateKey(date) {
  return date.toISOString().slice(0, 10);
}

function stringValue(item, key) {
  return item?.[key]?.S || (typeof item?.[key] === 'string' ? item[key] : '');
}

function numberValue(item, key) {
  if (item?.[key]?.N != null) {
    const value = Number.parseInt(item[key].N, 10);
    return Number.isFinite(value) ? value : 0;
  }
  if (typeof item?.[key] === 'number') return Number.isFinite(item[key]) ? item[key] : 0;
  if (typeof item?.[key] === 'string') {
    const parsed = Number.parseInt(item[key], 10);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function incrementMap(map, key) {
  if (!key) return;
  map.set(key, (map.get(key) || 0) + 1);
}

function topRanks(map, limit = TOP_LIMIT) {
  return [...map.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, limit);
}

function roundFloat(value) {
  return Math.floor(value * 100 + 0.5) / 100;
}

function clampDays(raw) {
  if (raw == null || raw === '') return DEFAULT_DAYS;
  const parsed = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(parsed)) return DEFAULT_DAYS;
  if (parsed < MIN_DAYS) return MIN_DAYS;
  if (parsed > MAX_DAYS) return MAX_DAYS;
  return parsed;
}

function classifyLatency(durationMs, buckets) {
  if (durationMs < 400) buckets.under_400ms++;
  else if (durationMs < 800) buckets['400ms_to_800ms']++;
  else if (durationMs < 1500) buckets['800ms_to_1500ms']++;
  else buckets.over_1500ms++;
}

async function readPrivateStats(event) {
  if (event?.httpMethod === 'OPTIONS') return privateStatsResponse(204);
  if (event?.httpMethod !== 'GET') return privateStatsResponse(405, { error: 'Method not allowed' });

  const auth = verifyPrivateStatsAuth(event);
  if (!auth.ok) return auth.response;

  const days = clampDays(event?.queryStringParameters?.days);
  const nowDate = new Date();
  const from = new Date(nowDate);
  from.setUTCDate(from.getUTCDate() - (days - 1));
  const today = dateKey(nowDate);
  const sevenDaysAgo = new Date(nowDate);
  sevenDaysAgo.setUTCDate(sevenDaysAgo.getUTCDate() - 6);
  const sevenDaysAgoStr = dateKey(sevenDaysAgo);

  const kpis = {
    totalRenders: 0,
    rendersToday: 0,
    rendersLast7d: 0,
    apiRenders: 0,
    trialRenders: 0,
    errors: 0,
    successRate: 100,
    avgRenderMs: 0,
    p95RenderMs: 0,
    activeDays: 0,
    pageViews: 0,
    playgroundSubmits: 0,
    signups: 0,
  };

  const latencyBuckets = {
    under_400ms: 0,
    '400ms_to_800ms': 0,
    '800ms_to_1500ms': 0,
    over_1500ms: 0,
  };

  const byDay = [];
  const durations = [];
  const plans = new Map();
  const countries = new Map();
  const events = new Map();
  const paths = new Map();
  const recent = [];

  for (let day = new Date(from); day <= nowDate; day.setUTCDate(day.getUTCDate() + 1)) {
    const date = dateKey(day);
    const dayEntry = { date, total: 0, api: 0, trial: 0, errors: 0, events: 0 };

    let usageItems;
    let analyticsItems;
    try {
      [usageItems, analyticsItems] = await Promise.all([
        queryDay(`USAGE#${date}`),
        queryDay(`ANALYTICS#${date}`),
      ]);
    } catch (err) {
      console.error('Could not read private stats from DynamoDB', err);
      return privateStatsResponse(500, { error: 'Could not read private statistics' });
    }

    for (const item of usageItems) {
      if (stringValue(item, 'entityType') !== 'PDF_REQUEST') continue;
      const status = stringValue(item, 'status') || 'success';
      const plan = stringValue(item, 'plan') || 'unknown';
      const durationMs = numberValue(item, 'renderDurationMs') || numberValue(item, 'durationMs');
      const country = stringValue(item, 'country');
      const source = stringValue(item, 'source') || stringValue(item, 'path');
      const ts = numberValue(item, 'timestamp');

      kpis.totalRenders++;
      dayEntry.total++;
      if (date === today) kpis.rendersToday++;
      if (date >= sevenDaysAgoStr) kpis.rendersLast7d++;

      if (plan === 'trial') {
        kpis.trialRenders++;
        dayEntry.trial++;
      } else {
        kpis.apiRenders++;
        dayEntry.api++;
      }

      if (status !== 'success') {
        kpis.errors++;
        dayEntry.errors++;
      }

      if (durationMs > 0) {
        durations.push(durationMs);
        classifyLatency(durationMs, latencyBuckets);
      }
      incrementMap(plans, plan);
      if (country) incrementMap(countries, country);

      recent.push({
        ts,
        kind: 'render',
        label: plan === 'trial' ? 'trial_render' : 'api_render',
        plan,
        status,
        durationMs,
        country,
        path: source,
      });
    }

    for (const item of analyticsItems) {
      if (stringValue(item, 'entityType') !== 'ANALYTICS') continue;
      const eventName = stringValue(item, 'eventName');
      const path = stringValue(item, 'path');
      const status = stringValue(item, 'status') || 'ok';
      const durationMs = numberValue(item, 'durationMs');
      const ts = numberValue(item, 'timestamp');

      dayEntry.events++;
      if (eventName) incrementMap(events, eventName);
      if (path) incrementMap(paths, path);

      if (eventName === 'page_viewed') kpis.pageViews++;
      else if (eventName === 'trial_render_submitted') kpis.playgroundSubmits++;
      else if (eventName === 'signup_completed') kpis.signups++;

      recent.push({
        ts,
        kind: 'event',
        label: eventName || 'event',
        plan: '',
        status,
        durationMs,
        country: '',
        path,
      });
    }

    if (dayEntry.total > 0 || dayEntry.events > 0) {
      kpis.activeDays++;
    }
    byDay.push(dayEntry);
  }

  if (kpis.totalRenders > 0) {
    kpis.successRate = roundFloat(((kpis.totalRenders - kpis.errors) / kpis.totalRenders) * 100);
  }
  if (durations.length > 0) {
    durations.sort((a, b) => a - b);
    kpis.avgRenderMs = roundFloat(durations.reduce((acc, v) => acc + v, 0) / durations.length);
    kpis.p95RenderMs = durations[Math.floor((durations.length - 1) * 0.95)];
  }

  byDay.sort((a, b) => a.date.localeCompare(b.date));
  recent.sort((a, b) => b.ts - a.ts);

  return privateStatsResponse(200, {
    windowDays: days,
    from: dateKey(from),
    to: today,
    updatedAt: nowDate.toISOString(),
    kpis,
    byDay,
    byPlan: topRanks(plans, TOP_LIMIT),
    byCountry: topRanks(countries, TOP_LIMIT),
    byEvent: topRanks(events, TOP_LIMIT),
    byPath: topRanks(paths, TOP_LIMIT),
    latencyBuckets,
    recent: recent.slice(0, RECENT_LIMIT),
  });
}

module.exports = {
  handlePrivateStatsLogin,
  readPrivateStats,
  verifyPrivateStatsAuth,
  createSessionToken,
  privateStatsResponse,
};
