import { randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { TERMS_VERSION, type AppConfig } from '@collabtask/shared'
import helmet from '@fastify/helmet'
import rateLimit from '@fastify/rate-limit'
import fastifyStatic from '@fastify/static'
import { fromNodeHeaders } from 'better-auth/node'
import Fastify, { LogController, type FastifyRequest } from 'fastify'
import { ZodError } from 'zod'
import { HttpError } from './access.ts'
import { alertRoutes, createAlerts, type SendPush } from './alerts.ts'
import { createAuth } from './auth.ts'
import type { Database } from './db.ts'
import type { Env } from './env.ts'
import { insightRoutes } from './insight.ts'
import { inviteRoutes } from './invites.ts'
import { createCalls } from './calls.ts'
import { chatRoutes } from './chat.ts'
import { fileRoutes } from './files.ts'
import { formRoutes } from './forms.ts'
import { historyRoutes } from './history.ts'
import { clockRoutine } from './clock.ts'
import { createLive } from './live.ts'
import { meRoutes } from './me.ts'
import { photoRoutes } from './photos.ts'
import { planRoutes } from './planning.ts'
import { createReport, problemRoutes, scrub } from './problems.ts'
import { projectRoutes } from './projects.ts'
import { recoveryRoutes } from './recovery.ts'
import { taskRoutes } from './tasks.ts'
import { talkRoutes } from './talk.ts'
import { teamRoutes } from './teams.ts'
import { togetherRoutes } from './together.ts'

declare module 'fastify' {
  interface FastifyRequest {
    userId: string
  }
  interface FastifyContextConfig {
    /** Reachable without signing in. Everything else under /api needs a session. */
    public?: boolean
  }
}

const WEB = fileURLToPath(new URL('../../web/dist', import.meta.url))
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]']

export async function buildApp({ env, db, sendPush, limits = true, log = false }: { env: Env; db: Database; sendPush?: SendPush; limits?: boolean; log?: boolean }) {
  const https = env.PUBLIC_URL.startsWith('https:')
  const app = Fastify({ trustProxy: (_address, hop) => hop < env.PROXY_HOPS, bodyLimit: 100_000,
    logger: log && { level: 'info', base: undefined }, logController: new LogController({ disableRequestLogging: true }),
    genReqId: () => randomBytes(5).toString('hex').slice(0, 8),
  })
  const report = await createReport(env.SENTRY_DSN, env.RENDER_GIT_COMMIT)
  app.addHook('onRequest', async (req, reply) => void reply.header('x-request-id', req.id))
  // The route, not the address: no ids, no search words, and nothing about who asked.
  app.addHook('onResponse', async (req, reply) => {
    if (req.url.startsWith('/api/') && req.url !== '/api/health') req.log.info({ route: `${req.method} ${req.routeOptions.url ?? 'unknown'}`, status: reply.statusCode, ms: Math.round(reply.elapsedTime) })
  })
  const alerts = await createAlerts(db, env, sendPush)
  const live = createLive(app.server, env.PUBLIC_URL, db, alerts.deliver)
  const auth = createAuth({ env, db, disconnect: live.disconnectUser, rateLimit: limits })
  live.start(auth)
  app.addHook('preClose', async () => void (await live.io.close()))

  // Plain-text bodies can be sent from other sites without the browser checking first.
  app.removeContentTypeParser('text/plain')

  await app.register(helmet, {
    strictTransportSecurity: https,
    // Browsers ignore this one on plain http, and complain about it.
    crossOriginOpenerPolicy: https,
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        mediaSrc: ["'self'", 'blob:'],
        fontSrc: ["'self'", 'data:'],
        frameAncestors: ["'none'"],
        // On plain http (your own network) this would break every file the page loads.
        upgradeInsecureRequests: https ? [] : null,
      },
    },
  })
  // Counted per address, and a whole office can share one. Sign-in and invite codes have their own, much lower limits.
  // Vercel puts the real address here and replaces a made-up one. The secret below proves a request came from there.
  const visitor = (req: FastifyRequest) => (env.PROXY_SECRET && String(req.headers['x-vercel-forwarded-for'] ?? '').split(',')[0]!.trim()) || req.ip
  if (limits) await app.register(rateLimit, { keyGenerator: visitor, max: 3000, timeWindow: '1 minute', allowList: (req) => !req.url.startsWith('/api/') })

  app.setErrorHandler((error, req, reply) => {
    if (error instanceof ZodError) return reply.code(400).send({ message: error.issues[0]?.message ?? 'Check what you entered.' })
    const status = (error as { statusCode?: number }).statusCode ?? 500
    if (status === 429) return reply.code(429).send({ message: 'Too many tries. Wait a minute, then try again.' })
    if (error instanceof HttpError || status < 500) return reply.code(status).send({ message: (error as Error).message })
    const fault = error as Error, route = req.routeOptions.url ?? 'unknown'
    req.log.error({ route, problem: scrub(fault.message), stack: scrub(fault.stack ?? '') }, 'Something failed')
    report(fault, { where: 'server', route, requestId: req.id })
    return reply.code(500).send({ message: `Something went wrong on our side. Try again. If it keeps happening, tell us this code: ${req.id}`, requestId: req.id })
  })

  if (env.PROXY_SECRET) {
    const secret = Buffer.from(env.PROXY_SECRET)
    // Without this, someone could skip the site in front and claim any address, and so avoid the limits on guessing.
    app.addHook('onRequest', async (req) => {
      const sent = Buffer.from(String(req.headers['x-proxy-secret'] ?? ''))
      if (req.url !== '/api/health' && (sent.length !== secret.length || !timingSafeEqual(sent, secret))) throw new HttpError(403, `Open CollabTask at ${env.PUBLIC_URL}`)
    })
  }

  app.decorateRequest('userId', '')
  app.addHook('preHandler', async (req) => {
    if (!req.url.startsWith('/api/') || req.routeOptions.config.public) return
    const origin = req.headers.origin
    if (req.method !== 'GET' && origin !== undefined && origin !== env.PUBLIC_URL) {
      throw new HttpError(403, 'This request came from another site.')
    }
    const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) })
    if (!session) throw new HttpError(401, 'Please sign in.')
    req.userId = session.user.id
  })

  app.route({
    method: ['GET', 'POST'],
    url: '/api/auth/*',
    config: { public: true },
    async handler(req, reply) {
      const headers = fromNodeHeaders(req.headers)
      headers.set('x-client-ip', visitor(req))
      headers.delete('content-length')
      const response = await auth.handler(
        new Request(new URL(req.url, env.PUBLIC_URL), {
          method: req.method,
          headers,
          body: req.body ? JSON.stringify(req.body) : null,
        }),
      )
      reply.code(response.status)
      response.headers.forEach((value, key) => reply.header(key, value))
      return reply.send(response.body ? await response.text() : null)
    },
  })

  app.get('/api/config', { config: { public: true } }, (): AppConfig => ({
    termsVersion: TERMS_VERSION,
    localOnly: LOCAL_HOSTS.includes(new URL(env.PUBLIC_URL).hostname),
    operator: env.OPERATOR_NAME ?? null,
    contact: env.CONTACT_EMAIL ?? null,
    pushKey: alerts.publicKey,
    liveUrl: env.LIVE_URL ?? null,
  }))
  app.get('/api/health', { config: { public: true } }, () => ({ ok: true }))
  problemRoutes(app, report)
  // For the live connection, which may go to another address where the sign-in cookie isn't sent.
  app.post('/api/live-ticket', async (req) => ({ ticket: live.ticket(req.userId) }))
  const calls = createCalls(db, live, env)
  // After the live connections have closed, which is when the last person leaves.
  app.addHook('preClose', calls.close)
  teamRoutes(app, db, live, calls)
  inviteRoutes(app, db, live, env.PUBLIC_URL)
  chatRoutes(app, db, live, calls)
  fileRoutes(app, db, live)
  historyRoutes(app, db, live)
  projectRoutes(app, db, live)
  taskRoutes(app, db, live)
  insightRoutes(app, db, live)
  meRoutes(app, db, live)
  photoRoutes(app, db, live)
  recoveryRoutes(app, db, live)
  alertRoutes(app, db, alerts)
  talkRoutes(app, db, live)
  togetherRoutes(app, db, live)
  planRoutes(app, db, live)
  formRoutes(app, db, live, env.PUBLIC_URL)

  clockRoutine(app, db, live)

  const hasWeb = existsSync(WEB)
  if (hasWeb) {
    await app.register(fastifyStatic, {
      root: WEB,
      setHeaders: (res, path) => {
        // Built files have a unique name per version. The page itself must stay fresh.
        res.header('cache-control', path.includes('assets') ? 'public, max-age=31536000, immutable' : 'no-cache')
      },
    })
  }
  app.setNotFoundHandler((req, reply) => {
    if (hasWeb && req.method === 'GET' && !req.url.startsWith('/api/')) return reply.sendFile('index.html')
    return reply.code(404).send({ message: 'Not found.' })
  })

  return app
}
