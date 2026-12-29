import { AVATARS, BANNERS, type AvatarId, type Banner, type Me, type TeamDetail } from '@collabtask/shared'
import { useQuery } from '@tanstack/react-query'
import { MessageCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { api, queries, sendPhoto } from './api.ts'
import { avatarUrl, badgeUrl, bannerUrl, faces } from './art.tsx'
import { when } from './format.ts'
import { store } from './live.ts'
import { PhotoButtons } from './photo.tsx'
import { Avatar, Button, Dialog, Field, StatusText, useAct } from './ui.tsx'

const BANNER_NAMES: Record<Banner, string> = { day: 'Day', sunrise: 'Sunrise', kites: 'Kites', mountains: 'Mountains', golden: 'Golden hour', monsoon: 'Monsoon', night: 'Night', aurora: 'Northern lights' }
const AVATAR_NAMES = { 1: 'Red panda', 2: 'Elephant', 3: 'Peacock', 4: 'Octopus', 5: 'Owl', 6: 'Cactus', 7: 'Hornbill', 8: 'Moon' }

/** Whose card is open. Any face in the app can open it. */
export const profileOf = store<string | null>(null)

export function ProfileCard({ team, me, openChat }: { team: TeamDetail; me: string; openChat: (teamId: string, ids: string[]) => Promise<string> }) {
  const id = profileOf.use(), navigate = useNavigate()
  const p = team.members.find((m) => m.userId === id)
  const earned = useQuery({ queryKey: ['badges', team.id, id], queryFn: () => api<{ id: string; name: string }[]>('GET', `/teams/${team.id}/people/${id}/badges`), enabled: !!p }).data ?? []
  if (!p) return null
  const close = () => profileOf.set(null)
  return (
    <Dialog title={p.name} hideTitle onClose={close}>
      <div className="-mx-5 -mt-20 sm:-mx-7 sm:-mt-[5.75rem]">
        <img src={bannerUrl(p.banner)} alt="" className="h-36 w-full object-cover object-bottom" />
        <div className="px-5 sm:px-7">
          <Avatar name={p.name} id={p.userId} picture={p.avatar} online={p.online} className="-mt-12 size-24 text-3xl ring-4 ring-panel" />
          <h2 className="mt-3 text-3xl break-words">{p.name}</h2>
          <p className="mt-1 text-soft">{[p.jobTitle, p.organization].filter(Boolean).join(', ') || { owner: 'Owner', admin: 'Admin', member: 'Member', guest: 'Guest' }[p.role]}</p>
          {p.about && <p className="mt-4 text-lg leading-snug break-words">{p.about}</p>}
          {p.status && <p className="mt-4 rounded-2xl bg-mist px-4 py-3"><StatusText status={p.status} /></p>}
          <p className="mt-4 text-soft">{p.online ? 'Online now' : p.lastSeenAt ? `Last here ${when(p.lastSeenAt)}` : 'Not online'}</p>
          {earned.length > 0 && (
            <section aria-labelledby="badges" className="mt-6"><h3 id="badges" className="font-bold">Badges</h3>
              <ul className="mt-2 grid grid-cols-3 gap-3 sm:grid-cols-4">{earned.map((b) => <li key={b.id} className="text-center text-sm leading-tight font-semibold"><img src={badgeUrl(b.id)} alt="" loading="lazy" className="mx-auto mb-1.5 size-20 object-contain" />{b.name}</li>)}</ul>
            </section>
          )}
          {p.userId !== me && <Button className="mt-6 w-full" onClick={() => void openChat(team.id, [p.userId]).then((to) => { close(); void navigate(to) }, (error) => void toast(error.message))}><MessageCircle aria-hidden className="size-5" />Message {p.name.split(' ')[0]}</Button>}
        </div>
      </div>
    </Dialog>
  )
}

export function EditProfile({ user, me }: { user: { id: string; name: string }; me: Me }) {
  const act = useAct()
  const [avatar, setAvatar] = useState(me.avatar), [photo, setPhoto] = useState<{ blob: Blob; url: string } | null>(null), [banner, setBanner] = useState(me.banner)
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.url) }, [photo])
  const own = me.avatar?.startsWith('photo:') ? me.avatar : null
  const pick = (to: AvatarId | null) => { setPhoto(null); setAvatar(to) }
  const tile = 'press relative cursor-pointer has-checked:ring-4 has-checked:ring-ink has-focus-visible:outline-3 has-focus-visible:outline-offset-4 has-focus-visible:outline-focus'
  return (
    <form
      className="space-y-6" onSubmit={(e) => {
        e.preventDefault()
        const data = new FormData(e.currentTarget)
        act.mutate(async () => {
          const now = photo ? await sendPhoto(photo.blob) : avatar
          // Their own photo is already saved. Sending any other choice removes it.
          await api('PATCH', '/me', { ...(!now?.startsWith('photo:') && { avatar: now }), banner, jobTitle: data.get('jobTitle'), about: data.get('about') })
          faces.set({ ...faces.get(), [user.id]: now })
        }, {
          onSuccess: () => { toast('Your profile is saved.'); void queries.invalidateQueries({ queryKey: ['me'] }); void queries.invalidateQueries({ queryKey: ['team'] }) },
        })
      }}
    >
      <div className="overflow-clip rounded-3xl ring-1 ring-line ring-inset">
        <img src={bannerUrl(banner)} alt="" className="h-32 w-full object-cover object-bottom sm:h-40" />
        <div className="flex items-end gap-4 px-4 pb-4">{photo ? <img src={photo.url} alt="Your new picture" className="-mt-9 size-20 shrink-0 rounded-full ring-4 ring-panel" /> : <Avatar name={user.name} picture={avatar} className="-mt-9 size-20 text-2xl ring-4 ring-panel" />}<p className="min-w-0 pt-3 text-xl font-extrabold break-words">{user.name}</p></div>
      </div>
      <fieldset><legend className="mb-2 font-bold">Picture</legend>
        <PhotoButtons onPhoto={(blob) => setPhoto({ blob, url: URL.createObjectURL(blob) })} />
        {photo && <p role="status" className="mt-2.5 text-soft">Your new picture shows after you save your profile.</p>}
        <p className="mt-4 mb-2 text-soft">Or pick one of these.</p>
        <div className="flex flex-wrap gap-3">
          {own && <label className={`${tile} rounded-full`}><input type="radio" name="avatar" checked={!photo && avatar === own} onChange={() => pick(own)} aria-label="My photo" className="absolute inset-0 cursor-pointer opacity-0" /><Avatar name={user.name} picture={own} className="size-14" /></label>}
          <label className={`${tile} rounded-full`}><input type="radio" name="avatar" checked={!photo && !avatar} onChange={() => pick(null)} aria-label="My initials" className="absolute inset-0 cursor-pointer opacity-0" /><Avatar name={user.name} className="size-14 text-lg" /></label>
          {AVATARS.map((a) => <label key={a} className={`${tile} rounded-full`}><input type="radio" name="avatar" checked={!photo && avatar === a} onChange={() => pick(a)} aria-label={AVATAR_NAMES[a]} className="absolute inset-0 cursor-pointer opacity-0" /><img src={avatarUrl(a)} alt="" className="size-14" /></label>)}
        </div>
      </fieldset>
      <fieldset><legend className="mb-2 font-bold">Banner</legend>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {BANNERS.map((b) => <label key={b} className={`${tile} rounded-2xl`}><input type="radio" name="banner" checked={banner === b} onChange={() => setBanner(b)} className="absolute inset-0 cursor-pointer opacity-0" /><img src={bannerUrl(b)} alt="" loading="lazy" className="h-14 w-full rounded-2xl object-cover object-bottom" /><span className="mt-1 block text-center text-sm font-semibold">{BANNER_NAMES[b]}</span></label>)}
        </div>
      </fieldset>
      <Field label="What you do (optional)" name="jobTitle" defaultValue={me.jobTitle} maxLength={60} placeholder="Stage lead" />
      <Field label="A few words about you (optional)" name="about" defaultValue={me.about} maxLength={160} hint="Up to 160 characters. Your teams can see this." />
      <Button type="submit" disabled={act.isPending}>Save profile</Button>
    </form>
  )
}
