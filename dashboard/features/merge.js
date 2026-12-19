(function (global) {
  'use strict';

  function initMergeFeature() {
    const mergeFilesContainer = document.getElementById('mergeFilesContainer');
    const mergeNotice = document.getElementById('mergeNotice');
    const mergeResult = document.getElementById('mergeResult');
    const refreshMergeFilesBtn = document.getElementById('refreshMergeFilesBtn');
    const submitMergeBtn = document.getElementById('submitMergeBtn');
    const mergeOptionsForm = document.getElementById('mergeOptionsForm');

    function renderMergeEmpty(title, description, action) {
      if (!mergeFilesContainer) return;
      const wrap = document.createElement('div');
      wrap.className = 'rpdf-empty-state';
      const heading = document.createElement('strong');
      heading.textContent = title;
      const detail = document.createElement('span');
      detail.textContent = description;
      wrap.append(heading, detail);
      if (action) {
        const actions = document.createElement('div');
        actions.className = 'rpdf-empty-actions';
        if (action.href) {
          const link = document.createElement('a');
          link.className = 'btn btn-pri btn-sm';
          link.href = action.href;
          if (action.view && link.dataset) link.dataset.dashboardViewLink = action.view;
          link.textContent = action.label;
          link.addEventListener?.('click', (event) => {
            if (action.view && typeof global.setDashboardView === 'function') {
              event.preventDefault();
              global.setDashboardView(action.view, { history: 'push', focus: true });
              document.dispatchEvent?.(new CustomEvent('dashboardviewchange', { detail: { view: action.view } }));
            }
          });
          actions.appendChild(link);
        } else if (typeof action.onClick === 'function') {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'btn btn-sm';
          btn.textContent = action.label;
          btn.addEventListener('click', action.onClick);
          actions.appendChild(btn);
        }
        wrap.append(actions);
      }
      mergeFilesContainer.replaceChildren(wrap);
    }

    async function loadMergeFiles() {
      if (!mergeFilesContainer) return;
      mergeFilesContainer.innerHTML = '<div class="rpdf-loading-row"><progress class="spin" aria-label="Loading"></progress><span class="t-meta">Loading PDF files...</span></div>';
      try {
        const reqFn = global.managedRequest || global.apiRequest;
        if (!reqFn) return;
        const data = await reqFn('/dashboard/files');
        const nowMs = Date.now();
        const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
        const files = (data.files || [])
          .filter((f) => {
            if (!f) return false;
            const isPdf =
              f.kind === 'rendered_pdf' ||
              (f.displayName && f.displayName.toLowerCase().endsWith('.pdf'));
            if (!isPdf) return false;
            if (f.retentionExpiresAt) {
              const exp = Date.parse(f.retentionExpiresAt);
              if (Number.isFinite(exp)) return nowMs < exp;
            }
            if (f.createdAt) {
              const created = Date.parse(f.createdAt);
              if (Number.isFinite(created)) return nowMs < created + thirtyDaysMs;
            }
            return true;
          })
          .sort((a, b) => {
            const ta = a && a.createdAt ? Date.parse(a.createdAt) || 0 : 0;
            const tb = b && b.createdAt ? Date.parse(b.createdAt) || 0 : 0;
            return tb - ta;
          });
        if (!files.length) {
          renderMergeEmpty(
            'No rendered PDFs yet',
            'Create at least two PDFs to concatenate them into a single document.',
            { label: 'Create PDF', href: '/app/?view=create-render', view: 'create-render' }
          );
          updateMergeSubmitState();
          return;
        }
        mergeFilesContainer.innerHTML = '';
        files.forEach((file) => {
          const item = document.createElement('label');
          item.className = 'merge-file-item';

          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.className = 'merge-file-checkbox';
          cb.dataset.mergeFileId = file.id;
          cb.addEventListener('change', updateMergeSubmitState);

          const info = document.createElement('div');
          info.className = 'merge-file-info';
          const name = document.createElement('strong');
          name.className = 'merge-file-name';
          name.textContent = file.displayName || file.id;
          const meta = document.createElement('span');
          meta.className = 'merge-file-meta';
          meta.textContent = `${(file.sizeBytes / 1024).toFixed(1)} KB · ${file.createdAt ? new Date(file.createdAt).toLocaleDateString() : ''}`;
          info.append(name, meta);

          item.append(cb, info);
          mergeFilesContainer.append(item);
        });
        updateMergeSubmitState();
      } catch (error) {
        renderMergeEmpty('Could not load files', error.message || 'Please try again.', {
          label: 'Retry',
          onClick: loadMergeFiles,
        });
      }
    }

    function updateMergeSubmitState() {
      const selected = document.querySelectorAll('input[data-merge-file-id]:checked');
      if (submitMergeBtn) {
        submitMergeBtn.disabled = selected.length < 2;
        submitMergeBtn.textContent =
          selected.length >= 2 ? `Merge ${selected.length} PDFs` : 'Merge PDFs';
      }
    }

    if (refreshMergeFilesBtn) {
      refreshMergeFilesBtn.addEventListener('click', loadMergeFiles);
    }

    if (mergeOptionsForm) {
      mergeOptionsForm.addEventListener('submit', (event) => {
        event.preventDefault();
        if (submitMergeBtn && !submitMergeBtn.disabled) {
          submitMergeBtn.click();
        }
      });
    }

    if (submitMergeBtn) {
      submitMergeBtn.addEventListener('click', async () => {
        const selected = Array.from(
          document.querySelectorAll('input[data-merge-file-id]:checked')
        ).map((cb) => cb.dataset.mergeFileId);
        if (selected.length < 2) {
          if (global.setNotice) global.setNotice(mergeNotice, 'Please select at least 2 PDFs to merge.', 'error');
          return;
        }
        if (global.setNotice) global.setNotice(mergeNotice);
        if (global.setButtonPending) global.setButtonPending(submitMergeBtn, true, 'Merging PDFs...');
        if (global.setNotice) global.setNotice(mergeResult, 'Concatenating selected PDFs...', 'pending');
        try {
          const options = {};
          const watermark = document.getElementById('mergeWatermarkInput')?.value?.trim();
          if (watermark) options.watermark = { text: watermark };
          const password = document.getElementById('mergePasswordInput')?.value;
          if (password) options.password = password;
          const pageNumbers = document.getElementById('mergePageNumberFormat')?.value?.trim();
          if (pageNumbers) options.pageNumbers = { format: pageNumbers };

          const payload = {
            version: '1',
            files: selected,
            ...(Object.keys(options).length > 0 ? { options } : {}),
          };
          const reqFn = global.managedRequest || global.apiRequest;
          const result = await reqFn('/dashboard/merge', {
            method: 'POST',
            body: JSON.stringify(payload),
          });
          mergeResult.dataset.state = 'success';
          mergeResult.replaceChildren();
          const summary = document.createElement('div');
          const title = document.createElement('strong');
          title.textContent = 'Merged PDF ready';
          const detail = document.createElement('span');
          detail.textContent = `${(result.size / 1024).toFixed(1)} KB · ${result.pageCount} pages`;
          summary.append(title, detail);
          const link = document.createElement('a');
          link.href = result.url;
          link.target = '_blank';
          link.rel = 'noopener';
          link.download = '';
          link.textContent = 'Download merged PDF →';
          mergeResult.append(summary, link);
          mergeResult.hidden = false;
          if (typeof global.setStatusbarMessage === 'function') {
            const sbLink = document.createElement('a');
            sbLink.href = result.url;
            sbLink.target = '_blank';
            sbLink.rel = 'noopener';
            sbLink.download = '';
            sbLink.textContent = 'Download merged PDF →';
            global.setStatusbarMessage(
              `Merged PDF ready (${(result.size / 1024).toFixed(1)} KB · ${result.pageCount} pages)`,
              'success',
              sbLink
            );
          }
          if (typeof global.refreshManagers === 'function') global.refreshManagers();
        } catch (error) {
          if (global.setNotice) global.setNotice(mergeResult, `Could not merge PDFs. ${error.message}`, 'error');
        } finally {
          if (global.setButtonPending) global.setButtonPending(submitMergeBtn, false);
        }
      });
    }

    return {
      loadMergeFiles,
      updateMergeSubmitState,
    };
  }

  const moduleExports = {
    initMergeFeature,
  };

  global.initMergeFeature = initMergeFeature;

  Object.assign(global, moduleExports);

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = moduleExports;
  }
})(typeof window === 'undefined' ? globalThis : window);
