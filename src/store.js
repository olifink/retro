import crypto from 'node:crypto';

export const ESVP_CHOICES = ['explorer', 'shopper', 'visitor', 'prisoner'];
export const HHH_CATEGORIES = ['helped', 'hindered', 'hypothesis'];
export const ACTIVITIES = ['esvp', 'hhh'];

const MAX_TITLE_LEN = 80;
const MAX_ONELINER_LEN = 240;
const MAX_VOTER_ID_LEN = 64;
const MAX_HHH_ITEMS = 500;

export class RetroStore {
  constructor({ publicUrl = '' } = {}) {
    this.publicUrl = publicUrl;
    this.sessionTitle = 'Team Retrospective';
    this.activeActivity = 'esvp';
    this.revision = 1;
    this.esvpRound = 1;
    this.hhhRound = 1;

    // ESVP in-memory state (RAM only)
    this.esvpHidden = false;
    this.esvpVotes = new Map(); // voterId -> choice

    // HHH in-memory state (RAM only)
    this.hhhHidden = false;
    this.hhhItems = []; // { id, category, text, createdAt, authorToken, upvotes: Set<voterId> }

    this.listeners = new Set();
    this.connectedClients = 0;
  }

  subscribe(listener) {
    this.listeners.add(listener);
    this.connectedClients = this.listeners.size;
    this._notify();
    return () => {
      this.listeners.delete(listener);
      this.connectedClients = this.listeners.size;
      this._notify();
    };
  }

  _notify() {
    const snapshot = this.getPublicState();
    for (const listener of this.listeners) {
      try {
        listener(snapshot);
      } catch {
        // Ignore disconnected listener errors
      }
    }
  }

  _validateVoterId(voterId) {
    if (typeof voterId !== 'string') {
      throw new ValidationError('Missing voterId');
    }
    const clean = voterId.trim();
    if (clean.length < 4 || clean.length > MAX_VOTER_ID_LEN) {
      throw new ValidationError('Invalid voterId');
    }
    return clean;
  }

  getPublicState() {
    const esvpCounts = {
      explorer: 0,
      shopper: 0,
      visitor: 0,
      prisoner: 0,
    };
    for (const choice of this.esvpVotes.values()) {
      if (choice in esvpCounts) esvpCounts[choice]++;
    }
    const esvpTotal = this.esvpVotes.size;

    const hhhCounts = {
      helped: 0,
      hindered: 0,
      hypothesis: 0,
    };
    for (const item of this.hhhItems) {
      hhhCounts[item.category]++;
    }

    return {
      revision: this.revision,
      sessionTitle: this.sessionTitle,
      activeActivity: this.activeActivity,
      publicUrl: this.publicUrl,
      connectedClients: this.connectedClients,
      esvp: {
        round: this.esvpRound,
        hidden: this.esvpHidden,
        total: esvpTotal,
        counts: this.esvpHidden ? null : esvpCounts,
      },
      hhh: {
        round: this.hhhRound,
        hidden: this.hhhHidden,
        total: this.hhhItems.length,
        counts: hhhCounts,
        items: this.hhhHidden
          ? []
          : this.hhhItems.map((item) => ({
              id: item.id,
              category: item.category,
              text: item.text,
              createdAt: item.createdAt,
              voteCount: item.upvotes.size,
            })),
      },
    };
  }

  castEsvpVote(voterId, choice) {
    const cleanVoter = this._validateVoterId(voterId);
    if (!ESVP_CHOICES.includes(choice)) {
      throw new ValidationError(`Invalid ESVP choice. Must be one of: ${ESVP_CHOICES.join(', ')}`);
    }
    this.esvpVotes.set(cleanVoter, choice);
    this.revision++;
    this._notify();
    return { choice, round: this.esvpRound };
  }

  addHhhItem(voterId, category, text) {
    const cleanVoter = this._validateVoterId(voterId);
    if (!HHH_CATEGORIES.includes(category)) {
      throw new ValidationError(`Invalid HHH category. Must be one of: ${HHH_CATEGORIES.join(', ')}`);
    }
    if (typeof text !== 'string') {
      throw new ValidationError('Text must be a string');
    }
    // Enforce one-liner format: collapse whitespace and newlines
    const normalized = text.replace(/\s+/g, ' ').trim();
    if (normalized.length === 0) {
      throw new ValidationError('One-liner cannot be empty');
    }
    if (normalized.length > MAX_ONELINER_LEN) {
      throw new ValidationError(`One-liner must be ${MAX_ONELINER_LEN} characters or fewer`);
    }
    if (this.hhhItems.length >= MAX_HHH_ITEMS) {
      throw new ValidationError(`Maximum of ${MAX_HHH_ITEMS} items reached in this session`);
    }

    const item = {
      id: crypto.randomUUID(),
      category,
      text: normalized,
      createdAt: Date.now(),
      authorToken: cleanVoter,
      upvotes: new Set(),
    };
    this.hhhItems.unshift(item);
    this.revision++;
    this._notify();

    return {
      id: item.id,
      category: item.category,
      text: item.text,
      createdAt: item.createdAt,
      voteCount: 0,
    };
  }

  toggleHhhUpvote(itemId, voterId) {
    const cleanVoter = this._validateVoterId(voterId);
    const item = this.hhhItems.find((entry) => entry.id === itemId);
    if (!item) {
      throw new NotFoundError('Item not found');
    }
    let upvoted;
    if (item.upvotes.has(cleanVoter)) {
      item.upvotes.delete(cleanVoter);
      upvoted = false;
    } else {
      item.upvotes.add(cleanVoter);
      upvoted = true;
    }
    this.revision++;
    this._notify();
    return { id: item.id, upvoted, voteCount: item.upvotes.size };
  }

  deleteHhhItem(itemId, { voterId = null, facilitator = false } = {}) {
    const idx = this.hhhItems.findIndex((entry) => entry.id === itemId);
    if (idx === -1) {
      throw new NotFoundError('Item not found');
    }
    const item = this.hhhItems[idx];
    if (!facilitator) {
      const cleanVoter = this._validateVoterId(voterId);
      if (item.authorToken !== cleanVoter) {
        throw new ForbiddenError('You can only delete your own one-liners');
      }
    }
    this.hhhItems.splice(idx, 1);
    this.revision++;
    this._notify();
    return { deleted: true, id: itemId };
  }

  updateConfig({ sessionTitle, activeActivity, esvpHidden, hhhHidden }) {
    let changed = false;

    if (sessionTitle !== undefined) {
      if (typeof sessionTitle !== 'string') {
        throw new ValidationError('sessionTitle must be a string');
      }
      const clean = sessionTitle.replace(/\s+/g, ' ').trim();
      if (clean.length === 0 || clean.length > MAX_TITLE_LEN) {
        throw new ValidationError(`sessionTitle must be 1-${MAX_TITLE_LEN} characters`);
      }
      if (clean !== this.sessionTitle) {
        this.sessionTitle = clean;
        changed = true;
      }
    }

    if (activeActivity !== undefined) {
      if (!ACTIVITIES.includes(activeActivity)) {
        throw new ValidationError(`activeActivity must be one of: ${ACTIVITIES.join(', ')}`);
      }
      if (activeActivity !== this.activeActivity) {
        this.activeActivity = activeActivity;
        changed = true;
      }
    }

    if (esvpHidden !== undefined) {
      const next = Boolean(esvpHidden);
      if (next !== this.esvpHidden) {
        this.esvpHidden = next;
        changed = true;
      }
    }

    if (hhhHidden !== undefined) {
      const next = Boolean(hhhHidden);
      if (next !== this.hhhHidden) {
        this.hhhHidden = next;
        changed = true;
      }
    }

    if (changed) {
      this.revision++;
      this._notify();
    }
    return this.getPublicState();
  }

  reset(scope = 'all') {
    if (!['esvp', 'hhh', 'all'].includes(scope)) {
      throw new ValidationError('Reset scope must be esvp, hhh, or all');
    }
    if (scope === 'esvp' || scope === 'all') {
      this.esvpVotes.clear();
      this.esvpHidden = false;
      this.esvpRound++;
    }
    if (scope === 'hhh' || scope === 'all') {
      this.hhhItems = [];
      this.hhhHidden = false;
      this.hhhRound++;
    }
    this.revision++;
    this._notify();
    return this.getPublicState();
  }
}

export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.statusCode = 400;
  }
}

export class NotFoundError extends Error {
  constructor(message) {
    super(message);
    this.statusCode = 404;
  }
}

export class ForbiddenError extends Error {
  constructor(message) {
    super(message);
    this.statusCode = 403;
  }
}
