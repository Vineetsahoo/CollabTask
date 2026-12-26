import { MAX_FILE, type FileInfo } from '@collabtask/shared'
import { and, eq, inArray, isNull, lt } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { HttpError, parseId, requireChannel, requireTask, type Db } from './access.ts'
import type { Database } from './db.ts'
import { record } from './history.ts'
import type { Live } from './live.ts'
import { file, message } from './schema.ts'

// Decided from the first bytes, never from what the sender claims. Only these are shown in the page.
const PICTURES: [string, (b: Buffer) => boolean][] = [
  ['image/png', (b) => b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))],
  ['image/jpeg', (b) => b.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))],
  ['image/gif', (b) => /^GIF8[79]a/.test(b.toString('latin1', 0, 6))],
  ['image/webp', (b) => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP'],
]
/** Recordings are shown with a player. Which kind is written near the start of the file. */
function recording(b: Buffer) {
  const start = b.toString('latin1', 0, 4096)
  if (b.subarray(0, 4).equals(Buffer.from('1a45dfa3', 'hex')) && start.includes('webm')) return !/V_(VP|AV1|MPEG)/.test(start) ? 'audio/webm' : 'video/webm'
  if (start.slice(4, 8) === 'ftyp') return start.includes('soun') && !start.includes('vide') ? 'audio/mp4' : 'video/mp4'
  return undefined
}
export const fileInfo = { id: file.id, name: file.name, type: file.type, size: file.size }

/** Attaches files this person uploaded and hasn't used yet. Anyone else's are ignored. */
export async function attachFiles(tx: Db, ids: string[], userId: string, to: { messageId: string } | { taskId: string } | { laterId: string }) {
  if (!ids.length) return
  const done = await tx.update(file).set(to)
    .where(and(inArray(file.id, ids), eq(file.uploadedBy, userId), isNull(file.messageId), isNull(file.taskId), isNull(file.laterId))).returning({ id: file.id })
  if (done.length !== new Set(ids).size) throw new HttpError(400, 'One of those files is no longer available. Add it again.')
}

export function fileRoutes(app: FastifyInstance, db: Database, live: Live) {
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: MAX_FILE }, (_req, body, done) => done(null, body))

  async function store(body: unknown, header: unknown, userId: string) {
    if (!Buffer.isBuffer(body) || !body.length) throw new HttpError(400, 'That file is empty.')
    let name = 'file'
    try { name = decodeURIComponent(String(header ?? '')) } catch { /* keep the plain name */ }
    // Control characters could break the download header.
    name = name.replace(/[\u0000-\u001f\u007f/\\]/g, '').trim().slice(-120) || 'file'
    // Files that were uploaded but never sent.
    await db.delete(file).where(and(eq(file.uploadedBy, userId), isNull(file.messageId), isNull(file.taskId), isNull(file.laterId), lt(file.createdAt, new Date(Date.now() - 86_400_000))))
    const type = PICTURES.find(([, is]) => is(body))?.[0] ?? recording(body) ?? 'application/octet-stream'
    const [row] = await db.insert(file).values({ uploadedBy: userId, name, type, size: body.length, data: body }).returning(fileInfo)
    return row!
  }
  const big = { bodyLimit: MAX_FILE, config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }

  app.post<{ Params: { channelId: string } }>('/api/channels/:channelId/files', big, async (req, reply): Promise<FileInfo> => {
    await requireChannel(db, req.params.channelId, req.userId)
    reply.code(201)
    return store(req.body, req.headers['x-file-name'], req.userId)
  })
  app.post<{ Params: { taskId: string } }>('/api/tasks/:taskId/files', big, async (req, reply): Promise<FileInfo> => {
    const { task, project } = await requireTask(db, req.params.taskId, req.userId)
    const saved = await store(req.body, req.headers['x-file-name'], req.userId)
    await live.save(async (tx, tell) => {
      await attachFiles(tx, [saved.id], req.userId, { taskId: task.id })
      await record(tx, { teamId: project.teamId, projectId: project.id, taskId: task.id, actorId: req.userId, kind: 'file', taskKey: `${project.key}-${task.number}`, title: task.title, to: saved.name })
      tell.projects.add(project.id)
    })
    reply.code(201)
    return saved
  })

  app.get<{ Params: { fileId: string } }>('/api/files/:fileId', async (req, reply) => {
    const missing = () => new HttpError(404, "This file doesn't exist, or you can't see it.")
    const [row] = await db
      .select({ ...fileInfo, uploadedBy: file.uploadedBy, taskId: file.taskId, channelId: message.channelId })
      .from(file).leftJoin(message, eq(message.id, file.messageId)).where(eq(file.id, parseId(req.params.fileId)))
    if (!row) throw missing()
    if (row.channelId) await requireChannel(db, row.channelId, req.userId)
    else if (row.taskId) await requireTask(db, row.taskId, req.userId)
    else if (row.uploadedBy !== req.userId) throw missing()
    const [content] = await db.select({ data: file.data }).from(file).where(eq(file.id, row.id))
    const shown = /^(image|audio|video)\//.test(row.type)
    const data = content!.data
    // Safari only plays what it can ask for in parts.
    const part = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '')
    const from = part ? Number(part[1]) : 0, to = Math.min(part?.[2] ? Number(part[2]) : Infinity, data.length - 1)
    if (part && from > to) return reply.code(416).header('content-range', `bytes */${data.length}`).send()
    if (part) reply.code(206).header('content-range', `bytes ${from}-${to}/${data.length}`)
    return reply
      .header('accept-ranges', 'bytes')
      .type(row.type)
      .header('content-disposition', `${shown ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(row.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`)
      .header('content-security-policy', "default-src 'none'; sandbox")
      .header('cache-control', 'private, max-age=3600')
      .send(data.subarray(from, to + 1))
  })

  app.delete<{ Params: { fileId: string } }>('/api/files/:fileId', async (req, reply) => {
    const [row] = await db.select({ id: file.id, taskId: file.taskId, uploadedBy: file.uploadedBy }).from(file).where(eq(file.id, parseId(req.params.fileId)))
    if (!row?.taskId) throw new HttpError(404, "This file doesn't exist, or you can't remove it.")
    const { project, canEdit } = await requireTask(db, row.taskId, req.userId)
    if (!canEdit && row.uploadedBy !== req.userId) throw new HttpError(403, 'Guests can only remove their own files.')
    await live.save(async (tx, tell) => {
      await tx.delete(file).where(eq(file.id, row.id))
      tell.projects.add(project.id)
    })
    return reply.code(204).send()
  })
}
