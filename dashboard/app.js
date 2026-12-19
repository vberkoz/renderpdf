const API_URL = '/api/v1';
const IS_LOCAL_PREVIEW =
  typeof window !== 'undefined' &&
  (window.location.protocol === 'file:' ||
    (['localhost', '127.0.0.1'].includes(window.location.hostname) &&
      !window.localStorage?.getItem('id_token')));

const browserWindow = typeof window !== 'undefined' ? window : globalThis;

function decodeTokenPayload(token) {
  try {
    const encodedPayload = token.split('.')[1];
    const base64 = encodedPayload.replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(
      decodeURIComponent(
        atob(base64)
          .split('')
          .map((character) => `%${character.charCodeAt(0).toString(16).padStart(2, '0')}`)
          .join('')
      )
    );
  } catch (error) {
    return null;
  }
}

function clearSession() {
  if (typeof localStorage !== 'undefined') {
    localStorage.removeItem('id_token');
    localStorage.removeItem('access_token');
  }
}

function checkAuth() {
  if (IS_LOCAL_PREVIEW) return true;

  const idToken = typeof localStorage !== 'undefined' ? localStorage.getItem('id_token') : null;
  const payload = idToken ? decodeTokenPayload(idToken) : null;

  if (!payload || (payload.exp && payload.exp * 1000 <= Date.now())) {
    clearSession();
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.style.display = 'none';
    }
    if (typeof window !== 'undefined' && window.location) {
      const loc = window.location;
      const currentPath =
        (loc.pathname || '') + (loc.search || '') + (loc.hash || '');
      if (typeof localStorage !== 'undefined' && currentPath && currentPath !== '/app/login') {
        localStorage.setItem('post_login_redirect', currentPath);
      }
      if (typeof loc.replace === 'function') {
        loc.replace('/app/login');
      } else {
        loc.href = '/app/login';
      }
    }
    return false;
  }

  return true;
}

async function apiRequest(path, options = {}) {
  const response = await fetch(`${API_URL}${path}`, options);

  if (response.status === 401) {
    clearSession();
    if (typeof window !== 'undefined' && window.location) {
      try {
        const loc = window.location;
        localStorage.setItem('post_login_redirect', (loc.pathname || '') + (loc.search || ''));
      } catch (error) {}
      window.location.href = '/app/login';
    }
    throw new Error('Your session has expired');
  }

  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const payload = await response.json();
      message = payload.error || payload.message || message;
      if (payload.code) message = `${message} [${payload.code}]`;
    } catch (error) {}
    throw new Error(message);
  }

  if (response.status === 204) return null;
  return response.json();
}

function authHeaders() {
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem('id_token') : null;
  return {
    Authorization: token ? `Bearer ${token}` : '',
    'Content-Type': 'application/json',
  };
}

browserWindow.apiRequest = apiRequest;
browserWindow.authHeaders = authHeaders;
browserWindow.setSelectOptions = function setSelectOptions(selectId, groups, selectedValue) {
  const select = typeof document !== 'undefined' ? document.getElementById(selectId) : null;
  if (!select || typeof select.replaceChildren !== 'function') return;
  select.replaceChildren(
    ...(groups || []).map((g) => {
      const og = document.createElement('optgroup');
      og.label = g.label;
      for (const opt of g.options || []) {
        const o = document.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        og.appendChild(o);
      }
      return og;
    })
  );
  if (selectedValue !== undefined && selectedValue !== null) select.value = selectedValue;
  if (
    !select.hasAttribute('data-no-custom') &&
    typeof window !== 'undefined' &&
    window.DS?.upgradeSelects &&
    select.parentElement
  ) {
    window.DS.upgradeSelects(select.parentElement);
  }
};

function setStatusbarMessage(message = '', state = '', actionNode = null) {
  if (typeof document === 'undefined') return;
  const barEl = document.getElementById('dashboardStatusbar');
  const msgEl = document.getElementById('statusbarMessage');
  const dotEl = document.getElementById('statusbarDot');
  const labelEl = document.getElementById('statusbarLabel');
  const text = String(message || '').trim();

  if (barEl) {
    barEl.hidden = !text;
    if (barEl.dataset) barEl.dataset.state = text ? state || '' : '';
  }

  if (dotEl) {
    if (!text) {
      dotEl.className = 'dot ok pulse';
    } else if (state === 'error') {
      dotEl.className = 'dot er';
    } else if (state === 'warning') {
      dotEl.className = 'dot wn';
    } else if (state === 'pending') {
      dotEl.className = 'dot in pulse';
    } else {
      dotEl.className = 'dot ok';
    }
  }

  if (labelEl) {
    if (!text) labelEl.textContent = '';
    else if (state === 'error') labelEl.textContent = 'ERROR';
    else if (state === 'warning') labelEl.textContent = 'WARN';
    else if (state === 'pending') labelEl.textContent = 'WORKING';
    else labelEl.textContent = 'OK';
  }

  if (msgEl) {
    if (msgEl.dataset) msgEl.dataset.state = text ? state || '' : '';
    msgEl.title = text;
    if (typeof msgEl.replaceChildren === 'function') {
      if (!text) {
        msgEl.replaceChildren();
      } else {
        const span = document.createElement('span');
        span.textContent = text;
        if (actionNode) msgEl.replaceChildren(span, actionNode);
        else msgEl.replaceChildren(span);
      }
    } else {
      msgEl.textContent = text;
    }
  }
}

browserWindow.setStatusbarMessage = setStatusbarMessage;

function setNotice(element, message = '', state = '') {
  if (element) {
    element.textContent = message;
    if (element.dataset) element.dataset.state = state;
    element.hidden = !message;
  }
  setStatusbarMessage(message, state);
}

function setButtonPending(button, pending, pendingLabel) {
  if (!button) return;
  if (pending) {
    button.dataset.originalText = button.textContent;
    button.textContent = pendingLabel || 'Working...';
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    if (typeof button.setAttribute === 'function') button.setAttribute('data-no-loading', '');
    if (button.classList && typeof button.classList.add === 'function') button.classList.add('is-processing');
  } else {
    button.textContent = button.dataset.originalText || button.textContent;
    button.disabled = false;
    button.removeAttribute('aria-busy');
    if (typeof button.removeAttribute === 'function') button.removeAttribute('data-no-loading');
    if (button.classList && typeof button.classList.remove === 'function') button.classList.remove('is-processing');
  }
}

let currentBilling =
  (typeof window !== 'undefined' && window.currentBilling) || { status: 'free', tier: 'free' };

function dashboardTemplateRequest(path, options = {}) {
  return apiRequest(path, {
    ...options,
    headers: {
      ...authHeaders(),
      ...(options.headers || {}),
    },
  });
}

browserWindow.managedRequest = dashboardTemplateRequest;

function loadDashboard(options = {}) {
  const req = (typeof globalThis !== 'undefined' && globalThis.apiRequest) || apiRequest;
  const hdrs = (typeof globalThis !== 'undefined' && globalThis.authHeaders) || authHeaders;
  const params = new URLSearchParams();
  if (options && options.limit != null) params.set('limit', String(options.limit));
  if (options && options.cursor != null && options.cursor !== '') {
    params.set('cursor', String(options.cursor));
  }
  if (options && options.status && options.status !== 'all') {
    params.set('status', String(options.status));
  }
  if (options && options.sort && options.sort !== 'newest') {
    params.set('sort', String(options.sort));
  }
  const qs = params.toString();
  return req(qs ? `/dashboard?${qs}` : '/dashboard', {
    headers: hdrs(),
  });
}

browserWindow.loadDashboard = loadDashboard;

function formatCount(value) {
  return new Intl.NumberFormat('en-US').format(Number(value) || 0);
}

function renderDashboard(data) {
  const usage = data.usage || {};
  const billing = data.billing || { status: 'free', plan: 'Free' };
  currentBilling = billing;
  if (typeof window !== 'undefined') {
    window.currentBilling = billing;
  }

  const pdfsToday = document.getElementById('pdfsToday');
  const monthlyUsage = document.getElementById('monthlyUsage');
  const quotaDetail = document.getElementById('quotaDetail');
  const dailyActivityDetail = document.getElementById('dailyActivityDetail');
  const quotaProgressBar = document.getElementById('quotaProgressBar');
  const overviewPlanName = document.getElementById('overviewPlanName');
  const overviewPlanDetail = document.getElementById('overviewPlanDetail');

  const used = Number(usage.usedThisMonth ?? 0);
  const quota = Number(usage.quota ?? 0);
  const remaining = Number(usage.remaining ?? 0);
  const pct = quota > 0 ? Math.min(100, Math.round((used / quota) * 100)) : 0;

  if (pdfsToday) pdfsToday.textContent = formatCount(usage.pdfsToday ?? 0);
  if (monthlyUsage)
    monthlyUsage.textContent = `${formatCount(used)} of ${formatCount(quota)}`;
  if (quotaDetail)
    quotaDetail.textContent = `${formatCount(remaining)} remaining this month`;
  if (dailyActivityDetail)
    dailyActivityDetail.textContent = usage.failedToday
      ? `${formatCount(usage.failedToday)} failed`
      : 'No failed renders';
  if (quotaProgressBar) {
    quotaProgressBar.max = 100;
    quotaProgressBar.value = pct;
    if (quotaProgressBar.dataset) {
      quotaProgressBar.dataset.level = pct >= 100 ? 'full' : pct >= 80 ? 'warn' : '';
    }
  }
  if (overviewPlanName) overviewPlanName.textContent = billing.plan || 'Free';
  if (overviewPlanDetail) {
    overviewPlanDetail.textContent =
      typeof formatBillingDetail === 'function'
        ? formatBillingDetail(billing)
        : billing.status && billing.status !== 'free'
          ? billing.status.replace(/_/g, ' ')
          : 'Monthly capacity';
  }

  if (typeof renderBillingView === 'function') {
    renderBillingView(billing, usage);
  }

  if (typeof renderLogs === 'function') {
    renderLogs(data.logs, data.logsPagination);
  }
  if (typeof renderRecentActivity === 'function') {
    renderRecentActivity(data.logs);
  }
}

let refreshDashboardPromise = null;

async function refreshDashboard(preserveNotice = false) {
  if (refreshDashboardPromise) return refreshDashboardPromise;
  const billingStatus = typeof document !== 'undefined' ? document.getElementById('billingStatus') : null;
  const existingRetry =
    billingStatus && typeof billingStatus.querySelector === 'function'
      ? billingStatus.querySelector('[data-action="retry-dashboard"]')
      : null;
  if (existingRetry) {
    existingRetry.disabled = true;
    existingRetry.setAttribute('aria-busy', 'true');
    if (typeof existingRetry.setAttribute === 'function') existingRetry.setAttribute('data-no-loading', '');
    if (existingRetry.classList && typeof existingRetry.classList.add === 'function') {
      existingRetry.classList.add('is-processing');
    }
  }
  refreshDashboardPromise = (async () => {
    try {
      const loadFn = (typeof globalThis !== 'undefined' && globalThis.loadDashboard) || loadDashboard;
      const renderFn = (typeof globalThis !== 'undefined' && globalThis.renderDashboard) || renderDashboard;
      renderFn(await loadFn());
      if (!preserveNotice) setNotice(billingStatus);
      else if (existingRetry && typeof existingRetry.remove === 'function') existingRetry.remove();
    } catch (error) {
      setNotice(billingStatus, `Could not load dashboard data. ${error.message}`, 'error');
      if (
        billingStatus &&
        typeof document !== 'undefined' &&
        typeof document.createElement === 'function' &&
        typeof billingStatus.appendChild === 'function'
      ) {
        const createRetry = () => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'dashboard-button dashboard-button-secondary dashboard-notice-retry';
          if (btn.dataset) btn.dataset.action = 'retry-dashboard';
          btn.textContent = 'Retry';
          if (typeof btn.addEventListener === 'function') {
            btn.addEventListener('click', async () => {
              btn.disabled = true;
              if (typeof btn.setAttribute === 'function') {
                btn.setAttribute('aria-busy', 'true');
                btn.setAttribute('data-no-loading', '');
              }
              if (btn.classList && typeof btn.classList.add === 'function') {
                btn.classList.add('is-processing');
              }
              await refreshDashboard();
            });
          }
          return btn;
        };
        billingStatus.appendChild(createRetry());
        if (typeof document.getElementById('statusbarMessage')?.replaceChildren === 'function') {
          setStatusbarMessage(`Could not load dashboard data. ${error.message}`, 'error', createRetry());
        }
      }
      const recentActivityList = typeof document !== 'undefined' ? document.getElementById('recentActivityList') : null;
      if (recentActivityList) {
        recentActivityList.innerHTML = '<p class="empty-state">Could not load recent activity. Please try again later.</p>';
      }
    } finally {
      refreshDashboardPromise = null;
    }
  })();
  return refreshDashboardPromise;
}

browserWindow.refreshDashboard = refreshDashboard;

// ─── DOM INITIALIZATION ───────────────────────────────────────────────────────

if (typeof window !== 'undefined' && typeof document !== 'undefined' && checkAuth()) {
  document.querySelectorAll('label[role="button"][for]').forEach((label) => {
    label.addEventListener('keydown', (event) => {
      if (!['Enter', ' '].includes(event.key)) return;
      event.preventDefault();
      document.getElementById(label.htmlFor)?.click();
    });
  });

  if (typeof initializeDashboardNavigation === 'function') {
    initializeDashboardNavigation();
  }

  // Settings view: Color Scheme & Visual Preset
  const settingsSchemeSeg = document.getElementById('settingsSchemeSeg');
  const settingsPresetGrid = document.getElementById('settingsPresetGrid');
  if (settingsSchemeSeg && window.DS?.theme) {
    const syncScheme = (scheme) => {
      settingsSchemeSeg.querySelectorAll('button[value]').forEach((btn) => {
        btn.setAttribute('aria-pressed', String(btn.value === scheme));
      });
    };
    syncScheme(DS.theme.get());
    settingsSchemeSeg.addEventListener('seg', (event) => {
      if (event.detail) DS.theme.set(event.detail);
    });
    document.addEventListener('ds:theme', (event) => {
      syncScheme(event.detail?.scheme || DS.theme.get());
    });
  }
  if (settingsPresetGrid && window.DS?.preset) {
    const renderPresets = () => {
      const current = DS.preset.get();
      settingsPresetGrid.replaceChildren(
        ...DS.preset.list.map((p) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'btn';
          btn.dataset.presetId = p.id;
          btn.setAttribute('aria-pressed', String(p.id === current));
          const sw = document.createElement('span');
          sw.className = 'ds-swatch';
          sw.style.setProperty('--sw', p.swatch);
          const lbl = document.createElement('span');
          lbl.textContent = p.label;
          btn.append(sw, lbl);
          btn.addEventListener('click', () => DS.preset.set(p.id));
          return btn;
        })
      );
    };
    renderPresets();
    document.addEventListener('ds:preset', () => {
      const current = DS.preset.get();
      settingsPresetGrid.querySelectorAll('button[data-preset-id]').forEach((btn) => {
        btn.setAttribute('aria-pressed', String(btn.dataset.presetId === current));
      });
    });
  }

  const generateButton = document.getElementById('generateKeyBtn');
  const keysStatus = document.getElementById('keysStatus');
  const templatesStatus = document.getElementById('templatesStatus');
  const templatePickerInput = document.getElementById('templatePickerInput');
  const createRenderModeInput = document.getElementById('createRenderModeInput');
  const documentJsonStatus = document.getElementById('documentJsonStatus');

  if (typeof initializeTemplateCodeEditor === 'function') {
    initializeTemplateCodeEditor('templateHtmlInput', 'htmlmixed');
    initializeTemplateCodeEditor('templateVariablesInput', 'application/json');
    initializeTemplateCodeEditor('documentJsonInput', 'application/json');
    initializeTemplateCodeEditor('documentMarkdownInput', 'markdown');
    initializeTemplateCodeEditor('documentMarkdownSettingsInput', 'application/json');
  }

  if (createRenderModeInput && typeof setCreateRenderMode === 'function') {
    setCreateRenderMode(createRenderModeInput.value);
  }

  let savedTemplates = new Map();
  let starterTemplates = new Map();

  function setSavedTemplatesState(templates, starters) {
    savedTemplates = new Map((templates || []).map((template) => [template.id, template]));
    starterTemplates = new Map((starters || []).map((template) => [template.type, template]));
  }
  window.setSavedTemplatesState = setSavedTemplatesState;

  async function openStoredTemplate(summary) {
    try {
      if (typeof getStoredTemplate === 'function') {
        const template = await getStoredTemplate(summary.id);
        if (typeof populateTemplateEditor === 'function') {
          populateTemplateEditor(template, `saved:${template.id}`);
        }
      }
      setNotice(templatesStatus);
    } catch (error) {
      setNotice(templatesStatus, `Could not load template. ${error.message}`, 'error');
    }
  }
  window.openStoredTemplate = openStoredTemplate;

  async function loadTemplates(selectedValue = templatePickerInput?.value) {
    if (!templatePickerInput || typeof listTemplates !== 'function') return;
    try {
      const data = await listTemplates();
      savedTemplates = new Map((data.templates || []).map((template) => [template.id, template]));
      starterTemplates = new Map(
        (data.starters || []).map((template) => [template.type, template])
      );
      const groups = [
        {
          label: 'Custom templates',
          options: [
            { value: 'new', label: 'Blank custom template' },
            ...(data.templates || []).map((template) => ({
              value: `saved:${template.id}`,
              label: template.name,
            })),
          ],
        },
        {
          label: 'Starter templates',
          options: (data.starters || []).map((template) => ({
            value: `starter:${template.type}`,
            label: `${template.name} starter`,
          })),
        },
      ];
      templatePickerInput.replaceChildren(
        ...groups.map((g) => {
          const og = document.createElement('optgroup');
          og.label = g.label;
          for (const opt of g.options) {
            const o = document.createElement('option');
            o.value = opt.value;
            o.textContent = opt.label;
            og.appendChild(o);
          }
          return og;
        })
      );
      if (selectedValue && templatePickerInput.value !== selectedValue) {
        window._syncingTemplatePicker = true;
        try {
          templatePickerInput.value = selectedValue;
        } finally {
          window._syncingTemplatePicker = false;
        }
      }
      if (
        !templatePickerInput.hasAttribute('data-no-custom') &&
        window.DS?.upgradeSelects &&
        templatePickerInput.parentElement
      ) {
        DS.upgradeSelects(templatePickerInput.parentElement);
      }
      setNotice(templatesStatus);
    } catch (error) {
      setNotice(templatesStatus, `Could not load templates. ${error.message}`, 'error');
    }
  }

  window.loadTemplates = loadTemplates;

  if (IS_LOCAL_PREVIEW) {
    if (typeof renderKeys === 'function') renderKeys([]);
    if (typeof setSavedSourceInventory === 'function') {
      setSavedSourceInventory([], '');
    }
    if (typeof renderBatchJobs === 'function') renderBatchJobs([]);
    if (typeof renderManagerEmpty === 'function') {
      renderManagerEmpty(
        document.getElementById('templatesManager'),
        'No templates yet',
        'Create a reusable layout for individual PDFs.',
        { label: 'Create template', href: '/app/?view=create-render', view: 'create-render' }
      );
      renderManagerEmpty(
        document.getElementById('sourcesManager'),
        'No saved sources yet',
        'Save a document definition for repeat renders and batches.',
        { label: 'Create PDF', href: '/app/?view=create-render', view: 'create-render' }
      );
      renderManagerEmpty(
        document.getElementById('filesManager'),
        'No private files yet',
        'Uploaded packages and rendered PDFs will appear here.',
        { label: 'Create PDF', href: '/app/?view=create-render', view: 'create-render' }
      );
    }
    renderDashboard({
      usage: { usedThisMonth: 0, quota: 25, remaining: 25, pdfsToday: 0 },
      billing: { status: 'free', plan: 'Free' },
      logs: [],
    });
  } else {
    if (typeof loadKeys === 'function') loadKeys();
    loadTemplates();
    if (typeof loadSavedSources === 'function') loadSavedSources();
    refreshDashboard();
  }

  if (typeof resetTemplateEditor === 'function') resetTemplateEditor();
  if (typeof loadDocumentEditorSample === 'function') {
    loadDocumentEditorSample('html');
    loadDocumentEditorSample('markdown');
  }
  if (typeof setDocumentEditorMode === 'function') setDocumentEditorMode('html');
  if (typeof previewDocumentJson === 'function') {
    try {
      previewDocumentJson();
    } catch (previewError) {
      console.warn('Initial document preview deferred:', previewError);
    }
  }

  if (typeof initQuickstartModal === 'function') initQuickstartModal();
  if (typeof initBillingListeners === 'function') initBillingListeners();
  if (typeof initializeLogExplorer === 'function') initializeLogExplorer();
  if (typeof initBatchesFeature === 'function') initBatchesFeature();

  const mergeFeature = typeof initMergeFeature === 'function' ? initMergeFeature() : null;
  if (!IS_LOCAL_PREVIEW) {
    const initialView = window.activeDashboardView || 'overview';
    if (['sources', 'files', 'batches', 'merge'].includes(initialView)) {
      if (typeof refreshManagers === 'function') refreshManagers();
      if (initialView === 'merge' && mergeFeature?.loadMergeFiles) mergeFeature.loadMergeFiles();
    }
  }
  if (typeof initCreateRenderHandlers === 'function') {
    initCreateRenderHandlers({
      loadTemplates,
      isLocalPreview: IS_LOCAL_PREVIEW,
    });
  }

  document.getElementById('copyOverviewDefaultKeyBtn')?.addEventListener('click', (event) => {
    const key = document.getElementById('overviewDefaultKeyValue')?.textContent?.trim();
    if (key && typeof copyToClipboard === 'function') copyToClipboard(key, event.currentTarget, 'Copy Key');
  });

  document.getElementById('dismissOverviewDefaultKeyBtn')?.addEventListener('click', () => {
    const card = document.getElementById('overviewDefaultKeyCard');
    if (card) card.hidden = true;
  });

  document.getElementById('copyNewKeyBtn')?.addEventListener('click', (event) => {
    const key = document.getElementById('newKeyValue')?.textContent?.trim();
    if (key && typeof copyToClipboard === 'function') copyToClipboard(key, event.currentTarget, 'Copy Key');
  });

  if (generateButton) {
    generateButton.addEventListener('click', async () => {
      setButtonPending(generateButton, true, 'Creating key...');
      setNotice(keysStatus);
      try {
        if (typeof generateKey === 'function') {
          const data = await generateKey();
          if (typeof showNewlyGeneratedKey === 'function') showNewlyGeneratedKey(data, false);
          const keysContainer = document.getElementById('keysList');
          const existingKeys = Array.isArray(browserWindow.currentKeys) ? browserWindow.currentKeys : [];
          const hasRenderedRows = Boolean(
            keysContainer &&
              typeof keysContainer.querySelector === 'function' &&
              keysContainer.querySelector('tbody tr')
          );
          if (
            data &&
            data.keyId &&
            existingKeys.length > 0 &&
            hasRenderedRows &&
            typeof renderKeys === 'function'
          ) {
            renderKeys([
              {
                keyId: data.keyId,
                name: data.name || 'Default API Key',
                createdAt: data.createdAt || Math.floor(Date.now() / 1000),
                lastUsed: data.lastUsed || null,
                isActive: true,
              },
              ...existingKeys,
            ]);
          } else if (typeof loadKeys === 'function') {
            await loadKeys();
          }
        }
      } catch (error) {
        setNotice(keysStatus, `Could not create an API key. ${error.message}`, 'error');
      } finally {
        setButtonPending(generateButton, false);
      }
    });
  }

  if (templatePickerInput) {
    let isHandlingTemplateChange = false;
    templatePickerInput.addEventListener('change', async () => {
      if (window._syncingTemplatePicker || isHandlingTemplateChange) return;
      isHandlingTemplateChange = true;
      try {
        const [kind, value] = templatePickerInput.value.split(':', 2);
        if (kind === 'new') {
          if (typeof resetTemplateEditor === 'function') resetTemplateEditor();
          setNotice(templatesStatus);
        } else if (kind === 'starter') {
          const starter = starterTemplates.get(value);
          if (starter) {
            if (typeof populateTemplateEditor === 'function') {
              populateTemplateEditor({ ...starter, id: '' }, templatePickerInput.value);
            }
            setNotice(
              templatesStatus,
              `Loaded the ${starter.name} starter. Save it to create your editable copy.`,
              'success'
            );
          }
        } else if (kind === 'saved') {
          const template = savedTemplates.get(value);
          if (template) await openStoredTemplate(template);
        }
      } finally {
        isHandlingTemplateChange = false;
      }
    });
  }

  document.querySelectorAll('[data-source-choice]').forEach((choice) => {
    choice.addEventListener('click', () => {
      const nextMode = choice.dataset.sourceChoice;
      if (!nextMode || nextMode === createRenderModeInput?.value) return;
      if (createRenderModeInput) createRenderModeInput.value = nextMode;
      if (typeof setCreateRenderMode === 'function') setCreateRenderMode(nextMode, true);
      if (nextMode === 'html' || nextMode === 'markdown') {
        try {
          if (typeof previewDocumentJson === 'function') previewDocumentJson();
          setNotice(
            documentJsonStatus,
            `Loaded the ${nextMode === 'markdown' ? 'Markdown' : 'HTML/CSS JSON'} sample.`,
            'success'
          );
        } catch (error) {
          setNotice(documentJsonStatus, error.message, 'error');
        }
      }
    });
  });

  document.getElementById('storedSourcePickerInput')?.addEventListener('change', () => {
    if (typeof selectStoredSource === 'function') {
      selectStoredSource(document.getElementById('storedSourcePickerInput').value);
    }
  });

  document.getElementById('statusbarDismissBtn')?.addEventListener('click', () => {
    setStatusbarMessage('');
  });

  document.addEventListener('dashboardviewchange', (event) => {
    setStatusbarMessage('');
    const curView = event?.detail?.view || window.activeDashboardView || 'overview';
    if (['sources', 'files', 'batches', 'merge'].includes(curView)) {
      if (typeof refreshManagers === 'function') refreshManagers();
      if (curView === 'merge' && mergeFeature?.loadMergeFiles) mergeFeature.loadMergeFiles();
    }
  });

  ['logoutBtn', 'mobileLogoutBtn'].forEach((btnId) => {
    const btn = document.getElementById(btnId);
    if (btn) {
      btn.addEventListener('click', (event) => {
        event.preventDefault();
        clearSession();
        const h = (window.location.hostname || '').toLowerCase();
        if (h === 'renderpdf.vberkoz.com') {
          window.location.href = 'https://renderpdf-auth-653268860643.auth.us-east-1.amazoncognito.com/logout?client_id=78pkhoj4ml959gb80coslgm42t&logout_uri=https%3A%2F%2Frenderpdf.vberkoz.com%2Fapp%2F';
        } else {
          window.location.href = '/app/login';
        }
      });
    }
  });
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    loadDashboard,
    renderDashboard,
    refreshDashboard,
    dashboardTemplateRequest,
    decodeTokenPayload,
    clearSession,
    checkAuth,
    setNotice,
    setStatusbarMessage,
    setButtonPending,
  };
}
