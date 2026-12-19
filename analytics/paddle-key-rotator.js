'use strict';

const {
  extractPaddleApiKeyId,
  parsePaddleSecretString,
} = require('./billing-common');

let SecretsManagerClient;
let DescribeSecretCommand;
let GetSecretValueCommand;
let PutSecretValueCommand;
let UpdateSecretVersionStageCommand;

try {
  ({
    SecretsManagerClient,
    DescribeSecretCommand,
    GetSecretValueCommand,
    PutSecretValueCommand,
    UpdateSecretVersionStageCommand,
  } = require('@aws-sdk/client-secrets-manager'));
} catch {
  SecretsManagerClient = class MockSecretsManagerClient {
    async send() {
      return {};
    }
  };
  DescribeSecretCommand = class DescribeSecretCommand {
    constructor(input) {
      this.input = input;
    }
  };
  GetSecretValueCommand = class GetSecretValueCommand {
    constructor(input) {
      this.input = input;
    }
  };
  PutSecretValueCommand = class PutSecretValueCommand {
    constructor(input) {
      this.input = input;
    }
  };
  UpdateSecretVersionStageCommand = class UpdateSecretVersionStageCommand {
    constructor(input) {
      this.input = input;
    }
  };
}

const defaultSecretsManager = new SecretsManagerClient({});
let customSecretsManager = null;

function setSecretsManagerClient(client) {
  customSecretsManager = client;
}

function getSecretsManagerClient() {
  return customSecretsManager || defaultSecretsManager;
}

function getPaddleConfig() {
  const apiBase = String(process.env.PADDLE_API_BASE || 'https://api.paddle.com').replace(
    /\/+$/,
    ''
  );
  const rawGrace = Number.parseInt(
    process.env.PADDLE_ROTATION_GRACE_PERIOD_SECONDS ?? '3600',
    10
  );
  const gracePeriodSeconds = Number.isFinite(rawGrace)
    ? Math.max(0, Math.min(86400, rawGrace))
    : 3600;
  const rawExpiryDays = Number.parseInt(process.env.PADDLE_KEY_EXPIRY_DAYS ?? '90', 10);
  const expiryDays = Number.isFinite(rawExpiryDays) && rawExpiryDays >= 1 ? rawExpiryDays : 90;
  return { apiBase, gracePeriodSeconds, expiryDays };
}

async function createSecret(secretId, token) {
  const sm = getSecretsManagerClient();
  try {
    await sm.send(
      new GetSecretValueCommand({
        SecretId: secretId,
        VersionId: token,
        VersionStage: 'AWSPENDING',
      })
    );
    return;
  } catch (err) {
    if (err?.name && err.name !== 'ResourceNotFoundException') {
      throw err;
    }
  }

  const current = await sm.send(
    new GetSecretValueCommand({
      SecretId: secretId,
      VersionStage: 'AWSCURRENT',
    })
  );
  const { apiKey, apiKeyId } = parsePaddleSecretString(current?.SecretString);
  const resolvedKeyId = apiKeyId || extractPaddleApiKeyId(apiKey);
  if (!apiKey || !resolvedKeyId) {
    throw new Error('AWSCURRENT secret must contain a valid Paddle API key and key ID');
  }

  const { apiBase, gracePeriodSeconds, expiryDays } = getPaddleConfig();
  const newKeyExpiresAt = new Date(Date.now() + expiryDays * 86400 * 1000).toISOString();

  const res = await fetch(
    `${apiBase}/api-keys/${encodeURIComponent(resolvedKeyId)}/rotations`,
    {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'Paddle-Version': '1',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        grace_period_seconds: gracePeriodSeconds,
        new_key_expires_at: newKeyExpiresAt,
      }),
    }
  );
  let payload = null;
  try {
    payload = await res.json();
  } catch {}
  if (!res.ok) {
    throw new Error(
      `Paddle key rotation failed (${res.status}): ${payload?.error?.detail || res.statusText || 'unknown error'}`
    );
  }

  const data = payload?.data;
  if (!data?.new_key) {
    throw new Error('Paddle rotation response did not include data.new_key');
  }

  await sm.send(
    new PutSecretValueCommand({
      SecretId: secretId,
      ClientRequestToken: token,
      VersionStages: ['AWSPENDING'],
      SecretString: JSON.stringify({
        apiKey: data.new_key,
        apiKeyId: data.api_key_id || resolvedKeyId,
        expiresAt: data.new_key_expires_at || newKeyExpiresAt,
        rotatedAt: new Date().toISOString(),
        rotationId: data.id || '',
      }),
    })
  );
}

async function setSecret() {
  // Paddle creates the pending secret in createSecret and activates it on first use.
}

async function testSecret(secretId, token) {
  const sm = getSecretsManagerClient();
  const pending = await sm.send(
    new GetSecretValueCommand({
      SecretId: secretId,
      VersionId: token,
      VersionStage: 'AWSPENDING',
    })
  );
  const { apiKey } = parsePaddleSecretString(pending?.SecretString);
  if (!apiKey) {
    throw new Error('AWSPENDING secret is empty');
  }

  const { apiBase } = getPaddleConfig();
  const res = await fetch(`${apiBase}/transactions?per_page=1`, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      'Paddle-Version': '1',
      Authorization: `Bearer ${apiKey}`,
    },
  });
  if (!res.ok) {
    let payload = null;
    try {
      payload = await res.json();
    } catch {}
    throw new Error(
      `Paddle pending key test failed (${res.status}): ${payload?.error?.detail || res.statusText || 'unknown error'}`
    );
  }
}

async function finishSecret(secretId, token) {
  const sm = getSecretsManagerClient();
  const metadata = await sm.send(new DescribeSecretCommand({ SecretId: secretId }));
  const versionIds = metadata?.VersionIdsToStages || {};
  let currentVersionId = null;
  for (const [versionId, stages] of Object.entries(versionIds)) {
    if (Array.isArray(stages) && stages.includes('AWSCURRENT')) {
      currentVersionId = versionId;
      break;
    }
  }
  if (currentVersionId === token) {
    return;
  }
  await sm.send(
    new UpdateSecretVersionStageCommand({
      SecretId: secretId,
      VersionStage: 'AWSCURRENT',
      MoveToVersionId: token,
      ...(currentVersionId ? { RemoveFromVersionId: currentVersionId } : {}),
    })
  );
}

async function handler(event) {
  const secretId = event?.SecretId;
  const token = event?.ClientRequestToken;
  const step = event?.Step;

  if (!secretId || !token || !step) {
    throw new Error('Missing required Secrets Manager rotation event fields');
  }

  if (step === 'createSecret') return createSecret(secretId, token);
  if (step === 'setSecret') return setSecret(secretId, token);
  if (step === 'testSecret') return testSecret(secretId, token);
  if (step === 'finishSecret') return finishSecret(secretId, token);
  throw new Error(`Unsupported rotation step: ${step}`);
}

module.exports = {
  handler,
  setSecretsManagerClient,
  createSecret,
  setSecret,
  testSecret,
  finishSecret,
};
