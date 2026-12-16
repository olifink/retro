import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRetroServer } from '../src/server.js';

describe('Retro Board HTTP & SSE server', () => {
  let server;
  let baseUrl;

  before(async () => {
    const created = createRetroServer({ publicUrl: 'http://192.168.1.50:3000' });
    server = created.server;
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    server.closeAllSse();
    await new Promise((resolve) => server.close(resolve));
  });

  async function jsonRequest(pathname, { method = 'GET', body } = {}) {
    const res = await fetch(`${baseUrl}${pathname}`, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = await res.json();
    return { status: res.status, data };
  }

  it('serves health check, frontend pages, and SVG QR code', async () => {
    const health = await jsonRequest('/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.data.status, 'ok');

    const boardRes = await fetch(`${baseUrl}/`);
    assert.equal(boardRes.status, 200);
    assert.match(await boardRes.text(), /ESVP Check-In/);

    const joinRes = await fetch(`${baseUrl}/join`);
    assert.equal(joinRes.status, 200);
    assert.match(await joinRes.text(), /How are you feeling today/);

    const qrRes = await fetch(`${baseUrl}/api/qr?url=${encodeURIComponent('http://192.168.1.50:3000/join')}`);
    assert.equal(qrRes.status, 200);
    assert.match(qrRes.headers.get('content-type'), /image\/svg\+xml/);
    const svg = await qrRes.text();
    assert.ok(svg.startsWith('<svg '));
  });

  it('handles anonymous ESVP voting, vote changes, blind mode, and strict anonymity', async () => {
    await jsonRequest('/api/session/reset', { method: 'POST', body: { scope: 'all' } });

    const voterA = 'secret-anon-voter-a-1234';
    const voterB = 'secret-anon-voter-b-5678';

    let r = await jsonRequest('/api/esvp/vote', {
      method: 'POST',
      body: { voterId: voterA, choice: 'explorer' },
    });
    assert.equal(r.status, 200);

    r = await jsonRequest('/api/esvp/vote', {
      method: 'POST',
      body: { voterId: voterB, choice: 'prisoner' },
    });
    assert.equal(r.status, 200);

    // Voter A changes mind to shopper -> should not double-count
    r = await jsonRequest('/api/esvp/vote', {
      method: 'POST',
      body: { voterId: voterA, choice: 'shopper' },
    });
    assert.equal(r.status, 200);

    let state = await jsonRequest('/api/state');
    assert.equal(state.data.esvp.total, 2);
    assert.deepEqual(state.data.esvp.counts, {
      explorer: 0,
      shopper: 1,
      visitor: 0,
      prisoner: 1,
    });

    // Ensure voter IDs are never exposed in public state
    const rawState = JSON.stringify(state.data);
    assert.ok(!rawState.includes(voterA));
    assert.ok(!rawState.includes(voterB));

    // Toggle blind mode -> counts masked, total preserved
    await jsonRequest('/api/session/config', { method: 'POST', body: { esvpHidden: true } });
    state = await jsonRequest('/api/state');
    assert.equal(state.data.esvp.hidden, true);
    assert.equal(state.data.esvp.total, 2);
    assert.equal(state.data.esvp.counts, null);

    // Reveal again
    await jsonRequest('/api/session/config', { method: 'POST', body: { esvpHidden: false } });
    state = await jsonRequest('/api/state');
    assert.equal(state.data.esvp.counts.shopper, 1);
  });

  it('handles HHH one-liners, upvoting, blind mode, ownership delete, and facilitator delete', async () => {
    await jsonRequest('/api/session/reset', { method: 'POST', body: { scope: 'all' } });

    const author1 = 'anon-author-one-1111';
    const author2 = 'anon-author-two-2222';

    const c1 = await jsonRequest('/api/hhh/items', {
      method: 'POST',
      body: { voterId: author1, category: 'helped', text: '  Pairing on   the API\nreally sped us up!  ' },
    });
    assert.equal(c1.status, 201);
    assert.equal(c1.data.text, 'Pairing on the API really sped us up!');

    const c2 = await jsonRequest('/api/hhh/items', {
      method: 'POST',
      body: { voterId: author2, category: 'hindered', text: 'Flaky staging deploys' },
    });
    assert.equal(c2.status, 201);

    const c3 = await jsonRequest('/api/hhh/items', {
      method: 'POST',
      body: { voterId: author2, category: 'hypothesis', text: 'Run smoke tests before merge' },
    });
    assert.equal(c3.status, 201);

    // Toggle upvote
    const up1 = await jsonRequest(`/api/hhh/items/${c1.data.id}/upvote`, {
      method: 'POST',
      body: { voterId: author2 },
    });
    assert.equal(up1.data.upvoted, true);
    assert.equal(up1.data.voteCount, 1);

    // Blind mode hides card text while preserving per-group counts
    await jsonRequest('/api/session/config', { method: 'POST', body: { hhhHidden: true } });
    let state = await jsonRequest('/api/state');
    assert.equal(state.data.hhh.items.length, 0);
    assert.deepEqual(state.data.hhh.counts, { helped: 1, hindered: 1, hypothesis: 1 });

    // Reveal
    await jsonRequest('/api/session/config', { method: 'POST', body: { hhhHidden: false } });
    state = await jsonRequest('/api/state');
    assert.equal(state.data.hhh.items.length, 3);
    assert.ok(!JSON.stringify(state.data).includes(author1));
    assert.ok(!JSON.stringify(state.data).includes(author2));

    // Another user cannot delete author1's item
    const forbidden = await jsonRequest(`/api/hhh/items/${c1.data.id}`, {
      method: 'DELETE',
      body: { voterId: author2 },
    });
    assert.equal(forbidden.status, 403);

    // Author1 can delete own item
    const delOwn = await jsonRequest(`/api/hhh/items/${c1.data.id}`, {
      method: 'DELETE',
      body: { voterId: author1 },
    });
    assert.equal(delOwn.status, 200);

    // Facilitator can delete any item
    const delFac = await jsonRequest(`/api/hhh/items/${c2.data.id}`, {
      method: 'DELETE',
      body: { facilitator: true },
    });
    assert.equal(delFac.status, 200);

    state = await jsonRequest('/api/state');
    assert.equal(state.data.hhh.total, 1);
    assert.equal(state.data.hhh.items[0].category, 'hypothesis');
  });

  it('streams live updates over SSE when participants vote or submit one-liners', async () => {
    await jsonRequest('/api/session/reset', { method: 'POST', body: { scope: 'all' } });

    const received = [];
    const sseDone = new Promise((resolve, reject) => {
      const req = http.get(`${baseUrl}/api/events`, (res) => {
        assert.equal(res.statusCode, 200);
        assert.match(res.headers['content-type'], /text\/event-stream/);
        let buffer = '';
        res.on('data', (chunk) => {
          buffer += chunk.toString('utf8');
          const parts = buffer.split('\n\n');
          buffer = parts.pop();
          for (const frame of parts) {
            const dataLine = frame.split('\n').find((l) => l.startsWith('data: '));
            if (dataLine) {
              received.push(JSON.parse(dataLine.slice(6)));
              if (received.length >= 2) {
                req.destroy();
                resolve();
              }
            }
          }
        });
      });
      req.on('error', (err) => {
        if (received.length < 2) reject(err);
      });
    });

    // Wait briefly for initial SSE event, then cast a vote
    await new Promise((r) => setTimeout(r, 50));
    await jsonRequest('/api/esvp/vote', {
      method: 'POST',
      body: { voterId: 'sse-voter-9999', choice: 'visitor' },
    });

    await sseDone;
    assert.ok(received.length >= 2);
    const latest = received[received.length - 1];
    assert.equal(latest.esvp.counts.visitor, 1);
  });

  it('handles Elephant in the Room submissions, upvoting, blind mode, and deletion', async () => {
    await jsonRequest('/api/session/reset', { method: 'POST', body: { scope: 'all' } });

    const author1 = 'anon-elephant-author-1';
    const author2 = 'anon-elephant-author-2';

    const created = await jsonRequest('/api/elephant/items', {
      method: 'POST',
      body: { voterId: author1, text: '  Cross-team   priorities keep shifting mid-sprint  ' },
    });
    assert.equal(created.status, 201);
    assert.equal(created.data.text, 'Cross-team priorities keep shifting mid-sprint');

    const up = await jsonRequest(`/api/elephant/items/${created.data.id}/upvote`, {
      method: 'POST',
      body: { voterId: author2 },
    });
    assert.equal(up.status, 200);
    assert.equal(up.data.voteCount, 1);

    // Blind mode hides text while preserving total
    await jsonRequest('/api/session/config', { method: 'POST', body: { elephantHidden: true } });
    let state = await jsonRequest('/api/state');
    assert.equal(state.data.elephant.total, 1);
    assert.equal(state.data.elephant.items.length, 0);

    await jsonRequest('/api/session/config', { method: 'POST', body: { elephantHidden: false } });
    state = await jsonRequest('/api/state');
    assert.equal(state.data.elephant.items.length, 1);
    assert.ok(!JSON.stringify(state.data).includes(author1));

    // Only author or facilitator can delete
    const forbidden = await jsonRequest(`/api/elephant/items/${created.data.id}`, {
      method: 'DELETE',
      body: { voterId: author2 },
    });
    assert.equal(forbidden.status, 403);

    const del = await jsonRequest(`/api/elephant/items/${created.data.id}`, {
      method: 'DELETE',
      body: { voterId: author1 },
    });
    assert.equal(del.status, 200);
  });

  it('handles Remember the Future headlines, upvoting, and live theme grouping', async () => {
    await jsonRequest('/api/session/reset', { method: 'POST', body: { scope: 'all' } });

    const author1 = 'anon-future-author-1';
    const author2 = 'anon-future-author-2';

    const h1 = await jsonRequest('/api/future/items', {
      method: 'POST',
      body: { voterId: author1, text: 'Zero-downtime deploys happen 10x a day' },
    });
    assert.equal(h1.status, 201);
    assert.equal(h1.data.groupId, null);

    const up = await jsonRequest(`/api/future/items/${h1.data.id}/upvote`, {
      method: 'POST',
      body: { voterId: author2 },
    });
    assert.equal(up.data.voteCount, 1);

    // Create and rename a theme group, assign headline to it
    const g1 = await jsonRequest('/api/future/groups', {
      method: 'POST',
      body: { name: 'CI Velocity' },
    });
    assert.equal(g1.status, 201);

    const renamed = await jsonRequest(`/api/future/groups/${g1.data.id}`, {
      method: 'PATCH',
      body: { name: 'Fast & Reliable Delivery' },
    });
    assert.equal(renamed.status, 200);
    assert.equal(renamed.data.name, 'Fast & Reliable Delivery');

    const assigned = await jsonRequest(`/api/future/items/${h1.data.id}/group`, {
      method: 'POST',
      body: { groupId: g1.data.id },
    });
    assert.equal(assigned.status, 200);
    assert.equal(assigned.data.groupId, g1.data.id);

    let state = await jsonRequest('/api/state');
    assert.equal(state.data.future.groups.length, 1);
    assert.equal(state.data.future.items[0].groupId, g1.data.id);

    // Deleting the group moves headlines back to Ungrouped (groupId: null)
    const delGroup = await jsonRequest(`/api/future/groups/${g1.data.id}`, {
      method: 'DELETE',
      body: {},
    });
    assert.equal(delGroup.status, 200);

    state = await jsonRequest('/api/state');
    assert.equal(state.data.future.groups.length, 0);
    assert.equal(state.data.future.items[0].groupId, null);
  });
});
