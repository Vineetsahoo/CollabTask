import { deviceInput, noticeLink, noticeTitle, type NotificationKind } from '@collabtask/shared'
import { and, asc, eq, inArray } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { generateVAPIDKeys, sendNotification } from 'web-push'
import { z } from 'zod'
import { HttpError } from './access.ts'
import type { Database } from './db.ts'
import type { Env } from './env.ts'
import { device, setting, user } from './schema.ts'
import { localTime } from './time.ts'

/** Something worth a sound or a banner, for people who turned alerts on. */
export interface Alert {
  userIds: string[]
  teamId: string
  actorId: string | null
  text: string
  /** Leave out for an ordinary message in a group. */
  kind?: NotificationKind
  /** The group's name, or null in a direct message. */
  group?: string | null
  channelId?: string | null
  messageId?: string | null
  taskId?: string | null
  projectId?: string | null
}
interface Push { title: string; body: string; url: string; tag: string }
type Device = typeof device.$inferSelect
export type SendPush = (to: Device, push: Push) => Promise<void>

// The server sends requests to these addresses, so they may only be a browser maker's own alert service.
const SERVICES = [/^fcm\.googleapis\.com$/, /^([\w-]+\.)*push\.services\.mozilla\.com$/, /^([\w-]+\.)*push\.apple\.com$/, /^([\w-]+\.)*notify\.windows\.com$/]
export function isPushService(address: string) {
  const url = URL.parse(address)
  return !!url && url.protocol === 'https:' && !url.port && !url.username && SERVICES.some((s) => s.test(url.hostname))
}

type Person = Pick<typeof user.$inferSelect, 'statusText' | 'statusUntil' | 'statusQuiet' | 'quietFrom' | 'quietTo' | 'timeZone'>
export const statusOf = (u: Person, now = new Date()) =>
  u.statusText && (!u.statusUntil || u.statusUntil > now) ? { text: u.statusText, until: u.statusUntil?.toISOString() ?? null, quiet: u.statusQuiet } : null
export function isQuiet(u: Person, now = new Date()) {
  if (statusOf(u, now)?.quiet) return true
  if (!u.quietFrom || !u.quietTo || u.quietFrom === u.quietTo) return false
  const { time } = localTime(u.timeZone, now)
  // 22:00 to 07:00 passes midnight.
  return u.quietFrom < u.quietTo ? time >= u.quietFrom && time < u.quietTo : time >= u.quietFrom || time < u.quietTo
}

export async function createAlerts(db: Database, env: Env, sendPush?: SendPush) {
  // Made once and kept, because every browser that allowed alerts is tied to this key.
  await db.insert(setting).values({ key: 'push', value: generateVAPIDKeys() }).onConflictDoNothing()
  const [row] = await db.select().from(setting).where(eq(setting.key, 'push'))
  const keys = row!.value as { publicKey: string; privateKey: string }
  const subject = env.CONTACT_EMAIL ? `mailto:${env.CONTACT_EMAIL}` : env.PUBLIC_URL.startsWith('https:') ? env.PUBLIC_URL : 'mailto:nobody@example.com'

  const send: SendPush = sendPush ?? (async (to, push) => {
    await sendNotification({ endpoint: to.endpoint, keys: { p256dh: to.p256dh, auth: to.auth } }, JSON.stringify(push),
      { vapidDetails: { subject, ...keys }, TTL: 86_400, urgency: 'high', timeout: 10_000 })
  })

  return {
    publicKey: keys.publicKey,
    /** Quiet hours only hold back the banner. The notice and the unread count are saved already. */
    async deliver(alerts: Alert[]) {
      const ids = [...new Set(alerts.flatMap((a) => a.userIds))]
      if (!ids.length) return
      const devices = await db.select({ d: device, u: user }).from(device).innerJoin(user, eq(user.id, device.userId)).where(inArray(device.userId, ids))
      const awake = devices.filter((x) => !isQuiet(x.u))
      if (!awake.length) return
      const actors = [...new Set(alerts.map((a) => a.actorId).filter((id) => id !== null))]
      const names = actors.length ? await db.select({ id: user.id, name: user.name }).from(user).where(inArray(user.id, actors)) : []
      const jobs = alerts.flatMap((a) => {
        const from = names.find((n) => n.id === a.actorId)?.name ?? (a.kind ? 'Someone' : 'CollabTask')
        const link = { taskId: null, channelId: null, messageId: null, projectId: null, ...a }
        const push: Push = {
          title: a.kind ? noticeTitle(a.kind, from) : a.group ? `${from} in ${a.group}` : from,
          body: a.text.slice(0, 200),
          url: a.kind ? noticeLink(a.teamId, { ...link, kind: a.kind }) : a.channelId ? `/t/${a.teamId}/chat/${a.channelId}` : '/app',
          tag: a.messageId ?? a.taskId ?? a.channelId ?? 'collabtask',
        }
        return awake.filter((x) => a.userIds.includes(x.u.id)).map((x) => ({ to: x.d, push }))
      })
      for (let i = 0; i < jobs.length; i += 20) {
        await Promise.all(jobs.slice(i, i + 20).map(({ to, push }) => send(to, push).catch(async (error: { statusCode?: number; message: string }) => {
          // The person took the permission back, or removed the browser.
          if (error.statusCode === 404 || error.statusCode === 410) await db.delete(device).where(eq(device.endpoint, to.endpoint))
          else console.error('Could not send an alert:', error.statusCode ?? error.message)
        })))
      }
    },
  }
}
export type Alerts = Awaited<ReturnType<typeof createAlerts>>

export function alertRoutes(app: FastifyInstance, db: Database, alerts: Alerts) {
  app.post('/api/me/devices', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { endpoint, keys } = deviceInput.parse(req.body)
    if (!isPushService(endpoint)) throw new HttpError(400, "This browser's alert service isn't supported.")
    // The same browser may have been used by someone else before. It now belongs to whoever is signed in.
    const mine = { userId: req.userId, p256dh: keys.p256dh, auth: keys.auth }
    await db.insert(device).values({ endpoint, ...mine }).onConflictDoUpdate({ target: device.endpoint, set: mine })
    const all = await db.select({ endpoint: device.endpoint }).from(device).where(eq(device.userId, req.userId)).orderBy(asc(device.createdAt))
    const old = all.slice(0, -10).map((d) => d.endpoint)
    if (old.length) await db.delete(device).where(inArray(device.endpoint, old))
    return reply.code(204).send()
  })
  app.post('/api/me/devices/remove', async (req, reply) => {
    const { endpoint } = z.object({ endpoint: z.string().max(1000) }).parse(req.body)
    await db.delete(device).where(and(eq(device.endpoint, endpoint), eq(device.userId, req.userId)))
    return reply.code(204).send()
  })
  app.post('/api/me/devices/test', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (req, reply) => {
    const [me] = await db.select().from(user).where(eq(user.id, req.userId))
    if (isQuiet(me!)) throw new HttpError(409, "It's your quiet time right now, so nothing is sent.")
    const [any] = await db.select({ endpoint: device.endpoint }).from(device).where(eq(device.userId, req.userId)).limit(1)
    if (!any) throw new HttpError(409, 'Turn alerts on first.')
    await alerts.deliver([{ userIds: [req.userId], teamId: '', actorId: null, group: null, text: 'Alerts are working.' }])
    return reply.code(204).send()
  })
}
