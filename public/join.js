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
  let myElephantMeta = safeReadJson('retro_my_elephant', { round: 0, ownIds: [], upvotedIds: [] });
  let myFutureMeta = safeReadJson('retro_my_future', { round: 0, ownIds: [], upvotedIds: [] });

  // DOM refs
  const joinSessionTitle = document.getElementById('joinSessionTitle');
  const liveDot = document.getElementById('liveDot');
  const connectionStatus = document.getElementById('connectionStatus');
  const tabEsvp = document.getElementById('tabEsvp');
  const tabHhh = document.getElementById('tabHhh');
  const tabElephant = document.getElementById('tabElephant');
  const tabFuture = document.getElementById('tabFuture');
  const esvpSection = document.getElementById('esvpSection');
  const hhhSection = document.getElementById('hhhSection');
  const elephantSection = document.getElementById('elephantSection');
  const futureSection = document.getElementById('futureSection');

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
  const joinElephantForm = document.getElementById('joinElephantForm');
  const joinElephantInput = document.getElementById('joinElephantInput');
  const joinElephantSubmitBtn = document.getElementById('joinElephantSubmitBtn');
  const elephantCharCounter = document.getElementById('elephantCharCounter');
  const elephantHiddenNotice = document.getElementById('elephantHiddenNotice');
  const elephantTotalPill = document.getElementById('elephantTotalPill');
  const joinElephantList = document.getElementById('joinElephantList');

  const joinFutureForm = document.getElementById('joinFutureForm');
  const joinFutureInput = document.getElementById('joinFutureInput');
  const joinFutureSubmitBtn = document.getElementById('joinFutureSubmitBtn');
  const futureCharCounter = document.getElementById('futureCharCounter');
  const futureHiddenNotice = document.getElementById('futureHiddenNotice');
  const joinFutureGroups = document.getElementById('joinFutureGroups');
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

  function saveMyElephantMeta() {
    localStorage.setItem('retro_my_elephant', JSON.stringify(myElephantMeta));
  }

  function saveMyFutureMeta() {
    localStorage.setItem('retro_my_future', JSON.stringify(myFutureMeta));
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
    tabEsvp.classList.toggle('active', tab === 'esvp');
    tabHhh.classList.toggle('active', tab === 'hhh');
    tabElephant.classList.toggle('active', tab === 'elephant');
    tabFuture.classList.toggle('active', tab === 'future');

    esvpSection.classList.toggle('hidden', tab !== 'esvp');
    hhhSection.classList.toggle('hidden', tab !== 'hhh');
    elephantSection.classList.toggle('hidden', tab !== 'elephant');
    futureSection.classList.toggle('hidden', tab !== 'future');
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

  function renderInteractiveCard(item, { meta, saveMeta, apiBase, deleteToast }) {
    const card = document.createElement('div');
    card.className = 'hhh-item';

    const p = document.createElement('p');
    p.className = 'hhh-item-text';
    p.textContent = item.text;

    const actions = document.createElement('div');
    actions.className = 'hhh-item-actions';

    const isUpvoted = meta.upvotedIds.includes(item.id);
    const upvoteBtn = document.createElement('button');
    upvoteBtn.type = 'button';
    upvoteBtn.className = `upvote-btn${isUpvoted ? ' upvoted' : ''}`;
    upvoteBtn.title = 'Upvote';
    upvoteBtn.textContent = `▲ ${item.voteCount}`;
    upvoteBtn.addEventListener('click', async () => {
      try {
        const res = await apiPost(`${apiBase}/${encodeURIComponent(item.id)}/upvote`, {
          voterId,
        });
        if (res.upvoted) {
          if (!meta.upvotedIds.includes(item.id)) meta.upvotedIds.push(item.id);
        } else {
          meta.upvotedIds = meta.upvotedIds.filter((id) => id !== item.id);
        }
        saveMeta();
      } catch (err) {
        showToast(err.message);
      }
    });
    actions.appendChild(upvoteBtn);

    if (meta.ownIds.includes(item.id)) {
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'delete-btn';
      delBtn.title = 'Delete your submission';
      delBtn.setAttribute('aria-label', 'Delete your submission');
      delBtn.textContent = '×';
      delBtn.addEventListener('click', async () => {
        try {
          await apiPost(`${apiBase}/${encodeURIComponent(item.id)}`, { voterId }, 'DELETE');
          meta.ownIds = meta.ownIds.filter((id) => id !== item.id);
          saveMeta();
          showToast(deleteToast);
        } catch (err) {
          showToast(err.message);
        }
      });
      actions.appendChild(delBtn);
    }

    card.appendChild(p);
    card.appendChild(actions);
    return card;
  }

  function renderElephant(state) {
    const { round, total, hidden, items } = state.elephant;

    if (myElephantMeta.round !== round) {
      myElephantMeta = { round, ownIds: [], upvotedIds: [] };
      saveMyElephantMeta();
    }

    elephantTotalPill.textContent = `${total} ${total === 1 ? 'response' : 'responses'}`;
    elephantHiddenNotice.classList.toggle('hidden', !hidden);
    joinElephantList.textContent = '';

    if (hidden) {
      const div = document.createElement('div');
      div.className = 'empty-state';
      div.textContent =
        total === 0
          ? 'No responses submitted yet.'
          : `${total} anonymous ${total === 1 ? 'response' : 'responses'} submitted (hidden until reveal).`;
      joinElephantList.appendChild(div);
      return;
    }

    if (items.length === 0) {
      const div = document.createElement('div');
      div.className = 'empty-state';
      div.textContent = 'No responses yet — share candidly above.';
      joinElephantList.appendChild(div);
      return;
    }

    const sorted = [...items].sort((a, b) => b.voteCount - a.voteCount || b.createdAt - a.createdAt);
    for (const item of sorted) {
      joinElephantList.appendChild(
        renderInteractiveCard(item, {
          meta: myElephantMeta,
          saveMeta: saveMyElephantMeta,
          apiBase: '/api/elephant/items',
          deleteToast: 'Response removed',
        })
      );
    }
  }

  function renderFuture(state) {
    const { round, total, hidden, groups, items } = state.future;

    if (myFutureMeta.round !== round) {
      myFutureMeta = { round, ownIds: [], upvotedIds: [] };
      saveMyFutureMeta();
    }

    futureHiddenNotice.classList.toggle('hidden', !hidden);
    joinFutureGroups.textContent = '';

    if (hidden) {
      const div = document.createElement('div');
      div.className = 'empty-state';
      div.textContent =
        total === 0
          ? 'No headlines submitted yet.'
          : `${total} anonymous ${total === 1 ? 'headline' : 'headlines'} submitted (hidden until reveal).`;
      joinFutureGroups.appendChild(div);
      return;
    }

    const buckets = [
      ...groups.map((g) => ({ id: g.id, name: g.name, isUngrouped: false })),
      { id: null, name: groups.length > 0 ? 'Ungrouped Headlines' : 'Headlines (6 Months Out)', isUngrouped: true },
    ];

    for (const bucket of buckets) {
      const bucketItems = items
        .filter((i) => (bucket.id === null ? !i.groupId : i.groupId === bucket.id))
        .sort((a, b) => b.voteCount - a.voteCount || b.createdAt - a.createdAt);

      if (bucket.isUngrouped && groups.length > 0 && bucketItems.length === 0) {
        continue;
      }

      const col = document.createElement('div');
      col.className = 'future-group-card';

      const head = document.createElement('div');
      head.className = `future-group-head${bucket.isUngrouped && groups.length > 0 ? ' ungrouped' : ''}`;
      const headLeft = document.createElement('div');
      const title = document.createElement('h2');
      title.className = 'future-group-title';
      title.textContent = bucket.name;
      headLeft.appendChild(title);
      const countBadge = document.createElement('span');
      countBadge.className = 'pill';
      countBadge.textContent = `${bucketItems.length}`;
      head.appendChild(headLeft);
      head.appendChild(countBadge);

      const list = document.createElement('div');
      list.className = 'hhh-list';
      if (bucketItems.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'empty-state';
        empty.textContent = 'No headlines yet — write one from 6 months out above!';
        list.appendChild(empty);
      } else {
        for (const item of bucketItems) {
          list.appendChild(
            renderInteractiveCard(item, {
              meta: myFutureMeta,
              saveMeta: saveMyFutureMeta,
              apiBase: '/api/future/items',
              deleteToast: 'Headline removed',
            })
          );
        }
      }

      col.appendChild(head);
      col.appendChild(list);
      joinFutureGroups.appendChild(col);
    }
  }

  function render(state) {
    currentState = state;
    joinSessionTitle.textContent = state.sessionTitle;
    document.title = `${state.sessionTitle} — Join Anonymously`;
    liveDot.classList.remove('offline');
    connectionStatus.textContent = 'Connected';

    const activityLabels = {
      esvp: 'Switched to ESVP Poll',
      hhh: 'Switched to HHH One-Liners',
      elephant: 'Switched to Elephant in the Room',
      future: 'Switched to Remember the Future',
    };

    // Follow facilitator when they switch activities on the board
    if (lastServerActivity === null) {
      const urlActivity = new URLSearchParams(window.location.search).get('activity');
      const validUrl = ['esvp', 'hhh', 'elephant', 'future'].includes(urlActivity);
      setVisibleTab(validUrl ? urlActivity : state.activeActivity);
      lastServerActivity = state.activeActivity;
    } else if (state.activeActivity !== lastServerActivity) {
      lastServerActivity = state.activeActivity;
      setVisibleTab(state.activeActivity);
      showToast(activityLabels[state.activeActivity] || 'Activity updated');
    }

    renderEsvp(state);
    renderHhh(state);
    renderElephant(state);
    renderFuture(state);
  }

  // Event listeners
  tabEsvp.addEventListener('click', () => setVisibleTab('esvp'));
  tabHhh.addEventListener('click', () => setVisibleTab('hhh'));
  tabElephant.addEventListener('click', () => setVisibleTab('elephant'));
  tabFuture.addEventListener('click', () => setVisibleTab('future'));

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

  joinElephantInput.addEventListener('input', () => {
    elephantCharCounter.textContent = `${joinElephantInput.value.length} / 240`;
  });

  joinElephantForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = joinElephantInput.value.trim();
    if (!text) return;
    joinElephantSubmitBtn.disabled = true;
    try {
      const created = await apiPost('/api/elephant/items', { voterId, text });
      if (!myElephantMeta.ownIds.includes(created.id)) {
        myElephantMeta.ownIds.push(created.id);
        saveMyElephantMeta();
      }
      joinElephantInput.value = '';
      elephantCharCounter.textContent = '0 / 240';
      showToast('Submitted anonymously!');
    } catch (err) {
      showToast(err.message);
    } finally {
      joinElephantSubmitBtn.disabled = false;
      joinElephantInput.focus();
    }
  });

  joinFutureInput.addEventListener('input', () => {
    futureCharCounter.textContent = `${joinFutureInput.value.length} / 240`;
  });

  joinFutureForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = joinFutureInput.value.trim();
    if (!text) return;
    joinFutureSubmitBtn.disabled = true;
    try {
      const created = await apiPost('/api/future/items', { voterId, text });
      if (!myFutureMeta.ownIds.includes(created.id)) {
        myFutureMeta.ownIds.push(created.id);
        saveMyFutureMeta();
      }
      joinFutureInput.value = '';
      futureCharCounter.textContent = '0 / 240';
      showToast('Headline posted anonymously!');
    } catch (err) {
      showToast(err.message);
    } finally {
      joinFutureSubmitBtn.disabled = false;
      joinFutureInput.focus();
    }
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
