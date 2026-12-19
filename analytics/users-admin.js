'use strict';

const crypto = require('node:crypto');

let CognitoIdentityProviderClient;
let ListUsersCommand;
let AdminGetUserCommand;
let AdminEnableUserCommand;
let AdminDisableUserCommand;
let AdminDeleteUserCommand;
let AdminUserGlobalSignOutCommand;
try {
  ({
    CognitoIdentityProviderClient,
    ListUsersCommand,
    AdminGetUserCommand,
    AdminEnableUserCommand,
    AdminDisableUserCommand,
    AdminDeleteUserCommand,
    AdminUserGlobalSignOutCommand,
  } = require('@aws-sdk/client-cognito-identity-provider'));
} catch {
  CognitoIdentityProviderClient = class MockCognitoClient {
    async send() {
      return {};
    }
  };
  ListUsersCommand = class ListUsersCommand {
    constructor(input) {
      this.input = input;
    }
  };
  AdminGetUserCommand = class AdminGetUserCommand {
    constructor(input) {
      this.input = input;
    }
  };
  AdminEnableUserCommand = class AdminEnableUserCommand {
    constructor(input) {
      this.input = input;
    }
  };
  AdminDisableUserCommand = class AdminDisableUserCommand {
    constructor(input) {
      this.input = input;
    }
  };
  AdminDeleteUserCommand = class AdminDeleteUserCommand {
    constructor(input) {
      this.input = input;
    }
  };
  AdminUserGlobalSignOutCommand = class AdminUserGlobalSignOutCommand {
    constructor(input) {
      this.input = input;
    }
  };
}

let GetItemCommand;
let QueryCommand;
let UpdateItemCommand;
let DeleteItemCommand;
let ScanCommand;
try {
  ({
    GetItemCommand,
    QueryCommand,
    UpdateItemCommand,
    DeleteItemCommand,
    ScanCommand,
  } = require('@aws-sdk/client-dynamodb'));
} catch {
  GetItemCommand = class GetItemCommand {
    constructor(input) {
      this.input = input;
    }
  };
  QueryCommand = class QueryCommand {
    constructor(input) {
      this.input = input;
    }
  };
  UpdateItemCommand = class UpdateItemCommand {
    constructor(input) {
      this.input = input;
    }
  };
  DeleteItemCommand = class DeleteItemCommand {
    constructor(input) {
      this.input = input;
    }
  };
  ScanCommand = class ScanCommand {
    constructor(input) {
      this.input = input;
    }
  };
}

let DeleteUsagePlanKeyCommand;
let DeleteApiKeyCommand;
try {
  ({
    DeleteUsagePlanKeyCommand,
    DeleteApiKeyCommand,
  } = require('@aws-sdk/client-api-gateway'));
} catch {
  DeleteUsagePlanKeyCommand = class DeleteUsagePlanKeyCommand {
    constructor(input) {
      this.input = input;
    }
  };
  DeleteApiKeyCommand = class DeleteApiKeyCommand {
    constructor(input) {
      this.input = input;
    }
  };
}

const { verifyPrivateStatsAuth } = require('./private-stats');
const {
  TABLE_NAME,
  PLAN_QUOTAS,
  getDdbClient,
  getApigwClient,
  getBilling,
  getQuotaRecord,
  syncUserUsagePlans,
  monthlyQuotaForBilling,
  planNameForTier,
  stringValue,
  dateKey,
  paddleRequest,
  getPaddleApiKey,
} = require('./billing-common');

const VALID_TIERS = new Set(['free', 'starter', 'pro', 'enterprise']);

let defaultCognitoClient = null;
let customCognitoClient = null;
let customPaddleRequest = null;

function setCognitoClient(client) {
  customCognitoClient = client;
}

function setPaddleRequest(fn) {
  customPaddleRequest = fn;
}

function runPaddleRequest(path, options) {
  return (customPaddleRequest || paddleRequest)(path, options);
}

function getCognitoClient() {
  if (customCognitoClient) return customCognitoClient;
  if (!defaultCognitoClient) {
    defaultCognitoClient = new CognitoIdentityProviderClient({});
  }
  return defaultCognitoClient;
}

function usersAdminResponse(statusCode, payload) {
  return {
    statusCode,
    body: payload == null ? '' : JSON.stringify(payload),
    headers: {
      'Access-Control-Allow-Origin': 'https://renderpdf.vberkoz.com',
      'Access-Control-Allow-Headers': 'Content-Type,Authorization',
      'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store, max-age=0',
    },
  };
}

function getMonthStart(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

function parseJsonBody(event) {
  let body;
  try {
    body = JSON.parse(event?.body || '');
  } catch {
    return null;
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return null;
  }
  return body;
}

function attrMap(attrs) {
  const out = {};
  if (!Array.isArray(attrs)) return out;
  for (const attr of attrs) {
    if (attr && attr.Name) out[attr.Name] = attr.Value;
  }
  return out;
}

function normalizeCognitoUser(raw) {
  if (!raw) return null;
  const attrs = attrMap(raw.Attributes || raw.UserAttributes);
  const username = String(raw.Username || '');
  const sub = String(attrs.sub || username);
  return {
    sub,
    username,
    email: String(attrs.email || ''),
    emailVerified: attrs.email_verified === 'true' || attrs.email_verified === true,
    enabled: raw.Enabled !== false,
    status: String(raw.UserStatus || ''),
    createdAt: raw.UserCreateDate ? new Date(raw.UserCreateDate).toISOString() : '',
    updatedAt: raw.UserLastModifiedDate ? new Date(raw.UserLastModifiedDate).toISOString() : '',
  };
}

function escapeCognitoFilterValue(value) {
  return String(value || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

async function resolveCognitoUser(userId) {
  const userPoolId = process.env.USER_POOL_ID || '';
  if (!userPoolId) {
    const err = new Error('USER_POOL_ID is not configured');
    err.statusCode = 503;
    throw err;
  }
  const id = String(userId || '').trim();
  if (!id) return null;

  const cognito = getCognitoClient();
  try {
    const res = await cognito.send(
      new AdminGetUserCommand({
        UserPoolId: userPoolId,
        Username: id,
      })
    );
    if (res && (res.Username || res.UserAttributes)) {
      return normalizeCognitoUser(res);
    }
  } catch (err) {
    if (err?.name !== 'UserNotFoundException') {
      throw err;
    }
  }

  const listRes = await cognito.send(
    new ListUsersCommand({
      UserPoolId: userPoolId,
      Filter: `sub = "${escapeCognitoFilterValue(id)}"`,
      Limit: 1,
    })
  );
  const match = Array.isArray(listRes?.Users) ? listRes.Users[0] : null;
  return normalizeCognitoUser(match);
}

async function listAdminUsers(event) {
  if (event?.httpMethod === 'OPTIONS') return usersAdminResponse(204);
  const auth = verifyPrivateStatsAuth(event);
  if (!auth.ok) return auth.response;

  const userPoolId = process.env.USER_POOL_ID || '';
  if (!userPoolId) {
    return usersAdminResponse(503, { error: 'USER_POOL_ID is not configured' });
  }

  const qs = event?.queryStringParameters || {};
  const q = String(qs.q || '').trim();
  const cursor = String(qs.cursor || '').trim();
  const rawLimit = Number.parseInt(qs.limit, 10);
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 60) : 25;

  const input = {
    UserPoolId: userPoolId,
    Limit: limit,
  };
  if (cursor) input.PaginationToken = cursor;

  let inMemoryFilter = '';
  if (q) {
    const isUuidLike = /^[0-9a-f]{8}-[0-9a-f-]{4,}$/i.test(q);
    if (isUuidLike) {
      input.Filter = `sub = "${escapeCognitoFilterValue(q)}"`;
    } else if (!cursor && !/\s/.test(q)) {
      input.Filter = `email ^= "${escapeCognitoFilterValue(q)}"`;
    } else {
      inMemoryFilter = q.toLowerCase();
    }
  }

  let res;
  try {
    res = await getCognitoClient().send(new ListUsersCommand(input));
  } catch (err) {
    console.error('Could not list Cognito users:', err);
    return usersAdminResponse(500, { error: 'Could not list users' });
  }

  let normalized = (Array.isArray(res?.Users) ? res.Users : [])
    .map(normalizeCognitoUser)
    .filter(Boolean);

  if (inMemoryFilter) {
    normalized = normalized.filter((u) =>
      `${u.email} ${u.sub} ${u.username}`.toLowerCase().includes(inMemoryFilter)
    );
  }

  const monthStart = getMonthStart();
  const enriched = await Promise.all(
    normalized.map(async (u) => {
      const [billing, quota] = await Promise.all([
        getBilling(u.sub).catch(() => null),
        getQuotaRecord(u.sub, monthStart).catch(() => ({ used: 0, limit: 0 })),
      ]);
      const tier = billing?.tier || 'free';
      const plan = billing?.plan || planNameForTier(tier);
      const quotaLimit = quota.limit || monthlyQuotaForBilling(billing);
      return {
        sub: u.sub,
        username: u.username,
        email: u.email,
        emailVerified: u.emailVerified,
        enabled: u.enabled,
        status: u.status,
        createdAt: u.createdAt,
        tier,
        plan,
        billingStatus: billing?.status || 'free',
        manualOverride: Boolean(billing?.manualOverride),
        quotaUsed: quota.used || 0,
        quotaLimit,
      };
    })
  );

  return usersAdminResponse(200, {
    users: enriched,
    nextCursor: res?.PaginationToken || null,
  });
}

async function queryAll(ddb, params) {
  const items = [];
  let ExclusiveStartKey;
  do {
    const res = await ddb.send(new QueryCommand({ ...params, ExclusiveStartKey }));
    if (Array.isArray(res?.Items)) items.push(...res.Items);
    ExclusiveStartKey = res?.LastEvaluatedKey;
  } while (ExclusiveStartKey && Object.keys(ExclusiveStartKey).length > 0);
  return items;
}

async function scanAll(ddb, params) {
  const items = [];
  let ExclusiveStartKey;
  do {
    const res = await ddb.send(new ScanCommand({ ...params, ExclusiveStartKey }));
    if (Array.isArray(res?.Items)) items.push(...res.Items);
    ExclusiveStartKey = res?.LastEvaluatedKey;
  } while (ExclusiveStartKey && Object.keys(ExclusiveStartKey).length > 0);
  return items;
}

async function listUserApiKeys(sub) {
  const apiKeysTable = process.env.API_KEYS_TABLE || '';
  if (!apiKeysTable || !sub) return [];
  const items = await queryAll(getDdbClient(), {
    TableName: apiKeysTable,
    KeyConditionExpression: 'PK = :pk AND begins_with(SK, :sk)',
    ExpressionAttributeValues: {
      ':pk': { S: `USER#${sub}` },
      ':sk': { S: 'APIKEY#' },
    },
  });
  return items.map((item) => {
    const sk = stringValue(item, 'SK');
    const keyId = stringValue(item, 'keyId') || (sk.startsWith('APIKEY#') ? sk.slice(7) : sk);
    return {
      keyId,
      name: stringValue(item, 'name') || 'Unnamed key',
      isActive: item?.isActive?.BOOL !== undefined ? Boolean(item.isActive.BOOL) : true,
      suspendedByBlock: Boolean(item?.suspendedByBlock?.BOOL),
      createdAt: stringValue(item, 'createdAt'),
      lastUsedAt: stringValue(item, 'lastUsedAt'),
    };
  });
}

async function getAdminUserDetail(event, userId) {
  if (event?.httpMethod === 'OPTIONS') return usersAdminResponse(204);
  const auth = verifyPrivateStatsAuth(event);
  if (!auth.ok) return auth.response;

  let user;
  try {
    user = await resolveCognitoUser(userId);
  } catch (err) {
    if (err.statusCode === 503) {
      return usersAdminResponse(503, { error: err.message });
    }
    console.error('Could not resolve user:', err);
    return usersAdminResponse(500, { error: 'Could not load user' });
  }
  if (!user) {
    return usersAdminResponse(404, { error: 'User not found' });
  }

  const monthStart = getMonthStart();
  const period = dateKey(monthStart).slice(0, 7);

  try {
    const [billing, quota, apiKeys] = await Promise.all([
      getBilling(user.sub),
      getQuotaRecord(user.sub, monthStart),
      listUserApiKeys(user.sub),
    ]);
    const effectiveLimit = quota.limit || monthlyQuotaForBilling(billing);
    return usersAdminResponse(200, {
      user,
      billing: billing || {
        tier: 'free',
        plan: planNameForTier('free'),
        status: 'free',
        provider: '',
        manualOverride: false,
      },
      quota: {
        used: quota.used || 0,
        limit: effectiveLimit,
        period,
      },
      apiKeys,
    });
  } catch (err) {
    console.error('Could not load user detail:', err);
    return usersAdminResponse(500, { error: 'Could not load user details' });
  }
}

async function updateAdminUserStatus(event, userId) {
  if (event?.httpMethod === 'OPTIONS') return usersAdminResponse(204);
  const auth = verifyPrivateStatsAuth(event);
  if (!auth.ok) return auth.response;

  const body = parseJsonBody(event);
  if (!body || typeof body.enabled !== 'boolean') {
    return usersAdminResponse(400, { error: 'Body must include boolean "enabled"' });
  }

  let user;
  try {
    user = await resolveCognitoUser(userId);
  } catch (err) {
    if (err.statusCode === 503) return usersAdminResponse(503, { error: err.message });
    console.error('Could not resolve user:', err);
    return usersAdminResponse(500, { error: 'Could not update user status' });
  }
  if (!user) {
    return usersAdminResponse(404, { error: 'User not found' });
  }

  const userPoolId = process.env.USER_POOL_ID || '';
  const cognito = getCognitoClient();
  const ddb = getDdbClient();
  const apiKeysTable = process.env.API_KEYS_TABLE || '';
  const Command = body.enabled ? AdminEnableUserCommand : AdminDisableUserCommand;

  try {
    await cognito.send(
      new Command({
        UserPoolId: userPoolId,
        Username: user.username,
      })
    );

    if (!body.enabled) {
      try {
        await cognito.send(
          new AdminUserGlobalSignOutCommand({
            UserPoolId: userPoolId,
            Username: user.username,
          })
        );
      } catch (signOutErr) {
        console.warn(`Global sign-out failed for ${user.username}:`, signOutErr);
      }
    }

    if (apiKeysTable) {
      const keys = await queryAll(ddb, {
        TableName: apiKeysTable,
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :sk)',
        ExpressionAttributeValues: {
          ':pk': { S: `USER#${user.sub}` },
          ':sk': { S: 'APIKEY#' },
        },
      });
      for (const item of keys) {
        if (!item?.PK || !item?.SK) continue;
        if (!body.enabled && item.isActive?.BOOL === true) {
          await ddb.send(
            new UpdateItemCommand({
              TableName: apiKeysTable,
              Key: { PK: item.PK, SK: item.SK },
              UpdateExpression: 'SET isActive = :false, suspendedByBlock = :true',
              ExpressionAttributeValues: {
                ':false': { BOOL: false },
                ':true': { BOOL: true },
              },
            })
          );
        } else if (body.enabled && item.suspendedByBlock?.BOOL === true && !item.revokedAt?.S) {
          await ddb.send(
            new UpdateItemCommand({
              TableName: apiKeysTable,
              Key: { PK: item.PK, SK: item.SK },
              UpdateExpression: 'SET isActive = :true REMOVE suspendedByBlock',
              ExpressionAttributeValues: {
                ':true': { BOOL: true },
              },
            })
          );
        }
      }
    }

    return usersAdminResponse(200, {
      sub: user.sub,
      username: user.username,
      enabled: body.enabled,
      blocked: !body.enabled,
    });
  } catch (err) {
    console.error('Could not update Cognito user status:', err);
    return usersAdminResponse(500, { error: 'Could not update user status' });
  }
}

async function updateAdminUserPlan(event, userId) {
  if (event?.httpMethod === 'OPTIONS') return usersAdminResponse(204);
  const auth = verifyPrivateStatsAuth(event);
  if (!auth.ok) return auth.response;

  const body = parseJsonBody(event);
  const tier = String(body?.tier || '').toLowerCase().trim();
  if (!VALID_TIERS.has(tier)) {
    return usersAdminResponse(400, {
      error: 'Invalid tier. Allowed: free, starter, pro, enterprise',
    });
  }

  let customQuota = null;
  if (body.quotaLimit !== undefined && body.quotaLimit !== null && body.quotaLimit !== '') {
    const parsed = Number(body.quotaLimit);
    if (!Number.isSafeInteger(parsed) || parsed <= 0) {
      return usersAdminResponse(400, { error: 'quotaLimit must be a positive integer' });
    }
    customQuota = parsed;
  }

  let user;
  try {
    user = await resolveCognitoUser(userId);
  } catch (err) {
    if (err.statusCode === 503) return usersAdminResponse(503, { error: err.message });
    console.error('Could not resolve user:', err);
    return usersAdminResponse(500, { error: 'Could not update user plan' });
  }
  if (!user) {
    return usersAdminResponse(404, { error: 'User not found' });
  }

  const tableName = process.env.TABLE_NAME || TABLE_NAME;
  const planName = planNameForTier(tier);
  const effectiveLimit = customQuota || PLAN_QUOTAS[tier] || 25;
  const nowIso = new Date().toISOString();
  const period = dateKey(getMonthStart()).slice(0, 7);
  const ddb = getDdbClient();

  try {
    const exprNames = { '#tier': 'tier', '#plan': 'plan', '#status': 'status' };
    const exprValues = {
      ':tier': { S: tier },
      ':plan': { S: planName },
      ':status': { S: 'active' },
      ':provider': { S: 'manual' },
      ':manualOverride': { BOOL: true },
      ':updatedAt': { S: nowIso },
    };
    let updateExpr =
      'SET #tier = :tier, #plan = :plan, #status = :status, provider = :provider, manualOverride = :manualOverride, updatedAt = :updatedAt';
    if (user.email) {
      exprValues[':email'] = { S: user.email };
      updateExpr += ', customerEmail = :email';
    }

    await ddb.send(
      new UpdateItemCommand({
        TableName: tableName,
        Key: { requestId: { S: `BILLING#${user.sub}` }, timestamp: { N: '0' } },
        UpdateExpression: updateExpr,
        ExpressionAttributeNames: exprNames,
        ExpressionAttributeValues: exprValues,
      })
    );

    await ddb.send(
      new UpdateItemCommand({
        TableName: tableName,
        Key: { requestId: { S: `USER_QUOTA#${user.sub}#${period}` }, timestamp: { N: '0' } },
        UpdateExpression: 'SET #limit = :limit, updatedAt = :updatedAt',
        ExpressionAttributeNames: { '#limit': 'limit' },
        ExpressionAttributeValues: {
          ':limit': { N: String(effectiveLimit) },
          ':updatedAt': { S: nowIso },
        },
      })
    );

    await syncUserUsagePlans(user.sub, tier);

    return usersAdminResponse(200, {
      sub: user.sub,
      tier,
      plan: planName,
      status: 'active',
      provider: 'manual',
      manualOverride: true,
      quotaLimit: effectiveLimit,
    });
  } catch (err) {
    console.error('Could not update user plan:', err);
    return usersAdminResponse(500, { error: 'Could not update user plan' });
  }
}

async function revokeAdminUserApiKey(event, userId, keyId) {
  if (event?.httpMethod === 'OPTIONS') return usersAdminResponse(204);
  const auth = verifyPrivateStatsAuth(event);
  if (!auth.ok) return auth.response;

  const apiKeysTable = process.env.API_KEYS_TABLE || '';
  if (!apiKeysTable) {
    return usersAdminResponse(503, { error: 'API_KEYS_TABLE is not configured' });
  }

  let user;
  try {
    user = await resolveCognitoUser(userId);
  } catch (err) {
    if (err.statusCode === 503) return usersAdminResponse(503, { error: err.message });
    console.error('Could not resolve user:', err);
    return usersAdminResponse(500, { error: 'Could not revoke API key' });
  }
  if (!user) {
    return usersAdminResponse(404, { error: 'User not found' });
  }

  const normalizedKeyId = String(keyId || '').trim();
  if (!normalizedKeyId) {
    return usersAdminResponse(400, { error: 'Missing keyId' });
  }

  const ddb = getDdbClient();
  const keyPk = { PK: { S: `USER#${user.sub}` }, SK: { S: `APIKEY#${normalizedKeyId}` } };

  try {
    const existing = await ddb.send(
      new GetItemCommand({
        TableName: apiKeysTable,
        Key: keyPk,
        ConsistentRead: true,
      })
    );
    if (!existing?.Item) {
      return usersAdminResponse(404, { error: 'API key not found' });
    }

    const nowIso = new Date().toISOString();
    await ddb.send(
      new UpdateItemCommand({
        TableName: apiKeysTable,
        Key: keyPk,
        UpdateExpression: 'SET isActive = :active, revokedAt = :revokedAt',
        ExpressionAttributeValues: {
          ':active': { BOOL: false },
          ':revokedAt': { S: nowIso },
        },
      })
    );

    const apigwKeyId = stringValue(existing.Item, 'apiGatewayKeyId');
    if (apigwKeyId) {
      const apigw = getApigwClient();
      const planIds = [
        process.env.FREE_USAGE_PLAN_ID,
        process.env.STARTER_USAGE_PLAN_ID,
        process.env.PRO_USAGE_PLAN_ID,
      ].filter(Boolean);
      for (const planId of planIds) {
        try {
          await apigw.send(
            new DeleteUsagePlanKeyCommand({ UsagePlanId: planId, KeyId: apigwKeyId })
          );
        } catch {
          // ignore if not attached
        }
      }
      try {
        await apigw.send(new DeleteApiKeyCommand({ apiKey: apigwKeyId }));
      } catch (err) {
        if (err?.name !== 'NotFoundException') {
          console.warn(`Could not delete API Gateway key ${apigwKeyId}:`, err);
        }
      }
    }

    return usersAdminResponse(200, {
      sub: user.sub,
      keyId: normalizedKeyId,
      revoked: true,
    });
  } catch (err) {
    console.error('Could not revoke API key:', err);
    return usersAdminResponse(500, { error: 'Could not revoke API key' });
  }
}

async function deleteApigwKeyBestEffort(apigw, apigwKeyId) {
  if (!apigwKeyId) return;
  const planIds = [
    process.env.FREE_USAGE_PLAN_ID,
    process.env.STARTER_USAGE_PLAN_ID,
    process.env.PRO_USAGE_PLAN_ID,
  ].filter(Boolean);
  for (const planId of planIds) {
    try {
      await apigw.send(new DeleteUsagePlanKeyCommand({ UsagePlanId: planId, KeyId: apigwKeyId }));
    } catch {
      // ignore if not attached
    }
  }
  try {
    await apigw.send(new DeleteApiKeyCommand({ apiKey: apigwKeyId }));
  } catch (err) {
    if (err?.name !== 'NotFoundException') {
      console.warn(`Could not delete API Gateway key ${apigwKeyId}:`, err);
    }
  }
}

async function deleteAdminUser(event, userId) {
  if (event?.httpMethod === 'OPTIONS') return usersAdminResponse(204);
  const auth = verifyPrivateStatsAuth(event);
  if (!auth.ok) return auth.response;

  let user;
  try {
    user = await resolveCognitoUser(userId);
  } catch (err) {
    if (err.statusCode === 503) return usersAdminResponse(503, { error: err.message });
    console.error('Could not resolve user:', err);
    return usersAdminResponse(500, { error: 'Could not delete user' });
  }
  if (!user) {
    return usersAdminResponse(404, { error: 'User not found' });
  }

  const ddb = getDdbClient();
  const apigw = getApigwClient();
  const cognito = getCognitoClient();
  const apiKeysTable = process.env.API_KEYS_TABLE || '';
  const templatesTable = process.env.TEMPLATE_TABLE_NAME || '';
  const documentStoreTable = process.env.DOCUMENT_STORE_TABLE || '';
  const usageTable = process.env.TABLE_NAME || TABLE_NAME;
  const userPoolId = process.env.USER_POOL_ID || '';
  const deletedCounts = { apiKeys: 0, templates: 0, documents: 0, quotas: 0, billing: 0 };
  const paddle = { subscriptionCanceled: false, customerArchived: false };

  try {
    // 0. Cancel active Paddle subscription & archive customer before deleting local/Cognito records
    const billing = await getBilling(user.sub);
    const paddleApiKey = await getPaddleApiKey();
    if (paddleApiKey && billing) {
      const activeStatuses = new Set(['active', 'trialing', 'past_due', 'paused']);
      if (
        billing.subscriptionId &&
        billing.provider !== 'manual' &&
        activeStatuses.has(billing.status)
      ) {
        try {
          await runPaddleRequest(
            `/subscriptions/${encodeURIComponent(billing.subscriptionId)}/cancel`,
            {
              method: 'POST',
              body: JSON.stringify({ effective_from: 'immediately' }),
            }
          );
          paddle.subscriptionCanceled = true;
        } catch (paddleErr) {
          if (paddleErr?.status !== 404 && paddleErr?.code !== 'subscription_not_found') {
            console.error('Could not cancel Paddle subscription during user deletion:', paddleErr);
            return usersAdminResponse(502, {
              error: 'Could not cancel active Paddle subscription; user was not deleted',
            });
          }
        }
      }

      if (billing.paddleCustomerId) {
        try {
          await runPaddleRequest(
            `/customers/${encodeURIComponent(billing.paddleCustomerId)}`,
            {
              method: 'PATCH',
              body: JSON.stringify({ status: 'archived' }),
            }
          );
          paddle.customerArchived = true;
        } catch (archiveErr) {
          console.warn(
            `Could not archive Paddle customer ${billing.paddleCustomerId}:`,
            archiveErr
          );
        }
      }
    }

    // 1. Delete API keys from API Gateway and ApiKeysTable
    if (apiKeysTable) {
      const keys = await queryAll(ddb, {
        TableName: apiKeysTable,
        KeyConditionExpression: 'PK = :pk',
        ExpressionAttributeValues: { ':pk': { S: `USER#${user.sub}` } },
      });
      for (const item of keys) {
        const apigwKeyId = stringValue(item, 'apiGatewayKeyId');
        await deleteApigwKeyBestEffort(apigw, apigwKeyId);
        if (item.PK && item.SK) {
          await ddb.send(new DeleteItemCommand({ TableName: apiKeysTable, Key: { PK: item.PK, SK: item.SK } }));
          deletedCounts.apiKeys++;
        }
      }
    }

    // 2. Delete Templates
    if (templatesTable) {
      const ownerPk =
        'OWNER#' + crypto.createHash('sha256').update('renderpdf-template-owner:' + user.sub).digest('hex');
      const templates = await queryAll(ddb, {
        TableName: templatesTable,
        KeyConditionExpression: 'PK = :pk',
        ExpressionAttributeValues: { ':pk': { S: ownerPk } },
      });
      for (const item of templates) {
        if (item.PK && item.SK) {
          await ddb.send(new DeleteItemCommand({ TableName: templatesTable, Key: { PK: item.PK, SK: item.SK } }));
          deletedCounts.templates++;
        }
      }
    }

    // 3. Delete DocumentStore items
    if (documentStoreTable) {
      const docs = await queryAll(ddb, {
        TableName: documentStoreTable,
        KeyConditionExpression: 'PK = :pk',
        ExpressionAttributeValues: { ':pk': { S: `USER#${user.sub}` } },
      });
      for (const item of docs) {
        if (item.PK && item.SK) {
          await ddb.send(new DeleteItemCommand({ TableName: documentStoreTable, Key: { PK: item.PK, SK: item.SK } }));
          deletedCounts.documents++;
        }
      }
    }

    // 4. Delete Billing & USER_QUOTA records from UsageTable
    if (usageTable) {
      const billingKey = { requestId: { S: `BILLING#${user.sub}` }, timestamp: { N: '0' } };
      const billingRes = await ddb.send(new GetItemCommand({ TableName: usageTable, Key: billingKey }));
      if (billingRes?.Item) {
        await ddb.send(new DeleteItemCommand({ TableName: usageTable, Key: billingKey }));
        deletedCounts.billing = 1;
      }

      const quotaPrefix = `USER_QUOTA#${user.sub}#`;
      const quotaItems = await scanAll(ddb, {
        TableName: usageTable,
        FilterExpression: 'begins_with(requestId, :prefix)',
        ExpressionAttributeValues: { ':prefix': { S: quotaPrefix } },
      });
      for (const item of quotaItems) {
        if (item.requestId) {
          await ddb.send(
            new DeleteItemCommand({
              TableName: usageTable,
              Key: { requestId: item.requestId, timestamp: item.timestamp || { N: '0' } },
            })
          );
          deletedCounts.quotas++;
        }
      }
    }

    // 5. Delete Cognito user record last
    await cognito.send(
      new AdminDeleteUserCommand({
        UserPoolId: userPoolId,
        Username: user.username,
      })
    );

    return usersAdminResponse(200, {
      sub: user.sub,
      username: user.username,
      deleted: true,
      deletedCounts,
      paddle,
    });
  } catch (err) {
    console.error('Could not delete user:', err);
    return usersAdminResponse(500, { error: 'Could not delete user' });
  }
}

module.exports = {
  setCognitoClient,
  setPaddleRequest,
  usersAdminResponse,
  listAdminUsers,
  getAdminUserDetail,
  updateAdminUserStatus,
  updateAdminUserPlan,
  revokeAdminUserApiKey,
  deleteAdminUser,
};
