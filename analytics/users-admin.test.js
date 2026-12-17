'use strict';

require('./test-aws-mock');

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

process.env.STATS_AUTH_USER = 'admin';
process.env.STATS_AUTH_PASSWORD = 'secret-password';
process.env.FREE_USAGE_PLAN_ID = 'plan-free';
process.env.STARTER_USAGE_PLAN_ID = 'plan-starter';
process.env.PRO_USAGE_PLAN_ID = 'plan-pro';
process.env.TEMPLATE_TABLE_NAME = 'TemplatesTable';
process.env.DOCUMENT_STORE_TABLE = 'DocumentStoreTable';

const { handler } = require('./index');
const { createSessionToken } = require('./private-stats');
const { setDdbClient, setApigwClient } = require('./billing-common');
const { setCognitoClient, setPaddleRequest } = require('./users-admin');

function authHeaders() {
  const { token } = createSessionToken({ user: 'admin', password: 'secret-password' });
  return { Authorization: `Bearer ${token}` };
}

function makeEvent(method, path, body = null, queryStringParameters = null, headers = authHeaders()) {
  return {
    httpMethod: method,
    resource: path,
    path,
    headers,
    queryStringParameters,
    body: body == null ? null : JSON.stringify(body),
  };
}

describe('private-stats users admin endpoints', () => {
  let cognitoCalls;
  let ddbCalls;
  let apigwCalls;

  beforeEach(() => {
    cognitoCalls = [];
    ddbCalls = [];
    apigwCalls = [];
    setPaddleRequest(null);
    delete process.env.PADDLE_API_KEY;
    setCognitoClient({
      async send(cmd) {
        cognitoCalls.push(cmd);
        return {};
      },
    });
    setDdbClient({
      async send(cmd) {
        ddbCalls.push(cmd);
        return {};
      },
    });
    setApigwClient({
      async send(cmd) {
        apigwCalls.push(cmd);
        return {};
      },
    });
  });

  it('rejects unauthenticated requests with 401 on all user routes', async () => {
    const routes = [
      makeEvent('GET', '/api/v1/private-stats/users', null, null, {}),
      makeEvent('GET', '/api/v1/private-stats/users/u-1', null, null, {}),
      makeEvent('PATCH', '/api/v1/private-stats/users/u-1/status', { enabled: false }, null, {}),
      makeEvent('PATCH', '/api/v1/private-stats/users/u-1/plan', { tier: 'pro' }, null, {}),
      makeEvent('DELETE', '/api/v1/private-stats/users/u-1/api-keys/k-1', null, null, {}),
      makeEvent('DELETE', '/api/v1/private-stats/users/u-1', null, null, {}),
    ];
    for (const ev of routes) {
      const res = await handler(ev);
      assert.equal(res.statusCode, 401);
    }
  });

  it('lists users with pagination, search, and billing/quota enrichment', async () => {
    setCognitoClient({
      async send(cmd) {
        cognitoCalls.push(cmd);
        return {
          PaginationToken: 'next-tok',
          Users: [
            {
              Username: 'google_123',
              Enabled: true,
              UserStatus: 'EXTERNAL_PROVIDER',
              UserCreateDate: '2026-01-10T00:00:00Z',
              Attributes: [
                { Name: 'sub', Value: 'sub-1' },
                { Name: 'email', Value: 'alice@example.com' },
                { Name: 'email_verified', Value: 'true' },
              ],
            },
          ],
        };
      },
    });
    setDdbClient({
      async send(cmd) {
        ddbCalls.push(cmd);
        const pk = cmd.input?.Key?.requestId?.S || '';
        if (pk === 'BILLING#sub-1') {
          return {
            Item: {
              tier: { S: 'pro' },
              plan: { S: 'RenderPDF Professional' },
              status: { S: 'active' },
              manualOverride: { BOOL: true },
            },
          };
        }
        if (pk.startsWith('USER_QUOTA#sub-1#')) {
          return { Item: { used: { N: '42' }, limit: { N: '20000' } } };
        }
        return {};
      },
    });

    const res = await handler(
      makeEvent('GET', '/api/v1/private-stats/users', null, { q: 'alice', limit: '10' })
    );
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.equal(body.nextCursor, 'next-tok');
    assert.equal(body.users.length, 1);
    assert.deepEqual(body.users[0].sub, 'sub-1');
    assert.equal(body.users[0].email, 'alice@example.com');
    assert.equal(body.users[0].tier, 'pro');
    assert.equal(body.users[0].manualOverride, true);
    assert.equal(body.users[0].quotaUsed, 42);
    assert.equal(body.users[0].quotaLimit, 20000);
    assert.equal(cognitoCalls[0].input.Filter, 'email ^= "alice"');
  });

  it('loads user detail by sub for federated user and strips API key secrets', async () => {
    setCognitoClient({
      async send(cmd) {
        cognitoCalls.push(cmd);
        if (cmd.constructor.name === 'AdminGetUserCommand') {
          const err = new Error('User does not exist');
          err.name = 'UserNotFoundException';
          throw err;
        }
        return {
          Users: [
            {
              Username: 'google_999',
              Enabled: true,
              UserStatus: 'EXTERNAL_PROVIDER',
              UserCreateDate: '2026-02-01T00:00:00Z',
              Attributes: [
                { Name: 'sub', Value: 'sub-fed-999' },
                { Name: 'email', Value: 'fed@example.com' },
                { Name: 'email_verified', Value: 'true' },
              ],
            },
          ],
        };
      },
    });
    setDdbClient({
      async send(cmd) {
        ddbCalls.push(cmd);
        if (cmd.constructor.name === 'QueryCommand') {
          return {
            Items: [
              {
                PK: { S: 'USER#sub-fed-999' },
                SK: { S: 'APIKEY#key_1' },
                keyId: { S: 'key_1' },
                name: { S: 'Prod Key' },
                isActive: { BOOL: true },
                createdAt: { S: '2026-02-02T00:00:00Z' },
                apiKeyHash: { S: 'super-secret-hash' },
                apiGatewayKeyId: { S: 'apigw-id-1' },
              },
            ],
          };
        }
        return {};
      },
    });

    const res = await handler(makeEvent('GET', '/api/v1/private-stats/users/sub-fed-999'));
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.equal(body.user.username, 'google_999');
    assert.equal(body.user.sub, 'sub-fed-999');
    assert.equal(body.apiKeys.length, 1);
    assert.equal(body.apiKeys[0].keyId, 'key_1');
    assert.equal(body.apiKeys[0].apiKeyHash, undefined);
    assert.equal(body.apiKeys[0].apiGatewayKeyId, undefined);
  });

  it('blocks and unblocks user in Cognito, signs out, and suspends/restores API keys', async () => {
    setCognitoClient({
      async send(cmd) {
        cognitoCalls.push(cmd);
        if (cmd.constructor.name === 'AdminGetUserCommand') {
          return {
            Username: 'bob',
            Enabled: true,
            UserStatus: 'CONFIRMED',
            UserAttributes: [
              { Name: 'sub', Value: 'sub-bob' },
              { Name: 'email', Value: 'bob@example.com' },
            ],
          };
        }
        return {};
      },
    });
    setDdbClient({
      async send(cmd) {
        ddbCalls.push(cmd);
        if (cmd.constructor.name === 'QueryCommand') {
          return {
            Items: [
              { PK: { S: 'USER#sub-bob' }, SK: { S: 'APIKEY#k_active' }, isActive: { BOOL: true } },
              {
                PK: { S: 'USER#sub-bob' },
                SK: { S: 'APIKEY#k_revoked' },
                isActive: { BOOL: false },
                revokedAt: { S: '2026-01-01T00:00:00Z' },
              },
              {
                PK: { S: 'USER#sub-bob' },
                SK: { S: 'APIKEY#k_suspended' },
                isActive: { BOOL: false },
                suspendedByBlock: { BOOL: true },
              },
            ],
          };
        }
        return {};
      },
    });

    const bad = await handler(
      makeEvent('PATCH', '/api/v1/private-stats/users/sub-bob/status', { enabled: 'no' })
    );
    assert.equal(bad.statusCode, 400);

    const blockRes = await handler(
      makeEvent('PATCH', '/api/v1/private-stats/users/sub-bob/status', { enabled: false })
    );
    assert.equal(blockRes.statusCode, 200);
    assert.equal(JSON.parse(blockRes.body).blocked, true);
    assert.ok(cognitoCalls.some((c) => c.constructor.name === 'AdminDisableUserCommand'));
    assert.ok(cognitoCalls.some((c) => c.constructor.name === 'AdminUserGlobalSignOutCommand'));
    const suspendUpdates = ddbCalls.filter((c) => c.constructor.name === 'UpdateItemCommand');
    assert.equal(suspendUpdates.length, 1);
    assert.equal(suspendUpdates[0].input.Key.SK.S, 'APIKEY#k_active');
    assert.equal(suspendUpdates[0].input.ExpressionAttributeValues[':false'].BOOL, false);
    assert.equal(suspendUpdates[0].input.ExpressionAttributeValues[':true'].BOOL, true);

    ddbCalls = [];
    cognitoCalls = [];
    const unblockRes = await handler(
      makeEvent('PATCH', '/api/v1/private-stats/users/sub-bob/status', { enabled: true })
    );
    assert.equal(unblockRes.statusCode, 200);
    assert.equal(JSON.parse(unblockRes.body).blocked, false);
    assert.ok(cognitoCalls.some((c) => c.constructor.name === 'AdminEnableUserCommand'));
    const restoreUpdates = ddbCalls.filter((c) => c.constructor.name === 'UpdateItemCommand');
    assert.equal(restoreUpdates.length, 1);
    assert.equal(restoreUpdates[0].input.Key.SK.S, 'APIKEY#k_suspended');
    assert.equal(restoreUpdates[0].input.ExpressionAttributeValues[':true'].BOOL, true);
  });

  it('deletes user completely across DynamoDB, API Gateway, and Cognito (last)', async () => {
    const missingRes = await handler(makeEvent('DELETE', '/api/v1/private-stats/users/missing-user'));
    assert.equal(missingRes.statusCode, 404);

    const sequence = [];
    setCognitoClient({
      async send(cmd) {
        sequence.push(`cognito:${cmd.constructor.name}`);
        cognitoCalls.push(cmd);
        if (cmd.constructor.name === 'AdminGetUserCommand') {
          return {
            Username: 'eve',
            Enabled: true,
            UserStatus: 'CONFIRMED',
            UserAttributes: [
              { Name: 'sub', Value: 'sub-eve' },
              { Name: 'email', Value: 'eve@example.com' },
            ],
          };
        }
        return {};
      },
    });
    setDdbClient({
      async send(cmd) {
        sequence.push(`ddb:${cmd.constructor.name}:${cmd.input.TableName}`);
        ddbCalls.push(cmd);
        if (cmd.constructor.name === 'QueryCommand' && cmd.input.TableName === 'ApiKeysTable') {
          return {
            Items: [
              {
                PK: { S: 'USER#sub-eve' },
                SK: { S: 'APIKEY#k_eve' },
                apiGatewayKeyId: { S: 'gw-eve-1' },
              },
            ],
          };
        }
        if (cmd.constructor.name === 'QueryCommand' && cmd.input.TableName === 'TemplatesTable') {
          return { Items: [{ PK: { S: 'OWNER#eve' }, SK: { S: 'TMPL#1' } }] };
        }
        if (cmd.constructor.name === 'QueryCommand' && cmd.input.TableName === 'DocumentStoreTable') {
          return { Items: [{ PK: { S: 'USER#sub-eve' }, SK: { S: 'DOC#1' } }] };
        }
        if (cmd.constructor.name === 'GetItemCommand' && cmd.input.Key?.requestId?.S === 'BILLING#sub-eve') {
          return { Item: { requestId: { S: 'BILLING#sub-eve' }, timestamp: { N: '0' } } };
        }
        if (cmd.constructor.name === 'ScanCommand') {
          return { Items: [{ requestId: { S: 'USER_QUOTA#sub-eve#2026-12' }, timestamp: { N: '0' } }] };
        }
        return {};
      },
    });

    const res = await handler(makeEvent('DELETE', '/api/v1/private-stats/users/sub-eve'));
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.equal(body.deleted, true);
    assert.deepEqual(body.deletedCounts, {
      apiKeys: 1,
      templates: 1,
      documents: 1,
      quotas: 1,
      billing: 1,
    });

    assert.equal(sequence.at(-1), 'cognito:AdminDeleteUserCommand');
    const delUserCmd = cognitoCalls.find((c) => c.constructor.name === 'AdminDeleteUserCommand');
    assert.equal(delUserCmd.input.Username, 'eve');
    assert.ok(apigwCalls.some((c) => c.constructor.name === 'DeleteApiKeyCommand' && c.input.apiKey === 'gw-eve-1'));
  });

  it('cancels active Paddle subscription and archives customer on user delete, and aborts on cancel failure', async () => {
    process.env.PADDLE_API_KEY = 'pdl_test_key';
    const paddleCalls = [];

    setCognitoClient({
      async send(cmd) {
        cognitoCalls.push(cmd);
        if (cmd.constructor.name === 'AdminGetUserCommand') {
          return {
            Username: 'frank',
            Enabled: true,
            UserStatus: 'CONFIRMED',
            UserAttributes: [
              { Name: 'sub', Value: 'sub-frank' },
              { Name: 'email', Value: 'frank@example.com' },
            ],
          };
        }
        return {};
      },
    });
    setDdbClient({
      async send(cmd) {
        ddbCalls.push(cmd);
        if (cmd.constructor.name === 'GetItemCommand' && cmd.input.Key?.requestId?.S === 'BILLING#sub-frank') {
          return {
            Item: {
              requestId: { S: 'BILLING#sub-frank' },
              timestamp: { N: '0' },
              subscriptionId: { S: 'sub_paddle_1' },
              paddleCustomerId: { S: 'ctm_paddle_1' },
              status: { S: 'active' },
              provider: { S: 'paddle' },
            },
          };
        }
        return {};
      },
    });

    // 1. Abort deletion if Paddle cancel fails with 500
    setPaddleRequest(async (path, opts) => {
      paddleCalls.push({ path, opts });
      const err = new Error('Paddle unavailable');
      err.status = 500;
      throw err;
    });

    const failRes = await handler(makeEvent('DELETE', '/api/v1/private-stats/users/sub-frank'));
    assert.equal(failRes.statusCode, 502);
    assert.equal(ddbCalls.some((c) => c.constructor.name === 'DeleteItemCommand'), false);
    assert.equal(cognitoCalls.some((c) => c.constructor.name === 'AdminDeleteUserCommand'), false);

    // 2. Succeeds when Paddle cancel + customer archive succeed
    paddleCalls.length = 0;
    ddbCalls = [];
    cognitoCalls = [];
    setPaddleRequest(async (path, opts) => {
      paddleCalls.push({ path, opts });
      return { data: {} };
    });

    const okRes = await handler(makeEvent('DELETE', '/api/v1/private-stats/users/sub-frank'));
    assert.equal(okRes.statusCode, 200);
    const body = JSON.parse(okRes.body);
    assert.deepEqual(body.paddle, { subscriptionCanceled: true, customerArchived: true });
    assert.equal(paddleCalls.length, 2);
    assert.equal(paddleCalls[0].path, '/subscriptions/sub_paddle_1/cancel');
    assert.equal(paddleCalls[0].opts.method, 'POST');
    assert.equal(paddleCalls[1].path, '/customers/ctm_paddle_1');
    assert.equal(paddleCalls[1].opts.method, 'PATCH');
    assert.ok(cognitoCalls.some((c) => c.constructor.name === 'AdminDeleteUserCommand'));
  });

  it('overrides user plan, sets manualOverride, updates quota, and syncs usage plans', async () => {
    setCognitoClient({
      async send() {
        return {
          Username: 'carol',
          Enabled: true,
          UserStatus: 'CONFIRMED',
          UserAttributes: [
            { Name: 'sub', Value: 'sub-carol' },
            { Name: 'email', Value: 'carol@example.com' },
          ],
        };
      },
    });
    setDdbClient({
      async send(cmd) {
        ddbCalls.push(cmd);
        if (cmd.constructor.name === 'QueryCommand') {
          return {
            Items: [{ isActive: { BOOL: true }, apiGatewayKeyId: { S: 'gw-key-1' } }],
          };
        }
        return {};
      },
    });

    const invalid = await handler(
      makeEvent('PATCH', '/api/v1/private-stats/users/sub-carol/plan', { tier: 'platinum' })
    );
    assert.equal(invalid.statusCode, 400);

    const res = await handler(
      makeEvent('PATCH', '/api/v1/private-stats/users/sub-carol/plan', {
        tier: 'pro',
        quotaLimit: 50000,
      })
    );
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.equal(body.tier, 'pro');
    assert.equal(body.manualOverride, true);
    assert.equal(body.quotaLimit, 50000);

    const billingUpdate = ddbCalls.find((c) => c.input?.Key?.requestId?.S === 'BILLING#sub-carol');
    assert.ok(billingUpdate);
    assert.equal(billingUpdate.input.ExpressionAttributeValues[':manualOverride'].BOOL, true);

    const quotaUpdate = ddbCalls.find((c) =>
      String(c.input?.Key?.requestId?.S || '').startsWith('USER_QUOTA#sub-carol#')
    );
    assert.ok(quotaUpdate);
    assert.equal(quotaUpdate.input.ExpressionAttributeValues[':limit'].N, '50000');

    const attachCmd = apigwCalls.find((c) => c.constructor.name === 'CreateUsagePlanKeyCommand');
    assert.ok(attachCmd);
    assert.equal(attachCmd.input.UsagePlanId, 'plan-pro');
    assert.equal(attachCmd.input.KeyId, 'gw-key-1');
  });

  it('revokes user API key and enforces cross-user isolation (404)', async () => {
    setCognitoClient({
      async send() {
        return {
          Username: 'dave',
          Enabled: true,
          UserStatus: 'CONFIRMED',
          UserAttributes: [
            { Name: 'sub', Value: 'sub-dave' },
            { Name: 'email', Value: 'dave@example.com' },
          ],
        };
      },
    });

    // Cross-user / missing key returns 404
    const missing = await handler(
      makeEvent('DELETE', '/api/v1/private-stats/users/sub-dave/api-keys/other-key')
    );
    assert.equal(missing.statusCode, 404);

    setDdbClient({
      async send(cmd) {
        ddbCalls.push(cmd);
        if (cmd.constructor.name === 'GetItemCommand') {
          return {
            Item: {
              PK: { S: 'USER#sub-dave' },
              SK: { S: 'APIKEY#key_dave' },
              apiGatewayKeyId: { S: 'gw-dave-1' },
            },
          };
        }
        return {};
      },
    });

    const res = await handler(
      makeEvent('DELETE', '/api/v1/private-stats/users/sub-dave/api-keys/key_dave')
    );
    assert.equal(res.statusCode, 200);
    assert.equal(JSON.parse(res.body).revoked, true);
    const updateCmd = ddbCalls.find((c) => c.constructor.name === 'UpdateItemCommand');
    assert.ok(updateCmd);
    assert.equal(updateCmd.input.ExpressionAttributeValues[':active'].BOOL, false);
    const delKeyCmd = apigwCalls.find((c) => c.constructor.name === 'DeleteApiKeyCommand');
    assert.ok(delKeyCmd);
    assert.equal(delKeyCmd.input.apiKey, 'gw-dave-1');
  });
});
