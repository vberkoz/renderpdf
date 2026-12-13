(function initDrawerControls() {
    'use strict';

    function currentPreset() {
        return (
            window.DS?.preset?.get?.() ||
            document.documentElement.dataset.preset ||
            'cobalt'
        );
    }

    function syncPresetButtons(activeId) {
        const current = activeId || currentPreset();
        document.querySelectorAll('[data-drawer-preset]').forEach((btn) => {
            btn.setAttribute('aria-checked', String(btn.dataset.drawerPreset === current));
        });
    }

    function applyPreset(id) {
        if (!id) return;
        if (window.DS?.preset?.set) {
            window.DS.preset.set(id);
        } else {
            document.documentElement.dataset.preset = id;
            try {
                localStorage.setItem('ds-preset', id);
            } catch {
                // ignore storage errors
            }
        }
        syncPresetButtons(id);
    }

    document.addEventListener('click', (event) => {
        const btn = event.target.closest('[data-drawer-preset]');
        if (!btn) return;
        applyPreset(btn.dataset.drawerPreset);
    });

    document.addEventListener('ds:preset', (event) => {
        syncPresetButtons(event.detail);
    });

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => syncPresetButtons());
    } else {
        syncPresetButtons();
    }
})();
