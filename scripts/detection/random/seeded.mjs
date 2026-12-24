export function seedFrom(...parts) {
  let hash = 0x811c9dc5;
  for (const ch of parts.join('\n')) {
    hash = Math.imul(hash ^ ch.codePointAt(0), 0x01000193);
  }
  return hash >>> 0;
}

export function seeded(seed) {
  let state = seed | 0;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
  const below = (n) => Math.floor(next() * n);
  return { below, pick: (list) => list[below(list.length)], chance: (share) => next() < share };
}
