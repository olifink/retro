(() => {
  const ESVP_KEYS = ['explorer', 'shopper', 'visitor', 'prisoner'];
  const HHH_KEYS = ['helped', 'hindered', 'hypothesis'];
  const PLACEHOLDERS = {
    helped: 'What helped the team this sprint?',
    hindered: 'What slowed us down or got in the way?',
    hypothesis: 'What experiment should we try next?',
  };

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

  function safeReadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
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

  let currentState = null;
  let lastServerActivity = null;
  let visibleTab = 'esvp';
  let selectedCategory = 'helped';
  let activeFilter = 'all';
  let toastTimer = null;

  // Local client-only tracking (never shared publicly)
  let myEsvp = safeReadJson('retro_my_esvp', { round: 0, choice: null });
  let myHhhMeta = safeReadJson('retro_my_hhh', { round: 0, ownIds: [], upvotedIds: [] });

  // DOM refs
  const joinSessionTitle = document.getElementById('joinSessionTitle');
  const liveDot = document.getElementById('liveDot');
  const connectionStatus = document.getElementById('connectionStatus');
  const tabEsvp = document.getElementById('tabEsvp');
  const tabHhh = document.getElementById('tabHhh');
  const esvpSection = document.getElementById('esvpSection');
  const hhhSection = document.getElementById('hhhSection');

  const esvpTotalPill = document.getElementById('esvpTotalPill');
  const esvpHiddenNotice = document.getElementById('esvpHiddenNotice');
  const esvpOptions = document.getElementById('esvpOptions');

  const joinHhhForm = document.getElementById('joinHhhForm');
  const joinCategoryPills = document.getElementById('joinCategoryPills');
  const joinHhhInput = document.getElementById('joinHhhInput');
  const joinHhhSubmitBtn = document.getElementById('joinHhhSubmitBtn');
  const charCounter = document.getElementById('charCounter');
  const hhhHiddenNotice = document.getElementById('hhhHiddenNotice');
  const filterChips = document.getElementById('filterChips');
  const toastEl = document.getElementById('toast');

  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2500);
  }

  function saveMyEsvp() {
    localStorage.setItem('retro_my_esvp', JSON.stringify(myEsvp));
  }

  function saveMyHhhMeta() {
    localStorage.setItem('retro_my_hhh', JSON.stringify(myHhhMeta));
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

  function setVisibleTab(tab) {
    visibleTab = tab;
    const isEsvp = tab === 'esvp';
    tabEsvp.classList.toggle('active', isEsvp);
    tabHhh.classList.toggle('active', !isEsvp);
    esvpSection.classList.toggle('hidden', !isEsvp);
    hhhSection.classList.toggle('hidden', isEsvp);
  }

  function renderEsvp(state) {
    const { round, total, hidden, counts } = state.esvp;

    // Clear old local selection if facilitator reset ESVP
    if (myEsvp.round !== round) {
      myEsvp = { round, choice: null };
      saveMyEsvp();
    }

    esvpTotalPill.textContent = `${total} ${total === 1 ? 'vote' : 'votes'}`;
    esvpHiddenNotice.classList.toggle('hidden', !hidden);

    for (const key of ESVP_KEYS) {
      const btn = esvpOptions.querySelector(`[data-choice="${key}"]`);
      const countEl = btn.querySelector(`[data-count="${key}"]`);
      const pctEl = btn.querySelector(`[data-pct="${key}"]`);
      const barEl = btn.querySelector(`[data-bar="${key}"]`);
      const tagEl = btn.querySelector(`[data-selected-tag="${key}"]`);

      const isSelected = myEsvp.choice === key;
      btn.classList.toggle('selected', isSelected);
      tagEl.classList.toggle('hidden', !isSelected);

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
    const { round, total, hidden, counts, items } = state.hhh;

    if (myHhhMeta.round !== round) {
      myHhhMeta = { round, ownIds: [], upvotedIds: [] };
      saveMyHhhMeta();
    }

    hhhHiddenNotice.classList.toggle('hidden', !hidden);

    document.getElementById('chipCount-all').textContent = String(total);
    for (const cat of HHH_KEYS) {
      document.getElementById(`chipCount-${cat}`).textContent = String(counts[cat] || 0);
      document.getElementById(`count-${cat}`).textContent = String(counts[cat] || 0);

      const groupEl = document.getElementById(`group-${cat}`);
      groupEl.classList.toggle('hidden', activeFilter !== 'all' && activeFilter !== cat);

      const listEl = document.getElementById(`list-${cat}`);
      listEl.textContent = '';

      if (hidden) {
        const c = counts[cat] || 0;
        const div = document.createElement('div');
        div.className = 'empty-state';
        div.textContent =
          c === 0
            ? 'Nothing submitted here yet.'
            : `${c} anonymous ${c === 1 ? 'one-liner' : 'one-liners'} submitted (hidden until reveal).`;
        listEl.appendChild(div);
        continue;
      }

      const catItems = items.filter((item) => item.category === cat);
      if (catItems.length === 0) {
        const div = document.createElement('div');
        div.className = 'empty-state';
        div.textContent = 'No one-liners yet — be the first to add one above!';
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

        const isUpvoted = myHhhMeta.upvotedIds.includes(item.id);
        const upvoteBtn = document.createElement('button');
        upvoteBtn.type = 'button';
        upvoteBtn.className = `upvote-btn${isUpvoted ? ' upvoted' : ''}`;
        upvoteBtn.title = 'Upvote';
        upvoteBtn.textContent = `▲ ${item.voteCount}`;
        upvoteBtn.addEventListener('click', async () => {
          try {
            const res = await apiPost(`/api/hhh/items/${encodeURIComponent(item.id)}/upvote`, {
              voterId,
            });
            if (res.upvoted) {
              if (!myHhhMeta.upvotedIds.includes(item.id)) myHhhMeta.upvotedIds.push(item.id);
            } else {
              myHhhMeta.upvotedIds = myHhhMeta.upvotedIds.filter((id) => id !== item.id);
            }
            saveMyHhhMeta();
          } catch (err) {
            showToast(err.message);
          }
        });
        actions.appendChild(upvoteBtn);

        if (myHhhMeta.ownIds.includes(item.id)) {
          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'delete-btn';
          delBtn.title = 'Delete your one-liner';
          delBtn.setAttribute('aria-label', 'Delete your one-liner');
          delBtn.textContent = '×';
          delBtn.addEventListener('click', async () => {
            try {
              await apiPost(
                `/api/hhh/items/${encodeURIComponent(item.id)}`,
                { voterId },
                'DELETE'
              );
              myHhhMeta.ownIds = myHhhMeta.ownIds.filter((id) => id !== item.id);
              saveMyHhhMeta();
              showToast('One-liner removed');
            } catch (err) {
              showToast(err.message);
            }
          });
          actions.appendChild(delBtn);
        }

        card.appendChild(p);
        card.appendChild(actions);
        listEl.appendChild(card);
      }
    }
  }

  function render(state) {
    currentState = state;
    joinSessionTitle.textContent = state.sessionTitle;
    document.title = `${state.sessionTitle} — Join Anonymously`;
    liveDot.classList.remove('offline');
    connectionStatus.textContent = 'Connected';

    // Follow facilitator when they switch activities on the board
    if (lastServerActivity === null) {
      const urlActivity = new URLSearchParams(window.location.search).get('activity');
      setVisibleTab(urlActivity === 'esvp' || urlActivity === 'hhh' ? urlActivity : state.activeActivity);
      lastServerActivity = state.activeActivity;
    } else if (state.activeActivity !== lastServerActivity) {
      lastServerActivity = state.activeActivity;
      setVisibleTab(state.activeActivity);
      showToast(
        state.activeActivity === 'hhh'
          ? 'Switched to HHH One-Liners'
          : 'Switched to ESVP Poll'
      );
    }

    renderEsvp(state);
    renderHhh(state);
  }

  // Event listeners
  tabEsvp.addEventListener('click', () => setVisibleTab('esvp'));
  tabHhh.addEventListener('click', () => setVisibleTab('hhh'));

  esvpOptions.addEventListener('click', async (e) => {
    const btn = e.target.closest('.esvp-vote-btn');
    if (!btn) return;
    const choice = btn.dataset.choice;
    try {
      const res = await apiPost('/api/esvp/vote', { voterId, choice });
      myEsvp = { round: res.round, choice: res.choice };
      saveMyEsvp();
      if (currentState) renderEsvp(currentState);
      showToast(`Voted ${choice.charAt(0).toUpperCase() + choice.slice(1)} anonymously`);
    } catch (err) {
      showToast(err.message);
    }
  });

  joinCategoryPills.addEventListener('click', (e) => {
    const btn = e.target.closest('.cat-pill');
    if (!btn) return;
    selectedCategory = btn.dataset.category;
    for (const pill of joinCategoryPills.querySelectorAll('.cat-pill')) {
      pill.classList.toggle('active', pill === btn);
    }
    joinHhhInput.placeholder = PLACEHOLDERS[selectedCategory];
    joinHhhInput.focus();
  });

  joinHhhInput.addEventListener('input', () => {
    charCounter.textContent = `${joinHhhInput.value.length} / 240`;
  });

  joinHhhForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = joinHhhInput.value.trim();
    if (!text) return;
    joinHhhSubmitBtn.disabled = true;
    try {
      const created = await apiPost('/api/hhh/items', {
        voterId,
        category: selectedCategory,
        text,
      });
      if (!myHhhMeta.ownIds.includes(created.id)) {
        myHhhMeta.ownIds.push(created.id);
        saveMyHhhMeta();
      }
      joinHhhInput.value = '';
      charCounter.textContent = '0 / 240';
      showToast(`Added to ${selectedCategory} anonymously!`);
    } catch (err) {
      showToast(err.message);
    } finally {
      joinHhhSubmitBtn.disabled = false;
      joinHhhInput.focus();
    }
  });

  filterChips.addEventListener('click', (e) => {
    const btn = e.target.closest('.chip');
    if (!btn) return;
    activeFilter = btn.dataset.filter;
    for (const chip of filterChips.querySelectorAll('.chip')) {
      chip.classList.toggle('active', chip === btn);
    }
    if (currentState) renderHhh(currentState);
  });

  // Live SSE updates
  function connect() {
    const es = new EventSource('/api/events');
    es.addEventListener('state', (event) => {
      try {
        render(JSON.parse(event.data));
      } catch {
        // ignore
      }
    });
    es.onerror = () => {
      liveDot.classList.add('offline');
      connectionStatus.textContent = 'Reconnecting…';
    };
  }

  fetch('/api/state')
    .then((r) => r.json())
    .then(render)
    .catch(() => {});
  connect();
})();
