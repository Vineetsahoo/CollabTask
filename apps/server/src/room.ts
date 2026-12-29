import { randomInt, randomUUID } from 'node:crypto'
import type { CallAction, CallGame, CallMoment, CallRoom, Person, Seat, Stroke } from '@collabtask/shared'
import { HttpError } from './access.ts'

const LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]]
/** About forty minutes of steady drawing. Past this the oldest lines would have to go, so it says it is full instead. */
const BOARD_POINTS = 120_000

export interface Room { seats: Map<string, Seat>; shared: Omit<CallRoom, 'now'>; board: Stroke[] }
export const newRoom = (): Room => ({ seats: new Map(), shared: { startedAt: Date.now(), timer: null, notes: [], game: null }, board: [] })
export const roomNow = (room: Room): CallRoom => ({ ...room.shared, now: Date.now() })

/** What has to be sent to everyone after an action. */
export interface Outcome { moment?: CallMoment; seat?: Seat; shared?: true; drawn?: Stroke; board?: true }

function move(game: CallGame, me: Person, cell: number): CallGame {
  if (game.over) throw new HttpError(409, 'This game is over. Start a new one.')
  // The first person to answer takes the noughts.
  const nought = game.nought ?? (me.userId === game.cross.userId ? null : me)
  const mark = me.userId === game.cross.userId ? 'x' : me.userId === nought?.userId ? 'o' : null
  if (!mark) throw new HttpError(409, `${game.cross.name} and ${nought!.name} are playing. You're next.`)
  if (mark !== game.next) throw new HttpError(409, mark === 'x' && !nought ? 'Wait for someone to answer your move.' : "It isn't your turn yet.")
  if (game.cells[cell]) throw new HttpError(409, 'That square is taken.')
  const cells = game.cells.with(cell, mark)
  const line = LINES.find((l) => l.every((c) => cells[c] === mark))
  return { ...game, nought, cells, next: mark === 'x' ? 'o' : 'x', over: line ? { winner: me, line } : cells.every(Boolean) ? { winner: null, line: [] } : null }
}

/** Does one thing in a call. The server rolls, picks and keeps score, so nobody can choose their own luck. */
export function act(room: Room, seat: Seat, action: Exclude<CallAction, { do: 'send-notes' }>): Outcome {
  const { shared, board } = room
  const me: Person = { userId: seat.userId, name: seat.name }
  switch (action.do) {
    case 'emoji': return { moment: { kind: 'emoji', id: seat.id, name: seat.name, emoji: action.emoji } }
    case 'hand': seat.hand = action.up ? seat.hand ?? Date.now() : null; return { seat }
    case 'dice': return { moment: { kind: 'dice', name: seat.name, value: randomInt(1, 7) } }
    case 'pick': { const all = [...room.seats.values()], chosen = all[randomInt(all.length)]!; return { moment: { kind: 'pick', name: seat.name, picked: chosen.name, id: chosen.id } } }
    case 'picture': return { moment: { kind: 'picture', name: seat.name } }
    case 'timer': shared.timer = action.minutes ? { endsAt: Date.now() + action.minutes * 60_000, minutes: action.minutes, name: seat.name } : null; return { shared: true }
    case 'note':
      if (shared.notes.length >= 50) throw new HttpError(409, 'That is 50 notes. Send these to the group, then carry on.')
      shared.notes = [...shared.notes, { id: randomUUID(), ...me, text: action.text }]
      return { shared: true }
    case 'unnote': shared.notes = shared.notes.filter((n) => n.id !== action.id); return { shared: true }
    case 'game':
      // Someone who has left can't make their move, so their game is free to replace.
      if (shared.game?.nought && !shared.game.over) {
        const players = [shared.game.cross.userId, shared.game.nought.userId], here = [...room.seats.values()].map((s) => s.userId)
        if (!players.includes(me.userId) && players.every((p) => here.includes(p))) throw new HttpError(409, 'A game is already going on.')
      }
      shared.game = { cross: me, nought: null, cells: Array(9).fill(null), next: 'x', over: null }
      return { shared: true }
    case 'move':
      if (!shared.game) throw new HttpError(409, 'That game was ended.')
      shared.game = move(shared.game, me, action.cell)
      return { shared: true }
    case 'end-game': shared.game = null; return { shared: true }
    case 'open-board': return { moment: { kind: 'board', name: seat.name } }
    case 'draw': {
      if (board.reduce((n, s) => n + s.points.length, 0) + action.points.length > BOARD_POINTS) throw new HttpError(409, 'The whiteboard is full. Save it, then wipe it clean.')
      // A line is sent in pieces while it is being drawn.
      const going = board.find((s) => s.id === action.id)
      if (going && going.by !== seat.userId) throw new HttpError(409, 'That line belongs to someone else.')
      if (going) going.points.push(...action.points)
      else board.push({ id: action.id, by: seat.userId, pen: action.pen, size: action.size, points: [...action.points] })
      return { drawn: { id: action.id, by: seat.userId, pen: action.pen, size: action.size, points: action.points } }
    }
    case 'undo': { const at = board.findLastIndex((s) => s.by === seat.userId); if (at >= 0) board.splice(at, 1); return { board: true } }
    case 'clear': board.length = 0; return { board: true }
  }
}

/** Enough for quick drawing, and far too little to flood anyone. */
export function allowance(perSecond: number, most: number) {
  let left = most, at = Date.now()
  return () => {
    const now = Date.now()
    left = Math.min(most, left + ((now - at) / 1000) * perSecond)
    at = now
    return left >= 1 ? (left--, true) : false
  }
}
