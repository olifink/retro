(() => {
  const ESVP_KEYS = ['explorer', 'shopper', 'visitor', 'prisoner'];
  const HHH_KEYS = ['helped', 'hindered', 'hypothesis'];

  let currentState = null;
  let sortMode = 'newest'; // 'newest' | 'votes'
  let selectedCategory = 'helped';
  let customBaseUrl = localStorage.getItem('retro_custom_base_url') || '';
  let toastTimer = null;

  function generateAnonymousId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
      const buf = new Uint8Array(16);
      window.crypto.getRandomValues(buf);
      return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
    }
    return 'anon-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
  }

  function getVoterId() {
    let id = localStorage.getItem('retro_voter_id');
    if (!id) {
      id = generateAnonymousId();
      localStorage.setItem('retro_voter_id', id);
    }
    return id;
  }

  const voterId = getVoterId();

  // DOM refs
  const titleInput = document.getElementById('sessionTitleInput');
  const liveDot = document.getElementById('liveDot');
  const connectionStatus = document.getElementById('connectionStatus');
  const tabEsvp = document.getElementById('tabEsvp');
  const tabHhh = document.getElementById('tabHhh');
  const esvpSection = document.getElementById('esvpSection');
  const hhhSection = document.getElementById('hhhSection');

  const esvpTotalPill = document.getElementById('esvpTotalPill');
  const toggleEsvpHideBtn = document.getElementById('toggleEsvpHideBtn');
  const esvpBlindBanner = document.getElementById('esvpBlindBanner');
  const revealEsvpInlineBtn = document.getElementById('revealEsvpInlineBtn');
  const resetEsvpBtn = document.getElementById('resetEsvpBtn');

  const sidebarQrImg = document.getElementById('sidebarQrImg');
  const sidebarJoinUrl = document.getElementById('sidebarJoinUrl');
  const copyUrlBtn = document.getElementById('copyUrlBtn');
  const enlargeQrBtn = document.getElementById('enlargeQrBtn');
  const customBaseUrlInput = document.getElementById('customBaseUrlInput');
  const applyBaseUrlBtn = document.getElementById('applyBaseUrlBtn');

  const openQrModalBtn = document.getElementById('openQrModalBtn');
  const qrModal = document.getElementById('qrModal');
  const modalQrImg = document.getElementById('modalQrImg');
  const modalJoinUrl = document.getElementById('modalJoinUrl');
  const modalCopyBtn = document.getElementById('modalCopyBtn');
  const closeQrModalBtn = document.getElementById('closeQrModalBtn');
  const resetAllBtn = document.getElementById('resetAllBtn');

  const hhhTotalPill = document.getElementById('hhhTotalPill');
  const sortHhhBtn = document.getElementById('sortHhhBtn');
  const toggleHhhHideBtn = document.getElementById('toggleHhhHideBtn');
  const hhhBlindBanner = document.getElementById('hhhBlindBanner');
  const revealHhhInlineBtn = document.getElementById('revealHhhInlineBtn');
  const exportMdBtn = document.getElementById('exportMdBtn');
  const resetHhhBtn = document.getElementById('resetHhhBtn');
  const boardHhhForm = document.getElementById('boardHhhForm');
  const boardCategoryPills = document.getElementById('boardCategoryPills');
  const boardHhhInput = document.getElementById('boardHhhInput');

  const toastEl = document.getElementById('toast');

  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2600);
  }

  async function apiPost(url, body, method = 'POST') {
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  }

  function getJoinUrl() {
    const serverBase = currentState?.publicUrl || '';
    const base = (customBaseUrl || serverBase || window.location.origin).replace(/\/+$/, '');
    return `${base}/join`;
  }

  function updateQrDisplay() {
    const joinUrl = getJoinUrl();
    const qrSrc = `/api/qr?url=${encodeURIComponent(joinUrl)}`;
    if (sidebarQrImg.dataset.url !== joinUrl) {
      sidebarQrImg.src = qrSrc;
      sidebarQrImg.dataset.url = joinUrl;
      modalQrImg.src = qrSrc;
    }
    sidebarJoinUrl.textContent = joinUrl;
    modalJoinUrl.textContent = joinUrl;
    if (!customBaseUrlInput.matches(':focus')) {
      customBaseUrlInput.value = customBaseUrl || currentState?.publicUrl || window.location.origin;
    }
  }

  async function copyJoinLink() {
    const url = getJoinUrl();
    try {
      await navigator.clipboard.writeText(url);
      showToast('Join link copied to clipboard');
    } catch {
      const temp = document.createElement('input');
      temp.value = url;
      document.body.appendChild(temp);
      temp.select();
      document.execCommand('copy');
      temp.remove();
      showToast('Join link copied');
    }
  }

  function renderEsvp(state) {
    const { total, hidden, counts } = state.esvp;
    esvpTotalPill.textContent = `${total} ${total === 1 ? 'vote' : 'votes'}`;
    toggleEsvpHideBtn.textContent = hidden ? 'Reveal Votes' : 'Hide Votes';
    esvpBlindBanner.classList.toggle('hidden', !hidden);

    for (const key of ESVP_KEYS) {
      const countEl = document.querySelector(`[data-count="${key}"]`);
      const pctEl = document.querySelector(`[data-pct="${key}"]`);
      const barEl = document.querySelector(`[data-bar="${key}"]`);

      if (hidden || !counts) {
        countEl.textContent = '•';
        pctEl.textContent = 'Hidden';
        barEl.style.width = '0%';
      } else {
        const count = counts[key] || 0;
        const pct = total > 0 ? Math.round((count / total) * 100) : 0;
        countEl.textContent = String(count);
        pctEl.textContent = `${pct}%`;
        barEl.style.width = `${pct}%`;
      }
    }
  }

  function renderHhh(state) {
    const { total, hidden, counts, items } = state.hhh;
    hhhTotalPill.textContent = `${total} ${total === 1 ? 'one-liner' : 'one-liners'}`;
    toggleHhhHideBtn.textContent = hidden ? 'Reveal Cards' : 'Hide Cards';
    hhhBlindBanner.classList.toggle('hidden', !hidden);

    for (const cat of HHH_KEYS) {
      document.getElementById(`count-${cat}`).textContent = String(counts[cat] || 0);
      const listEl = document.getElementById(`list-${cat}`);
      listEl.textContent = '';

      if (hidden) {
        const c = counts[cat] || 0;
        const div = document.createElement('div');
        div.className = 'empty-state';
        div.textContent =
          c === 0
            ? 'No one-liners submitted yet.'
            : `${c} anonymous ${c === 1 ? 'one-liner' : 'one-liners'} waiting to be revealed.`;
        listEl.appendChild(div);
        continue;
      }

      const catItems = items.filter((item) => item.category === cat);
      if (sortMode === 'votes') {
        catItems.sort((a, b) => b.voteCount - a.voteCount || b.createdAt - a.createdAt);
      } else {
        catItems.sort((a, b) => b.createdAt - a.createdAt);
      }

      if (catItems.length === 0) {
        const div = document.createElement('div');
        div.className = 'empty-state';
        div.textContent = 'No one-liners yet. Participants can add them via the QR link.';
        listEl.appendChild(div);
        continue;
      }

      for (const item of catItems) {
        const card = document.createElement('div');
        card.className = 'hhh-item';

        const p = document.createElement('p');
        p.className = 'hhh-item-text';
        p.textContent = item.text;

        const actions = document.createElement('div');
        actions.className = 'hhh-item-actions';

        const upvoteBtn = document.createElement('button');
        upvoteBtn.type = 'button';
        upvoteBtn.className = 'upvote-btn';
        upvoteBtn.title = 'Upvote this one-liner';
        upvoteBtn.textContent = `▲ ${item.voteCount}`;
        upvoteBtn.addEventListener('click', async () => {
          try {
            await apiPost(`/api/hhh/items/${encodeURIComponent(item.id)}/upvote`, { voterId });
          } catch (err) {
            showToast(err.message);
          }
        });

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'delete-btn';
        delBtn.title = 'Remove one-liner';
        delBtn.setAttribute('aria-label', 'Remove one-liner');
        delBtn.textContent = '×';
        delBtn.addEventListener('click', async () => {
          try {
            await apiPost(
              `/api/hhh/items/${encodeURIComponent(item.id)}`,
              { facilitator: true },
              'DELETE'
            );
          } catch (err) {
            showToast(err.message);
          }
        });

        actions.appendChild(upvoteBtn);
        actions.appendChild(delBtn);
        card.appendChild(p);
        card.appendChild(actions);
        listEl.appendChild(card);
      }
    }
  }

  function render(state) {
    currentState = state;

    if (!titleInput.matches(':focus') && titleInput.value !== state.sessionTitle) {
      titleInput.value = state.sessionTitle;
    }
    document.title = `${state.sessionTitle} — Retro Board`;

    const clients = state.connectedClients || 0;
    connectionStatus.textContent = `Live · ${clients} ${clients === 1 ? 'connected' : 'connected'}`;
    liveDot.classList.remove('offline');

    const isEsvp = state.activeActivity === 'esvp';
    tabEsvp.classList.toggle('active', isEsvp);
    tabHhh.classList.toggle('active', !isEsvp);
    esvpSection.classList.toggle('hidden', !isEsvp);
    hhhSection.classList.toggle('hidden', isEsvp);

    updateQrDisplay();
    renderEsvp(state);
    renderHhh(state);
  }

  function exportMarkdown() {
    if (!currentState) return;
    const { sessionTitle, esvp, hhh } = currentState;
    const lines = [`# ${sessionTitle}`, ''];

    lines.push('## ESVP Check-In');
    if (esvp.hidden || !esvp.counts) {
      lines.push(`- Total votes: ${esvp.total} (currently hidden)`);
    } else {
      lines.push(`- Explorer: ${esvp.counts.explorer}`);
      lines.push(`- Shopper: ${esvp.counts.shopper}`);
      lines.push(`- Visitor: ${esvp.counts.visitor}`);
      lines.push(`- Prisoner: ${esvp.counts.prisoner}`);
      lines.push(`- **Total**: ${esvp.total}`);
    }
    lines.push('');

    const sections = [
      ['helped', 'Helped'],
      ['hindered', 'Hindered'],
      ['hypothesis', 'Hypothesis'],
    ];
    lines.push('## HHH (Helped, Hindered, Hypothesis)');
    for (const [key, label] of sections) {
      lines.push('', `### ${label}`);
      const items = hhh.items
        .filter((i) => i.category === key)
        .sort((a, b) => b.voteCount - a.voteCount || b.createdAt - a.createdAt);
      if (items.length === 0) {
        lines.push('- *(none)*');
      } else {
        for (const item of items) {
          const votesSuffix = item.voteCount > 0 ? ` (+${item.voteCount})` : '';
          lines.push(`- ${item.text}${votesSuffix}`);
        }
      }
    }

    const blob = new Blob([lines.join('\n') + '\n'], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${sessionTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'retro'}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('Exported retrospective notes (.md)');
  }

  // Event listeners
  titleInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') titleInput.blur();
  });

  titleInput.addEventListener('blur', async () => {
    const val = titleInput.value.trim();
    if (!val) {
      titleInput.value = currentState?.sessionTitle || 'Team Retrospective';
      return;
    }
    if (val !== currentState?.sessionTitle) {
      try {
        await apiPost('/api/session/config', { sessionTitle: val });
      } catch (err) {
        showToast(err.message);
      }
    }
  });

  tabEsvp.addEventListener('click', () => {
    apiPost('/api/session/config', { activeActivity: 'esvp' }).catch((e) => showToast(e.message));
  });

  tabHhh.addEventListener('click', () => {
    apiPost('/api/session/config', { activeActivity: 'hhh' }).catch((e) => showToast(e.message));
  });

  toggleEsvpHideBtn.addEventListener('click', () => {
    if (!currentState) return;
    apiPost('/api/session/config', { esvpHidden: !currentState.esvp.hidden }).catch((e) =>
      showToast(e.message)
    );
  });

  revealEsvpInlineBtn.addEventListener('click', () => {
    apiPost('/api/session/config', { esvpHidden: false }).catch((e) => showToast(e.message));
  });

  toggleHhhHideBtn.addEventListener('click', () => {
    if (!currentState) return;
    apiPost('/api/session/config', { hhhHidden: !currentState.hhh.hidden }).catch((e) =>
      showToast(e.message)
    );
  });

  revealHhhInlineBtn.addEventListener('click', () => {
    apiPost('/api/session/config', { hhhHidden: false }).catch((e) => showToast(e.message));
  });

  sortHhhBtn.addEventListener('click', () => {
    sortMode = sortMode === 'newest' ? 'votes' : 'newest';
    sortHhhBtn.textContent = sortMode === 'newest' ? 'Sort: Newest' : 'Sort: Top Voted';
    if (currentState) renderHhh(currentState);
  });

  exportMdBtn.addEventListener('click', exportMarkdown);

  resetEsvpBtn.addEventListener('click', async () => {
    if (!confirm('Reset all ESVP votes and start a fresh check-in round?')) return;
    try {
      await apiPost('/api/session/reset', { scope: 'esvp' });
      showToast('ESVP poll reset');
    } catch (err) {
      showToast(err.message);
    }
  });

  resetHhhBtn.addEventListener('click', async () => {
    if (!confirm('Clear all HHH one-liners?')) return;
    try {
      await apiPost('/api/session/reset', { scope: 'hhh' });
      showToast('HHH board cleared');
    } catch (err) {
      showToast(err.message);
    }
  });

  resetAllBtn.addEventListener('click', async () => {
    if (!confirm('Reset the entire session (both ESVP votes and HHH one-liners)?')) return;
    try {
      await apiPost('/api/session/reset', { scope: 'all' });
      showToast('Session reset');
    } catch (err) {
      showToast(err.message);
    }
  });

  boardCategoryPills.addEventListener('click', (e) => {
    const btn = e.target.closest('.cat-pill');
    if (!btn) return;
    selectedCategory = btn.dataset.category;
    for (const pill of boardCategoryPills.querySelectorAll('.cat-pill')) {
      pill.classList.toggle('active', pill === btn);
    }
    boardHhhInput.focus();
  });

  boardHhhForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = boardHhhInput.value.trim();
    if (!text) return;
    try {
      await apiPost('/api/hhh/items', { voterId, category: selectedCategory, text });
      boardHhhInput.value = '';
      showToast(`Added to ${selectedCategory}`);
    } catch (err) {
      showToast(err.message);
    }
  });

  copyUrlBtn.addEventListener('click', copyJoinLink);
  modalCopyBtn.addEventListener('click', copyJoinLink);

  const openModal = () => {
    updateQrDisplay();
    qrModal.classList.remove('hidden');
  };
  const closeModal = () => qrModal.classList.add('hidden');

  openQrModalBtn.addEventListener('click', openModal);
  enlargeQrBtn.addEventListener('click', openModal);
  closeQrModalBtn.addEventListener('click', closeModal);
  qrModal.addEventListener('click', (e) => {
    if (e.target === qrModal) closeModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeModal();
  });

  applyBaseUrlBtn.addEventListener('click', () => {
    const val = customBaseUrlInput.value.trim().replace(/\/+$/, '');
    if (!val) {
      customBaseUrl = '';
      localStorage.removeItem('retro_custom_base_url');
      updateQrDisplay();
      showToast('Reset QR URL to default');
      return;
    }
    try {
      new URL(val);
    } catch {
      showToast('Please enter a valid URL (e.g. http://192.168.1.50:3000)');
      return;
    }
    customBaseUrl = val;
    localStorage.setItem('retro_custom_base_url', val);
    updateQrDisplay();
    showToast('QR join URL updated');
  });

  // Connect to live SSE stream
  function connect() {
    const es = new EventSource('/api/events');
    es.addEventListener('state', (event) => {
      try {
        render(JSON.parse(event.data));
      } catch {
        // ignore malformed chunk
      }
    });
    es.onerror = () => {
      liveDot.classList.add('offline');
      connectionStatus.textContent = 'Reconnecting…';
    };
  }

  // Initial fetch + SSE
  fetch('/api/state')
    .then((r) => r.json())
    .then(render)
    .catch(() => {});
  connect();
})();
