import { TERMS_VERSION } from '@collabtask/shared'
import { useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { configQuery } from '../api.ts'
import { LegalLinks, Logo } from '../ui.tsx'

const A = ({ to, children }: { to: string; children: ReactNode }) => <Link to={to} className="font-bold underline underline-offset-4">{children}</Link>
const Points = ({ children }: { children: ReactNode }) => <ul className="list-disc space-y-1.5 pl-5 marker:text-soft">{children}</ul>
const Table = ({ head, rows }: { head: string[]; rows: string[][] }) => (
  <div className="scroll-thin overflow-x-auto"><table className="w-full min-w-lg text-left"><thead><tr>{head.map((h) => <th key={h} className="py-2 pr-5 align-bottom font-extrabold">{h}</th>)}</tr></thead><tbody>{rows.map((r) => <tr key={r[0]} className="border-t border-line">{r.map((c) => <td key={c} className="py-2.5 pr-5 align-top">{c}</td>)}</tr>)}</tbody></table></div>
)

/** Who runs this copy, and where to write to them. */
function useOperator() {
  const config = useQuery(configQuery).data
  return {
    ready: !config || !!(config.operator && config.contact),
    name: config?.operator ?? 'the person or company running this copy of CollabTask',
    mail: config?.contact ? <a href={`mailto:${config.contact}`} className="font-bold break-all underline underline-offset-4">{config.contact}</a> : <>the address shown at the top of this page</>,
  }
}
function Policy({ title, intro, parts }: { title: string; intro: ReactNode; parts: [string, ReactNode][] }) {
  const { ready } = useOperator()
  return (
    <div className="min-h-dvh bg-panel">
      <title>{`${title} | CollabTask`}</title>
      <header className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-3 px-5 py-5"><Link to="/" className="rounded-2xl"><Logo /></Link><LegalLinks /></header>
      <main className="mx-auto max-w-3xl px-5 pt-8 pb-24 leading-relaxed">
        <h1 className="text-5xl sm:text-6xl">{title}</h1>
        <p className="mt-4 text-soft">Last changed <time dateTime={TERMS_VERSION}>{new Date(`${TERMS_VERSION}T12:00`).toLocaleDateString('en-GB', { dateStyle: 'long' })}</time></p>
        {!ready && <p className="mt-6 rounded-2xl bg-coral-soft px-4 py-3 font-semibold text-brick">This copy isn't ready for the public yet. Whoever runs it still has to add their name and a contact address.</p>}
        <div className="mt-8 max-w-[68ch] text-lg">{intro}</div>
        {parts.map(([name, text]) => <section key={name} className="mt-10 max-w-[68ch]"><h2 className="mb-3 text-2xl">{name}</h2><div className="space-y-3">{text}</div></section>)}
      </main>
    </div>
  )
}

export function Privacy() {
  const { name, mail } = useOperator()
  return (
    <Policy
      title="Privacy policy" intro={<p>CollabTask keeps what you and your team put into it, uses it to run the app, and nothing else. There are no ads, no tracking and no selling of data.</p>}
      parts={[
        ['Who is responsible', <p>{name[0]!.toUpperCase() + name.slice(1)}. For questions, requests or complaints, write to {mail}. We answer within 30 days.</p>],
        ['What we keep, and why', <Table head={['What', 'Why']} rows={[
          ['Your name, email and password', 'To sign you in and show your team who you are. The password is stored scrambled, so nobody can read it.'],
          ['Your organisation, status and quiet hours, if you add them', 'To show your team, and to hold alerts back when you asked.'],
          ['The picture, banner and words on your profile, if you choose any', 'To show your team who you are. A photo of your own is cropped on your device first, which removes where and when it was taken. Only people in your teams can open it, and we delete it when you pick another.'],
          ['Your camera, only while you take a picture or are in a call with it on', 'Nothing is saved until you press “Use this picture” and save your profile.'],
          ['Faults: what broke, on which kind of page, and a code', 'To find and fix the problem. Names, addresses and anything you wrote are taken out first.'],
          ['Messages, files, tasks, comments, votes, time and everything else you put in', 'To show them to the people you share them with.'],
          ['A history of changes, with who made them', 'So a team can see what happened.'],
          ['The time you last used the app, and your time zone', 'To show who is around, and to send reminders at the right hour.'],
          ['Your internet address and browser, for each sign-in', 'To protect your account and to stop people guessing passwords.'],
          ['A scrambled copy of your recovery code, if you make one', 'To let you back in when you forget your password.'],
          ['Who is in a call right now, and what you share in it: the whiteboard, notes and timer', 'To show them to everyone in the call. They are forgotten when the call ends, except the notes, which are sent to the group.'],
          ['An alert address for each browser where you turn alerts on', 'To reach that browser when the app is closed.'],
          ['What you type into a request form: your name, your request, and how to reach you', 'To pass it on to the team that gave you the form.'],
        ]} />],
        ['Who can see it', <>
          <Points>
            <li><strong>Your team:</strong> your name, profile, badges, organisation, status and whether you're online.</li>
            <li><strong>Owners and admins of your team:</strong> your email address too.</li>
            <li><strong>People in a group or project:</strong> what is posted there. Private groups and direct messages are only for the people in them.</li>
            <li><strong>Whoever runs this copy:</strong> they look after the database, so they could reach what is in it. They should only do that to fix a problem, or when the law requires it.</li>
          </Points>
          <p>Messages are protected on their way to our server. They are not hidden from the server itself, so please don't use CollabTask for passwords or card numbers.</p>
        </>],
        ['Who else handles it', <>
          <p>The companies that host this copy carry and store the data for us. The public copy uses Vercel for the pages, Render for the server and Neon for the database. If you turn on alerts, each one travels through your browser maker's alert service: Google, Apple, Mozilla or Microsoft. The text is encrypted, so they can deliver it but not read it.</p>
          <p>If something in the app breaks, a report can go to Sentry, a service that collects faults. It says what failed in our code. It doesn't say who you are, and it carries nothing you wrote.</p>
          <p>Calls go straight between the people in them, or through a relay if this copy has one. We don't record them or listen in. To connect you, the others in the call receive your internet address, and Cloudflare's connection service sees it too.</p>
          <p>Nobody else gets your data. These companies may be in another country.</p>
        </>],
        ['How long we keep it', <Points>
          <li><strong>Your account:</strong> until you delete it.</li>
          <li><strong>Team content:</strong> until someone deletes it, or the owner deletes the team.</li>
          <li><strong>Sign-ins:</strong> until you sign out, or 7 days after you last used the app.</li>
          <li><strong>Requests sent through a form:</strong> until the team accepts or declines them. An accepted one becomes a task.</li>
          <li><strong>Backups,</strong> if whoever runs this copy makes them, can hold deleted data for a while longer.</li>
        </Points>],
        ['What you can do', <>
          <p>In <A to="/account">Your account</A> you can do all of this yourself, at any time:</p>
          <Points><li>See and correct your details.</li><li>Download your data.</li><li>Turn alerts off.</li><li>Delete your account.</li></Points>
          <p>Deleting your account removes your details, your files and your sign-ins. Messages you wrote stay for your team, without your name. Your name can still appear where someone else typed it, and in older history lines. Write to us if you want a message removed as well.</p>
          <p>You can also take back your agreement, object to something, or name someone to act for you. If you're not happy with our answer, you can complain to the data protection authority where you live. In India that is the Data Protection Board.</p>
        </>],
        ['Children', <p>CollabTask is for people aged 18 and over. Anyone younger may only use it if whoever runs this copy has a parent's or guardian's agreement first.</p>],
        ['If something goes wrong', <p>If your data is lost or seen by someone who shouldn't have, we tell you and the authority what happened, what it means for you and what we're doing about it, as soon as we know.</p>],
        ['Changes', <p>We put a new date at the top when this page changes. If a change affects how your data is used, we tell you in the app first.</p>],
      ]}
    />
  )
}

export const Cookies = () => (
  <Policy
    title="Cookie policy" intro={<p>We use one cookie, and only to keep you signed in. That's why there is no cookie banner: there is nothing to agree to or refuse.</p>}
    parts={[
      ['The cookie', <Table head={['Name', 'What it does', 'How long']} rows={[['better-auth.session_token', 'Keeps you signed in. Pages can’t read it, and it is never sent to other sites. On a secure address its name starts with “__Secure-”.', '7 days after you last used the app, or until you sign out']]} />],
      ['Kept in your browser', <>
        <p>Your browser also remembers a few small things for you. They are not used to follow you, and they never leave your device.</p>
        <Table head={['Name', 'What it does', 'How long']} rows={[
          ['collabtask:last-team', 'Opens the team you used last.', 'Until you clear it'],
          ['collabtask:last-project', 'Picks the same project for your next task.', 'Until you clear it'],
          ['collabtask:sky', 'Remembers the sky you picked.', 'Until you clear it'],
          ['better-auth.message', 'Tells your other open tabs when you sign in or out.', 'Until you clear it'],
          ['sw.js', 'A small program that shows alerts while the app is closed. Added only if you turn alerts on.', 'Until you clear it'],
        ]} />
      </>],
      ['What we don’t use', <p>No advertising cookies, no visitor counting, and nothing from other companies.</p>],
      ['Clearing them', <p>Your browser's settings can clear all of this. You'll be signed out, and nothing else is lost. If we ever want to add a cookie that isn't needed, we'll ask you first.</p>],
    ]}
  />
)

export function Terms() {
  const { name, mail } = useOperator()
  return (
    <Policy
      title="Terms" intro={<p>These are the rules for using CollabTask. By creating an account you agree to them.</p>}
      parts={[
        ['Who this is between', <p>You, and {name}. You can reach us at {mail}.</p>],
        ['Your account', <Points>
          <li>Be at least 18. Anyone younger needs a parent's or guardian's agreement, given to whoever runs this copy.</li>
          <li>Use your own name and email, and keep your password to yourself.</li>
          <li>Save a recovery code from your account page. There is no password reset by email, so without a code we can't get you back in.</li>
          <li>Tell us quickly if you think someone else is using your account.</li>
        </Points>],
        ['What you put in stays yours', <p>You own your messages, files and tasks. You let us store them and show them to the people you share them with, because the app can't work otherwise. We claim nothing more. Only add things you have the right to share.</p>],
        ['Please don’t', <Points>
          <li>Break the law, or share anything that harms, threatens or exploits people.</li>
          <li>Harass anyone, or pretend to be someone else.</li>
          <li>Send spam, or share harmful files.</li>
          <li>Try to get into accounts, teams or parts of the app that aren't yours, or overload it.</li>
        </Points>],
        ['Teams', <p>The owner and admins of a team decide who is in it and what stays. They can remove people and delete the team. If you use CollabTask for work or school, their rules apply to you as well.</p>],
        ['If you break these rules', <p>We can remove what breaks them, or pause or close the account. Unless it's urgent or the law stops us, we tell you why first and listen to your side.</p>],
        ['Leaving', <p>You can stop at any time and delete your account in <A to="/account">Your account</A>. Download your data first if you want to keep it.</p>],
        ['What we can’t promise', <>
          <p>We work to keep CollabTask running and your data safe, but it can go down or have faults. Keep your own copy of anything you can't afford to lose.</p>
          <p>As far as the law allows, we aren't responsible for losses we couldn't reasonably have foreseen. Nothing here takes away rights the law gives you.</p>
        </>],
        ['Changes', <p>If we change these terms in a way that matters, we tell you in the app before it starts. If you don't agree, you can delete your account.</p>],
        ['Pictures', <p>The skies, balloons, stickers, badges and characters were made with AI image tools for CollabTask.</p>],
        ['Privacy', <p>The <A to="/privacy">privacy policy</A> says what we keep and why. The <A to="/cookies">cookie policy</A> covers what is kept in your browser.</p>],
      ]}
    />
  )
}
