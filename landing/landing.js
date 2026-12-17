(() => {
    function initLanding() {
        const API_ORIGIN = window.location.protocol === 'file:'
            ? 'https://renderpdf.vberkoz.com'
            : window.location.origin;
        const TRIAL_RENDER_URL = new URL('/api/v1/trial/render', API_ORIGIN).toString();
        const form = document.getElementById('pdfForm');
        const btn = document.getElementById('generateBtn');
        const btnLabel = document.getElementById('generateBtnLabel');
        const result = document.getElementById('result');
        const error = document.getElementById('error');
        const htmlInput = document.getElementById('htmlInput');

        if (!htmlInput) return;

        const TEMPLATES = window.PLAYGROUND_TEMPLATES || {};

        if (!htmlInput.value && TEMPLATES.agreement) {
            htmlInput.value = TEMPLATES.agreement;
        }

        const htmlCodePreview = document.getElementById('htmlCodePreview');
        const htmlInputFull = document.getElementById('htmlInputFull');
        const htmlPreviewFull = document.getElementById('htmlPreviewFull');
        const playgroundDialog = document.getElementById('playgroundDialog');
        const pgDialogTitle = document.getElementById('pgDialogTitle');
        const templateSelectFull = document.getElementById('templateSelectFull');
        const pgDialogRenderBtn = document.getElementById('pgDialogRenderBtn');
        const pgDialogRenderBtnLabel = document.getElementById('pgDialogRenderBtnLabel');
        const pgDialogQuota = document.getElementById('pgDialogQuota');
        const pgDialogQuotaRemaining = document.getElementById('pgDialogQuotaRemaining');
        const pgDialogQuotaLabel = document.getElementById('pgDialogQuotaLabel');
        const pgDialogResult = document.getElementById('pgDialogResult');
        const pgDialogError = document.getElementById('pgDialogError');
        const pgSizeInline = document.getElementById('pgSizeInline');
        const pgSizeFull = document.getElementById('pgSizeFull');
        const pgPageBadgeInline = document.getElementById('pgPageBadgeInline');
        const pgPageBadgeFull = document.getElementById('pgPageBadgeFull');
        const pgWrapBtn = document.getElementById('pgWrapBtn');
        const pgCopyBtn = document.getElementById('pgCopyBtn');
        const pgResetBtn = document.getElementById('pgResetBtn');

        const formatHtmlSize = (str) => {
            const text = String(str || '');
            const bytes = typeof TextEncoder !== 'undefined'
                ? new TextEncoder().encode(text).length
                : text.length;
            if (bytes < 1024) return `${bytes} B / 1 MB`;
            if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB / 1 MB`;
            return `${(bytes / (1024 * 1024)).toFixed(2)} MB / 1 MB`;
        };

        const escapeHtmlText = (str) => String(str || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');

        const highlightHtmlSnippet = (str) => {
            const lines = String(str || '').split('\n').slice(0, 60).join('\n');
            const snippet = lines.length > 4000 ? lines.slice(0, 4000) : lines;
            const escaped = escapeHtmlText(snippet);
            return escaped.replace(
                /(&lt;!--[\s\S]*?--&gt;)|(&lt;\/?[a-zA-Z][\w:-]*)([\s\S]*?)(\/?&gt;)/g,
                (match, comment, openTag, attrs, closeTag) => {
                    if (comment) return `<span class="rpdf-hl-comm">${comment}</span>`;
                    const highlightedAttrs = attrs.replace(
                        /([\s])([a-zA-Z_:][\w:.-]*)(\s*=\s*)(&quot;[^&]*&quot;|"[^"]*"|'[^']*'|[^\s"'=<>`]+)/g,
                        '$1<span class="rpdf-hl-attr">$2</span>$3<span class="rpdf-hl-str">$4</span>'
                    );
                    return `<span class="rpdf-hl-tag">${openTag}</span>${highlightedAttrs}<span class="rpdf-hl-tag">${closeTag}</span>`;
                }
            );
        };

        const detectPageLabel = (html) => {
            const source = String(html || '');
            const match = source.match(/@page[^{]*\{[^}]*\bsize\s*:\s*([^;}]+)/i);
            const raw = (match ? match[1] : '').trim();
            const lower = raw.toLowerCase();
            const tokens = lower.split(/\s+/).filter(Boolean);

            const names = {
                a4: 'A4',
                letter: 'Letter',
                legal: 'Legal',
                a3: 'A3',
                a5: 'A5',
                ledger: 'Ledger'
            };

            let sizeLabel = 'A4';
            let orientation = tokens.indexOf('landscape') !== -1 ? 'Landscape' : 'Portrait';
            let matchedStandard = false;

            for (let i = 0; i < tokens.length; i += 1) {
                if (names[tokens[i]]) {
                    sizeLabel = names[tokens[i]];
                    matchedStandard = true;
                    break;
                }
            }

            if (!matchedStandard) {
                const lengths = tokens.filter((t) => /^[\d.]+(mm|in|cm|px|pt)$/.test(t));
                if (lengths.length >= 2) {
                    const parseVal = (t) => {
                        const n = parseFloat(t);
                        if (t.indexOf('in') !== -1) return n * 25.4;
                        if (t.indexOf('cm') !== -1) return n * 10;
                        if (t.indexOf('px') !== -1) return n * (25.4 / 96);
                        if (t.indexOf('pt') !== -1) return n * (25.4 / 72);
                        return n;
                    };
                    sizeLabel = `${lengths[0]} × ${lengths[1]}`;
                    if (tokens.indexOf('portrait') === -1 && tokens.indexOf('landscape') === -1) {
                        orientation = parseVal(lengths[0]) > parseVal(lengths[1]) ? 'Landscape' : 'Portrait';
                    }
                }
            }

            return `${sizeLabel} · ${orientation}`;
        };

        const submitRenderFromDialog = () => {
            if (!form) return;
            if (typeof form.requestSubmit === 'function') form.requestSubmit();
            else form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        };

        let htmlEditor = null;
        const editorTarget = htmlInputFull || htmlInput;
        if (window.CodeMirror && editorTarget) {
            if (htmlInputFull) htmlInputFull.value = htmlInput.value;
            htmlEditor = window.CodeMirror.fromTextArea(editorTarget, {
                mode: 'htmlmixed',
                lineNumbers: true,
                lineWrapping: false,
                indentUnit: 2,
                tabSize: 2,
                extraKeys: {
                    'Ctrl-Enter': submitRenderFromDialog,
                    'Cmd-Enter': submitRenderFromDialog
                }
            });
            htmlEditor.on('change', () => {
                const val = htmlEditor.getValue();
                htmlInput.value = val;
                if (htmlInputFull) htmlInputFull.value = val;
                htmlInput.dispatchEvent(new Event('input', { bubbles: true }));
            });
        }
        const playgroundHTML = () => htmlEditor ? htmlEditor.getValue() : htmlInput.value;
        const updateMetaIndicators = (html) => {
            const sizeText = formatHtmlSize(html);
            if (pgSizeInline) pgSizeInline.textContent = sizeText;
            if (pgSizeFull) pgSizeFull.textContent = sizeText;
            const pageLabel = detectPageLabel(html);
            if (pgPageBadgeInline) pgPageBadgeInline.textContent = pageLabel;
            if (pgPageBadgeFull) pgPageBadgeFull.textContent = pageLabel;
        };
        const syncCodePreview = () => {
            if (htmlCodePreview) {
                htmlCodePreview.innerHTML = highlightHtmlSnippet(playgroundHTML());
            }
        };
        const htmlPreview = document.getElementById('htmlPreview');
        const heroQuotaStatus = document.getElementById('heroQuotaStatus');
        const heroQuotaRemaining = document.getElementById('heroQuotaRemaining');
        const heroQuotaLabel = document.getElementById('heroQuotaLabel');
        const quotaStatus = document.getElementById('quotaStatus');
        const quotaRemaining = document.getElementById('quotaRemaining');
        const quotaLabel = document.getElementById('quotaLabel');
        const QUOTA_URL = new URL('/api/v1/trial/quota', API_ORIGIN).toString();
        let trialLimit = 3;
        let quotaRequestVersion = 0;

        const displayQuota = (remaining, limit) => {
            if (limit !== undefined && limit !== null) {
                const parsedLimit = Number.parseInt(limit, 10);
                if (!Number.isNaN(parsedLimit) && parsedLimit > 0) {
                    trialLimit = parsedLimit;
                }
            }
            const parsed = Number.parseInt(remaining, 10);
            if (Number.isNaN(parsed)) return;
            const value = Math.max(0, parsed);
            if (quotaRemaining && quotaLabel && quotaStatus) {
                quotaRemaining.textContent = String(value);
                quotaLabel.textContent = value === 1
                    ? 'free PDF left today'
                    : 'free PDFs left today';
                quotaStatus.classList.toggle('quota-empty', value === 0);
            }
            if (pgDialogQuotaRemaining && pgDialogQuotaLabel && pgDialogQuota) {
                pgDialogQuotaRemaining.textContent = String(value);
                pgDialogQuotaLabel.textContent = value === 1
                    ? 'free PDF left today'
                    : 'free PDFs left today';
                pgDialogQuota.classList.toggle('quota-empty', value === 0);
            }
            if (heroQuotaRemaining && heroQuotaLabel && heroQuotaStatus) {
                heroQuotaRemaining.textContent = String(value);
                heroQuotaLabel.textContent = value === 0
                    ? 'free renders left today. Sign in for 25 free PDFs/month.'
                    : (value === 1
                        ? 'free render left today. No account or API key required.'
                        : 'free renders left today. No account or API key required.');
                heroQuotaStatus.classList.toggle('quota-empty', value === 0);
            }
        };

        const loadQuota = async () => {
            const requestVersion = ++quotaRequestVersion;
            try {
                const response = await fetch(QUOTA_URL, { cache: 'no-store' });
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                const quota = await response.json();
                if (requestVersion !== quotaRequestVersion) return;
                displayQuota(quota.remaining, quota.limit);
            } catch (err) {
                // Keep the last known quota state on transient errors.
            }
        };

        loadQuota();
        window.addEventListener('pageshow', (event) => {
            if (event?.persisted) {
                loadQuota();
            }
        });

        const buildPreviewHead = (scrollable) => `
            <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: https:; style-src 'unsafe-inline' https:; font-src data: https:; script-src 'unsafe-inline'">
            <style>html { overflow-x: hidden; overflow-y: ${scrollable ? 'auto' : 'hidden'}; } body { margin: 0; transform-origin: top left; }</style>`;

        const previewHeadScript = `
            <script>
              function parsePageDimensions() {
                var css = '';
                document.querySelectorAll('style').forEach(function(s) { css += ' ' + s.textContent; });
                for (var i = 0; i < document.styleSheets.length; i++) {
                  try {
                    var rules = document.styleSheets[i].cssRules;
                    for (var j = 0; j < rules.length; j++) css += ' ' + rules[j].cssText;
                  } catch (_) {}
                }
                var match = css.match(/@page[^{]*\\{[^}]*\\bsize\\s*:\\s*([^;}]+)/i);
                var val = (match ? match[1] : '').trim().toLowerCase();
                var tokens = val.split(/\\s+/).filter(Boolean);

                var MM_PER_INCH = 25.4;
                var STANDARD_SIZES = {
                  a4: { w: 210, h: 297 },
                  letter: { w: 8.5 * MM_PER_INCH, h: 11 * MM_PER_INCH },
                  legal: { w: 8.5 * MM_PER_INCH, h: 14 * MM_PER_INCH },
                  a3: { w: 297, h: 420 },
                  a5: { w: 148, h: 210 },
                  ledger: { w: 11 * MM_PER_INCH, h: 17 * MM_PER_INCH }
                };

                var isLandscape = tokens.indexOf('landscape') !== -1;
                var isPortrait = tokens.indexOf('portrait') !== -1;
                var widthMm = 210;
                var heightMm = 297;
                var hasExplicitSize = false;

                for (var i = 0; i < tokens.length; i++) {
                  if (STANDARD_SIZES[tokens[i]]) {
                    widthMm = STANDARD_SIZES[tokens[i]].w;
                    heightMm = STANDARD_SIZES[tokens[i]].h;
                    hasExplicitSize = true;
                    break;
                  }
                }

                if (!hasExplicitSize) {
                  var lengths = tokens.filter(function(t) { return /^[\\d.]+(mm|in|cm|px|pt)$/.test(t); });
                  if (lengths.length >= 2) {
                    function toMm(str) {
                      var num = parseFloat(str);
                      if (str.indexOf('in') !== -1) return num * MM_PER_INCH;
                      if (str.indexOf('cm') !== -1) return num * 10;
                      if (str.indexOf('px') !== -1) return num * (MM_PER_INCH / 96);
                      if (str.indexOf('pt') !== -1) return num * (MM_PER_INCH / 72);
                      return num;
                    }
                    widthMm = toMm(lengths[0]);
                    heightMm = toMm(lengths[1]);
                    hasExplicitSize = true;
                  }
                }

                if (isLandscape && widthMm < heightMm) {
                  var tmp = widthMm;
                  widthMm = heightMm;
                  heightMm = tmp;
                } else if (isPortrait && widthMm > heightMm) {
                  var tmp2 = widthMm;
                  widthMm = heightMm;
                  heightMm = tmp2;
                }

                return {
                  w: widthMm,
                  h: heightMm,
                  isLandscape: isLandscape || (widthMm > heightMm),
                  hasExplicitSize: hasExplicitSize || isLandscape || isPortrait
                };
              }

              function fitPreview() {
                var page = parsePageDimensions();
                if (page && page.w) {
                  document.body.style.width = page.w + 'mm';
                }
                document.body.style.zoom = '1';
                var availableWidth = document.documentElement.clientWidth;
                var docWidth = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth);
                var docHeight = Math.max(document.documentElement.scrollHeight, document.body.scrollHeight);
                var scale = 1;
                if (availableWidth > 0 && docWidth > 0) {
                  scale = Math.min(1, Math.max(0.1, availableWidth / docWidth));
                  document.body.style.zoom = String(scale);
                }
                var scaledHeight = Math.ceil(Math.max(docHeight * scale, document.body.getBoundingClientRect().height));
                return scaledHeight;
              }

              window.addEventListener('DOMContentLoaded', fitPreview);
              window.addEventListener('load', () => {
                fitPreview();
                window.setTimeout(fitPreview, 120);
              });
              window.addEventListener('resize', fitPreview);
              if (document.fonts && document.fonts.ready) {
                document.fonts.ready.then(fitPreview);
              }
            <\/script>`;

        const isDialogOpen = () => Boolean(
            playgroundDialog && (playgroundDialog.open || playgroundDialog.hasAttribute?.('open'))
        );

        const previewHTML = (html, { target = 'auto' } = {}) => {
            syncCodePreview();
            updateMetaIndicators(html);
            if (!htmlPreview && !htmlPreviewFull) return;
            const updateInline = target === 'both' || target === 'inline' || (target === 'auto' && !isDialogOpen());
            const updateFull = target === 'both' || target === 'full' || (target === 'auto' && isDialogOpen());
            const fallback = '<main>Start typing HTML to preview your document.</main>';
            const documentPreview = new DOMParser().parseFromString(html.trim() || fallback, 'text/html');
            documentPreview.querySelectorAll('script, iframe, object, embed, base').forEach((element) => element.remove());
            documentPreview.querySelectorAll('*').forEach((element) => {
                element.getAttributeNames().forEach((name) => {
                    const value = element.getAttribute(name)?.trim().toLowerCase() || '';
                    if (name.toLowerCase().startsWith('on') || value.startsWith('javascript:')) {
                        element.removeAttribute(name);
                    }
                });
            });
            if (documentPreview.body && documentPreview.head) {
                const bodyHtml = documentPreview.body.innerHTML;
                const headNodes = Array.from(documentPreview.head.children || []).map((el) => el.outerHTML).join('');
                const makeDoc = (scrollable) => `<!doctype html><html><head>${buildPreviewHead(scrollable)}${headNodes}${previewHeadScript}</head><body>${bodyHtml}</body></html>`;
                if (updateInline && htmlPreview) htmlPreview.srcdoc = makeDoc(false);
                if (updateFull && htmlPreviewFull) htmlPreviewFull.srcdoc = makeDoc(true);
            } else {
                documentPreview.head.insertAdjacentHTML('afterbegin', buildPreviewHead(false) + previewHeadScript);
                if (updateInline && htmlPreview) htmlPreview.srcdoc = `<!doctype html>${documentPreview.documentElement.outerHTML}`;
                if (updateFull && htmlPreviewFull) htmlPreviewFull.srcdoc = `<!doctype html>${documentPreview.documentElement.outerHTML}`;
            }
        };

        let previewTimer = null;
        let previewFrame = null;
        const schedulePreview = () => {
            if (typeof setTimeout === 'function' && typeof clearTimeout === 'function') {
                clearTimeout(previewTimer);
                previewTimer = setTimeout(() => {
                    previewHTML(playgroundHTML(), { target: 'auto' });
                }, 180);
            } else if (typeof requestAnimationFrame === 'function') {
                if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(previewFrame);
                previewFrame = requestAnimationFrame(() => previewHTML(playgroundHTML(), { target: 'auto' }));
            } else {
                previewHTML(playgroundHTML(), { target: 'auto' });
            }
        };
        htmlInput.addEventListener('input', schedulePreview);
        previewHTML(playgroundHTML(), { target: 'both' });

        let currentTemplate = 'agreement';
        const templateSelect = document.getElementById('templateSelect');
        const templateButtons = document.querySelectorAll ? Array.from(document.querySelectorAll('[data-template]')) : [];
        const syncTemplateButtons = (selected) => {
            templateButtons.forEach((btnEl) => {
                const isActive = btnEl.dataset?.template === selected;
                btnEl.classList.toggle('is-active', isActive);
                btnEl.setAttribute('aria-pressed', isActive ? 'true' : 'false');
            });
        };
        const applyTemplate = (selected) => {
            const tmpl = TEMPLATES[selected];
            if (!tmpl) return;
            currentTemplate = selected;
            syncTemplateButtons(selected);
            if (templateSelect && templateSelect.value !== selected) templateSelect.value = selected;
            if (templateSelectFull && templateSelectFull.value !== selected) templateSelectFull.value = selected;
            if (htmlEditor) {
                htmlEditor.setValue(tmpl);
            } else {
                htmlInput.value = tmpl;
            }
            if (typeof clearTimeout === 'function' && previewTimer) clearTimeout(previewTimer);
            previewHTML(playgroundHTML(), { target: 'both' });
        };

        templateButtons.forEach((btnEl) => {
            btnEl.addEventListener('click', () => {
                const selected = btnEl.dataset?.template;
                if (selected) applyTemplate(selected);
            });
        });
        if (templateSelect) {
            templateSelect.addEventListener('change', () => applyTemplate(templateSelect.value));
        }
        if (templateSelectFull) {
            templateSelectFull.addEventListener('change', () => applyTemplate(templateSelectFull.value));
        }
        if (pgResetBtn) {
            pgResetBtn.addEventListener('click', () => applyTemplate(currentTemplate));
        }

        const paneTabButtons = document.querySelectorAll ? Array.from(document.querySelectorAll('[data-pg-pane-tab]')) : [];
        const setMobilePane = (mode) => {
            const next = mode === 'preview' ? 'preview' : 'code';
            if (playgroundDialog) playgroundDialog.dataset.mobilePane = next;
            paneTabButtons.forEach((tab) => {
                const isActive = tab.dataset?.pgPaneTab === next;
                tab.classList.toggle('is-active', isActive);
                tab.setAttribute('aria-pressed', isActive ? 'true' : 'false');
            });
            const isDesktop = window.matchMedia && window.matchMedia('(min-width: 768px)').matches;
            if (pgDialogTitle) {
                pgDialogTitle.textContent = isDesktop
                    ? 'Playground'
                    : (next === 'preview' ? 'Document Preview' : 'HTML Code');
            }
        };
        paneTabButtons.forEach((tab) => {
            tab.addEventListener('click', () => {
                const next = tab.dataset?.pgPaneTab || 'code';
                setMobilePane(next);
                if (next === 'code' && htmlEditor) {
                    const focusEditor = () => {
                        htmlEditor.refresh();
                        if (typeof htmlEditor.focus === 'function') htmlEditor.focus();
                    };
                    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(focusEditor);
                    else focusEditor();
                } else if (next === 'preview') {
                    previewHTML(playgroundHTML(), { target: 'full' });
                }
            });
        });

        if (pgWrapBtn) {
            pgWrapBtn.addEventListener('click', () => {
                const next = pgWrapBtn.getAttribute('aria-pressed') !== 'true';
                pgWrapBtn.setAttribute('aria-pressed', next ? 'true' : 'false');
                pgWrapBtn.classList.toggle('is-active', next);
                if (htmlEditor && typeof htmlEditor.setOption === 'function') {
                    htmlEditor.setOption('lineWrapping', next);
                }
            });
        }

        if (pgCopyBtn) {
            pgCopyBtn.addEventListener('click', async () => {
                const code = playgroundHTML();
                try {
                    if (navigator.clipboard && navigator.clipboard.writeText) {
                        await navigator.clipboard.writeText(code);
                    }
                    const span = pgCopyBtn.querySelector?.('span');
                    if (span) {
                        const prev = span.textContent;
                        span.textContent = 'Copied!';
                        if (typeof setTimeout === 'function') {
                            setTimeout(() => { span.textContent = prev; }, 2000);
                        }
                    }
                } catch (_) {}
            });
        }

        if (playgroundDialog) {
            if (typeof playgroundDialog.addEventListener === 'function') {
                playgroundDialog.addEventListener('close', () => {
                    if (typeof clearTimeout === 'function' && previewTimer) clearTimeout(previewTimer);
                    previewHTML(playgroundHTML(), { target: 'inline' });
                });
            }
            if (document.querySelectorAll) {
                document.querySelectorAll('[data-open-pg]').forEach((trigger) => {
                    trigger.addEventListener('click', () => {
                        const mode = trigger.dataset?.openPg || 'code';
                        setMobilePane(mode);
                        if (window.DS?.openDialog) window.DS.openDialog(playgroundDialog);
                        else if (typeof playgroundDialog.showModal === 'function') playgroundDialog.showModal();
                        previewHTML(playgroundHTML(), { target: 'full' });
                        if (htmlEditor) {
                            const refreshEditor = () => {
                                htmlEditor.refresh();
                                if (mode === 'code' && typeof htmlEditor.focus === 'function') htmlEditor.focus();
                            };
                            if (typeof requestAnimationFrame === 'function') requestAnimationFrame(refreshEditor);
                            else refreshEditor();
                        }
                    });
                });
            }
        }
        if (pgDialogRenderBtn && form) {
            pgDialogRenderBtn.addEventListener('click', submitRenderFromDialog);
        }

        // Real-time speed and uptime counter animation
        (() => {
            const speedEl = document.getElementById('renderSpeedVal');
            const uptimeEl = document.getElementById('uptimeVal');
            if (!speedEl || !uptimeEl) return;
            if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
                speedEl.textContent = '420ms';
                uptimeEl.textContent = '99.98%';
                return;
            }
            let startSpeed = 380;
            const targetSpeed = 420;
            const duration = 600;
            const start = performance.now();
            const tick = (now) => {
                const elapsed = now - start;
                const progress = Math.min(elapsed / duration, 1);
                const current = Math.round(startSpeed + (targetSpeed - startSpeed) * progress);
                speedEl.textContent = `${current}ms`;
                if (progress < 1) {
                    requestAnimationFrame(tick);
                } else {
                    speedEl.textContent = '420ms';
                    uptimeEl.textContent = '99.98%';
                }
            };
            requestAnimationFrame(tick);
        })();

        if (form && btn && btnLabel && result && error) {
            form.addEventListener('submit', async (event) => {
                event.preventDefault();

                btn.disabled = true;
                btn.setAttribute('aria-busy', 'true');
                btn.setAttribute('data-no-loading', '');
                btn.classList.add('is-processing');
                btnLabel.textContent = 'Rendering PDF';
                if (pgDialogRenderBtn) {
                    pgDialogRenderBtn.disabled = true;
                    pgDialogRenderBtn.setAttribute('aria-busy', 'true');
                    pgDialogRenderBtn.setAttribute('data-no-loading', '');
                    pgDialogRenderBtn.classList.add('is-processing');
                }
                if (pgDialogRenderBtnLabel) pgDialogRenderBtnLabel.textContent = 'Rendering PDF';
                result.classList.add('hidden');
                error.classList.add('hidden');
                if (pgDialogResult) pgDialogResult.classList.add('hidden');
                if (pgDialogError) pgDialogError.classList.add('hidden');

                let hasRemainingHeader = false;
                try {
                    if (window.RenderPdfCookieConsent?.hasConsented?.()) {
                        fetch(new URL('/api/v1/public-stats?event=trial_render_submitted', API_ORIGIN).toString(), { cache: 'no-store' }).catch(() => {});
                    }
                    const response = await fetch(TRIAL_RENDER_URL, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ html: playgroundHTML() })
                    });

                    const remaining = response.headers?.get?.('X-Trial-Remaining') ?? null;
                    const limit = response.headers?.get?.('X-Trial-Limit') ?? null;
                    if (remaining !== null) {
                        hasRemainingHeader = true;
                        quotaRequestVersion += 1;
                        displayQuota(remaining, limit);
                    }

                    if (!response.ok) {
                        let payload = {};
                        try {
                            payload = await response.json();
                        } catch (_) {}
                        const err = new Error(payload.error || payload.message || 'Failed to generate PDF');
                        err.status = response.status;
                        err.code = payload.code;
                        throw err;
                    }

                    if (!hasRemainingHeader) {
                        loadQuota();
                    }

                    const data = await response.json();
                    if (window.RenderPdfCookieConsent?.hasConsented?.()) {
                        fetch(new URL('/api/v1/public-stats?event=trial_render_succeeded', API_ORIGIN).toString(), { cache: 'no-store' }).catch(() => {});
                    }
                    result.innerHTML = `
                        <div>
                            <strong>PDF ready</strong>
                            <span>${(data.size / 1024).toFixed(1)} KB</span>
                        </div>
                        <a href="${data.url}" target="_blank" rel="noopener">Download PDF</a>
                    `;
                    result.classList.remove('hidden');
                    if (pgDialogResult) {
                        pgDialogResult.innerHTML = result.innerHTML;
                        pgDialogResult.classList.remove('hidden');
                    }
                } catch (err) {
                    const isLimitReached = err.status === 429 ||
                        err.code === 'rate_limited' ||
                        (err.message && err.message.toLowerCase().includes('trial limit')) ||
                        (err.message && err.message.toLowerCase().includes('limit reached'));

                    if (isLimitReached) {
                        quotaRequestVersion += 1;
                        displayQuota(0, trialLimit);
                        error.innerHTML = `
                            <div>
                                <strong>Daily trial limit reached</strong>
                                <span>You have reached the limit of ${trialLimit} free trial renders for today. Register or log in to continue rendering PDFs with 25 free documents every month.</span>
                            </div>
                            <div class="notice-actions">
                                <a href="/app/" class="button button-primary">Register or log in</a>
                            </div>
                        `;
                    } else {
                        if (err.status && !hasRemainingHeader) {
                            loadQuota();
                        }
                        error.innerHTML = `<strong>Could not generate PDF</strong><span>${err.message}</span>`;
                    }
                    error.classList.remove('hidden');
                    if (pgDialogError) {
                        pgDialogError.innerHTML = error.innerHTML;
                        pgDialogError.classList.remove('hidden');
                    }
                } finally {
                    btn.disabled = false;
                    btn.setAttribute('aria-busy', 'false');
                    btn.removeAttribute('data-no-loading');
                    btn.classList.remove('is-processing');
                    btnLabel.textContent = 'Render PDF';
                    if (pgDialogRenderBtn) {
                        pgDialogRenderBtn.disabled = false;
                        pgDialogRenderBtn.setAttribute('aria-busy', 'false');
                        pgDialogRenderBtn.removeAttribute('data-no-loading');
                        pgDialogRenderBtn.classList.remove('is-processing');
                    }
                    if (pgDialogRenderBtnLabel) pgDialogRenderBtnLabel.textContent = 'Render PDF';
                }
            });
        }

        const pricingToggleBtns = document.querySelectorAll('[data-billing]');
        const starterCard = document.querySelector('[data-tier="starter"]');
        const proCard = document.querySelector('[data-tier="pro"]');

        pricingToggleBtns.forEach((toggleBtn) => {
            toggleBtn.addEventListener('click', () => {
                const billing = toggleBtn.dataset.billing;
                pricingToggleBtns.forEach((b) => {
                    const isActive = b === toggleBtn;
                    b.classList.toggle('is-active', isActive);
                    b.setAttribute('aria-pressed', isActive ? 'true' : 'false');
                });

                if (starterCard) {
                    const amount = starterCard.querySelector('.pricing-amount');
                    const period = starterCard.querySelector('.pricing-period');
                    const status = starterCard.querySelector('.pricing-status');
                    const savings = starterCard.querySelector('.pricing-savings');
                    if (billing === 'annual') {
                        amount.textContent = '$190 USD';
                        period.textContent = '/ year';
                        status.textContent = 'Billed annually ($190/yr) · Cancel anytime';
                        if (savings) savings.hidden = false;
                    } else {
                        amount.textContent = '$19 USD';
                        period.textContent = '/ month';
                        status.textContent = 'Billed monthly · Cancel anytime';
                        if (savings) savings.hidden = true;
                    }
                }

                if (proCard) {
                    const amount = proCard.querySelector('.pricing-amount');
                    const period = proCard.querySelector('.pricing-period');
                    const status = proCard.querySelector('.pricing-status');
                    const savings = proCard.querySelector('.pricing-savings');
                    if (billing === 'annual') {
                        amount.textContent = '$490 USD';
                        period.textContent = '/ year';
                        status.textContent = 'Billed annually ($490/yr) · Cancel anytime';
                        if (savings) savings.hidden = false;
                    } else {
                        amount.textContent = '$49 USD';
                        period.textContent = '/ month';
                        status.textContent = 'Billed monthly · Cancel anytime';
                        if (savings) savings.hidden = true;
                    }
                }
            });
        });

        const initCodeTabs = () => {
            const tabs = document.querySelectorAll('#developers [role="tab"]');
            if (!tabs.length) return;
            const panels = {
                'tab-curl': { panel: document.getElementById('panel-curl'), label: 'cURL / bash' },
                'tab-node': { panel: document.getElementById('panel-node'), label: 'Node.js 18+ (Fetch)' },
                'tab-python': { panel: document.getElementById('panel-python'), label: 'Python 3 (Requests)' },
                'tab-ai': { panel: document.getElementById('panel-ai'), label: 'AI Agent Prompt' }
            };
            const labelEl = document.getElementById('codeLangLabel');
            const copyBtn = document.getElementById('codeCopyBtn');

            tabs.forEach((tab) => {
                tab.addEventListener('click', () => {
                    tabs.forEach((t) => {
                        t.classList.remove('is-active');
                        t.setAttribute('aria-selected', 'false');
                        t.setAttribute('tabindex', '-1');
                    });
                    Object.values(panels).forEach((p) => {
                        if (p.panel) p.panel.hidden = true;
                    });

                    tab.classList.add('is-active');
                    tab.setAttribute('aria-selected', 'true');
                    tab.removeAttribute('tabindex');

                    const target = panels[tab.id];
                    if (target && target.panel) {
                        target.panel.hidden = false;
                        if (labelEl) labelEl.textContent = target.label;
                    }
                });
            });

            if (copyBtn) {
                copyBtn.addEventListener('click', async () => {
                    const activeTab = document.querySelector('#developers [role="tab"][aria-selected="true"]');
                    const activePanel = activeTab && panels[activeTab.id] ? panels[activeTab.id].panel : null;
                    if (!activePanel) return;
                    const code = activePanel.querySelector('pre')?.textContent || '';
                    try {
                        if (navigator.clipboard && navigator.clipboard.writeText) {
                            await navigator.clipboard.writeText(code);
                        }
                        const span = copyBtn.querySelector('span');
                        if (span) {
                            const prev = span.textContent;
                            span.textContent = 'Copied!';
                            setTimeout(() => { span.textContent = prev; }, 2000);
                        }
                    } catch (_) {}
                });
            }
        };
        initCodeTabs();

        const loadLiveTelemetry = async () => {
            try {
                const hasConsent = Boolean(window.RenderPdfCookieConsent?.hasConsented?.());
                const telemetryEvent = hasConsent ? 'page_viewed' : 'none';
                const res = await fetch(new URL(`/api/v1/public-stats?event=${telemetryEvent}`, API_ORIGIN).toString(), { cache: 'no-store' });
                if (!res.ok) return;
                const stats = await res.json();
                const speedEl = document.getElementById('renderSpeedVal');
                const uptimeEl = document.getElementById('uptimeVal');
                if (speedEl && stats.averageRenderMs) {
                    speedEl.textContent = `${Math.round(stats.averageRenderMs)}ms`;
                }
                if (uptimeEl && stats.successRate) {
                    uptimeEl.textContent = `${Number(stats.successRate).toFixed(1)}%`;
                }
            } catch {
                // Silently keep default values
            }
        };
        loadLiveTelemetry();

        window.addEventListener('renderpdf:consent', (event) => {
            if (event.detail?.status === 'accepted') {
                fetch(new URL('/api/v1/public-stats?event=page_viewed', API_ORIGIN).toString(), { cache: 'no-store' }).catch(() => {});
            }
        });
    }

    if (typeof document !== 'undefined') {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', initLanding);
        } else {
            initLanding();
        }
    }

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = { initLanding };
    }
})();
