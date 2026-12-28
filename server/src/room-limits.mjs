// How many rooms may be open, and how many people fit in each. The owner chooses in the panel. Without a choice there,
// the variables of the server count, and without those, their defaults (config.mjs).
import { MOST_MEMBERS, MOST_ROOMS, RoomError } from './rooms.mjs';

/** The lowest and the highest of each one. */
export const RANGES = { rooms: [1, MOST_ROOMS], members: [2, MOST_MEMBERS] };

const good = (key, v) => Number.isInteger(v) && v >= RANGES[key][0] && v <= RANGES[key][1];

export class RoomLimits {
  #saved;
  #save;
  #standard;

  constructor({ saved = null, save = () => {}, standard }) {
    this.#saved = Object.fromEntries(Object.entries(saved ?? {}).filter(([k, v]) => k in RANGES && good(k, v)));
    this.#save = save;
    this.#standard = standard;
  }

  get now() {
    return { ...this.#standard, ...this.#saved };
  }

  choose({ rooms, members }) {
    if (!good('rooms', rooms)) throw new RoomError('bad_room_limit');
    if (!good('members', members)) throw new RoomError('bad_member_limit');
    this.#saved = { rooms, members };
    this.#save(this.#saved);
  }
}
