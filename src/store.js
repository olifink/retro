import crypto from 'node:crypto';

export const ESVP_CHOICES = ['explorer', 'shopper', 'visitor', 'prisoner'];
export const HHH_CATEGORIES = ['helped', 'hindered', 'hypothesis'];
export const ACTIVITIES = ['esvp', 'hhh', 'elephant', 'future'];

const MAX_TITLE_LEN = 80;
const MAX_ONELINER_LEN = 240;
const MAX_GROUP_NAME_LEN = 60;
const MAX_VOTER_ID_LEN = 64;
const MAX_ITEMS_PER_ACTIVITY = 500;
const MAX_FUTURE_GROUPS = 50;

export class RetroStore {
  constructor({ publicUrl = '' } = {}) {
    this.publicUrl = publicUrl;
    this.sessionTitle = 'Team Retrospective';
    this.activeActivity = 'esvp';
    this.revision = 1;
    this.esvpRound = 1;
    this.hhhRound = 1;
    this.elephantRound = 1;
    this.futureRound = 1;

    // ESVP in-memory state (RAM only)
    this.esvpHidden = false;
    this.esvpVotes = new Map(); // voterId -> choice

    // HHH in-memory state (RAM only)
    this.hhhHidden = false;
    this.hhhItems = []; // { id, category, text, createdAt, authorToken, upvotes: Set<voterId> }

    // Elephant in the Room in-memory state (RAM only)
    this.elephantHidden = false;
    this.elephantItems = []; // { id, text, createdAt, authorToken, upvotes: Set<voterId> }

    // Remember the Future in-memory state (RAM only)
    this.futureHidden = false;
    this.futureGroups = []; // { id, name, createdAt }
    this.futureItems = []; // { id, text, groupId, createdAt, authorToken, upvotes: Set<voterId> }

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

  _normalizeText(text, maxLen, label) {
    if (typeof text !== 'string') {
      throw new ValidationError(`${label} must be a string`);
    }
    const normalized = text.replace(/\s+/g, ' ').trim();
    if (normalized.length === 0) {
      throw new ValidationError(`${label} cannot be empty`);
    }
    if (normalized.length > maxLen) {
      throw new ValidationError(`${label} must be ${maxLen} characters or fewer`);
    }
    return normalized;
  }

  _toggleUpvoteInList(list, itemId, voterId) {
    const cleanVoter = this._validateVoterId(voterId);
    const item = list.find((entry) => entry.id === itemId);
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

  _deleteItemInList(list, itemId, { voterId = null, facilitator = false } = {}) {
    const idx = list.findIndex((entry) => entry.id === itemId);
    if (idx === -1) {
      throw new NotFoundError('Item not found');
    }
    const item = list[idx];
    if (!facilitator) {
      const cleanVoter = this._validateVoterId(voterId);
      if (item.authorToken !== cleanVoter) {
        throw new ForbiddenError('You can only delete your own submissions');
      }
    }
    list.splice(idx, 1);
    this.revision++;
    this._notify();
    return { deleted: true, id: itemId };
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
      elephant: {
        round: this.elephantRound,
        hidden: this.elephantHidden,
        total: this.elephantItems.length,
        items: this.elephantHidden
          ? []
          : this.elephantItems.map((item) => ({
              id: item.id,
              text: item.text,
              createdAt: item.createdAt,
              voteCount: item.upvotes.size,
            })),
      },
      future: {
        round: this.futureRound,
        hidden: this.futureHidden,
        total: this.futureItems.length,
        groups: this.futureGroups.map((g) => ({
          id: g.id,
          name: g.name,
          createdAt: g.createdAt,
        })),
        items: this.futureHidden
          ? []
          : this.futureItems.map((item) => ({
              id: item.id,
              text: item.text,
              groupId: item.groupId,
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
    const normalized = this._normalizeText(text, MAX_ONELINER_LEN, 'One-liner');
    if (this.hhhItems.length >= MAX_ITEMS_PER_ACTIVITY) {
      throw new ValidationError(`Maximum of ${MAX_ITEMS_PER_ACTIVITY} items reached in this session`);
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
    return this._toggleUpvoteInList(this.hhhItems, itemId, voterId);
  }

  deleteHhhItem(itemId, opts) {
    return this._deleteItemInList(this.hhhItems, itemId, opts);
  }

  addElephantItem(voterId, text) {
    const cleanVoter = this._validateVoterId(voterId);
    const normalized = this._normalizeText(text, MAX_ONELINER_LEN, 'Elephant note');
    if (this.elephantItems.length >= MAX_ITEMS_PER_ACTIVITY) {
      throw new ValidationError(`Maximum of ${MAX_ITEMS_PER_ACTIVITY} items reached in this session`);
    }

    const item = {
      id: crypto.randomUUID(),
      text: normalized,
      createdAt: Date.now(),
      authorToken: cleanVoter,
      upvotes: new Set(),
    };
    this.elephantItems.unshift(item);
    this.revision++;
    this._notify();

    return {
      id: item.id,
      text: item.text,
      createdAt: item.createdAt,
      voteCount: 0,
    };
  }

  toggleElephantUpvote(itemId, voterId) {
    return this._toggleUpvoteInList(this.elephantItems, itemId, voterId);
  }

  deleteElephantItem(itemId, opts) {
    return this._deleteItemInList(this.elephantItems, itemId, opts);
  }

  addFutureItem(voterId, text) {
    const cleanVoter = this._validateVoterId(voterId);
    const normalized = this._normalizeText(text, MAX_ONELINER_LEN, 'Headline');
    if (this.futureItems.length >= MAX_ITEMS_PER_ACTIVITY) {
      throw new ValidationError(`Maximum of ${MAX_ITEMS_PER_ACTIVITY} items reached in this session`);
    }

    const item = {
      id: crypto.randomUUID(),
      text: normalized,
      groupId: null,
      createdAt: Date.now(),
      authorToken: cleanVoter,
      upvotes: new Set(),
    };
    this.futureItems.unshift(item);
    this.revision++;
    this._notify();

    return {
      id: item.id,
      text: item.text,
      groupId: item.groupId,
      createdAt: item.createdAt,
      voteCount: 0,
    };
  }

  toggleFutureUpvote(itemId, voterId) {
    return this._toggleUpvoteInList(this.futureItems, itemId, voterId);
  }

  deleteFutureItem(itemId, opts) {
    return this._deleteItemInList(this.futureItems, itemId, opts);
  }

  createFutureGroup(name) {
    const normalized = this._normalizeText(name, MAX_GROUP_NAME_LEN, 'Group name');
    if (this.futureGroups.length >= MAX_FUTURE_GROUPS) {
      throw new ValidationError(`Maximum of ${MAX_FUTURE_GROUPS} groups reached`);
    }
    const group = {
      id: crypto.randomUUID(),
      name: normalized,
      createdAt: Date.now(),
    };
    this.futureGroups.push(group);
    this.revision++;
    this._notify();
    return group;
  }

  renameFutureGroup(groupId, name) {
    const group = this.futureGroups.find((g) => g.id === groupId);
    if (!group) {
      throw new NotFoundError('Group not found');
    }
    const normalized = this._normalizeText(name, MAX_GROUP_NAME_LEN, 'Group name');
    group.name = normalized;
    this.revision++;
    this._notify();
    return group;
  }

  deleteFutureGroup(groupId) {
    const idx = this.futureGroups.findIndex((g) => g.id === groupId);
    if (idx === -1) {
      throw new NotFoundError('Group not found');
    }
    this.futureGroups.splice(idx, 1);
    for (const item of this.futureItems) {
      if (item.groupId === groupId) {
        item.groupId = null;
      }
    }
    this.revision++;
    this._notify();
    return { deleted: true, id: groupId };
  }

  assignFutureItemGroup(itemId, groupId) {
    const item = this.futureItems.find((entry) => entry.id === itemId);
    if (!item) {
      throw new NotFoundError('Item not found');
    }
    const nextGroupId = groupId ? String(groupId) : null;
    if (nextGroupId !== null) {
      const exists = this.futureGroups.some((g) => g.id === nextGroupId);
      if (!exists) {
        throw new NotFoundError('Target group not found');
      }
    }
    item.groupId = nextGroupId;
    this.revision++;
    this._notify();
    return { id: item.id, groupId: item.groupId };
  }

  updateConfig({ sessionTitle, activeActivity, esvpHidden, hhhHidden, elephantHidden, futureHidden }) {
    let changed = false;

    if (sessionTitle !== undefined) {
      const clean = this._normalizeText(sessionTitle, MAX_TITLE_LEN, 'sessionTitle');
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

    const booleanToggles = [
      ['esvpHidden', esvpHidden],
      ['hhhHidden', hhhHidden],
      ['elephantHidden', elephantHidden],
      ['futureHidden', futureHidden],
    ];
    for (const [key, val] of booleanToggles) {
      if (val !== undefined) {
        const next = Boolean(val);
        if (next !== this[key]) {
          this[key] = next;
          changed = true;
        }
      }
    }

    if (changed) {
      this.revision++;
      this._notify();
    }
    return this.getPublicState();
  }

  reset(scope = 'all') {
    if (!['esvp', 'hhh', 'elephant', 'future', 'all'].includes(scope)) {
      throw new ValidationError('Reset scope must be esvp, hhh, elephant, future, or all');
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
    if (scope === 'elephant' || scope === 'all') {
      this.elephantItems = [];
      this.elephantHidden = false;
      this.elephantRound++;
    }
    if (scope === 'future' || scope === 'all') {
      this.futureItems = [];
      this.futureGroups = [];
      this.futureHidden = false;
      this.futureRound++;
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
