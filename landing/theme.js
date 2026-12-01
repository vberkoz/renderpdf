(() => {
  const KEY = 'ds-scheme';
  const meta = () => document.querySelector('meta[name="color-scheme"]');
  const set = (v) => {
    const m = meta();
    if (m) m.content = v;
  };
  document.addEventListener('click', (e) => {
    if (!e.target.closest('[data-action="theme"]')) return;
    const next = meta()?.content === 'light' ? 'dark' : 'light';
    set(next);
    try { localStorage.setItem(KEY, next); } catch {}
  });
  window.addEventListener('storage', (e) => {
    if (e.key === KEY && (e.newValue === 'light' || e.newValue === 'dark')) set(e.newValue);
  });

  const initMobileNav = () => {
    const header = document.querySelector('.dashboard-topbar-inner, .topbar, .auth-topbar, .stats-topbar');
    if (!header || header.querySelector('.mobile-nav-btn-right')) return;

    const sectionPanel = document.querySelector('.dashboard-sidebar, .sidebar');
    const isDashboard = Boolean(sectionPanel && sectionPanel.classList.contains('dashboard-sidebar'));
    if (sectionPanel && !sectionPanel.id) {
      sectionPanel.id = 'mobile-left-panel';
    }

    let leftBtn = null;
    let sectionCloseBtn = null;
    if (sectionPanel) {
      leftBtn = document.createElement('button');
      leftBtn.type = 'button';
      leftBtn.className = 'mobile-nav-btn mobile-nav-btn-left';
      leftBtn.setAttribute('aria-label', isDashboard ? 'Open dashboard menu' : 'Open docs menu');
      leftBtn.setAttribute('aria-expanded', 'false');
      leftBtn.setAttribute('aria-controls', sectionPanel.id);
      leftBtn.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/></svg>';
      header.insertBefore(leftBtn, header.firstChild);

      if (!sectionPanel.querySelector('.mobile-nav-section-header')) {
        const sectionHeader = document.createElement('div');
        sectionHeader.className = 'mobile-nav-panel-header mobile-nav-section-header';
        sectionHeader.innerHTML = `<span class="mobile-nav-panel-title">${isDashboard ? 'Dashboard' : 'Documentation'}</span><button type="button" class="mobile-nav-panel-close" aria-label="${isDashboard ? 'Close dashboard menu' : 'Close docs menu'}"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></button>`;
        sectionPanel.insertBefore(sectionHeader, sectionPanel.firstChild);
        sectionCloseBtn = sectionHeader.querySelector('.mobile-nav-panel-close');
      }
    }

    const rightBtn = document.createElement('button');
    rightBtn.type = 'button';
    rightBtn.className = 'mobile-nav-btn mobile-nav-btn-right';
    rightBtn.setAttribute('aria-label', 'Open site menu');
    rightBtn.setAttribute('aria-expanded', 'false');
    rightBtn.setAttribute('aria-controls', 'mobile-right-panel');
    rightBtn.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="4" x2="20" y1="6" y2="6"/><line x1="4" x2="20" y1="12" y2="12"/><line x1="4" x2="20" y1="18" y2="18"/></svg>';
    header.appendChild(rightBtn);

    const backdrop = document.createElement('div');
    backdrop.className = 'mobile-nav-backdrop';
    backdrop.hidden = true;
    backdrop.setAttribute('aria-hidden', 'true');
    document.body.appendChild(backdrop);

    const pathname = window.location.pathname || '/';
    const isHome = pathname === '/' || pathname === '/index.html';
    const isDocs = pathname === '/docs' || pathname.startsWith('/docs/');
    const isApp = pathname === '/app' || pathname.startsWith('/app/');
    const navItems = [
      { label: 'Home', href: '/', current: isHome },
      { label: 'Pricing', href: '/#pricing', current: false },
      { label: 'API docs', href: '/docs/api/', current: isDocs },
      { label: 'Dashboard', href: '/app/', current: isApp },
      { label: 'GitHub', href: 'https://github.com/vberkoz/renderpdf', current: false },
    ];

    const sitePanel = document.createElement('aside');
    sitePanel.id = 'mobile-right-panel';
    sitePanel.className = 'mobile-nav-panel mobile-nav-panel-right';
    sitePanel.setAttribute('aria-label', 'Site navigation');
    sitePanel.hidden = true;
    sitePanel.innerHTML = `
      <div class="mobile-nav-panel-header">
        <span class="mobile-nav-panel-title">Menu</span>
        <button type="button" class="mobile-nav-panel-close" aria-label="Close site menu">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
        </button>
      </div>
      <nav class="mobile-nav-links" aria-label="Site navigation">
        ${navItems.map((item) => `<a href="${item.href}"${item.current ? ' aria-current="page"' : ''}>${item.label}</a>`).join('')}
      </nav>
      <div class="mobile-nav-footer">
        <button type="button" class="mobile-nav-theme-btn" data-action="theme" aria-label="Toggle color theme">
          <svg class="lucide when-dark" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>
          <svg class="lucide when-light" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>
          <span class="when-dark">Theme: Dark</span>
          <span class="when-light">Theme: Light</span>
        </button>
      </div>
    `;
    document.body.appendChild(sitePanel);

    const siteCloseBtn = sitePanel.querySelector('.mobile-nav-panel-close');
    const root = document.documentElement;
    let activeSide = '';
    let lastTrigger = null;

    const closePanel = ({ restoreFocus = true } = {}) => {
      if (!activeSide && !root.dataset.mobilePanel) return;
      const triggerToFocus = lastTrigger;
      activeSide = '';
      delete root.dataset.mobilePanel;
      backdrop.hidden = true;
      sitePanel.hidden = true;
      if (leftBtn) leftBtn.setAttribute('aria-expanded', 'false');
      rightBtn.setAttribute('aria-expanded', 'false');
      lastTrigger = null;
      if (restoreFocus && triggerToFocus && typeof triggerToFocus.focus === 'function') {
        triggerToFocus.focus();
      }
    };

    const openPanel = (side) => {
      if (side === 'left' && !sectionPanel) return;
      if (activeSide === side) {
        closePanel({ restoreFocus: true });
        return;
      }
      activeSide = side;
      lastTrigger = side === 'left' ? leftBtn : rightBtn;
      backdrop.hidden = false;
      if (leftBtn) leftBtn.setAttribute('aria-expanded', side === 'left' ? 'true' : 'false');
      rightBtn.setAttribute('aria-expanded', side === 'right' ? 'true' : 'false');

      if (side === 'right') {
        sitePanel.hidden = false;
        requestAnimationFrame(() => {
          if (activeSide === 'right') {
            root.dataset.mobilePanel = 'right';
            siteCloseBtn?.focus();
          }
        });
      } else {
        sitePanel.hidden = true;
        root.dataset.mobilePanel = 'left';
        sectionCloseBtn?.focus();
      }
    };

    if (leftBtn) {
      leftBtn.addEventListener('click', () => openPanel('left'));
    }
    rightBtn.addEventListener('click', () => openPanel('right'));

    backdrop.addEventListener('click', () => closePanel({ restoreFocus: true }));
    siteCloseBtn?.addEventListener('click', () => closePanel({ restoreFocus: true }));
    sectionCloseBtn?.addEventListener('click', () => closePanel({ restoreFocus: true }));

    sitePanel.addEventListener('click', (e) => {
      if (e.target.closest('a[href]')) {
        closePanel({ restoreFocus: false });
      }
    });

    if (sectionPanel) {
      sectionPanel.addEventListener('click', (e) => {
        if (e.target.closest('summary')) return;
        if (e.target.closest('a[href], button:not(.mobile-nav-panel-close)')) {
          closePanel({ restoreFocus: false });
        }
      });
    }

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && activeSide) {
        e.preventDefault();
        closePanel({ restoreFocus: true });
      }
    });

    document.addEventListener('dashboardviewchange', () => {
      closePanel({ restoreFocus: false });
    });

    const desktopMedia = window.matchMedia('(min-width: 981px)');
    const handleDesktopChange = (e) => {
      if (e.matches) closePanel({ restoreFocus: false });
    };
    if (desktopMedia.addEventListener) {
      desktopMedia.addEventListener('change', handleDesktopChange);
    } else if (desktopMedia.addListener) {
      desktopMedia.addListener(handleDesktopChange);
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initMobileNav, { once: true });
  } else {
    initMobileNav();
  }
})();
