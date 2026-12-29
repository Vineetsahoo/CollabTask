import { STICKERS } from '@collabtask/shared'
import { ArrowRight, Check } from 'lucide-react'
import { useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router'
import { auth } from '../api.ts'
import { Daylight, Special, StickerArt } from '../art.tsx'
import hash from '../assets/hash.webp'
import peoplePhone from '../assets/people-phone.webp'
import people from '../assets/people.webp'
import plane from '../assets/plane.webp'
import qr from '../assets/qr.svg'
import tick from '../assets/tick.webp'
import { fly } from '../motion.ts'
import { Avatar, Balloon, LegalLinks, Logo, Tick } from '../ui.tsx'
import './landing.css'

// The names here only show visitors how it works. Nothing on this page is stored.
function Project({ side, look, name, start }: { side: string; look: 'coral' | 'lime'; name: string; start: [string, boolean][] }) {
  const [items, setItems] = useState(start)
  const done = items.filter(([, on]) => on).length
  const free = done === items.length
  return (
    <div className={`lift ${side} ${free ? 'free' : ''}`} style={{ '--p': done / items.length }}>
      <div className="rise">
        <Balloon look={look} />
        <div className="card">
          <h3>{name}<span>{free ? 'Done' : `${done} of ${items.length}`}</span></h3>
          <ul>
            {items.map(([text, on], i) => (
              <li key={text}><Tick done={on} label={text} onChange={() => setItems(items.map((x, j) => (i === j ? [text, !on] : x)))} />{text}</li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  )
}

interface Said { id: number; name: string; at: string; text: string; task: string; made?: boolean }
function Talk() {
  const [said, setSaid] = useState<Said[]>([
    { id: 1, name: 'Meera', at: '10:38', text: 'Do we have a generator for the food stalls?', task: 'Find a generator for the food stalls' },
    { id: 2, name: 'Ravi', at: '10:41', text: 'Not yet. I’ll ring the hire shop today.', task: 'Ring the hire shop today' },
  ])
  const [todo, setTodo] = useState([{ id: 0, text: 'Print 200 posters', who: 'Asha, due tomorrow' }])
  const from = useRef<DOMRect>(undefined)
  const top = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (from.current && top.current) fly(top.current, from.current)
    from.current = undefined
  }, [todo])

  const make = (m: Said, button: HTMLElement) => {
    from.current = button.closest('.msg')!.getBoundingClientRect()
    setSaid(said.map((x) => (x.id === m.id ? { ...x, made: true } : x)))
    setTodo([{ id: m.id, text: m.task, who: `${m.name}, from chat` }, ...todo].slice(0, 4))
  }
  const send = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const input = e.currentTarget.elements.namedItem('say') as HTMLInputElement
    const text = input.value.trim()
    if (!text) return input.focus()
    setSaid([...said, { id: Date.now(), name: 'You', at: 'just now', text, task: text }].slice(-3))
    input.value = ''
  }
  return (
    <div className="talk">
      <div className="win">
        <header>Summer fair</header>
        {said.map((m) => (
          <div key={m.id} className="msg settle">
            <Avatar name={m.name} className="size-9" />
            <div><b>{m.name}</b><time>{m.at}</time></div>
            <p>{m.text}</p>
            <button type="button" className="mk" disabled={m.made} onClick={(e) => make(m, e.currentTarget)}><Check aria-hidden className="i" />{m.made ? 'On the board' : 'Make it a task'}</button>
          </div>
        ))}
        <form className="say" onSubmit={send}>
          <input name="say" aria-label="Write a message" placeholder="Write a message" maxLength={90} autoComplete="off" />
          <button className="btn s">Send</button>
        </form>
      </div>
      <div className="win todo">
        <header>To do</header>
        <div aria-live="polite">{todo.map((t, i) => <div key={t.id} ref={i ? undefined : top} className="c">{t.text}<small>{t.who}</small></div>)}</div>
        <img src={tick} width={760} height={685} alt="" loading="lazy" />
      </div>
    </div>
  )
}

const SHOWN = ['lift/off', 'lift/onit', 'lift/stuck', 'lift/help', 'chai/break', 'chai/samosa', 'lift/thanks', 'lift/party'] as const
function Stickers() {
  const [sent, setSent] = useState<{ id: number; sticker: (typeof SHOWN)[number] }>({ id: 0, sticker: 'lift/onit' })
  return (
    <div className="win stick">
      <div className="msg"><Avatar name="Meera" className="size-9" /><div><b>Meera</b><time>10:44</time></div><p>Who can ring the hire shop?</p></div>
      <div className="msg" aria-live="polite"><Avatar name="You" className="size-9" /><div><b>You</b><time>just now</time></div><p key={sent.id}><span className="sr-only">Sticker: {STICKERS[sent.sticker]}</span><StickerArt id={sent.sticker} className="sticker" /></p></div>
      <div className="tray">{SHOWN.map((id) => <button key={id} type="button" aria-label={`Send “${STICKERS[id]}”`} onClick={() => setSent({ id: sent.id + 1, sticker: id })}><StickerArt id={id} /></button>)}</div>
    </div>
  )
}

const COLUMNS = ['To do', 'Doing', 'Review', 'Done']
function Board() {
  const [cards, setCards] = useState([
    { id: 1, title: 'Collect stall deposits', who: 'Asha', due: '6 Jan', col: 0 },
    { id: 2, title: 'Put up posters', who: 'Kabir', due: '4 Jan', col: 0 },
    { id: 3, title: 'Hire the sound system', who: 'Ravi', due: 'today', col: 1 },
    { id: 4, title: 'Print 200 posters', who: 'Asha', due: 'tomorrow', col: 2 },
    { id: 5, title: 'Book the field', who: 'Meera', due: '12 Dec', col: 3 },
  ])
  const [log, setLog] = useState([
    { id: 1, who: 'Asha', text: 'Asha moved “Print 200 posters” to Review', at: '10:52' },
    { id: 2, who: 'Ravi', text: 'Ravi started “Hire the sound system”', at: '10:41' },
  ])
  const [held, setHeld] = useState<number>()
  const [over, setOver] = useState<number>()
  const moved = useRef<{ id: number; from: DOMRect }>(undefined)
  const board = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const card = moved.current && board.current?.querySelector<HTMLElement>(`[data-card="${moved.current.id}"]`)
    if (card) fly(card, moved.current!.from)
    moved.current = undefined
  }, [cards])
  const move = (id: number, col: number) => {
    const card = cards.find((c) => c.id === id)
    if (!card || card.col === col) return
    moved.current = { id, from: board.current!.querySelector(`[data-card="${id}"]`)!.getBoundingClientRect() }
    setCards([...cards.filter((c) => c.id !== id), { ...card, col }])
    setLog([{ id: Date.now(), who: 'You', text: `You moved “${card.title}” to ${COLUMNS[col]}`, at: 'just now' }, ...log].slice(0, 4))
  }
  return (
    <>
      <div className="bd" ref={board}>
        {COLUMNS.map((name, col) => (
          <section
            key={name} className={over === col ? 'over' : ''}
            onDragOver={(e) => { if (held) { e.preventDefault(); setOver(col) } }}
            onDrop={(e) => { e.preventDefault(); if (held) move(held, col); setHeld(undefined); setOver(undefined) }}
          >
            <h3>{name}<span>{cards.filter((c) => c.col === col).length}</span></h3>
            {cards.filter((c) => c.col === col).map((c) => (
              <article key={c.id} data-card={c.id} className={`k ${held === c.id ? 'drag' : ''}`} draggable onDragStart={(e) => { e.dataTransfer.setData('text', c.title); setHeld(c.id) }} onDragEnd={() => { setHeld(undefined); setOver(undefined) }}>
                <b>{c.title}</b>
                <div><Avatar name={c.who} className="size-6.5 text-xs" />{c.who}, {c.due}
                  <button type="button" disabled={col === 3} aria-label={`Move ${c.title} to the next column`} onClick={() => move(c.id, col + 1)}><ArrowRight aria-hidden className="i" /></button>
                </div>
              </article>
            ))}
          </section>
        ))}
      </div>
      <div className="log">
        <h3>What just happened</h3>
        <ul aria-live="polite">{log.map((l) => <li key={l.id} className="settle"><Avatar name={l.who} className="size-8" />{l.text}<time>{l.at}</time></li>)}</ul>
      </div>
    </>
  )
}

const ALL = [
  ['Promises', 'Say “I’ll send it by Friday” and it can become a task with your name on it.'],
  ['Decisions', 'What the group agreed, kept with the project, not lost in the chat.'],
  ['While you were away', 'One page with what changed and what needs you.'],
  ['Request forms', 'Anyone can ask for something by scanning a code. No account needed.'],
  ['Calendar and timeline', 'See what’s due, what’s late and what has to wait.'],
  ['Pages', 'Plans and notes that the whole group can write in.'],
  ['Polls and events', 'Ask once, and see who’s coming.'],
  ['Check-ins', 'The same question on the days you pick. No meeting.'],
  ['Dashboard', 'What needs you today, and how high each project has got.'],
  ['Task list', 'Every task in one list. Sort it by person, date or priority.'],
  ['Time', 'Start a timer on a task, stop it when you’re done.'],
  ['Reports', 'Where the hours went and what got finished.'],
  ['Workflows', 'Set a rule once, such as “when it’s done, tell the group”.'],
  ['Search', 'Find a message, a task or a person.'],
]

export const Landing = () => <Daylight value={true}><FrontPage /></Daylight>

function FrontPage() {
  const signedIn = !!auth.useSession().data
  const start = signedIn ? '/app' : '/sign-up'
  const words = (line: string, from: number): ReactNode => line.split(' ').map((w, i) => <span key={w}><span className="w" style={{ '--i': from + i }}>{w}</span> </span>)
  return (
    <main className="landing" data-sky="day">
      <title>CollabTask: get it off the ground</title>
      <div className="hero sky on-sky">
        <header className="top">
          <Logo />
          <nav aria-label="On this page"><a href="#chat">Chat</a><a href="#invite">Invites</a><a href="#board">Board</a><a href="#all">Everything else</a></nav>
          <div>
            {signedIn ? <Link className="btn l s" to="/app">Open CollabTask</Link> : <><Link className="btn g s in" to="/sign-in">Sign in</Link><Link className="btn l s up" to="/sign-up">Create your account</Link></>}
          </div>
        </header>
        <h1 aria-label="Get it off the ground."><span aria-hidden>{words('Get it off', 0)}<br />{words('the ground.', 3)}</span></h1>
        <div className="go">
          <p>Talk it over with your team, turn messages into tasks, and watch every project rise as the work gets done.</p>
          <Link className="btn l" to={start}>{signedIn ? 'Open your team' : 'Start a team'}</Link>
        </div>
        <div className="glide"><img className="plane" src={plane} width={1100} height={593} alt="" /></div>
        <Project side="l1" look="coral" name="Summer fair" start={[['Book the field', true], ['Hire the sound system', false], ['Print 200 posters', false]]} />
        <Project side="l2" look="lime" name="New website" start={[['Agree the pages', true], ['Take team photos', true], ['Test it on a phone', false]]} />
      </div>

      <div aria-hidden className="flock"><Special name="bunch-drifting" /></div>
      <section className="wrap" id="chat">
        <h2 className="big">Say it. Then<br />send it up.</h2>
        <p className="sub">Groups, direct messages and replies live beside the work. When someone says “I’ll do it”, one tap makes it a task with their name on.</p>
        <Talk />
      </section>

      <section className="wrap puff" aria-labelledby="puff">
        <div><h2 className="big" id="puff">Or let Puff<br />say it.</h2><p className="sub">Twenty stickers for the things teams say all day. Tap one.</p></div>
        <Stickers />
      </section>

      <section className="crowd">
        <div><h2 className="big">Bring your<br />own crowd.</h2><p>Friends, a club, a class or the whole office. Add the people you already work with, and everyone sees them arrive.</p></div>
        <picture><source media="(max-width:820px)" srcSet={peoplePhone} /><img src={people} width={1672} height={941} alt="Three friends laughing at something on a phone" loading="lazy" /></picture>
      </section>

      <section className="join" id="invite">
        <div>
          <h2 className="big">Scan it.<br />You’re in.</h2>
          <p>Every group has its own QR code. Hold up your phone and a friend lands in the right chat. If they’re new, they make an account on the way.</p>
          <Link className="btn" style={{ marginTop: 28 }} to="/join">I have an invite code</Link>
        </div>
        <div>
          <img className="h" src={hash} width={760} height={760} alt="" loading="lazy" />
          <div className="pass"><b>Summer fair</b><img src={qr} width={260} height={260} alt="Example QR code" /><span>Asha invited you. Works for 7 days.</span></div>
        </div>
      </section>

      <section className="wrap" id="board">
        <h2 className="big">Move it.<br />Everyone sees.</h2>
        <p className="sub">Drag a card, or use its arrow. Every change is written down with who did it and when.</p>
        <Board />
      </section>

      <section className="wrap all" id="all">
        <h2 className="big" style={{ fontSize: 'clamp(44px,5.6vw,88px)' }}>One place for the lot.</h2>
        <ul>{ALL.map(([a, b]) => <li key={a}><b>{a}</b><span>{b}</span></li>)}</ul>
      </section>

      <section className="end sky on-sky">
        <h2>What’s still<br />on the ground?</h2>
        <Link className="btn l" to={start}>{signedIn ? 'Open your team' : 'Start a team'}</Link>
        <Special name="bunch-night" className="glow" />
        <footer><Logo /><LegalLinks /></footer>
      </section>
    </main>
  )
}
