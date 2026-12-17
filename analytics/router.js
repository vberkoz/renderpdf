'use strict';

const {
  receivePaddleWebhook,
  createCheckout,
  changePlan,
  openBillingPortal,
  readCustomerDashboard,
} = require('./billing');

const {
  readPublicStats,
  publicStatsResponse,
} = require('./public-stats');

const {
  handlePrivateStatsLogin,
  readPrivateStats,
} = require('./private-stats');

const {
  handleChatMessage,
  listAdminChats,
  getAdminChatTranscript,
  postAdminChatReply,
  updateAdminChatStatus,
  chatResponse,
} = require('./chat');

const {
  usersAdminResponse,
  listAdminUsers,
  getAdminUserDetail,
  updateAdminUserStatus,
  updateAdminUserPlan,
  revokeAdminUserApiKey,
  deleteAdminUser,
} = require('./users-admin');

function response(statusCode, payload) {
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

async function routeRequest(event, saveAnalyticsFn) {
  const path = event.resource || event.path || '';
  let routeOverride = event.queryStringParameters?.route || event.queryStringParameters?.view || '';
  if (routeOverride && typeof routeOverride === 'string' && routeOverride.includes('%')) {
    try {
      routeOverride = decodeURIComponent(routeOverride);
    } catch {
      // keep original
    }
  }
  const effectivePath = routeOverride
    ? routeOverride.startsWith('/')
      ? routeOverride
      : `/${routeOverride}`
    : path;

  if (path.endsWith('/billing/webhook')) return receivePaddleWebhook(event);
  if (path.endsWith('/billing/checkout')) return createCheckout(event);
  if (path.endsWith('/billing/change-plan')) return changePlan(event);
  if (path.endsWith('/billing/portal')) return openBillingPortal(event);
  if (path.endsWith('/dashboard')) return readCustomerDashboard(event);
  if (
    path.endsWith('/public-stats') ||
    path.endsWith('/stats/public') ||
    path.endsWith('/stats/summary') ||
    effectivePath.endsWith('/public-stats') ||
    effectivePath.endsWith('/stats/public') ||
    effectivePath.endsWith('/stats/summary')
  ) {
    if (event.httpMethod === 'OPTIONS') return publicStatsResponse(204);
    return readPublicStats(event);
  }
  if (
    path.endsWith('/private-stats/login') ||
    effectivePath.endsWith('/private-stats/login')
  ) {
    return handlePrivateStatsLogin(event);
  }
  const rawEventPath = event.path || '';
  if (
    path.includes('/private-stats/chats') ||
    effectivePath.includes('/private-stats/chats') ||
    rawEventPath.includes('/private-stats/chats')
  ) {
    if (event.httpMethod === 'OPTIONS') return chatResponse(204, null, 'admin');

    const chatPath = routeOverride ? effectivePath : rawEventPath || path;
    const replyMatch = chatPath.match(/\/private-stats\/chats\/([^/?#]+)\/reply$/);
    if (replyMatch) {
      if (event.httpMethod === 'POST') {
        return postAdminChatReply(event, decodeURIComponent(replyMatch[1]));
      }
      return chatResponse(405, { error: 'Method not allowed' }, 'admin');
    }

    const statusMatch = chatPath.match(/\/private-stats\/chats\/([^/?#]+)\/status$/);
    if (statusMatch) {
      if (event.httpMethod === 'PATCH' || event.httpMethod === 'POST') {
        return updateAdminChatStatus(event, decodeURIComponent(statusMatch[1]));
      }
      return chatResponse(405, { error: 'Method not allowed' }, 'admin');
    }

    const sessionMatch = chatPath.match(/\/private-stats\/chats\/([^/?#]+)$/);
    const sessionId =
      sessionMatch && sessionMatch[1] !== '{proxy+}' && sessionMatch[1] !== 'chats'
        ? decodeURIComponent(sessionMatch[1])
        : null;
    if (sessionId) {
      if (event.httpMethod === 'GET') {
        return getAdminChatTranscript(event, sessionId);
      }
      return chatResponse(405, { error: 'Method not allowed' }, 'admin');
    }

    if (event.httpMethod === 'GET') {
      return listAdminChats(event);
    }
    return chatResponse(405, { error: 'Method not allowed' }, 'admin');
  }
  if (
    path.includes('/private-stats/users') ||
    effectivePath.includes('/private-stats/users') ||
    rawEventPath.includes('/private-stats/users')
  ) {
    if (event.httpMethod === 'OPTIONS') return usersAdminResponse(204);

    const userPath = routeOverride ? effectivePath : rawEventPath || path;
    const revokeKeyMatch = userPath.match(/\/private-stats\/users\/([^/?#]+)\/api-keys\/([^/?#]+)$/);
    if (revokeKeyMatch) {
      if (event.httpMethod === 'DELETE') {
        return revokeAdminUserApiKey(
          event,
          decodeURIComponent(revokeKeyMatch[1]),
          decodeURIComponent(revokeKeyMatch[2])
        );
      }
      return usersAdminResponse(405, { error: 'Method not allowed' });
    }

    const statusMatch = userPath.match(/\/private-stats\/users\/([^/?#]+)\/status$/);
    if (statusMatch) {
      if (event.httpMethod === 'PATCH' || event.httpMethod === 'POST') {
        return updateAdminUserStatus(event, decodeURIComponent(statusMatch[1]));
      }
      return usersAdminResponse(405, { error: 'Method not allowed' });
    }

    const planMatch = userPath.match(/\/private-stats\/users\/([^/?#]+)\/plan$/);
    if (planMatch) {
      if (event.httpMethod === 'PATCH' || event.httpMethod === 'POST') {
        return updateAdminUserPlan(event, decodeURIComponent(planMatch[1]));
      }
      return usersAdminResponse(405, { error: 'Method not allowed' });
    }

    const userMatch = userPath.match(/\/private-stats\/users\/([^/?#]+)$/);
    const userId =
      userMatch && userMatch[1] !== '{proxy+}' && userMatch[1] !== 'users'
        ? decodeURIComponent(userMatch[1])
        : null;
    if (userId) {
      if (event.httpMethod === 'GET') {
        return getAdminUserDetail(event, userId);
      }
      if (event.httpMethod === 'DELETE') {
        return deleteAdminUser(event, userId);
      }
      return usersAdminResponse(405, { error: 'Method not allowed' });
    }

    if (event.httpMethod === 'GET') {
      return listAdminUsers(event);
    }
    return usersAdminResponse(405, { error: 'Method not allowed' });
  }
  if (
    path.endsWith('/private-stats') ||
    effectivePath.endsWith('/private-stats')
  ) {
    return readPrivateStats(event);
  }
  if (effectivePath.endsWith('/chat') || effectivePath === '/api/v1/chat') {
    if (event.httpMethod === 'OPTIONS' || event.httpMethod === 'POST') {
      return handleChatMessage(event);
    }
    return response(405, { error: 'Method not allowed' });
  }
  if (
    effectivePath.includes('/admin/') ||
    effectivePath.startsWith('/users') ||
    effectivePath.includes('/api/v1/users') ||
    effectivePath.endsWith('/audit-logs')
  ) {
    return response(404, { error: 'Not found' });
  }

  switch (event.httpMethod) {
    case 'POST':
      return saveAnalyticsFn(event);
    case 'OPTIONS':
      return response(204);
    default:
      return response(405, { error: 'Method not allowed' });
  }
}

module.exports = {
  response,
  routeRequest,
};
