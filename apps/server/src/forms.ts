import { randomBytes } from 'node:crypto'
import { acceptEntryInput, formEntryInput, formInput, type FormDetail, type PublicForm } from '@collabtask/shared'
import { and, asc, count, eq, inArray } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import QRCode from 'qrcode'
import { HttpError, parseId, requireProject } from './access.ts'
import type { Database } from './db.ts'
import { notify } from './history.ts'
import type { Live } from './live.ts'
import { lockProject } from './projects.ts'
import { form, formEntry, project, teamMember } from './schema.ts'
import { checkFields, createTask } from './tasks.ts'

type ProjectParams = { Params: { projectId: string } }
type EntryParams = { Params: { entryId: string } }
type TokenParams = { Params: { token: string } }
const newToken = () => randomBytes(24).toString('base64url')

export function formRoutes(app: FastifyInstance, db: Database, live: Live, publicUrl: string) {
  const urlOf = (token: string) => `${publicUrl}/f/${token}`

  // ---- For the team ----
  app.get<ProjectParams>('/api/projects/:projectId/form', async (req): Promise<{ form: FormDetail | null }> => {
    const { project: p } = await requireProject(db, req.params.projectId, req.userId, 'edit')
    const [f] = await db.select().from(form).where(eq(form.projectId, p.id))
    if (!f) return { form: null }
    const entries = await db.select().from(formEntry).where(eq(formEntry.projectId, p.id)).orderBy(asc(formEntry.createdAt))
    return { form: { title: f.title, intro: f.intro, open: f.open, url: urlOf(f.token), entries: entries.map(({ projectId: _, createdAt, ...e }) => ({ ...e, at: createdAt.toISOString() })) } }
  })
  app.put<ProjectParams>('/api/projects/:projectId/form', async (req, reply) => {
    const { project: p } = await requireProject(db, req.params.projectId, req.userId, 'edit')
    const input = formInput.parse(req.body)
    await live.save(async (tx, tell) => {
      await tx.insert(form).values({ ...input, projectId: p.id, token: newToken() }).onConflictDoUpdate({ target: form.projectId, set: input })
      tell.projects.add(p.id)
    })
    return reply.code(204).send()
  })
  /** For when the link got somewhere it shouldn't. The old one and its QR code stop working at once. */
  app.post<ProjectParams>('/api/projects/:projectId/form/new-link', async (req, reply) => {
    const { project: p } = await requireProject(db, req.params.projectId, req.userId, 'edit')
    await live.save(async (tx, tell) => {
      await tx.update(form).set({ token: newToken() }).where(eq(form.projectId, p.id))
      tell.projects.add(p.id)
    })
    return reply.code(204).send()
  })
  app.get<ProjectParams>('/api/projects/:projectId/form/qr', async (req, reply) => {
    const { project: p } = await requireProject(db, req.params.projectId, req.userId, 'edit')
    const [f] = await db.select({ token: form.token }).from(form).where(eq(form.projectId, p.id))
    if (!f) throw new HttpError(404, "This project doesn't have a form yet.")
    return reply.type('image/png').header('cache-control', 'no-store').send(await QRCode.toBuffer(urlOf(f.token), { width: 1024, margin: 4 }))
  })

  async function requireEntry(id: string, userId: string) {
    const [e] = await db.select().from(formEntry).where(eq(formEntry.id, parseId(id)))
    if (!e) throw new HttpError(404, 'Someone already dealt with this request.')
    return { e, ...(await requireProject(db, e.projectId, userId, 'edit')) }
  }
  app.post<EntryParams>('/api/requests/:entryId/accept', async (req, reply) => {
    const { e, project: seen } = await requireEntry(req.params.entryId, req.userId)
    const { assigneeId, dueOn } = acceptEntryInput.parse(req.body)
    const made = await live.save(async (tx, tell) => {
      const p = await lockProject(tx, seen.id)
      const [taken] = await tx.delete(formEntry).where(eq(formEntry.id, e.id)).returning()
      if (!taken) throw new HttpError(404, 'Someone already dealt with this request.')
      await checkFields(tx, p, { assigneeId })
      const from = `Asked for by ${e.name}${e.contact ? ` (${e.contact})` : ''} through the request form.`
      return createTask(tx, tell, p, { title: e.title, description: [e.details, from].filter(Boolean).join('\n\n'), assigneeId, dueOn: dueOn ?? e.wantedOn, reporterId: req.userId }, req.userId)
    })
    reply.code(201)
    return made
  })
  app.delete<EntryParams>('/api/requests/:entryId', async (req, reply) => {
    const { e } = await requireEntry(req.params.entryId, req.userId)
    await live.save(async (tx, tell) => {
      await tx.delete(formEntry).where(eq(formEntry.id, e.id))
      tell.projects.add(e.projectId)
    })
    return reply.code(204).send()
  })

  // ---- For anyone with the link. These say nothing about the team, the project or who is in it ----
  const closed = () => new HttpError(404, "This form isn't taking requests. Ask the person who sent it to you.")
  async function openForm(token: string) {
    const [f] = await db.select().from(form).where(and(eq(form.token, token.slice(0, 64)), eq(form.open, true)))
    if (!f) throw closed()
    return f
  }
  app.get<TokenParams>('/api/forms/:token', { config: { public: true, rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req, reply): Promise<PublicForm> => {
    const f = await openForm(req.params.token)
    reply.header('cache-control', 'no-store')
    return { title: f.title, intro: f.intro }
  })
  app.post<TokenParams>('/api/forms/:token', { bodyLimit: 20_000, config: { public: true, rateLimit: { max: 5, timeWindow: '10 minutes' } } }, async (req, reply) => {
    const f = await openForm(req.params.token)
    const { website, ...input } = formEntryInput.parse(req.body)
    // Only a program would fill in the hidden box. It gets the same answer as everyone, and nothing is kept.
    if (website) return reply.code(204).send()
    await live.save(async (tx, tell) => {
      // Locked, so many at once can't slip past the limit.
      await tx.select({ id: form.projectId }).from(form).where(eq(form.projectId, f.projectId)).for('update')
      const [{ n } = { n: 0 }] = await tx.select({ n: count() }).from(formEntry).where(eq(formEntry.projectId, f.projectId))
      if (n >= 200) throw new HttpError(429, 'This form is full right now.')
      await tx.insert(formEntry).values({ ...input, projectId: f.projectId })
      const [p] = await tx.select().from(project).where(eq(project.id, f.projectId))
      const able = await tx.select({ id: teamMember.userId, role: teamMember.role }).from(teamMember).where(and(eq(teamMember.teamId, p!.teamId), inArray(teamMember.role, ['owner', 'admin', 'member'])))
      const maker = able.filter((a) => a.id === p!.createdBy)
      const people = maker.length ? maker : able.filter((a) => a.role !== 'member')
      await notify(tx, tell, people.map((a) => a.id), { teamId: p!.teamId, projectId: p!.id, kind: 'form', text: `${input.name}: ${input.title}` })
      tell.projects.add(f.projectId)
    })
    return reply.code(204).send()
  })
}
