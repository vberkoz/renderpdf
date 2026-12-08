/**
 * RenderPDF API Documentation Client Scripts
 * Handles syntax highlighting, copy-to-clipboard, sidebar accordion,
 * and mobile navigation drawer toggle.
 */

(function initDocs() {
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

        const originalText = button.textContent;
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
                button.textContent = originalText;
                button.classList.remove('is-copied', 'is-copy-error');
                button.disabled = false;
            }, 1600);
        }
    }

    document.querySelectorAll('.copy-button').forEach((button) => {
        button.addEventListener('click', () => copyCode(button));
    });

    // 4. Sidebar accordion: only one group open at a time
    const sidebarGroups = [...document.querySelectorAll('.sidebar-group')];
    sidebarGroups.forEach((group) => {
        group.addEventListener('toggle', () => {
            if (!group.open) return;
            sidebarGroups.forEach((otherGroup) => {
                if (otherGroup !== group) otherGroup.open = false;
            });
        });
    });

    // Ensure group containing active page is open
    const activeDocLink = document.querySelector('.docs-nav nav a.is-active, .docs-nav nav a[aria-current="page"]');
    if (activeDocLink) {
        const parentGroup = activeDocLink.closest('.sidebar-group');
        if (parentGroup) {
            parentGroup.open = true;
        }
    }

    // 5. Mobile documentation navigation is handled by the unified header drawer in /theme.js

    // 6. Ensure cookie consent manager is loaded
    if (!window.RenderPdfCookieConsent && !document.querySelector('script[src*="cookie-consent.js"]')) {
        const script = document.createElement('script');
        script.src = '/cookie-consent.js';
        script.defer = true;
        document.head.appendChild(script);
    }
})();
