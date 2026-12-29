/** Tells our own server when a page breaks, with nothing about who was using it. At most five per visit. */
let left = 5
export function sendProblem(error: unknown) {
  const { message, stack } = error instanceof Error ? error : { message: String(error), stack: '' }
  // Not ours: a lost connection, a refused request, or a browser extension.
  if (!left || !message || /Failed to fetch|NetworkError|Load failed|AbortError|ResizeObserver|extension:\/\//.test(`${message} ${stack}`)) return
  left--
  void fetch('/api/problem', {
    method: 'POST', headers: { 'content-type': 'application/json' }, keepalive: true,
    body: JSON.stringify({ message: message.slice(0, 500), stack: (stack ?? '').slice(0, 4000), path: location.pathname.slice(0, 300) }),
  }).catch(() => {})
}
export function reportProblems() {
  addEventListener('error', (e) => sendProblem(e.error ?? e.message))
  addEventListener('unhandledrejection', (e) => sendProblem(e.reason))
}
