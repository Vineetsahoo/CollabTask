import type { PageDetail, SavedPage, TeamDetail } from '@collabtask/shared'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, Hash, History, NotebookText, Pencil, Plus } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useBlocker, useNavigate, useParams } from 'react-router'
import { toast } from 'sonner'
import { api, ApiError, auth, channelsQuery, pageQuery, pagesQuery, projectsQuery, queries, versionsQuery } from '../api.ts'
import { MarkButtons, useMarks, Words } from '../compose.tsx'
import { clock, longDayName, localDay, when } from '../format.ts'
import { useParam, useTeam } from '../state.ts'
import { MiniBalloon, Button, ButtonLink, ConfirmButton, Dialog, Empty, ErrorNote, Failed, Field, INPUT, Loading, Page, useAct } from '../ui.tsx'

export function NewPage({ team, place, onClose }: { team: TeamDetail; place?: string; onClose: () => void }) {
  const navigate = useNavigate()
  const groups = useQuery(channelsQuery(team.id)).data?.filter((c) => c.joined && c.kind !== 'dm') ?? []
  const projects = useQuery(projectsQuery(team.id)).data ?? []
  const act = useAct<{ id: string }>()
  return (
    <Dialog title="New page" onClose={onClose}>
      <form
        className="space-y-5" onSubmit={(e) => {
          e.preventDefault()
          const data = new FormData(e.currentTarget), [kind, id] = String(data.get('place')).split(':')
          act.mutate(() => api('POST', `/teams/${team.id}/pages`, { title: data.get('title'), [kind === 'g' ? 'channelId' : 'projectId']: id }), { onSuccess: (made) => { onClose(); navigate(`/t/${team.id}/pages/${made.id}?edit=1`) } })
        }}
      >
        <Field label="What is it about?" name="title" required maxLength={120} />
        <label className="block font-bold">Who can read and write it?
          <select name="place" required defaultValue={place} key={groups.length + projects.length} className={`${INPUT} mt-1.5 font-medium`}>
            <optgroup label="A group">{groups.map((c) => <option key={c.id} value={`g:${c.id}`}>{c.name}{c.kind === 'private' ? ' (private)' : ''}</option>)}</optgroup>
            <optgroup label="A project">{projects.map((p) => <option key={p.id} value={`p:${p.id}`}>{p.name}</option>)}</optgroup>
          </select>
        </label>
        <Button type="submit" disabled={act.isPending} className="w-full">Start writing</Button>
      </form>
    </Dialog>
  )
}

export function Pages() {
  const team = useTeam()
  const pages = useQuery(pagesQuery(team.id))
  const projects = useQuery(projectsQuery(team.id)).data ?? []
  const [place, setPlace] = useParam('place')
  const [making, setMaking] = useState(false)
  const maker = team.role !== 'guest'
  if (pages.isPending) return <Loading />
  if (!pages.data) return <Failed error={pages.error} retry={() => void pages.refetch()} />
  const shown = pages.data.filter((p) => !place || p.place.id === place)
  const places = [...new Map(pages.data.map((p) => [p.place.id, p.place])).values()].sort((a, b) => a.name.localeCompare(b.name))
  const here = places.find((p) => p.id === place)?.name ?? projects.find((p) => p.id === place)?.name
  const start = projects.some((p) => p.id === place) ? `p:${place}` : place ? `g:${place}` : undefined
  return (
    <Page
      title="Pages" action={
        <div className="flex flex-wrap gap-2">
          {(places.length > 1 || place) && <select aria-label="Show pages from" value={place ?? ''} onChange={(e) => setPlace(e.target.value || null)} className={`${INPUT} w-auto!`}><option value="">Everywhere</option>{place && !places.some((p) => p.id === place) && <option value={place}>{here}</option>}{places.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}
          {maker && <Button onClick={() => setMaking(true)}><Plus aria-hidden className="size-5" />New page</Button>}
        </div>
      }
    >
      {!shown.length ? <Empty title={here ? `No pages in ${here} yet` : 'No pages yet'}><p>A page is for anything longer than a message: a plan, a packing list, meeting notes. Everyone in the group or project can write in it.</p>{maker && <Button onClick={() => setMaking(true)}>Start a page</Button>}</Empty> : (
        <ul className="fit gap-1! rounded-3xl bg-panel p-3 [--col:26rem] sm:p-4">
          {shown.map((p) => {
            const home = projects.find((x) => x.id === p.place.id)
            return <li key={p.id} className="settle"><Link to={`/t/${team.id}/pages/${p.id}`} className="flex min-h-16 items-center gap-4 rounded-2xl px-3 py-2 hover:bg-mist"><NotebookText aria-hidden className="size-6 shrink-0" /><span className="min-w-0 flex-1"><strong className="block text-lg leading-snug break-words">{p.title}</strong><span className="flex items-center gap-1.5 text-soft">{p.place.kind === 'group' ? <Hash aria-hidden className="size-4 shrink-0" /> : home && <MiniBalloon look={home.look} shape={home.shape} />}<span className="truncate">{p.place.name}</span></span></span><span className="shrink-0 text-right text-sm text-soft">{when(p.editedAt)}<span className="block max-sm:hidden">{p.editedBy ?? 'Someone who left'}</span></span></Link></li>
          })}
        </ul>
      )}
      {making && <NewPage team={team} place={start} onClose={() => setMaking(false)} />}
    </Page>
  )
}

export function OnePage() {
  const { pageId = '' } = useParams()
  const team = useTeam()
  const page = useQuery(pageQuery(pageId))
  if (page.isPending) return <Loading />
  if (!page.data) {
    if (page.error instanceof ApiError && page.error.status === 404) return <div className="pt-3"><Empty title="You can't open this page"><p>It was deleted, or it isn't shared with you.</p><ButtonLink to={`/t/${team.id}/pages`}>See your pages</ButtonLink></Empty></div>
    return <Failed error={page.error} retry={() => void page.refetch()} />
  }
  return <Sheet key={pageId} p={page.data} />
}

function Sheet({ p }: { p: PageDetail }) {
  const team = useTeam()
  const me = auth.useSession().data?.user.id
  const navigate = useNavigate()
  const [edit, setEdit] = useParam('edit')
  const [looking, setLooking] = useState(false)
  const act = useAct()
  const editing = !!edit && p.canEdit
  const base = `/t/${team.id}`
  return (
    <article className="mx-auto max-w-4xl">
      <title>{`${p.title} | CollabTask`}</title>
      <div className="mb-3 flex flex-wrap items-center gap-2 pt-1">
        <Link to={`${base}/pages`} className="press flex min-h-11 items-center gap-2 rounded-full pr-4 pl-2 font-bold hover:bg-panel"><ArrowLeft aria-hidden />Pages</Link>
        <span className="mr-auto min-w-0 truncate text-soft">{p.place.name}</span>
        {!editing && <><Button look="bare" onClick={() => setLooking(true)}><History aria-hidden className="size-5" />Earlier versions</Button>{p.canEdit && <Button onClick={() => setEdit('1')}><Pencil aria-hidden className="size-5" />Edit</Button>}</>}
      </div>
      <div className="rounded-3xl bg-panel p-5 sm:p-10">
        {editing ? <Editor p={p} onDone={() => setEdit(null)} /> : (
          <>
            <h1 className="text-4xl break-words sm:text-5xl">{p.title}</h1>
            <p className="mt-3 text-soft">Last changed by {p.editedBy ?? 'someone who left'}, {when(p.editedAt)}</p>
            <div className="mt-8 max-w-[72ch] text-lg leading-relaxed break-words">{p.body.trim() ? <Words text={p.body} mentions={[]} me={me} tasks={p.tasks} page /> : <p className="text-soft">Nothing written yet.</p>}</div>
            {p.canRemove && <div className="mt-12 border-t border-line pt-5"><ConfirmButton look="bare" className="text-brick" title={`Delete ${p.title}?`} detail="The page and its earlier versions go, for everyone. It can't be undone." action="Delete page" onConfirm={() => act.mutate(() => api('DELETE', `/pages/${p.id}`), { onSuccess: () => navigate(`${base}/pages`) })}>Delete page</ConfirmButton></div>}
          </>
        )}
      </div>
      {looking && <Versions p={p} onClose={() => setLooking(false)} />}
    </article>
  )
}

/** Saving puts your changes together with anyone else's, so two people can write at once. */
function Editor({ p, onDone }: { p: PageDetail; onDone: () => void }) {
  // What you started from stays put while other people's changes arrive.
  const [start, setStart] = useState(p)
  const [title, setTitle] = useState(p.title)
  const [body, setBody] = useState(p.body)
  const area = useRef<HTMLTextAreaElement>(null)
  const marks = useMarks(area, setBody)
  const act = useAct<SavedPage>()
  const changed = title !== start.title || body !== start.body
  const leaving = useRef(false)
  const blocker = useBlocker(({ currentLocation, nextLocation }) => changed && !leaving.current && currentLocation.pathname !== nextLocation.pathname)
  useEffect(() => {
    if (!changed) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    addEventListener('beforeunload', warn)
    return () => removeEventListener('beforeunload', warn)
  }, [changed])
  const save = () => act.mutate(() => api('PUT', `/pages/${p.id}`, { title, body, version: start.version }), {
    onSuccess: async ({ joined, doubled }) => {
      await queries.invalidateQueries({ queryKey: ['page', p.id] })
      if (doubled) {
        // Both versions of the same lines are in there now, so show them while it's fresh.
        const now = queries.getQueryData<PageDetail>(['page', p.id])!
        setStart(now); setTitle(now.title); setBody(now.body)
        return void toast('Saved. Someone changed the same lines, so both versions are here. Keep the one you want.')
      }
      toast(joined ? "Saved, together with someone else's changes." : 'Saved.')
      leaving.current = true
      onDone()
    },
  })
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save() }}>
      <input aria-label="Title" value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={120} className="w-full rounded-2xl bg-transparent text-4xl font-extrabold tracking-tight sm:text-5xl" />
      {p.version > start.version && <p role="status" className="rounded-2xl bg-lime-soft px-4 py-2.5">{p.editedBy ?? 'Someone'} just saved a change. Yours will be added to it.</p>}
      <div className="sticky top-14 z-10 flex flex-wrap items-center gap-1 rounded-full bg-mist p-1 lg:top-3">
        <button type="button" onClick={() => marks.lines('## ')} className="press min-h-10 rounded-full px-3.5 font-extrabold hover:bg-panel">Heading</button>
        <MarkButtons marks={marks} className="press grid size-10 place-items-center rounded-full hover:bg-panel" />
        <button type="button" onClick={() => marks.lines('- [ ] ')} className="press min-h-10 rounded-full px-3.5 font-bold hover:bg-panel">To-do</button>
      </div>
      <textarea
        ref={area} aria-label="Page" value={body} onChange={(e) => setBody(e.target.value)} maxLength={20_000} autoFocus placeholder="Write here. Type a task's short name, like FAIR-3, to show it live."
        onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save() } }}
        className="field-sizing-content min-h-[45dvh] w-full resize-none rounded-2xl text-lg leading-relaxed outline-none placeholder:text-soft"
      />
      <ErrorNote>{act.error?.message}</ErrorNote>
      <div className="flex flex-wrap items-center gap-2"><Button type="submit" look="bright" className="ring-1 ring-ink ring-inset" disabled={act.isPending || !changed}>{act.isPending ? 'Saving…' : 'Save'}</Button>{changed ? <ConfirmButton look="quiet" title="Throw away your changes?" detail="What you wrote since the last save is lost." action="Throw away" onConfirm={onDone}>Cancel</ConfirmButton> : <Button look="quiet" onClick={onDone}>Close</Button>}{body.length > 18_000 && <span className="text-soft">{(20_000 - body.length).toLocaleString()} characters left</span>}</div>
      {blocker.state === 'blocked' && (
        <Dialog title="Leave without saving?" onClose={() => blocker.reset()}>
          <p>What you wrote since the last save is lost.</p>
          <div className="mt-6 flex justify-end gap-2"><Button look="quiet" onClick={() => blocker.reset()}>Stay</Button><Button look="danger" onClick={() => blocker.proceed()}>Leave</Button></div>
        </Dialog>
      )}
    </form>
  )
}

function Versions({ p, onClose }: { p: PageDetail; onClose: () => void }) {
  const versions = useQuery(versionsQuery(p.id))
  const act = useAct('That version is back.')
  return (
    <Dialog title="Earlier versions" onClose={onClose} side>
      {versions.isPending ? <Loading /> : versions.isError ? <ErrorNote>{versions.error.message}</ErrorNote> : (
        <ol className="divide-y divide-line">
          {versions.data.map((v) => (
            <li key={v.version}>
              <details><summary className="flex min-h-14 items-center gap-3 font-bold"><span className="flex-1">{longDayName(localDay(new Date(v.at)))}, {clock(v.at)}<span className="block font-medium text-soft">{v.by ?? 'Someone who left'}{v.version === p.version && ', what you see now'}</span></span></summary>
                <div className="mb-4 rounded-2xl bg-mist p-4 break-words"><p className="mb-2 text-xl font-extrabold">{v.title}</p>{v.body.trim() ? <Words text={v.body} mentions={[]} page /> : <p className="text-soft">Empty</p>}</div>
                {p.canEdit && v.version !== p.version && <Button look="quiet" className="mb-4" disabled={act.isPending} onClick={() => act.mutate(() => api('PUT', `/pages/${p.id}`, { title: v.title, body: v.body, version: p.version }), { onSuccess: onClose })}>Bring this back</Button>}
              </details>
            </li>
          ))}
        </ol>
      )}
    </Dialog>
  )
}
