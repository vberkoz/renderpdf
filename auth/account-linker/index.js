'use strict';

let CognitoIdentityProviderClient;
let ListUsersCommand;
let AdminLinkProviderForUserCommand;
let AdminGetUserCommand;
let AdminDeleteUserCommand;
try {
  ({
    CognitoIdentityProviderClient,
    ListUsersCommand,
    AdminLinkProviderForUserCommand,
    AdminGetUserCommand,
    AdminDeleteUserCommand,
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
  AdminLinkProviderForUserCommand = class AdminLinkProviderForUserCommand {
    constructor(input) {
      this.input = input;
    }
  };
  AdminGetUserCommand = class AdminGetUserCommand {
    constructor(input) {
      this.input = input;
    }
  };
  AdminDeleteUserCommand = class AdminDeleteUserCommand {
    constructor(input) {
      this.input = input;
    }
  };
}

let DynamoDBClient;
let QueryCommand;
let GetItemCommand;
let PutItemCommand;
let DeleteItemCommand;
let ScanCommand;
try {
  ({
    DynamoDBClient,
    QueryCommand,
    GetItemCommand,
    PutItemCommand,
    DeleteItemCommand,
    ScanCommand,
  } = require('@aws-sdk/client-dynamodb'));
} catch {
  DynamoDBClient = class MockDynamoDBClient {
    async send() {
      return {};
    }
  };
  QueryCommand = class QueryCommand {
    constructor(input) {
      this.input = input;
    }
  };
  GetItemCommand = class GetItemCommand {
    constructor(input) {
      this.input = input;
    }
  };
  PutItemCommand = class PutItemCommand {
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

const crypto = require('node:crypto');

let defaultCognito = null;
let customCognito = null;
let defaultDdb = null;
let customDdb = null;

function setCognitoClient(client) {
  customCognito = client;
}

function getCognitoClient() {
  if (customCognito) return customCognito;
  if (!defaultCognito) defaultCognito = new CognitoIdentityProviderClient({});
  return defaultCognito;
}

function setDdbClient(client) {
  customDdb = client;
}

function getDdbClient() {
  if (customDdb) return customDdb;
  if (!defaultDdb) defaultDdb = new DynamoDBClient({});
  return defaultDdb;
}

function escapeFilterValue(value) {
  return String(value || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function parseExternalUserName(userName) {
  const raw = String(userName || '');
  const idx = raw.indexOf('_');
  if (idx === -1) return { providerName: 'Google', providerUserId: raw };
  const rawProvider = raw.slice(0, idx);
  const providerName = rawProvider.toLowerCase() === 'google' ? 'Google' : rawProvider;
  const providerUserId = raw.slice(idx + 1) || raw;
  return { providerName, providerUserId };
}

function attrValue(attrs, name) {
  if (!Array.isArray(attrs)) return '';
  return attrs.find((a) => a && a.Name === name)?.Value || '';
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

async function migrateUserData(oldSub, newSub) {
  const apiKeysTable = process.env.API_KEYS_TABLE || '';
  const templatesTable = process.env.TEMPLATE_TABLE_NAME || '';
  const usageTable = process.env.TABLE_NAME || '';
  const ddb = getDdbClient();

  console.log(`Migrating data from old sub ${oldSub} to new sub ${newSub}`);

  // 1. Migrate API keys (copy to newSub, then delete oldSub so GSI1 has no duplicates)
  if (apiKeysTable) {
    try {
      const keys = await queryAll(ddb, {
        TableName: apiKeysTable,
        KeyConditionExpression: 'PK = :pk',
        ExpressionAttributeValues: { ':pk': { S: `USER#${oldSub}` } },
      });

      for (const item of keys) {
        const newItem = { ...item, PK: { S: `USER#${newSub}` }, userId: { S: newSub } };
        await ddb.send(new PutItemCommand({ TableName: apiKeysTable, Item: newItem }));
        if (item.SK) {
          await ddb.send(
            new DeleteItemCommand({
              TableName: apiKeysTable,
              Key: { PK: { S: `USER#${oldSub}` }, SK: item.SK },
            })
          );
        }
        console.log(`Migrated API key ${item.keyId?.S} to user ${newSub}`);
      }
    } catch (err) {
      console.error('Error migrating API keys:', err);
    }
  }

  // 2. Migrate Templates
  if (templatesTable) {
    try {
      const oldOwnerKey =
        'OWNER#' + crypto.createHash('sha256').update('renderpdf-template-owner:' + oldSub).digest('hex');
      const newOwnerKey =
        'OWNER#' + crypto.createHash('sha256').update('renderpdf-template-owner:' + newSub).digest('hex');

      const templates = await queryAll(ddb, {
        TableName: templatesTable,
        KeyConditionExpression: 'PK = :pk',
        ExpressionAttributeValues: { ':pk': { S: oldOwnerKey } },
      });

      for (const item of templates) {
        const newItem = { ...item, PK: { S: newOwnerKey } };
        if (newItem.ownerId) newItem.ownerId = { S: newSub };
        await ddb.send(new PutItemCommand({ TableName: templatesTable, Item: newItem }));
        if (item.SK) {
          await ddb.send(
            new DeleteItemCommand({
              TableName: templatesTable,
              Key: { PK: { S: oldOwnerKey }, SK: item.SK },
            })
          );
        }
        console.log(`Migrated template ${item.id?.S} to owner ${newSub}`);
      }
    } catch (err) {
      console.error('Error migrating templates:', err);
    }
  }

  // 3. Migrate Billing record (composite key: requestId HASH + timestamp RANGE=0)
  if (usageTable) {
    try {
      const billingRes = await ddb.send(
        new GetItemCommand({
          TableName: usageTable,
          Key: { requestId: { S: `BILLING#${oldSub}` }, timestamp: { N: '0' } },
        })
      );

      if (billingRes?.Item) {
        const existingTarget = await ddb.send(
          new GetItemCommand({
            TableName: usageTable,
            Key: { requestId: { S: `BILLING#${newSub}` }, timestamp: { N: '0' } },
          })
        );
        if (!existingTarget?.Item) {
          const newItem = { ...billingRes.Item, requestId: { S: `BILLING#${newSub}` } };
          if (newItem.customerId) newItem.customerId = { S: newSub };
          await ddb.send(new PutItemCommand({ TableName: usageTable, Item: newItem }));
        }
        await ddb.send(
          new DeleteItemCommand({
            TableName: usageTable,
            Key: { requestId: { S: `BILLING#${oldSub}` }, timestamp: { N: '0' } },
          })
        );
        console.log(`Migrated BILLING record to user ${newSub}`);
      }
    } catch (err) {
      console.error('Error migrating billing record:', err);
    }
  }

  // 4. Migrate USER_QUOTA#<sub >#<YYYY-MM> records
  if (usageTable) {
    try {
      const quotaPrefix = `USER_QUOTA#${oldSub}#`;
      const quotaItems = await scanAll(ddb, {
        TableName: usageTable,
        FilterExpression: 'begins_with(requestId, :prefix)',
        ExpressionAttributeValues: { ':prefix': { S: quotaPrefix } },
      });

      for (const item of quotaItems) {
        const oldKey = item.requestId?.S || '';
        const monthSuffix = oldKey.slice(quotaPrefix.length);
        const newItem = { ...item, requestId: { S: `USER_QUOTA#${newSub}#${monthSuffix}` } };
        await ddb.send(new PutItemCommand({ TableName: usageTable, Item: newItem }));
        await ddb.send(
          new DeleteItemCommand({
            TableName: usageTable,
            Key: {
              requestId: { S: oldKey },
              timestamp: item.timestamp || { N: '0' },
            },
          })
        );
        console.log(`Migrated USER_QUOTA record for ${monthSuffix} to user ${newSub}`);
      }
    } catch (err) {
      console.error('Error migrating quota records:', err);
    }
  }
}

async function handler(event) {
  console.log('Cognito trigger invoked:', event?.triggerSource, JSON.stringify(event));

  const cognito = getCognitoClient();

  try {
    // Scenario 1: User signs in with Google; link to existing verified native user
    if (event?.triggerSource === 'PreSignUp_ExternalProvider') {
      const email = event.request?.userAttributes?.email;
      if (!email) return event;

      const listRes = await cognito.send(
        new ListUsersCommand({
          UserPoolId: event.userPoolId,
          Filter: `email = "${escapeFilterValue(email)}"`,
        })
      );

      const nativeUser = listRes?.Users?.find(
        (u) => u.UserStatus !== 'EXTERNAL_PROVIDER' && attrValue(u.Attributes, 'email_verified') === 'true'
      );
      if (nativeUser) {
        const { providerName, providerUserId } = parseExternalUserName(event.userName);
        console.log(
          `PreSignUp_ExternalProvider: Linking ${providerName} (${providerUserId}) to native user ${nativeUser.Username}`
        );
        await cognito.send(
          new AdminLinkProviderForUserCommand({
            UserPoolId: event.userPoolId,
            DestinationUser: {
              ProviderName: 'Cognito',
              ProviderAttributeValue: nativeUser.Username,
            },
            SourceUser: {
              ProviderName: providerName,
              ProviderAttributeName: 'Cognito_Subject',
              ProviderAttributeValue: providerUserId,
            },
          })
        );
      }
      return event;
    }

    // Scenario 2: Native Email & Password sign-up
    // Do NOT auto-confirm: email verification proves ownership and ensures PostConfirmation_ConfirmSignUp runs.
    if (event?.triggerSource === 'PreSignUp_SignUp') {
      return event;
    }

    // Scenario 3: Native user confirmed; migrate data, delete standalone external user, then link provider
    if (event?.triggerSource === 'PostConfirmation_ConfirmSignUp') {
      if (event.request?.userAttributes?.['cognito:user_status'] === 'EXTERNAL_PROVIDER') {
        return event;
      }
      const email = event.request?.userAttributes?.email;
      if (!email) return event;

      const listRes = await cognito.send(
        new ListUsersCommand({
          UserPoolId: event.userPoolId,
          Filter: `email = "${escapeFilterValue(email)}"`,
        })
      );

      const externalUser = listRes?.Users?.find(
        (u) => u.UserStatus === 'EXTERNAL_PROVIDER' && u.Username !== event.userName
      );
      if (externalUser) {
        const { providerName, providerUserId } = parseExternalUserName(externalUser.Username);
        const googleSub = attrValue(externalUser.Attributes, 'sub');

        let nativeSub = event.request?.userAttributes?.sub || '';
        if (!nativeSub) {
          const getUserRes = await cognito.send(
            new AdminGetUserCommand({
              UserPoolId: event.userPoolId,
              Username: event.userName,
            })
          );
          nativeSub = attrValue(getUserRes?.UserAttributes, 'sub');
        }

        if (googleSub && nativeSub && googleSub !== nativeSub) {
          await migrateUserData(googleSub, nativeSub);
        }

        // Cognito requires deleting the standalone EXTERNAL_PROVIDER user before linking its identity
        await cognito.send(
          new AdminDeleteUserCommand({
            UserPoolId: event.userPoolId,
            Username: externalUser.Username,
          })
        );

        await cognito.send(
          new AdminLinkProviderForUserCommand({
            UserPoolId: event.userPoolId,
            DestinationUser: {
              ProviderName: 'Cognito',
              ProviderAttributeValue: event.userName,
            },
            SourceUser: {
              ProviderName: providerName,
              ProviderAttributeName: 'Cognito_Subject',
              ProviderAttributeValue: providerUserId,
            },
          })
        );
        console.log(
          `PostConfirmation: Linked ${providerName} (${providerUserId}) to native user ${event.userName}`
        );
      }
      return event;
    }
  } catch (err) {
    console.error('Unhandled error in account-linker trigger:', err);
  }

  return event;
}

exports.handler = handler;
exports.migrateUserData = migrateUserData;
exports.setCognitoClient = setCognitoClient;
exports.setDdbClient = setDdbClient;
exports.parseExternalUserName = parseExternalUserName;
