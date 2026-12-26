import { expect, test, type Browser, type Page } from '@playwright/test'

const HOME = 'http://collabtask.test:3100'
const PASSWORD = 'nine lime balloons rise'
// Calls and recordings need a secure address, and a camera and microphone. The browser plays both parts here.
test.use({ launchOptions: { args: [
  '--host-resolver-rules=MAP collabtask.test 127.0.0.1', `--unsafely-treat-insecure-origin-as-secure=${HOME}`,
  // The pretend camera crashes when the browser uses the graphics card.
  '--disable-gpu', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--auto-select-desktop-capture-source=Entire screen', '--autoplay-policy=no-user-gesture-required',
] } })

async function person(browser: Browser, name: string, problems: string[], options = {}) {
  const page = await (await browser.newContext(options)).newPage()
  page.on('pageerror', (error) => problems.push(error.message))
  page.on('console', (m) => m.type() === 'error' && !m.text().startsWith('Failed to load resource') && problems.push(m.text()))
  await page.goto('/')
  const as = (method: string, path: string, data?: unknown) => page.evaluate(async ([method, path, body]) => {
    const answer = await fetch(`/api${path}`, { method, body, headers: body ? { 'content-type': 'application/json' } : {} })
    const text = await answer.text()
    if (!answer.ok) throw new Error(`${path} ${answer.status} ${text}`)
    return text && JSON.parse(text)
  }, [method, path, data && JSON.stringify(data)] as [string, string, string | undefined])
  const email = `${name.toLowerCase()}.${Date.now()}@calls.test`
  await expect(() => as('POST', '/auth/sign-up/email', { name, email, password: PASSWORD, termsVersion: terms })).toPass({ intervals: [3000], timeout: 30_000 })
  return { page, as, email }
}
let terms = ''
/** Whether another person's picture is really arriving, not just that a box for it is there. */
const playing = (page: Page, name: string) => page.getByRole('listitem', { name, exact: true }).locator('video').evaluate((v: HTMLVideoElement) => v.videoWidth > 0 && v.currentTime > 0)
const hears = (page: Page) => page.locator('audio').evaluateAll((all) => all.some((a) => (a as HTMLAudioElement).currentTime > 0))

test('a call, a recording, and the way back in', async ({ browser }) => {
  terms = (await import('../packages/shared/index.ts')).TERMS_VERSION
  const problems: string[] = []
  const asha = await person(browser, 'Asha', problems)
  const ravi = await person(browser, 'Ravi', problems, { viewport: { width: 375, height: 740 }, hasTouch: true, isMobile: true })
  const team = (await asha.as('POST', '/teams', { name: 'Night Owls', color: '#c5f82a' })).id
  const invite = await asha.as('POST', `/teams/${team}/invites`, {})
  await ravi.as('POST', `/invites/${invite.url.split('/').at(-1)}/accept`)
  const group = (await asha.as('GET', `/teams/${team}/channels`))[0].id
  // Her live connection is slow, as it is online, so she presses Call before it is there.
  await asha.page.route('**/api/live-ticket', async (route) => { await new Promise((r) => setTimeout(r, 2500)); await route.continue() })
  await asha.page.goto(`/t/${team}/chat/${group}`)
  await ravi.page.goto(`/t/${team}/chat/${group}`)

  await asha.page.getByRole('button', { name: /^Call / }).click()
  const [bar, his] = [asha.page, ravi.page].map((p) => p.getByRole('region', { name: 'Your call' })) as [ReturnType<Page['locator']>, ReturnType<Page['locator']>]
  await expect(bar).toContainText('Waiting for someone to join')
  await expect(ravi.page.getByText('Started a call.')).toBeVisible()
  await ravi.page.getByRole('button', { name: /^Join the call with Asha/ }).click()
  await expect(bar).toContainText('2 people')
  await expect.poll(() => hears(asha.page)).toBe(true)
  await expect.poll(() => hears(ravi.page)).toBe(true)
  await ravi.page.screenshot({ path: 'test-results/screens/call-phone-bar.png' })

  // His camera comes on, and her page opens to show it. The call goes on while she looks at another page.
  await his.getByRole('button', { name: 'Turn camera on' }).click()
  const big = asha.page.getByRole('dialog', { name: /^Call in/ })
  await expect(big).toBeVisible()
  await expect.poll(() => playing(asha.page, 'Ravi')).toBe(true)
  await big.getByRole('button', { name: 'Share your screen' }).click()
  await expect.poll(() => playing(ravi.page, 'Asha')).toBe(true)
  await asha.page.screenshot({ path: 'test-results/screens/call.png' })
  await ravi.page.screenshot({ path: 'test-results/screens/call-phone.png' })
  await big.getByRole('button', { name: 'Turn microphone off' }).click()
  await expect(ravi.page.getByRole('listitem', { name: 'Asha', exact: true }).getByLabel('Microphone off')).toBeVisible()
  await big.getByRole('button', { name: 'Make the call small' }).click()
  await asha.page.getByRole('link', { name: 'My tasks' }).click()
  await expect(bar).toContainText('2 people')
  await ravi.page.getByRole('dialog').getByRole('button', { name: 'Leave the call' }).click()
  await expect(bar).toContainText('Waiting for someone to join')
  await bar.getByRole('button', { name: 'Leave the call' }).click()
  await expect(bar).toBeHidden()

  // A voice recording, sent and played.
  await asha.page.goto(`/t/${team}/chat/${group}`)
  await asha.page.getByRole('button', { name: 'Formatting and more' }).click()
  await asha.page.getByRole('button', { name: 'Record your voice' }).click()
  const recording = asha.page.getByRole('group', { name: 'Recording your voice' })
  await expect(recording).toContainText('0:02')
  await asha.page.screenshot({ path: 'test-results/screens/recording.png' })
  await recording.getByRole('button', { name: 'Stop' }).click()
  await expect(recording).toBeHidden()
  await asha.page.getByRole('button', { name: 'Send', exact: true }).click()
  const player = ravi.page.getByLabel(/^Voice recording/)
  expect(await player.evaluate((el) => el.tagName)).toBe('AUDIO')
  await expect.poll(() => player.evaluate((a: HTMLAudioElement) => Number.isFinite(a.duration) && a.duration > 1)).toBe(true)
  await player.evaluate((a: HTMLAudioElement) => a.play())
  await expect.poll(() => player.evaluate((a: HTMLAudioElement) => a.currentTime)).toBeGreaterThan(0)
  // And a screen recording, which shows as a picture that plays.
  await asha.page.getByRole('button', { name: 'Formatting and more' }).click()
  await asha.page.getByRole('button', { name: 'Record your screen' }).click()
  const screen = asha.page.getByRole('group', { name: 'Recording your screen' })
  await expect(screen).toContainText('0:02')
  await screen.getByRole('button', { name: 'Stop' }).click()
  await expect(screen).toBeHidden()
  await asha.page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect.poll(() => ravi.page.getByLabel(/^Screen recording/).evaluate((v: HTMLVideoElement) => v.videoWidth)).toBeGreaterThan(0)
  await ravi.page.screenshot({ path: 'test-results/screens/recordings-phone.png' })

  // Forgets the password, and gets back in with the saved code.
  await asha.page.goto(`/t/${team}`)
  await asha.page.getByRole('link', { name: 'Get my code' }).click()
  const box = asha.page.getByRole('region', { name: 'Recovery code' })
  await box.getByLabel('Confirm your password').fill(PASSWORD)
  await box.getByRole('button', { name: 'Make my code' }).click()
  const code = (await box.getByText(/^([2-9A-Z]{5}-){4}[2-9A-Z]{5}$/).textContent())!
  await box.screenshot({ path: 'test-results/screens/recovery.png' })
  await asha.page.context().clearCookies()
  await asha.page.goto('/sign-in')
  await asha.page.getByRole('link', { name: 'Use your recovery code' }).click()
  await expect(asha.page.getByRole('heading', { name: 'Get back in' })).toBeVisible()
  await asha.page.getByLabel('Email').fill(asha.email)
  await asha.page.getByLabel('Recovery code').fill(code.toLowerCase())
  await asha.page.getByLabel('New password', { exact: true }).fill('eleven quiet kites landing')
  await asha.page.screenshot({ path: 'test-results/screens/recover.png' })
  await asha.page.getByRole('button', { name: 'Change my password' }).click()
  await expect(asha.page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
  await asha.page.getByLabel('Email').fill(asha.email)
  await asha.page.getByLabel('Password', { exact: true }).fill('eleven quiet kites landing')
  await asha.page.getByRole('button', { name: 'Sign in' }).click()
  await expect(asha.page.getByRole('navigation', { name: 'Main', exact: true })).toBeVisible()
  expect(problems).toEqual([])
})
