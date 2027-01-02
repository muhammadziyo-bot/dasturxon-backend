// The two rankings: the most guests, and the friends who know their host best.
export const SHOWN = 100;
export const MIN_GUESTS = 5; // or one friend with 10/10 would lead the second ranking

// Averages that look the same on screen count as equal.
const shown = (average) => Math.round(average * 10);

// Ties: whoever reached that many guests first; whose guests answered faster.
const RANKINGS = {
  big: { order: (a, b) => b.guests - a.guests || a.reached - b.reached || a.id - b.id, allows: () => true },
  close: { order: (a, b) => shown(b.average) - shown(a.average) || a.pace - b.pace || a.id - b.id, allows: (t) => t.guests >= MIN_GUESTS },
};

/** `tables` are those in the rankings; `own` is the viewer's, which may not be (or may be missing). */
export function rank(tables, own, viewerId) {
  return Object.fromEntries(Object.entries(RANKINGS).map(([name, { order, allows }]) => {
    const others = tables.filter((t) => t.id !== viewerId && allows(t)).sort(order);
    const listed = tables.some((t) => t.id === viewerId);
    const ahead = own && allows(own) ? others.filter((t) => order(t, own) < 0) : null;
    const list = listed && ahead ? others.toSpliced(ahead.length, 0, own) : others;
    return [name, {
      list: list.slice(0, SHOWN).map((t) => ({
        code: t.code, name: t.name, photo: t.photo, guests: t.guests, average: t.average, pace: t.pace, mine: t.id === viewerId,
      })),
      place: ahead && ahead.length + 1, // where the viewer is, or would be after joining
      // Guests that are sure to lift the viewer one place up.
      gap: name === 'big' && ahead?.length ? ahead.at(-1).guests - own.guests + 1 : null,
    }];
  }));
}
