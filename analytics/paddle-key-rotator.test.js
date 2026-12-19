'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const billingCommon = require('./billing-common');
const rotator = require('./paddle-key-rotator');

test('extractPaddleApiKeyId extracts apikey_<id> from live and sandbox keys', () => {
  assert.equal(
    billingCommon.extractPaddleApiKeyId('pdl_live_apikey_01gm106t81w94gyjgsaqypkjkl_secret'),
    'apikey_01gm106t81w94gyjgsaqypkjkl'
  );
  assert.equal(
    billingCommon.extractPaddleApiKeyId('pdl_sdbx_apikey_01abc123_secret'),
    'apikey_01abc123'
  );
  assert.equal(billingCommon.extractPaddleApiKeyId('not_a_paddle_key'), '');
});

test('parsePaddleSecretString parses JSON and plain string secrets', () => {
  assert.deepEqual(
    billingCommon.parsePaddleSecretString('{"apiKey":"k1","apiKeyId":"apikey_1"}'),
    { apiKey: 'k1', apiKeyId: 'apikey_1' }
  );
  assert.deepEqual(billingCommon.parsePaddleSecretString('  raw_key  '), {
    apiKey: 'raw_key',
    apiKeyId: '',
  });
});

test('getPaddleApiKey caches secret and paddleRequest retries once on 401/403', async () => {
  const prevArn = process.env.PADDLE_API_KEY_SECRET_ARN;
  const prevFetch = global.fetch;
  billingCommon.clearPaddleApiKeyCache();

  let secretVersion = 1;
  let smCalls = 0;
  billingCommon.setSecretsManagerClient({
    async send() {
      smCalls += 1;
      return {
        SecretString: JSON.stringify({
          apiKey: secretVersion === 1 ? 'pdl_live_apikey_old_111' : 'pdl_live_apikey_new_222',
        }),
      };
    },
  });

  const authHeadersSeen = [];
  global.fetch = async (_url, opts) => {
    authHeadersSeen.push(opts.headers.Authorization);
    if (opts.headers.Authorization === 'Bearer pdl_live_apikey_old_111') {
      secretVersion = 2;
      return {
        ok: false,
        status: 403,
        async json() {
          return { error: { code: 'forbidden', detail: 'Expired key' } };
        },
      };
    }
    return {
      ok: true,
      status: 200,
      async json() {
        return { data: { id: 'txn_123' } };
      },
    };
  };

  try {
    process.env.PADDLE_API_KEY_SECRET_ARN = 'arn:aws:secretsmanager:us-east-1:123:secret:paddle';
    const key1 = await billingCommon.getPaddleApiKey();
    const key2 = await billingCommon.getPaddleApiKey();
    assert.equal(key1, 'pdl_live_apikey_old_111');
    assert.equal(key2, 'pdl_live_apikey_old_111');
    assert.equal(smCalls, 1);

    const res = await billingCommon.paddleRequest('/transactions', { method: 'POST', body: '{}' });
    assert.deepEqual(res, { data: { id: 'txn_123' } });
    assert.deepEqual(authHeadersSeen, [
      'Bearer pdl_live_apikey_old_111',
      'Bearer pdl_live_apikey_new_222',
    ]);
    assert.equal(smCalls, 2);
  } finally {
    billingCommon.setSecretsManagerClient(null);
    billingCommon.clearPaddleApiKeyCache();
    global.fetch = prevFetch;
    if (prevArn === undefined) delete process.env.PADDLE_API_KEY_SECRET_ARN;
    else process.env.PADDLE_API_KEY_SECRET_ARN = prevArn;
  }
});

test('paddle-key-rotator runs createSecret, setSecret, testSecret, and finishSecret', async () => {
  const prevFetch = global.fetch;
  const smCalls = [];
  let pendingExists = false;

  rotator.setSecretsManagerClient({
    async send(cmd) {
      const name = cmd.constructor.name;
      smCalls.push({ name, input: cmd.input });
      if (name === 'GetSecretValueCommand') {
        if (cmd.input.VersionStage === 'AWSPENDING') {
          if (!pendingExists) {
            const err = new Error('Not found');
            err.name = 'ResourceNotFoundException';
            throw err;
          }
          return {
            SecretString: JSON.stringify({
              apiKey: 'pdl_live_apikey_01abc_new',
              apiKeyId: 'apikey_01abc',
            }),
          };
        }
        return {
          SecretString: JSON.stringify({
            apiKey: 'pdl_live_apikey_01abc_old',
          }),
        };
      }
      if (name === 'PutSecretValueCommand') {
        pendingExists = true;
        return {};
      }
      if (name === 'DescribeSecretCommand') {
        return {
          VersionIdsToStages: {
            v_old: ['AWSCURRENT'],
            tok_1: ['AWSPENDING'],
          },
        };
      }
      return {};
    },
  });

  const fetchCalls = [];
  global.fetch = async (url, opts) => {
    fetchCalls.push({ url, method: opts.method, auth: opts.headers.Authorization, body: opts.body });
    if (url.endsWith('/rotations')) {
      return {
        ok: true,
        status: 201,
        async json() {
          return {
            data: {
              id: 'apkrot_1',
              api_key_id: 'apikey_01abc',
              new_key: 'pdl_live_apikey_01abc_new',
              grace_period_seconds: 3600,
              new_key_expires_at: '2027-03-17T00:00:00.000Z',
            },
          };
        },
      };
    }
    return {
      ok: true,
      status: 200,
      async json() {
        return { data: [] };
      },
    };
  };

  try {
    await rotator.handler({
      SecretId: 'renderpdf/paddle-api-key',
      ClientRequestToken: 'tok_1',
      Step: 'createSecret',
    });
    assert.equal(fetchCalls[0].url, 'https://api.paddle.com/api-keys/apikey_01abc/rotations');
    assert.equal(fetchCalls[0].auth, 'Bearer pdl_live_apikey_01abc_old');
    const putCmd = smCalls.find((c) => c.name === 'PutSecretValueCommand');
    assert.ok(putCmd);
    assert.equal(JSON.parse(putCmd.input.SecretString).apiKey, 'pdl_live_apikey_01abc_new');

    // Idempotent second createSecret call skips Paddle API
    await rotator.handler({
      SecretId: 'renderpdf/paddle-api-key',
      ClientRequestToken: 'tok_1',
      Step: 'createSecret',
    });
    assert.equal(fetchCalls.length, 1);

    await rotator.handler({
      SecretId: 'renderpdf/paddle-api-key',
      ClientRequestToken: 'tok_1',
      Step: 'setSecret',
    });

    await rotator.handler({
      SecretId: 'renderpdf/paddle-api-key',
      ClientRequestToken: 'tok_1',
      Step: 'testSecret',
    });
    assert.equal(fetchCalls[1].url, 'https://api.paddle.com/transactions?per_page=1');
    assert.equal(fetchCalls[1].auth, 'Bearer pdl_live_apikey_01abc_new');

    await rotator.handler({
      SecretId: 'renderpdf/paddle-api-key',
      ClientRequestToken: 'tok_1',
      Step: 'finishSecret',
    });
    const stageCmd = smCalls.find((c) => c.name === 'UpdateSecretVersionStageCommand');
    assert.equal(stageCmd.input.MoveToVersionId, 'tok_1');
    assert.equal(stageCmd.input.RemoveFromVersionId, 'v_old');
  } finally {
    rotator.setSecretsManagerClient(null);
    global.fetch = prevFetch;
  }
});

test('paddle-key-rotator testSecret throws when Paddle rejects pending key', async () => {
  const prevFetch = global.fetch;
  rotator.setSecretsManagerClient({
    async send() {
      return { SecretString: JSON.stringify({ apiKey: 'pdl_live_apikey_bad' }) };
    },
  });
  global.fetch = async () => ({
    ok: false,
    status: 403,
    statusText: 'Forbidden',
    async json() {
      return { error: { detail: 'Invalid key' } };
    },
  });

  try {
    await assert.rejects(
      () =>
        rotator.handler({
          SecretId: 'renderpdf/paddle-api-key',
          ClientRequestToken: 'tok_2',
          Step: 'testSecret',
        }),
      /Paddle pending key test failed \(403\): Invalid key/
    );
  } finally {
    rotator.setSecretsManagerClient(null);
    global.fetch = prevFetch;
  }
});
