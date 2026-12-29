const MINUTE = 60_000, LONGEST = 6 * 60 * MINUTE // Look again at least every 6 hours.

/** One timer, set for the next thing due. With nothing due, the database can sleep. */
export function createWaker(nextDue: () => Promise<Date | null>, work: () => Promise<void>) {
  let timer: ReturnType<typeof setTimeout> | undefined, at = Infinity, running = false, asked = Infinity
  /** Call this after saving anything with a time in it. The earlier time wins. */
  function by(when: Date) {
    const t = Math.max(when.getTime(), Date.now())
    if (running) return void (asked = Math.min(asked, t))
    if (t >= at) return
    clearTimeout(timer)
    at = t
    timer = setTimeout(run, t - Date.now())
  }
  async function run() {
    running = true
    let next = Date.now() + MINUTE // Something failed: try again in a minute.
    try {
      await work()
      const due = (await nextDue())?.getTime() ?? Infinity
      // Still due after the work means it couldn't be done yet. Waiting stops an endless loop.
      if (due > Date.now()) next = Math.min(due, Date.now() + LONGEST)
    } catch (error) { console.error('Scheduled work failed:', (error as Error).message) }
    next = Math.min(next, asked)
    running = false
    at = asked = Infinity
    by(new Date(next))
  }
  void run()
  return { by, stop: () => clearTimeout(timer) }
}
