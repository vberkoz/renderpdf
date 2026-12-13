(function (global) {
  'use strict';

  const dashboardViewNames = new Set([
    'overview',
    'create-render',
    'merge',
    'keys',
    'billing',
    'sources',
    'files',
    'batches',
    'logs',
    'settings',
  ]);

  const requestedDashboardView =
    typeof window !== 'undefined' && window.location?.search
      ? new URLSearchParams(window.location.search).get('view')
      : null;

  let activeDashboardView = dashboardViewNames.has(requestedDashboardView)
    ? requestedDashboardView
    : 'overview';

  const dashboardPageContexts = {
    overview: {
      kicker: 'Workspace',
      title: 'Home',
      description: 'Your PDF activity, capacity, and next steps.',
    },
    'create-render': {
      kicker: 'Workspace',
      title: 'Create a PDF',
      description: 'Start with a template, saved source, or inline document, then render a PDF.',
    },
    merge: {
      kicker: 'Workspace',
      title: 'Merge PDFs',
      description: 'Concatenate multiple rendered PDFs into a single unified document with continuous page numbers.',
    },
    sources: {
      kicker: 'Manage',
      title: 'Saved sources',
      description:
        'Choose and manage templates alongside reusable document definitions for future renders and batches.',
    },
    files: {
      kicker: 'Manage',
      title: 'Files',
      description: 'Browse rendered PDFs and uploaded ZIP asset packages in private storage.',
    },
    batches: {
      kicker: 'Manage',
      title: 'Batch jobs',
      description: 'Monitor queued batch jobs or submit a new bulk render from a saved source.',
    },
    logs: {
      kicker: 'Manage',
      title: 'Activity',
      description: 'Review authenticated PDF render requests, statuses, and errors.',
    },
    keys: {
      kicker: 'Account',
      title: 'API Keys',
      description:
        'Create credentials for trusted server-side use, then store each key securely and revoke keys you no longer need.',
    },
    billing: {
      kicker: 'Account',
      title: 'Plan and billing',
      description: 'Review your current PDF capacity and manage your subscription.',
    },
    settings: {
      kicker: 'Preferences',
      title: 'Settings',
      description: 'Configure color scheme and visual preset.',
    },
  };

  function setDashboardPageContext(view) {
    const context = dashboardPageContexts[view] || dashboardPageContexts.overview;
    const kicker = document.getElementById('dashboardPageKicker');
    const title = document.getElementById('dashboardPageTitle');
    const description = document.getElementById('dashboardPageDescription');
    const breadcrumbView = document.getElementById('dashboardBreadcrumbView');
    if (kicker) {
      kicker.textContent = context.kicker;
      kicker.hidden = !context.kicker;
    }
    if (title) title.textContent = context.title;
    if (description) {
      description.textContent = context.description;
      description.hidden = !context.description;
    }
    if (breadcrumbView) breadcrumbView.textContent = context.title;
    if (typeof document.querySelectorAll === 'function') {
      document.querySelectorAll('[data-header-for]').forEach((el) => {
        el.hidden = el.dataset.headerFor !== view;
      });
    }
  }

  function setDashboardView(view, { history = 'none', focus = false } = {}) {
    const nextView = dashboardViewNames.has(view) ? view : 'overview';
    activeDashboardView = nextView;
    global.activeDashboardView = nextView;
    if (document.documentElement) document.documentElement.dataset.dashboardCurrentView = nextView;
    if (document.body) document.body.dataset.dashboardCurrentView = nextView;

    document.querySelectorAll('[data-dashboard-view]').forEach((panel) => {
      panel.hidden = panel.dataset.dashboardView !== nextView;
    });
    document.querySelectorAll('[data-dashboard-nav]').forEach((item) => {
      const isActive = item.dataset.dashboardNav === nextView;
      item.classList.toggle('is-active', isActive);
      item.toggleAttribute('aria-current', isActive);
      if (isActive) item.setAttribute('aria-current', 'page');
    });
    setDashboardPageContext(nextView);
    if (dashboardPageContexts[nextView]) {
      document.title = `RenderPDF | ${dashboardPageContexts[nextView].title}`;
    }

    if (history !== 'none' && typeof window !== 'undefined' && window.location) {
      const url = new URL(window.location.href);
      url.searchParams.set('view', nextView);
      url.hash = '';
      window.history[history === 'replace' ? 'replaceState' : 'pushState']({}, '', url);
    }
    if (focus && typeof window !== 'undefined') {
      if (document.documentElement) delete document.documentElement.dataset.mnav;
      const mainContent = document.getElementById('main-content');
      mainContent?.focus({ preventScroll: true });
      if (mainContent) mainContent.scrollTop = 0;
    }
  }

  function initializeDashboardNavigation() {
    setDashboardView(activeDashboardView);
    document.querySelectorAll('[data-dashboard-nav], [data-dashboard-view-link]').forEach((item) => {
      item.addEventListener('click', (event) => {
        if (
          event.defaultPrevented ||
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        )
          return;
        const url = new URL(item.href, window.location.href);
        if (url.origin !== window.location.origin || url.pathname !== window.location.pathname)
          return;
        const view = item.dataset.dashboardViewLink || url.searchParams.get('view');
        if (!dashboardViewNames.has(view)) return;
        event.preventDefault();
        setDashboardView(view, { history: 'push', focus: true });
        document.dispatchEvent(new CustomEvent('dashboardviewchange', { detail: { view } }));
      });
    });
    window.addEventListener('popstate', () => {
      setDashboardView(new URLSearchParams(window.location.search).get('view') || 'overview', {
        focus: true,
      });
      document.dispatchEvent(
        new CustomEvent('dashboardviewchange', { detail: { view: activeDashboardView } })
      );
    });
  }

  const moduleExports = {
    dashboardViewNames,
    requestedDashboardView,
    activeDashboardView,
    dashboardPageContexts,
    setDashboardPageContext,
    setDashboardView,
    initializeDashboardNavigation,
  };

  global.setDashboardView = setDashboardView;
  global.initializeDashboardNavigation = initializeDashboardNavigation;
  global.dashboardViewNames = dashboardViewNames;

  Object.assign(global, moduleExports);

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = moduleExports;
  }
})(typeof window === 'undefined' ? globalThis : window);
