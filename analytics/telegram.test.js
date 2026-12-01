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
    class BatchGetItemCommand {
      constructor(input) {
        this.input = input;
      }
    }
    class GetItemCommand {
      constructor(input) {
        this.input = input;
      }
    }
    class UpdateItemCommand {
      constructor(input) {
        this.input = input;
      }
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
    class TransactWriteItemsCommand {
      constructor(input) {
        this.input = input;
      }
    }
    return {
      BatchGetItemCommand,
      DynamoDBClient: MockDynamoDBClient,
      GetItemCommand,
      PutItemCommand,
      QueryCommand,
      TransactWriteItemsCommand,
      UpdateItemCommand,
    };
  }
  if (id === '@aws-sdk/client-ses') {
    class MockSESClient {
      send() {}
    }
    class SendEmailCommand {
      constructor(input) {
        this.input = input;
      }
    }
    return { SESClient: MockSESClient, SendEmailCommand };
  }
  if (id === '@aws-sdk/client-cognito-identity-provider') {
    class MockCognitoClient {
      send() {}
    }
    class AdminGetUserCommand {
      constructor(input) {
        this.input = input;
      }
    }
    return { CognitoIdentityProviderClient: MockCognitoClient, AdminGetUserCommand };
  }
  if (id === '@aws-sdk/client-api-gateway') {
    class MockAPIGatewayClient {
      send() {}
    }
    return { APIGatewayClient: MockAPIGatewayClient };
  }
  return originalRequire.apply(this, [id, ...args]);
};

process.env.TABLE_NAME = 'renderpdf-usage-test';
const notifications = require('./notifications');

test.beforeEach(() => {
  notifications.resetTelegramClient();
  delete process.env.TELEGRAM_BOT_TOKEN;
  delete process.env.TELEGRAM_CHAT_ID;
});

test('sendTelegramMessage returns missing_credentials when env vars are unset', async () => {
  const result = await notifications.sendTelegramMessage('Test alert');
  assert.equal(result.sent, false);
  assert.equal(result.reason, 'missing_credentials');
});

test('sendTelegramMessage dispatches POST to Telegram Bot API with HTML parse mode', async () => {
  process.env.TELEGRAM_BOT_TOKEN = '123456:ABC-DEF';
  process.env.TELEGRAM_CHAT_ID = '987654321';

  let capturedUrl = null;
  let capturedOptions = null;

  notifications.setTelegramFetch(async (url, opts) => {
    capturedUrl = url;
    capturedOptions = opts;
    return {
      ok: true,
      json: async () => ({ ok: true, result: { message_id: 42 } }),
    };
  });

  const res = await notifications.sendTelegramMessage('🚨 <b>Test Alert</b>');
  assert.equal(res.sent, true);
  assert.equal(capturedUrl, 'https://api.telegram.org/bot123456:ABC-DEF/sendMessage');
  assert.equal(capturedOptions.method, 'POST');
  assert.equal(capturedOptions.headers['Content-Type'], 'application/json');

  const body = JSON.parse(capturedOptions.body);
  assert.equal(body.chat_id, '987654321');
  assert.equal(body.text, '🚨 <b>Test Alert</b>');
  assert.equal(body.parse_mode, 'HTML');
});

test('sendTelegramErrorAlert formats error with context and stack', async () => {
  process.env.TELEGRAM_BOT_TOKEN = '123456:ABC-DEF';
  process.env.TELEGRAM_CHAT_ID = '987654321';

  let sentBody = null;
  notifications.setTelegramFetch(async (_url, opts) => {
    sentBody = JSON.parse(opts.body);
    return {
      ok: true,
      json: async () => ({ ok: true }),
    };
  });

  const error = new Error('Database connection timed out');
  await notifications.sendTelegramErrorAlert({
    context: 'POST /api/v1/render',
    error,
    details: { requestId: 'req_xyz' },
  });

  assert.ok(sentBody.text.includes('RenderPDF Error: POST /api/v1/render'));
  assert.ok(sentBody.text.includes('Database connection timed out'));
  assert.ok(sentBody.text.includes('req_xyz'));
});

test('sendTelegramBillingAlert formats billing failure alerts', async () => {
  process.env.TELEGRAM_BOT_TOKEN = '123456:ABC-DEF';
  process.env.TELEGRAM_CHAT_ID = '987654321';

  let sentBody = null;
  notifications.setTelegramFetch(async (_url, opts) => {
    sentBody = JSON.parse(opts.body);
    return {
      ok: true,
      json: async () => ({ ok: true }),
    };
  });

  await notifications.sendTelegramBillingAlert({
    userId: 'usr_past_due_42',
    customerEmail: 'billing@client.com',
    eventType: 'subscription.past_due',
    reason: 'Card expired',
  });

  assert.ok(sentBody.text.includes('RenderPDF Billing Alert'));
  assert.ok(sentBody.text.includes('billing@client.com'));
  assert.ok(sentBody.text.includes('subscription.past_due'));
  assert.ok(sentBody.text.includes('Card expired'));
});

test('sendTelegramChatEscalation formats escalation alert with /stats/#chats?id= link', async () => {
  process.env.TELEGRAM_BOT_TOKEN = '123456:ABC-DEF';
  process.env.TELEGRAM_CHAT_ID = '987654321';

  let sentBody = null;
  notifications.setTelegramFetch(async (_url, opts) => {
    sentBody = JSON.parse(opts.body);
    return {
      ok: true,
      json: async () => ({ ok: true }),
    };
  });

  await notifications.sendTelegramChatEscalation({
    session: {
      sessionId: 'cs_esc_42',
      visitorEmail: 'founder@acme.io',
      plan: 'pro',
      escalationReason: 'high_value_lead',
    },
    recentMessages: [
      { role: 'user', sender: 'visitor', content: 'Need 500k PDFs/month & SLA' },
    ],
  });

  assert.ok(sentBody.text.includes('RenderPDF Chat Escalated'));
  assert.ok(sentBody.text.includes('founder@acme.io'));
  assert.ok(sentBody.text.includes('high value lead'));
  assert.ok(sentBody.text.includes('Need 500k PDFs/month &amp; SLA'));
  assert.ok(sentBody.text.includes('https://renderpdf.vberkoz.com/stats/#chats?id=cs_esc_42'));
  assert.ok(sentBody.text.includes('Open in Project Dashboard'));
});
