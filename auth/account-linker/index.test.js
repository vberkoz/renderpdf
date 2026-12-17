'use strict';

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

process.env.API_KEYS_TABLE = 'ApiKeysTable';
process.env.TEMPLATE_TABLE_NAME = 'TemplatesTable';
process.env.TABLE_NAME = 'UsageTable';

const crypto = require('node:crypto');
const { handler, setCognitoClient, setDdbClient } = require('./index');

describe('account-linker Cognito trigger', () => {
  let cognitoCalls;
  let ddbCalls;

  beforeEach(() => {
    cognitoCalls = [];
    ddbCalls = [];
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
  });

  it('PreSignUp_ExternalProvider links Google to verified native user and skips unverified', async () => {
    setCognitoClient({
      async send(cmd) {
        cognitoCalls.push(cmd);
        if (cmd.constructor.name === 'ListUsersCommand') {
          return {
            Users: [
              {
                Username: 'alice',
                UserStatus: 'CONFIRMED',
                Attributes: [{ Name: 'email_verified', Value: 'true' }],
              },
            ],
          };
        }
        return {};
      },
    });

    await handler({
      triggerSource: 'PreSignUp_ExternalProvider',
      userPoolId: 'pool-1',
      userName: 'google_104021',
      request: { userAttributes: { email: 'alice@example.com' } },
    });

    const linkCmd = cognitoCalls.find((c) => c.constructor.name === 'AdminLinkProviderForUserCommand');
    assert.ok(linkCmd);
    assert.equal(linkCmd.input.DestinationUser.ProviderAttributeValue, 'alice');
    assert.equal(linkCmd.input.SourceUser.ProviderName, 'Google');
    assert.equal(linkCmd.input.SourceUser.ProviderAttributeValue, '104021');

    // Unverified native user should NOT be linked
    cognitoCalls = [];
    setCognitoClient({
      async send(cmd) {
        cognitoCalls.push(cmd);
        if (cmd.constructor.name === 'ListUsersCommand') {
          return {
            Users: [
              {
                Username: 'unverified',
                UserStatus: 'UNCONFIRMED',
                Attributes: [{ Name: 'email_verified', Value: 'false' }],
              },
            ],
          };
        }
        return {};
      },
    });

    await handler({
      triggerSource: 'PreSignUp_ExternalProvider',
      userPoolId: 'pool-1',
      userName: 'google_999',
      request: { userAttributes: { email: 'unverified@example.com' } },
    });
    assert.equal(
      cognitoCalls.some((c) => c.constructor.name === 'AdminLinkProviderForUserCommand'),
      false
    );
  });

  it('PreSignUp_SignUp does not autoConfirmUser or autoVerifyEmail', async () => {
    const res = await handler({
      triggerSource: 'PreSignUp_SignUp',
      userPoolId: 'pool-1',
      userName: 'bob',
      request: { userAttributes: { email: 'bob@example.com' } },
      response: {},
    });
    assert.equal(res.response.autoConfirmUser, undefined);
    assert.equal(res.response.autoVerifyEmail, undefined);
    assert.equal(cognitoCalls.length, 0);
  });

  it('PostConfirmation_ConfirmSignUp migrates data, deletes external user, and links provider in order', async () => {
    const sequence = [];

    setCognitoClient({
      async send(cmd) {
        sequence.push(`cognito:${cmd.constructor.name}`);
        cognitoCalls.push(cmd);
        if (cmd.constructor.name === 'ListUsersCommand') {
          return {
            Users: [
              {
                Username: 'Google_1040215519',
                UserStatus: 'EXTERNAL_PROVIDER',
                Attributes: [{ Name: 'sub', Value: 'google-sub-1' }],
              },
            ],
          };
        }
        if (cmd.constructor.name === 'AdminGetUserCommand') {
          return {
            UserAttributes: [{ Name: 'sub', Value: 'native-sub-2' }],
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
            Items: [{ PK: { S: 'USER#google-sub-1' }, SK: { S: 'APIKEY#k1' }, keyId: { S: 'k1' } }],
          };
        }
        if (cmd.constructor.name === 'QueryCommand' && cmd.input.TableName === 'TemplatesTable') {
          return {
            Items: [{ PK: { S: 'OWNER#old' }, SK: { S: 'TMPL#t1' }, id: { S: 't1' } }],
          };
        }
        if (
          cmd.constructor.name === 'GetItemCommand' &&
          cmd.input.Key.requestId.S === 'BILLING#google-sub-1'
        ) {
          return {
            Item: { requestId: { S: 'BILLING#google-sub-1' }, timestamp: { N: '0' }, tier: { S: 'starter' } },
          };
        }
        if (cmd.constructor.name === 'ScanCommand') {
          return {
            Items: [{ requestId: { S: 'USER_QUOTA#google-sub-1#2026-12' }, timestamp: { N: '0' }, used: { N: '2' } }],
          };
        }
        return {};
      },
    });

    await handler({
      triggerSource: 'PostConfirmation_ConfirmSignUp',
      userPoolId: 'pool-1',
      userName: 'vberkoz',
      request: { userAttributes: { email: 'vberkoz@gmail.com' } },
    });

    const delIdx = sequence.indexOf('cognito:AdminDeleteUserCommand');
    const linkIdx = sequence.indexOf('cognito:AdminLinkProviderForUserCommand');
    const lastDdbIdx = sequence.reduce(
      (acc, item, idx) => (item.startsWith('ddb:') ? idx : acc),
      -1
    );

    assert.ok(lastDdbIdx > -1);
    assert.ok(delIdx > lastDdbIdx, 'AdminDeleteUserCommand must run after migrateUserData');
    assert.ok(linkIdx > delIdx, 'AdminLinkProviderForUserCommand must run after AdminDeleteUserCommand');

    const delUserCmd = cognitoCalls.find((c) => c.constructor.name === 'AdminDeleteUserCommand');
    assert.equal(delUserCmd.input.Username, 'Google_1040215519');

    const linkCmd = cognitoCalls.find((c) => c.constructor.name === 'AdminLinkProviderForUserCommand');
    assert.equal(linkCmd.input.DestinationUser.ProviderAttributeValue, 'vberkoz');
    assert.equal(linkCmd.input.SourceUser.ProviderName, 'Google');
    assert.equal(linkCmd.input.SourceUser.ProviderAttributeValue, '1040215519');

    // Verify old records were deleted after copying
    const deletedKeys = ddbCalls
      .filter((c) => c.constructor.name === 'DeleteItemCommand')
      .map((c) => `${c.input.TableName}:${c.input.Key.PK?.S || c.input.Key.requestId?.S}`);
    const expectedOldOwner =
      'OWNER#' + crypto.createHash('sha256').update('renderpdf-template-owner:google-sub-1').digest('hex');
    assert.deepEqual(deletedKeys, [
      'ApiKeysTable:USER#google-sub-1',
      `TemplatesTable:${expectedOldOwner}`,
      'UsageTable:BILLING#google-sub-1',
      'UsageTable:USER_QUOTA#google-sub-1#2026-12',
    ]);
  });

  it('PostConfirmation_ConfirmSignUp skips EXTERNAL_PROVIDER users so they do not delete themselves', async () => {
    const event = {
      triggerSource: 'PostConfirmation_ConfirmSignUp',
      userPoolId: 'pool-1',
      userName: 'Google_1040215519',
      request: {
        userAttributes: {
          email: 'vberkoz@gmail.com',
          'cognito:user_status': 'EXTERNAL_PROVIDER',
        },
      },
    };
    const res = await handler(event);
    assert.strictEqual(res, event);
    assert.equal(cognitoCalls.length, 0);
    assert.equal(ddbCalls.length, 0);
  });
});
