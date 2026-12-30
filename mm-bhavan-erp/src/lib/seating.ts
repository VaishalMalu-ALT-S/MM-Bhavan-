// Seating engine: pure functions, no database. Used by the floor service and covered by tests.
export type Tbl = { id: string; name: string; area_id: string; seats: number; joinable: boolean; x?: number; y?: number; placed?: boolean };
/** Tables closer than this, side by side in one row, can be pushed together. */
export const JOIN_GAP_PX = 260; export const ROW_BAND_PX = 120;
export type Rules = {
  buffer_min: number; grace_min: number; paid_to_clean_min: number; auto_free_min: number; max_join: number; max_days_ahead: number;
  open_hour: number; close_hour: number; dur_small: number; dur_mid: number; dur_large: number; dur_group: number;
};
export const DEFAULT_RULES: Rules = { buffer_min: 15, grace_min: 15, paid_to_clean_min: 3, auto_free_min: 0, max_join: 3, max_days_ahead: 60, open_hour: 7, close_hour: 23, dur_small: 45, dur_mid: 60, dur_large: 75, dur_group: 100 };
export type Block = { start: number; end: number };   // epoch ms

/** How long a party of this size is expected to stay. */
export function durationFor(r: Rules, guests: number): number {
  return guests <= 2 ? r.dur_small : guests <= 4 ? r.dur_mid : guests <= 6 ? r.dur_large : r.dur_group;
}
/** Joining tables end to end loses two chairs at every join. */
export function capacityOf(seats: number[]): number { return seats.reduce((a, b) => a + b, 0) - 2 * (seats.length - 1); }
export const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

/** Two stays clash when they are closer than the buffer. */
export function clashes(a: Block, b: Block, bufferMin: number): boolean {
  const buf = bufferMin * 60000;
  return a.start < b.end + buf && b.start < a.end + buf;
}

/** Tables that sit next to each other in one area and may be joined. Placed tables join by position, others by name order. */
export function runs(tables: Tbl[], maxJoin: number): Tbl[][] {
  const byArea = new Map<string, Tbl[]>();
  for (const t of tables) byArea.set(t.area_id, [...(byArea.get(t.area_id) ?? []), t]);
  const out: Tbl[][] = [];
  for (const raw of byArea.values()) {
    const placed = raw.length > 0 && raw.every((t) => t.placed);
    const list = placed
      ? [...raw].sort((a, b) => Math.floor((a.y ?? 0) / ROW_BAND_PX) - Math.floor((b.y ?? 0) / ROW_BAND_PX) || (a.x ?? 0) - (b.x ?? 0) || natural(a.name, b.name))
      : [...raw].sort((a, b) => natural(a.name, b.name));
    const near = (a: Tbl, b: Tbl) => !placed || (Math.floor((a.y ?? 0) / ROW_BAND_PX) === Math.floor((b.y ?? 0) / ROW_BAND_PX) && Math.abs((b.x ?? 0) - (a.x ?? 0)) <= JOIN_GAP_PX);
    for (let i = 0; i < list.length; i++) {
      out.push([list[i]]);
      for (let k = 2; k <= maxJoin && i + k <= list.length; k++) {
        const run = list.slice(i, i + k);
        if (run.every((t) => t.joinable) && run.every((t, j) => j === 0 || near(run[j - 1], t))) out.push(run); else break;
      }
    }
  }
  return out;
}
/** Smaller waste is better; a join costs extra; a lone guest never takes a big table unless nothing else is free. */
export function score(set: Tbl[], guests: number): number {
  const spare = capacityOf(set.map((t) => t.seats)) - guests;
  return spare * 10 + (set.length - 1) * 60 + (set.length === 1 && set[0].seats >= 6 && guests <= 2 ? 40 : 0);
}
/** A join is only useful if every table in it is needed. */
export function isMinimalJoin(set: Tbl[], guests: number): boolean {
  if (set.length < 2) return true;
  const seats = set.map((t) => t.seats);
  return seats.every((_, i) => capacityOf(seats.filter((__, j) => j !== i)) < guests);
}
export function candidates(tables: Tbl[], guests: number, maxJoin: number): { set: Tbl[]; capacity: number; score: number }[] {
  return runs(tables, maxJoin)
    .map((set) => ({ set, capacity: capacityOf(set.map((t) => t.seats)) }))
    .filter((c) => c.capacity >= guests && isMinimalJoin(c.set, guests))
    .map((c) => ({ ...c, score: score(c.set, guests) }))
    .sort((a, b) => a.score - b.score || natural(a.set[0].name, b.set[0].name));
}
/** The biggest party this floor can ever seat together. */
export function largestParty(tables: Tbl[], maxJoin: number): number {
  return Math.max(0, ...runs(tables, maxJoin).map((s) => capacityOf(s.map((t) => t.seats))));
}
export function wording(set: Tbl[], guests: number): string {
  const cap = capacityOf(set.map((t) => t.seats)), spare = cap - guests;
  const names = set.map((t) => t.name).join(" + ");
  if (set.length > 1) return `Join ${names}: seats ${cap}${spare ? `, ${spare} spare` : ""}`;
  return `${names}: ${set[0].seats} seats${spare ? `, ${spare} spare` : ", a perfect fit"}`;
}
