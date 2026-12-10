export const VENUES = ['Mezz 1', 'Mezz 2', 'Smart Boardroom', 'Amarillo Dining']
export type Booking = { id?: string; kind: 'banquet' | 'resto'; event_date: string; start_time: string
  end_time: string; company: string; pax: number; venues: string[]; status: string }
const mins = (t: string) => +t.slice(0, 2) * 60 + +t.slice(3, 5)
const live = (b: Booking) => ['tentative', 'confirmed', 'seated'].includes(b.status)
const overlap = (a: Booking, b: Booking) =>
  mins(a.start_time) < mins(b.end_time) && mins(b.start_time) < mins(a.end_time)

/** Friendly pre-check. The database trigger is the final authority. */
export function findWarnings(n: Booking, existing: Booking[]) {
  const blocked: string[] = [], warnings: string[] = []
  for (const o of existing) {
    if (o.id === n.id || !live(o) || o.event_date !== n.event_date || !overlap(n, o)) continue
    for (const v of n.venues.filter(v => o.venues.includes(v))) {
      if (n.kind === 'banquet' && o.kind === 'banquet') {
        const t = `${v.toUpperCase()} is already reserved from ${o.start_time.slice(0, 5)} to ${o.end_time.slice(0, 5)} (${o.company}, ${o.status}).`
        ;(o.status === 'confirmed' ? blocked : warnings).push(t)
      } else if (n.kind !== o.kind) {
        warnings.push(`WARNING: Amarillo Dining already has ${o.kind === 'resto' ? 'restaurant reservations' : 'a function'} scheduled during this time (${o.company}). Please review before proceeding.`)
      }
    }
  }
  return { blocked, warnings }
}
