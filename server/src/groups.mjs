// Groups: who may use this server. Each group has a keyword, passed on by the owner, and a number of seats. The
// right keyword gives a device a pass that lasts while it keeps coming back.
//
// Pure logic over one small object, `data`, which store.mjs keeps on disk. The clock comes from outside, for
// testing. What is kept about a person is only what is listed in `enter`.
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { cleanName, RoomError } from './rooms.mjs';

export const DAY = 24 * 3600_000;
export const DEFAULT_LIMIT = 10;
const MAX_GROUPS = 100;
const MAX_LIMIT = 500;
const MAX_NAMES = 5;
/** Writing to disk each time someone polls would be a waste: a visit counts once in this time. */
const VISIT_MS = 10 * 60_000;

const digest = (v) => createHash('sha256').update(v).digest('base64url');
const newId = () => randomBytes(9).toString('base64url');

/** The keyword as people type it: capitals, accents and spaces do not matter. */
export const plainKeyword = (v) => (typeof v === 'string' ? v.slice(0, 80).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, '') : '');

export const emptyData = () => ({ version: 1, required: false, groups: [], members: [], blocked: [] });

export class Groups {
  #data;
  #save;
  #now;
  #tokens;
  #secret;

  /** `tokens` seals the keywords on disk (token.mjs). `save` is called after each change. */
  constructor({ data = emptyData(), save = () => {}, tokens, secret, now = Date.now, passMs = 7 * DAY, forgetMs = 60 * DAY }) {
    this.#data = data;
    this.#save = save;
    this.#now = now;
    this.#tokens = tokens;
    this.#secret = secret;
    this.passMs = passMs;
    this.forgetMs = forgetMs;
  }

  /** Off until the owner turns it on: then nobody gets in without a pass. */
  get required() {
    return this.#data.required;
  }

  setRequired(on) {
    if (on === true && !this.#data.groups.length) throw new RoomError('no_groups');
    this.#data.required = on === true;
    this.#save();
  }

  #group(id) {
    const g = this.#data.groups.find((x) => x.id === id);
    if (!g) throw new RoomError('group_not_found', 404);
    return g;
  }

  #active(m) {
    return this.#now() - m.seen < this.passMs;
  }

  #taken(groupId) {
    return this.#data.members.filter((m) => m.group === groupId && this.#active(m)).length;
  }

  // --- the owner ---

  #checked({ name, keyword, limit }, self = null) {
    const out = {};
    if (name !== undefined) {
      out.name = cleanName(name);
      if (!out.name) throw new RoomError('name_missing');
    }
    if (keyword !== undefined) {
      const plain = plainKeyword(keyword);
      if (plain.length < 4) throw new RoomError('keyword_short');
      if (this.#data.groups.some((g) => g !== self && this.#keyword(g) === plain)) throw new RoomError('keyword_taken', 409);
      out.keyword = this.#tokens.seal({ keyword: String(keyword).trim().slice(0, 80) });
    }
    if (limit !== undefined) {
      if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) throw new RoomError('bad_limit');
      out.limit = limit;
    }
    return out;
  }

  #shown(g) {
    return this.#tokens.open(g.keyword)?.keyword ?? '';
  }

  #keyword(g) {
    return plainKeyword(this.#shown(g));
  }

  add({ name, keyword, limit = DEFAULT_LIMIT }) {
    if (this.#data.groups.length >= MAX_GROUPS) throw new RoomError('too_many_groups');
    const group = { id: newId(), ...this.#checked({ name: name ?? '', keyword: keyword ?? '', limit }), created: this.#now() };
    this.#data.groups.push(group);
    this.#save();
    return group.id;
  }

  /** A new limit below the number of people takes nobody out: it only keeps new ones from joining. */
  change(id, { name, keyword, limit }) {
    const g = this.#group(id);
    Object.assign(g, this.#checked({ name, keyword, limit }, g));
    this.#save();
  }

  /** Everyone in it loses access. Returns their ids, to take them out of the rooms. With no group left, nobody gets in. */
  remove(id) {
    const g = this.#group(id);
    const gone = this.#data.members.filter((m) => m.group === g.id).map((m) => m.id);
    this.#data.groups = this.#data.groups.filter((x) => x !== g);
    this.#data.members = this.#data.members.filter((m) => m.group !== g.id);
    this.#save();
    return gone;
  }

  /** Forgets the person and keeps only what is needed to refuse the same device again. */
  removeMember(id) {
    const m = this.#data.members.find((x) => x.id === id);
    if (!m) throw new RoomError('member_not_found', 404);
    this.#data.members = this.#data.members.filter((x) => x !== m);
    this.#data.blocked.push({ pass: m.pass, device: m.device, at: this.#now() });
    this.#save();
    return m.id;
  }

  /** Everything the panel shows. `online` says who is in a room right now. */
  overview(online = new Set()) {
    this.#forget();
    return {
      required: this.#data.required,
      groups: this.#data.groups.map((g) => ({
        id: g.id,
        name: g.name,
        keyword: this.#shown(g),
        limit: g.limit,
        taken: this.#taken(g.id),
        members: this.#data.members.filter((m) => m.group === g.id).map((m) => ({
          id: m.id, name: m.names[0] ?? '', before: m.names.slice(1), client: m.client, seen: m.seen, active: this.#active(m), online: online.has(m.id),
        })),
      })),
    };
  }

  #forget() {
    const before = this.#data.members.length;
    this.#data.members = this.#data.members.filter((m) => this.#now() - m.seen < this.forgetMs);
    if (this.#data.members.length !== before) this.#save();
  }

  // --- everyone else ---

  /** The hash of a device id, different on every server: it says nothing anywhere else. */
  #device(v) {
    return typeof v === 'string' && /^[0-9a-f]{64}$/.test(v) ? createHmac('sha256', this.#secret).update(v).digest('base64url') : null;
  }

  #blocked(pass, device) {
    return this.#data.blocked.some((b) => (pass && b.pass === pass) || (device && b.device === device));
  }

  /**
   * The keyword was typed. Returns `{ id, pass }`: the pass is only ever known by the device, and here stays its
   * digest. A device that is recognised, by an old pass or by the id of the app, gets its own record back.
   */
  enter({ keyword, name, client, pass, device }) {
    const plain = plainKeyword(keyword);
    const group = plain && this.#data.groups.find((g) => this.#keyword(g) === plain);
    if (!group) throw new RoomError('wrong_keyword', 403);
    const [old, dev] = [typeof pass === 'string' ? digest(pass) : null, this.#device(device)];
    if (this.#blocked(old, dev)) throw new RoomError('blocked', 403);
    let m = this.#data.members.find((x) => (old && x.pass === old) || (dev && x.device === dev));
    const seated = m && m.group === group.id && this.#active(m);
    if (!seated && this.#taken(group.id) >= group.limit) throw new RoomError('group_full', 409);
    const fresh = randomBytes(24).toString('base64url');
    if (!m) this.#data.members.push((m = { id: newId(), names: [], device: dev }));
    Object.assign(m, { group: group.id, pass: digest(fresh), device: dev ?? m.device ?? null, client: client === 'app' ? 'app' : 'web', seen: this.#now() });
    this.#called(m, name);
    this.#save();
    return { id: m.id, pass: fresh };
  }

  #called(m, name) {
    const clean = cleanName(name);
    if (!clean || m.names[0] === clean) return false;
    m.names = [clean, ...m.names.filter((n) => n !== clean)].slice(0, MAX_NAMES);
    return true;
  }

  /** Who holds this pass, or null. Coming back renews it. */
  visit(pass, name) {
    if (typeof pass !== 'string' || !pass) return null;
    const m = this.#data.members.find((x) => x.pass === digest(pass));
    if (!m || !this.#active(m)) return null;
    const renamed = this.#called(m, name);
    if (renamed || this.#now() - m.seen > VISIT_MS) {
      m.seen = this.#now();
      this.#save();
    }
    return m.id;
  }

  /** Still in a room: the pass does not run out in the middle of it. */
  staying(id) {
    const m = this.#data.members.find((x) => x.id === id);
    if (!m) return false;
    if (this.#now() - m.seen > VISIT_MS) {
      m.seen = this.#now();
      this.#save();
    }
    return true;
  }
}
