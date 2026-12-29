import { problemInput } from '@collabtask/shared'
import type { FastifyInstance } from 'fastify'

/** Takes out anything that could belong to a person: addresses, what was typed or named, ids and link details. */
export const scrub = (text: string) => text
  // The database library lists every value it was saving.
  .replace(/\bparams: [\s\S]*?(?=\n\s+at |$)/g, 'params: [text]')
  .replace(/[^\s@"'<>()]+@[^\s@"'<>()]+\.[^\s@"'<>()]+/g, '[email]')
  .replace(/\?[^\s"')]*/g, '')
  .replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, '[id]')
  .replace(/\/(join|f)\/[\w-]+/g, '/$1/[secret]')
  .replace(/"[^"\n]*"|“[^”\n]*”|`[^`\n]*`|\([^()\s]*\)=\([^)\n]*\)/g, '[text]')

export type Report = (error: { name: string; message: string; stack?: string }, about: Record<string, string>) => void

/** Sends faults to Sentry when an address for it is set. Without one, they only go to the log. */
export async function createReport(dsn: string | undefined, release: string | undefined): Promise<Report> {
  if (!dsn) return () => {}
  const Sentry = await import('@sentry/node')
  Sentry.init({
    dsn, release, dataCollection: { userInfo: false, cookies: false, httpHeaders: { request: false, response: false }, httpBodies: [], urlQueryParams: false }, maxBreadcrumbs: 0,
    // Only what is passed in below is sent: no requests, no addresses, no console lines.
    defaultIntegrations: false,
    beforeSend(event) {
      delete event.user; delete event.request; delete event.server_name; delete event.extra
      return event
    },
  })
  return ({ name, message, stack }, about) => {
    const clean = Object.assign(new Error(scrub(message)), { name })
    clean.stack = stack && scrub(stack)
    Sentry.captureException(clean, { tags: about })
  }
}

/** Pages send their faults here instead of to another company, so nothing about the visitor's browser or address goes out. */
export function problemRoutes(app: FastifyInstance, report: Report) {
  app.post('/api/problem', { config: { public: true, rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { message, stack, path } = problemInput.parse(req.body)
    app.log.warn({ where: 'page', path: scrub(path), problem: scrub(message) }, 'A page had a fault')
    report({ name: 'PageError', message, stack }, { where: 'page', path: scrub(path) })
    return reply.code(204).send()
  })
}
