/**
 * RenderPDF API Documentation Client Scripts
 * Handles syntax highlighting, copy-to-clipboard, sidebar accordion,
 * and mobile navigation drawer toggle.
 */

function initDocs() {
    'use strict';

    // 1. Initialize syntax highlighting if highlight.js is loaded
    if (window.hljs) {
        window.hljs.highlightAll();
    }

    // 2. Hash routing compatibility for legacy /docs/api/#anchors
    const hashRoutes = {
        '#quick-start': '/docs/api/',
        '#trial': '/docs/api/trial/',
        '#request-basics': '/docs/api/request-basics/',
        '#authentication': '/docs/api/authentication/',
        '#render': '/docs/api/render/',
        '#render-document': '/docs/api/render-document/',
        '#pdf-security': '/docs/api/pdf-security/',
        '#markdown': '/docs/api/markdown/',
        '#render-url': '/docs/api/render-url/',
        '#render-upload': '/docs/api/render-upload/',
        '#templates': '/docs/api/templates/',
        '#render-template': '/docs/api/render-template/',
        '#sources': '/docs/api/sources/',
        '#files': '/docs/api/files/',
        '#batches': '/docs/api/batches/',
        '#webhooks': '/docs/api/webhooks/',
        '#examples': '/docs/api/examples/',
        '#response': '/docs/api/response/',
        '#errors': '/docs/api/errors/',
        '#api-keys': '/docs/api/api-keys/'
    };
    if (window.location.hash && hashRoutes[window.location.hash]) {
        window.location.replace(hashRoutes[window.location.hash]);
    }

    // 3. Copy-to-clipboard functionality
    async function copyCode(button) {
        const targetId = button.dataset.copyTarget;
        const target = targetId ? document.getElementById(targetId) : null;
        if (!target) return;

        const originalHTML = button.innerHTML;
        const codeText = target.textContent;
        button.disabled = true;
        button.classList.remove('is-copied', 'is-copy-error');

        try {
            if (navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(codeText);
            } else {
                const selection = window.getSelection();
                const range = document.createRange();
                range.selectNodeContents(target);
                selection.removeAllRanges();
                selection.addRange(range);
                document.execCommand('copy');
                selection.removeAllRanges();
            }
            button.textContent = 'Copied';
            button.classList.add('is-copied');
        } catch {
            button.textContent = 'Select text';
            button.classList.add('is-copy-error');
        } finally {
            window.setTimeout(() => {
                button.innerHTML = originalHTML;
                button.classList.remove('is-copied', 'is-copy-error');
                button.disabled = false;
            }, 1600);
        }
    }

    document.querySelectorAll('.copy-button').forEach((button) => {
        button.addEventListener('click', () => copyCode(button));
    });

    // 4. Sidebar accordion: only one group open at a time per container
    function bindSidebarAccordion(container) {
        if (!container) return;
        const groups = [...container.querySelectorAll('.sidebar-group')];
        groups.forEach((group) => {
            group.addEventListener('toggle', () => {
                if (!group.open) return;
                groups.forEach((otherGroup) => {
                    if (otherGroup !== group) otherGroup.open = false;
                });
            });
        });
        const activeLink = container.querySelector('nav a.is-active, nav a[aria-current="page"]');
        if (activeLink) {
            const parentGroup = activeLink.closest('.sidebar-group');
            if (parentGroup) parentGroup.open = true;
        }
    }

    const docsNav = document.querySelector('.docs-grid > .docs-nav');
    bindSidebarAccordion(docsNav);

    // 5. Hydrate left-side mobile documentation drawer from .docs-nav
    const docsDrawer = document.getElementById('docs-drawer');
    const drawerBody = docsDrawer?.querySelector('.docs-drawer-body');
    if (docsDrawer && drawerBody && docsNav && drawerBody.children.length === 0) {
        [...docsNav.children].forEach((child, index) => {
            if (index === 0 && child.tagName === 'P' && child.classList.contains('t-label')) return;
            drawerBody.appendChild(child.cloneNode(true));
        });
        bindSidebarAccordion(drawerBody);
        drawerBody.addEventListener('click', (event) => {
            if (!event.target.closest('a')) return;
            if (window.DS?.closeDialog) window.DS.closeDialog(docsDrawer);
            else docsDrawer.close();
        });
    }

    // 6. Ensure cookie consent manager is loaded
    if (!window.RenderPdfCookieConsent && !document.querySelector('script[src*="cookie-consent.js"]')) {
        const script = document.createElement('script');
        script.src = '/cookie-consent.js';
        script.defer = true;
        document.head.appendChild(script);
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initDocs);
} else {
    initDocs();
}
