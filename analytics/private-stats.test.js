'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

const originalRequire = Module.prototype.require;
Module.prototype.require = function (id, ...args) {
  if (id === '@aws-sdk/client-dynamodb') {
    class MockDynamoDBClient {
      send() {}
    }
    class PutItemCommand {
      constructor(input) {
        this.input = input;
      }
    }
    class QueryCommand {
      constructor(input) {
        this.input = input;
      }
    }
    class UpdateItemCommand {
      constructor(input) {
        this.input = input;
      }
    }
    return {
      DynamoDBClient: MockDynamoDBClient,
      PutItemCommand,
      QueryCommand,
      UpdateItemCommand,
    };
  }
  return originalRequire.call(this, id, ...args);
};

process.env.TABLE_NAME = 'RenderPdfTable';

const publicStats = require('./public-stats');
const { handler } = require('./index');

const PREV_USER = process.env.STATS_AUTH_USER;
const PREV_PASS = process.env.STATS_AUTH_PASSWORD;

function restoreAuthEnv() {
  if (PREV_USER === undefined) delete process.env.STATS_AUTH_USER;
  else process.env.STATS_AUTH_USER = PREV_USER;
  if (PREV_PASS === undefined) delete process.env.STATS_AUTH_PASSWORD;
  else process.env.STATS_AUTH_PASSWORD = PREV_PASS;
}

test('private-stats fails closed with 503 when credentials are not configured', async () => {
  delete process.env.STATS_AUTH_USER;
  delete process.env.STATS_AUTH_PASSWORD;
  try {
    const loginRes = await handler({
      httpMethod: 'POST',
      resource: '/api/v1/private-stats/login',
      path: '/api/v1/private-stats/login',
      body: JSON.stringify({ username: 'admin', password: 'secret' }),
    });
    assert.equal(loginRes.statusCode, 503);

    const statsRes = await handler({
      httpMethod: 'GET',
      resource: '/api/v1/private-stats',
      path: '/api/v1/private-stats',
      headers: { Authorization: 'Bearer anything' },
    });
    assert.equal(statsRes.statusCode, 503);
  } finally {
    restoreAuthEnv();
  }
});

test('private-stats login issues Bearer token only for valid credentials', async () => {
  process.env.STATS_AUTH_USER = 'ops-admin';
  process.env.STATS_AUTH_PASSWORD = 'correct-horse-battery';
  try {
    const badPass = await handler({
      httpMethod: 'POST',
      resource: '/api/v1/private-stats/login',
      path: '/api/v1/private-stats/login',
      body: JSON.stringify({ username: 'ops-admin', password: 'wrong' }),
    });
    assert.equal(badPass.statusCode, 401);

    const badUser = await handler({
      httpMethod: 'POST',
      resource: '/api/v1/private-stats/login',
      path: '/api/v1/private-stats/login',
      body: JSON.stringify({ username: 'other', password: 'correct-horse-battery' }),
    });
    assert.equal(badUser.statusCode, 401);

    const ok = await handler({
      httpMethod: 'POST',
      resource: '/api/v1/private-stats/login',
      path: '/api/v1/private-stats/login',
      body: JSON.stringify({ username: 'ops-admin', password: 'correct-horse-battery' }),
    });
    assert.equal(ok.statusCode, 200);
    assert.equal(ok.headers['Cache-Control'], 'no-store, max-age=0');
    const body = JSON.parse(ok.body);
    assert.equal(typeof body.token, 'string');
    assert.ok(body.token.includes('.'));
    assert.ok(body.expiresAt > Math.floor(Date.now() / 1000));
  } finally {
    restoreAuthEnv();
  }
});

test('private-stats rejects missing/tampered auth and accepts Bearer and Basic auth', async () => {
  process.env.STATS_AUTH_USER = 'ops-admin';
  process.env.STATS_AUTH_PASSWORD = 'correct-horse-battery';
  publicStats.setDdbClient({
    async send() {
      return { Items: [] };
    },
  });
  try {
    const missing = await handler({
      httpMethod: 'GET',
      resource: '/api/v1/private-stats',
      path: '/api/v1/private-stats',
      headers: {},
    });
    assert.equal(missing.statusCode, 401);

    const loginRes = await handler({
      httpMethod: 'POST',
      resource: '/api/v1/private-stats/login',
      path: '/api/v1/private-stats/login',
      body: JSON.stringify({ username: 'ops-admin', password: 'correct-horse-battery' }),
    });
    const { token } = JSON.parse(loginRes.body);

    const tampered = await handler({
      httpMethod: 'GET',
      resource: '/api/v1/private-stats',
      path: '/api/v1/private-stats',
      headers: { Authorization: `Bearer ${token}tamper` },
    });
    assert.equal(tampered.statusCode, 401);

    const bearerOk = await handler({
      httpMethod: 'GET',
      resource: '/api/v1/private-stats',
      path: '/api/v1/private-stats',
      queryStringParameters: { days: '1' },
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(bearerOk.statusCode, 200);
    assert.equal(bearerOk.headers['Cache-Control'], 'no-store, max-age=0');

    const basicCreds = Buffer.from('ops-admin:correct-horse-battery', 'utf8').toString('base64');
    const basicOk = await handler({
      httpMethod: 'GET',
      resource: '/api/v1/private-stats',
      path: '/api/v1/private-stats',
      queryStringParameters: { days: '1' },
      headers: { Authorization: `Basic ${basicCreds}` },
    });
    assert.equal(basicOk.statusCode, 200);
  } finally {
    publicStats.setDdbClient(null);
    restoreAuthEnv();
  }
});

test('private-stats aggregates PDF_REQUEST and ANALYTICS items and clamps days', async () => {
  process.env.STATS_AUTH_USER = 'ops-admin';
  process.env.STATS_AUTH_PASSWORD = 'correct-horse-battery';
  const today = new Date().toISOString().slice(0, 10);
  const nowSec = Math.floor(Date.now() / 1000);

  publicStats.setDdbClient({
    async send(cmd) {
      const pk = cmd?.input?.ExpressionAttributeValues?.[':pk']?.S || '';
      if (pk === `USAGE#${today}`) {
        return {
          Items: [
            {
              entityType: { S: 'PDF_REQUEST' },
              status: { S: 'success' },
              plan: { S: 'starter' },
              renderDurationMs: { N: '320' },
              country: { S: 'US' },
              source: { S: 'html' },
              timestamp: { N: String(nowSec - 10) },
            },
            {
              entityType: { S: 'PDF_REQUEST' },
              status: { S: 'error' },
              plan: { S: 'trial' },
              renderDurationMs: { N: '900' },
              country: { S: 'DE' },
              source: { S: 'playground' },
              timestamp: { N: String(nowSec - 5) },
            },
            {
              entityType: { S: 'PDF_REQUEST' },
              status: { S: 'success' },
              plan: { S: 'pro' },
              renderDurationMs: { N: '1700' },
              country: { S: 'US' },
              source: { S: 'url' },
              timestamp: { N: String(nowSec - 2) },
            },
          ],
        };
      }
      if (pk === `ANALYTICS#${today}`) {
        return {
          Items: [
            {
              entityType: { S: 'ANALYTICS' },
              eventName: { S: 'page_viewed' },
              path: { S: '/' },
              timestamp: { N: String(nowSec - 20) },
            },
            {
              entityType: { S: 'ANALYTICS' },
              eventName: { S: 'trial_render_submitted' },
              path: { S: '/' },
              timestamp: { N: String(nowSec - 15) },
            },
            {
              entityType: { S: 'ANALYTICS' },
              eventName: { S: 'signup_completed' },
              path: { S: '/app/callback' },
              timestamp: { N: String(nowSec - 1) },
            },
          ],
        };
      }
      return { Items: [] };
    },
  });

  try {
    const basicCreds = Buffer.from('ops-admin:correct-horse-battery', 'utf8').toString('base64');
    const authHeader = { Authorization: `Basic ${basicCreds}` };

    const res = await handler({
      httpMethod: 'GET',
      resource: '/api/v1/private-stats',
      path: '/api/v1/private-stats',
      queryStringParameters: { days: '7' },
      headers: authHeader,
    });
    assert.equal(res.statusCode, 200);
    const data = JSON.parse(res.body);
    assert.equal(data.windowDays, 7);
    assert.equal(data.byDay.length, 7);
    assert.equal(data.kpis.totalRenders, 3);
    assert.equal(data.kpis.rendersToday, 3);
    assert.equal(data.kpis.apiRenders, 2);
    assert.equal(data.kpis.trialRenders, 1);
    assert.equal(data.kpis.errors, 1);
    assert.equal(data.kpis.successRate, 66.67);
    assert.equal(data.kpis.pageViews, 1);
    assert.equal(data.kpis.playgroundSubmits, 1);
    assert.equal(data.kpis.signups, 1);
    assert.equal(data.kpis.activeDays, 1);
    assert.deepEqual(data.latencyBuckets, {
      under_400ms: 1,
      '400ms_to_800ms': 0,
      '800ms_to_1500ms': 1,
      over_1500ms: 1,
    });
    assert.equal(data.byCountry[0].name, 'US');
    assert.equal(data.byCountry[0].count, 2);
    assert.equal(data.recent.length, 6);
    assert.ok(data.recent[0].ts >= data.recent[1].ts);

    const clampLow = await handler({
      httpMethod: 'GET',
      resource: '/api/v1/private-stats',
      path: '/api/v1/private-stats',
      queryStringParameters: { days: '0' },
      headers: authHeader,
    });
    assert.equal(JSON.parse(clampLow.body).windowDays, 1);

    const clampHigh = await handler({
      httpMethod: 'GET',
      resource: '/api/v1/private-stats',
      path: '/api/v1/private-stats',
      queryStringParameters: { days: '999' },
      headers: authHeader,
    });
    assert.equal(JSON.parse(clampHigh.body).windowDays, 90);

    const clampDefault = await handler({
      httpMethod: 'GET',
      resource: '/api/v1/private-stats',
      path: '/api/v1/private-stats',
      headers: authHeader,
    });
    assert.equal(JSON.parse(clampDefault.body).windowDays, 14);
  } finally {
    publicStats.setDdbClient(null);
    restoreAuthEnv();
  }
});
