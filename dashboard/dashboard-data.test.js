import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import appModule from './app.js';
import logsModule from './features/logs.js';
import tableModule from './features/table.js';
import assetsModule from './features/assets.js';
import batchesModule from './features/batches.js';
import routerModule from './features/router.js';
import keysModule from './features/keys.js';

test('loadDashboard calls apiRequest with /dashboard and authHeaders', async () => {
  const calls = [];
  global.apiRequest = async (path, options) => {
    calls.push({ path, options });
    return {
      usage: { usedThisMonth: 12, quota: 5000, remaining: 4988, pdfsToday: 3 },
      billing: { status: 'active', plan: 'Starter' },
      logs: [],
    };
  };
  global.authHeaders = () => ({
    Authorization: 'Bearer test_token',
    'Content-Type': 'application/json',
  });

  const data = await appModule.loadDashboard();
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0].path, '/dashboard');
  assert.strictEqual(calls[0].options.headers.Authorization, 'Bearer test_token');
  assert.strictEqual(data.usage.usedThisMonth, 12);
  assert.strictEqual(data.billing.plan, 'Starter');

  await appModule.loadDashboard({ limit: 10, cursor: '20', status: 'error', sort: 'oldest' });
  assert.strictEqual(calls[1].path, '/dashboard?limit=10&cursor=20&status=error&sort=oldest');
});

test('renderDashboard populates usage metrics and activity in the DOM', () => {
  const elements = {
    pdfsToday: { textContent: '' },
    monthlyUsage: { textContent: '' },
    quotaDetail: { textContent: '' },
    dailyActivityDetail: { textContent: '' },
    recentActivityList: {
      children: [],
      replaceChildren() { this.children = []; },
      appendChild(child) { this.children.push(child); },
      innerHTML: '',
    },
    billingStatus: { textContent: '', dataset: {}, hidden: true },
  };

  global.document = {
    getElementById: (id) => elements[id] || null,
    createElement: (tag) => ({
      tagName: tag.toUpperCase(),
      className: '',
      children: [],
      append(...args) { this.children.push(...args); },
      appendChild(child) { this.children.push(child); },
    }),
  };

  let billingRendered = null;
  global.renderBillingView = (billing, usage) => {
    billingRendered = { billing, usage };
  };

  let logsRendered = null;
  global.renderLogs = (logs) => {
    logsRendered = logs;
  };

  global.renderRecentActivity = (logs) => {
    elements.recentActivityList.renderedLogs = logs;
  };

  const sampleData = {
    usage: {
      usedThisMonth: 42,
      quota: 1000,
      remaining: 958,
      pdfsToday: 5,
      failedToday: 0,
    },
    billing: {
      status: 'active',
      plan: 'Professional',
    },
    logs: [
      { timestamp: 1729000000, status: 'success', size: 10240, apiKeyId: 'key-1' },
    ],
  };

  appModule.renderDashboard(sampleData);

  assert.strictEqual(elements.pdfsToday.textContent, '5');
  assert.strictEqual(elements.monthlyUsage.textContent, '42 of 1,000');
  assert.strictEqual(elements.quotaDetail.textContent, '958 remaining this month');
  assert.strictEqual(elements.dailyActivityDetail.textContent, 'No failed renders');
  assert.deepStrictEqual(billingRendered.billing, sampleData.billing);
  assert.deepStrictEqual(billingRendered.usage, sampleData.usage);
  assert.deepStrictEqual(logsRendered, sampleData.logs);
  assert.deepStrictEqual(elements.recentActivityList.renderedLogs, sampleData.logs);
});

test('refreshDashboard fetches data and calls renderDashboard', async () => {
  const calls = [];
  global.apiRequest = async (path, options) => {
    calls.push({ path, options });
    return {
      usage: { usedThisMonth: 10, quota: 25, remaining: 15, pdfsToday: 2 },
      billing: { status: 'free', plan: 'Free' },
      logs: [],
    };
  };
  global.authHeaders = () => ({
    Authorization: 'Bearer valid_jwt',
  });

  const elements = {
    pdfsToday: { textContent: '' },
    monthlyUsage: { textContent: '' },
    quotaDetail: { textContent: '' },
    dailyActivityDetail: { textContent: '' },
    recentActivityList: {
      replaceChildren() {},
      querySelector() { return null; },
    },
    billingStatus: { textContent: '', dataset: {}, hidden: true },
  };

  global.document = {
    getElementById: (id) => elements[id] || null,
    createElement: (tag) => ({
      tagName: tag.toUpperCase(),
      textContent: '',
      className: '',
      type: '',
      disabled: false,
      attributes: {},
      setAttribute(k, v) { this.attributes[k] = v; },
      addEventListener() {},
      append() {},
      appendChild() {},
    }),
  };
  global.renderBillingView = () => {};
  global.renderLogs = () => {};
  global.renderRecentActivity = () => {};

  await appModule.refreshDashboard();

  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0].path, '/dashboard');
  assert.strictEqual(elements.pdfsToday.textContent, '2');
  assert.strictEqual(elements.monthlyUsage.textContent, '10 of 25');
  assert.strictEqual(elements.quotaDetail.textContent, '15 remaining this month');
});

test('refreshDashboard catches error and displays failure state', async () => {
  global.apiRequest = async () => {
    throw new Error('Network timeout connecting to server');
  };

  const emptyStateEl = { text: 'Loading recent activity...' };
  const recentActivityEl = {
    innerHTML: '',
    querySelector: (sel) => (sel === '.empty-state' ? emptyStateEl : null),
  };
  const billingStatusEl = { textContent: '', dataset: {}, hidden: true };

  global.document = {
    getElementById: (id) => {
      if (id === 'billingStatus') return billingStatusEl;
      if (id === 'recentActivityList') return recentActivityEl;
      return null;
    },
  };

  await appModule.refreshDashboard();

  assert.ok(billingStatusEl.textContent.includes('Network timeout connecting to server'));
  assert.strictEqual(billingStatusEl.dataset.state, 'error');
  assert.ok(recentActivityEl.innerHTML.includes('Could not load recent activity'));
});

test('refreshDashboard appends a Retry button that disables while in flight and retries load', async () => {
  let attempt = 0;
  let resolveSecond;
  global.apiRequest = async () => {
    attempt += 1;
    if (attempt === 1) throw new Error('Temporary outage');
    return new Promise((resolve) => {
      resolveSecond = resolve;
    });
  };
  global.authHeaders = () => ({ Authorization: 'Bearer valid_jwt' });
  global.renderBillingView = () => {};
  global.renderLogs = () => {};
  global.renderRecentActivity = () => {};

  const createdButtons = [];
  const billingStatusEl = {
    textContent: '',
    dataset: {},
    hidden: true,
    children: [],
    appendChild(node) {
      this.children.push(node);
    },
    querySelector(sel) {
      return sel === '[data-action="retry-dashboard"]' ? this.children[0] || null : null;
    },
  };
  const recentActivityEl = { innerHTML: '', replaceChildren() {} };

  global.document = {
    getElementById: (id) => {
      if (id === 'billingStatus') return billingStatusEl;
      if (id === 'recentActivityList') return recentActivityEl;
      return { textContent: '' };
    },
    createElement: (tag) => {
      const listeners = {};
      const el = {
        tagName: tag.toUpperCase(),
        type: '',
        className: '',
        dataset: {},
        attributes: {},
        disabled: false,
        textContent: '',
        setAttribute(k, v) { this.attributes[k] = v; },
        addEventListener(type, fn) { listeners[type] = fn; },
        trigger(type) { return listeners[type]?.(); },
        remove() { billingStatusEl.children = []; },
      };
      createdButtons.push(el);
      return el;
    },
  };

  await appModule.refreshDashboard();
  assert.strictEqual(createdButtons.length, 1);
  const retryBtn = createdButtons[0];
  assert.strictEqual(retryBtn.textContent, 'Retry');
  assert.strictEqual(retryBtn.disabled, false);

  const retryPromise = retryBtn.trigger('click');
  assert.strictEqual(retryBtn.disabled, true);
  assert.strictEqual(retryBtn.attributes['aria-busy'], 'true');

  resolveSecond({
    usage: { usedThisMonth: 1, quota: 25, remaining: 24, pdfsToday: 1 },
    billing: { status: 'free', plan: 'Free' },
    logs: [],
  });
  await retryPromise;
  assert.strictEqual(attempt, 2);
  assert.strictEqual(billingStatusEl.hidden, true);
});

test('checkAuth redirects and hides document when token is missing', () => {
  const store = {};
  global.localStorage = {
    getItem: (key) => store[key] || null,
    setItem: (key, val) => { store[key] = String(val); },
    removeItem: (key) => { delete store[key]; },
  };
  const docElement = { style: {} };
  global.document = { documentElement: docElement };
  let replacedUrl = null;
  global.window = {
    location: {
      pathname: '/app/',
      search: '?view=billing',
      hash: '',
      replace: (url) => { replacedUrl = url; },
    },
  };

  const result = appModule.checkAuth();
  assert.strictEqual(result, false);
  assert.strictEqual(replacedUrl, '/app/login');
  assert.strictEqual(docElement.style.display, 'none');
  assert.strictEqual(store.post_login_redirect, '/app/?view=billing');
});

test('checkAuth returns true for valid, unexpired token without hiding document', () => {
  const futureExp = Math.floor(Date.now() / 1000) + 3600;
  const payloadB64 = Buffer.from(JSON.stringify({ exp: futureExp, sub: 'user-1' })).toString('base64url');
  const validToken = `eyJhbGciOiJIUzI1NiJ9.${payloadB64}.signature`;

  const store = { id_token: validToken };
  global.localStorage = {
    getItem: (key) => store[key] || null,
    setItem: (key, val) => { store[key] = String(val); },
    removeItem: (key) => { delete store[key]; },
  };
  const docElement = { style: {} };
  global.document = { documentElement: docElement };
  let replacedUrl = null;
  global.window = {
    location: {
      pathname: '/app/',
      search: '',
      hash: '',
      replace: (url) => { replacedUrl = url; },
    },
  };

  const result = appModule.checkAuth();
  assert.strictEqual(result, true);
  assert.strictEqual(replacedUrl, null);
  assert.strictEqual(docElement.style.display, undefined);
});

test('initializeLogExplorer recovers pagination buttons and shows error on fetch failure', async () => {
  const makeNode = (tag = 'DIV') => ({
    tagName: tag,
    className: '',
    textContent: '',
    innerHTML: '',
    hidden: false,
    disabled: false,
    dataset: {},
    attributes: {},
    children: [],
    listeners: {},
    replaceChildren() { this.children = []; },
    append(...args) { this.children.push(...args); },
    appendChild(child) { this.children.push(child); },
    prepend(child) { this.children.unshift(child); },
    setAttribute(k, v) { this.attributes[k] = v; },
    addEventListener(type, fn) { this.listeners[type] = fn; },
  });

  const elements = {
    logsList: makeNode('DIV'),
    logsPagination: makeNode('NAV'),
    logsPreviousPage: makeNode('BUTTON'),
    logsNextPage: makeNode('BUTTON'),
    logsPageStatus: makeNode('SPAN'),
    logsStatusFilter: { value: 'all', listeners: {}, addEventListener(t, fn) { this.listeners[t] = fn; } },
    logsSort: { value: 'newest', listeners: {}, addEventListener(t, fn) { this.listeners[t] = fn; } },
  };

  global.document = {
    getElementById: (id) => elements[id] || null,
    createElement: (tag) => makeNode(tag.toUpperCase()),
  };
  global.loadDashboard = async () => {
    throw new Error('503 Service Unavailable');
  };

  const sampleLogs = Array.from({ length: 10 }, (_, i) => ({
    requestId: `req-${i + 1}`,
    timestamp: 1729000000 - i * 60,
    status: 'success',
    size: 2048,
  }));

  logsModule.renderLogs(sampleLogs, { nextCursor: '10', total: 20 });
  logsModule.initializeLogExplorer();

  // Move to page 2 so both Previous and Next are enabled before failure
  await elements.logsNextPage.listeners.click();
  assert.strictEqual(logsModule.requestLogState.page, 2);
  assert.strictEqual(elements.logsPreviousPage.disabled, false);
  assert.strictEqual(elements.logsNextPage.disabled, false);

  // Trigger filter refresh failure and verify buttons recover (are not stuck disabled)
  await elements.logsStatusFilter.listeners.change();
  assert.strictEqual(logsModule.requestLogState.loadingMore, false);
  assert.strictEqual(elements.logsPreviousPage.disabled, false);
  assert.strictEqual(elements.logsNextPage.disabled, false);
  assert.strictEqual(elements.logsList.children[0].dataset.state, 'error');

  // Trigger next-page cursor fetch failure and verify page does not advance and buttons recover
  await elements.logsNextPage.listeners.click();
  assert.strictEqual(logsModule.requestLogState.page, 2);
  assert.strictEqual(logsModule.requestLogState.loadingMore, false);
  assert.strictEqual(elements.logsPreviousPage.disabled, false);
  assert.strictEqual(elements.logsNextPage.disabled, false);
  assert.strictEqual(elements.logsList.children[0].dataset.state, 'error');
});

test('renderTable renders a DOM Node empty state instead of stringifying it', () => {
  const makeNode = (tag) => ({
    nodeType: 1,
    tagName: tag.toUpperCase(),
    className: '',
    textContent: '',
    attributes: {},
    children: [],
    replaceChildren(...args) { this.children = args; },
    append(...args) { this.children.push(...args); },
    appendChild(child) { this.children.push(child); },
    setAttribute(k, v) { this.attributes[k] = v; },
    getAttribute(k) { return this.attributes[k] ?? null; },
  });

  global.document = {
    createElement: (tag) => makeNode(tag),
  };

  const container = makeNode('DIV');
  const emptyNode = makeNode('DIV');
  emptyNode.textContent = 'No batch jobs yet';

  tableModule.renderTable(container, { rows: [], empty: emptyNode });
  assert.strictEqual(container.children.length, 1);
  assert.strictEqual(container.children[0].className, 'dashboard-table-empty');
  assert.strictEqual(container.children[0].children[0], emptyNode);
  assert.strictEqual(container.children[0].textContent, '');
});

test('refreshManagers clears batches spinner and renders Retry on batch fetch failure', async () => {
  const makeNode = (tag) => ({
    nodeType: 1,
    tagName: tag.toUpperCase(),
    className: '',
    textContent: '',
    dataset: {},
    hidden: false,
    attributes: {},
    children: [],
    replaceChildren(...args) { this.children = args; },
    append(...args) { this.children.push(...args); },
    appendChild(child) { this.children.push(child); },
    setAttribute(k, v) { this.attributes[k] = v; },
    getAttribute(k) { return this.attributes[k] ?? null; },
  });

  const elements = {
    templatesManager: makeNode('DIV'),
    sourcesManager: makeNode('DIV'),
    filesManager: makeNode('DIV'),
    batchesManager: makeNode('DIV'),
    batchesStatus: makeNode('DIV'),
    sourcesStatus: makeNode('DIV'),
    filesStatus: makeNode('DIV'),
    batchSourceSelect: { value: '' },
  };

  global.document = {
    getElementById: (id) => elements[id] || null,
    createElement: (tag) => makeNode(tag),
    querySelectorAll: () => [],
    querySelector: () => null,
  };
  global.renderTable = tableModule.renderTable;
  global.renderBatchJobs = batchesModule.renderBatchJobs;
  global.updateBatchReview = batchesModule.updateBatchReview;
  global.setNotice = appModule.setNotice;
  global.apiRequest = async (path) => {
    if (path === '/dashboard/batches') throw new Error('503 Batch unavailable');
    if (path === '/dashboard/templates') return { templates: [], starters: [] };
    if (path === '/dashboard/sources') return { sources: [] };
    if (path === '/dashboard/files') return { files: [] };
    return {};
  };

  await assetsModule.refreshManagers();

  assert.strictEqual(elements.batchesStatus.dataset.state, 'error');
  assert.match(elements.batchesStatus.textContent, /Could not load batch jobs/);
  const renderedEmpty = elements.batchesManager.children[0];
  assert.strictEqual(renderedEmpty.className, 'dashboard-table-empty');
  const errorBox = renderedEmpty.children[0];
  assert.strictEqual(errorBox.children[0].textContent, 'Could not load batch jobs');
  assert.strictEqual(errorBox.children[2].tagName, 'BUTTON');
  assert.strictEqual(errorBox.children[2].textContent, 'Retry');
});

test('initBatchesFeature wires refresh, input review, and batch submission payload', async () => {
  const makeNode = (tag, initial = {}) => ({
    nodeType: 1,
    tagName: tag.toUpperCase(),
    value: '',
    checked: false,
    disabled: false,
    hidden: false,
    textContent: '',
    dataset: {},
    attributes: {},
    listeners: {},
    addEventListener(type, fn) { this.listeners[type] = fn; },
    setAttribute(k, v) { this.attributes[k] = v; },
    removeAttribute(k) { delete this.attributes[k]; },
    classList: { add() {}, remove() {}, toggle() {} },
    ...initial,
  });

  const elements = {
    refreshBatchesBtn: makeNode('BUTTON', { textContent: 'Refresh jobs' }),
    batchSourceSelect: makeNode('INPUT', { value: 'src_1' }),
    batchItemsInput: makeNode('TEXTAREA', { value: '[{"data":{"customer":{"name":"Ada"}}}]' }),
    batchDataUpload: makeNode('INPUT'),
    batchMergeOutput: makeNode('INPUT', { checked: true }),
    batchReview: makeNode('P'),
    submitBatchBtn: makeNode('BUTTON', { textContent: 'Submit batch', disabled: true }),
    batchesStatus: makeNode('DIV'),
  };

  const optionNode = { dataset: { value: 'src_1' }, textContent: 'Invoice' };
  global.document = {
    getElementById: (id) => elements[id] || null,
    querySelectorAll: (sel) => (sel === '#batchSourceSelect-menu [data-custom-select-option]' ? [optionNode] : []),
    querySelector: () => null,
  };

  let refreshCount = 0;
  const apiCalls = [];
  global.refreshManagers = async () => { refreshCount += 1; };
  global.setNotice = appModule.setNotice;
  global.setButtonPending = appModule.setButtonPending;
  global.apiRequest = async (path, options) => {
    apiCalls.push({ path, options });
    return { jobId: 'job_42' };
  };

  batchesModule.initBatchesFeature();
  assert.strictEqual(elements.submitBatchBtn.disabled, false);
  assert.strictEqual(elements.batchReview.dataset.state, 'success');

  await elements.refreshBatchesBtn.listeners.click();
  assert.strictEqual(refreshCount, 1);

  await elements.submitBatchBtn.listeners.click();
  assert.strictEqual(apiCalls.length, 1);
  assert.strictEqual(apiCalls[0].path, '/dashboard/batches');
  assert.strictEqual(apiCalls[0].options.method, 'POST');
  assert.deepStrictEqual(JSON.parse(apiCalls[0].options.body), {
    version: '1',
    source: { type: 'stored', id: 'src_1' },
    items: [{ data: { customer: { name: 'Ada' } } }],
    options: { mergeOutput: true },
  });
  assert.strictEqual(elements.batchesStatus.dataset.state, 'success');
  assert.strictEqual(refreshCount, 2);
});

test('renderDashboard updates quota progress bar level for normal, warn, and full usage', () => {
  const quotaBar = { max: 0, value: 0, dataset: {} };
  const elements = {
    quotaProgressBar: quotaBar,
    pdfsToday: { textContent: '' },
    monthlyUsage: { textContent: '' },
    quotaDetail: { textContent: '' },
    dailyActivityDetail: { textContent: '' },
  };
  global.document = { getElementById: (id) => elements[id] || null };
  global.renderBillingView = () => {};
  global.renderLogs = () => {};
  global.renderRecentActivity = () => {};

  appModule.renderDashboard({ usage: { usedThisMonth: 50, quota: 100, remaining: 50, pdfsToday: 1 }, billing: { status: 'free', plan: 'Free' }, logs: [] });
  assert.strictEqual(quotaBar.value, 50);
  assert.strictEqual(quotaBar.dataset.level, '');

  appModule.renderDashboard({ usage: { usedThisMonth: 85, quota: 100, remaining: 15, pdfsToday: 1 }, billing: { status: 'free', plan: 'Free' }, logs: [] });
  assert.strictEqual(quotaBar.value, 85);
  assert.strictEqual(quotaBar.dataset.level, 'warn');

  appModule.renderDashboard({ usage: { usedThisMonth: 120, quota: 100, remaining: 0, pdfsToday: 1 }, billing: { status: 'free', plan: 'Free' }, logs: [] });
  assert.strictEqual(quotaBar.value, 100);
  assert.strictEqual(quotaBar.dataset.level, 'full');
});

test('setDashboardView updates breadcrumb and toggles header action visibility', () => {
  const headerOverview = { dataset: { headerFor: 'overview' }, hidden: false };
  const headerSources = { dataset: { headerFor: 'sources' }, hidden: true };
  const headerLogs = { dataset: { headerFor: 'logs' }, hidden: true };
  const elements = {
    dashboardPageKicker: { textContent: '', hidden: false },
    dashboardPageTitle: { textContent: '' },
    dashboardPageDescription: { textContent: '', hidden: false },
    dashboardBreadcrumbView: { textContent: '' },
  };

  global.document = {
    documentElement: { dataset: {} },
    body: { dataset: {} },
    title: '',
    getElementById: (id) => elements[id] || null,
    querySelectorAll: (sel) => {
      if (sel === '[data-header-for]') return [headerOverview, headerSources, headerLogs];
      return [];
    },
  };

  routerModule.setDashboardView('logs');
  assert.strictEqual(elements.dashboardBreadcrumbView.textContent, 'Activity');
  assert.strictEqual(elements.dashboardPageKicker.textContent, 'Manage');
  assert.ok(elements.dashboardPageDescription.textContent.length > 0);
  assert.strictEqual(headerOverview.hidden, true);
  assert.strictEqual(headerSources.hidden, true);
  assert.strictEqual(headerLogs.hidden, false);
});

test('renderKeys updates overviewKeyCount and overviewKeyDetail', () => {
  const elements = {
    keysList: { replaceChildren() {} },
    overviewKeyCount: { textContent: '' },
    overviewKeyDetail: { textContent: '' },
  };
  global.document = {
    getElementById: (id) => elements[id] || null,
    createElement: (tag) => ({
      tagName: tag.toUpperCase(),
      textContent: '',
      className: '',
      type: '',
      disabled: false,
      attributes: {},
      setAttribute(k, v) { this.attributes[k] = v; },
      addEventListener() {},
      append() {},
      appendChild() {},
    }),
  };
  global.renderTable = () => {};

  keysModule.renderKeys([
    { keyId: 'k1', name: 'Prod', isActive: true },
    { keyId: 'k2', name: 'Old', isActive: false },
  ]);
  assert.strictEqual(elements.overviewKeyCount.textContent, '1');
  assert.strictEqual(elements.overviewKeyDetail.textContent, 'Active server key');

  keysModule.renderKeys([
    { keyId: 'k1', name: 'Prod', isActive: true },
    { keyId: 'k3', name: 'Stage', isActive: true },
  ]);
  assert.strictEqual(elements.overviewKeyCount.textContent, '2');
  assert.strictEqual(elements.overviewKeyDetail.textContent, 'Active server keys');
});

test('setNotice mirrors message and state into bottombar statusbar elements', () => {
  const sink = { textContent: '', dataset: {}, hidden: true };
  const dashboardStatusbar = { hidden: true, dataset: {} };
  const statusbarMessage = {
    dataset: {},
    title: '',
    children: [],
    replaceChildren(...nodes) {
      this.children = nodes;
    },
  };
  const statusbarDot = { className: 'dot ok' };
  const statusbarLabel = { textContent: '' };
  const elements = { dashboardStatusbar, statusbarMessage, statusbarDot, statusbarLabel };

  global.document = {
    getElementById: (id) => elements[id] || null,
    createElement: (tag) => ({ tagName: tag.toUpperCase(), textContent: '' }),
  };

  appModule.setNotice(sink, 'Could not save template.', 'error');
  assert.strictEqual(sink.textContent, 'Could not save template.');
  assert.strictEqual(sink.dataset.state, 'error');
  assert.strictEqual(sink.hidden, false);
  assert.strictEqual(dashboardStatusbar.hidden, false);
  assert.strictEqual(dashboardStatusbar.dataset.state, 'error');
  assert.strictEqual(statusbarMessage.dataset.state, 'error');
  assert.strictEqual(statusbarMessage.children[0].textContent, 'Could not save template.');
  assert.strictEqual(statusbarDot.className, 'dot er');
  assert.strictEqual(statusbarLabel.textContent, 'ERROR');

  appModule.setNotice(sink, '');
  assert.strictEqual(sink.hidden, true);
  assert.strictEqual(dashboardStatusbar.hidden, true);
  assert.strictEqual(dashboardStatusbar.dataset.state, '');
  assert.strictEqual(statusbarMessage.children.length, 0);
  assert.strictEqual(statusbarDot.className, 'dot ok pulse');
  assert.strictEqual(statusbarLabel.textContent, '');
});

test('dashboard statusbar HTML is hidden by default, dismissible, and free of ambient info', () => {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');

  assert.match(html, /<footer id="dashboardStatusbar" class="statusbar" hidden>/);
  assert.match(html, /id="statusbarDismissBtn"/);
  assert.ok(!html.includes('data-sb-vp'), 'should not include data-sb-vp');
  assert.ok(!html.includes('data-sb-scheme'), 'should not include data-sb-scheme');
  assert.ok(!html.includes('data-sb-clock'), 'should not include data-sb-clock');
  assert.ok(!html.includes('rpdf-sb-links'), 'should not include rpdf-sb-links');
});
