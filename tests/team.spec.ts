import { expect, test, type Browser, type Page } from '@playwright/test'
import jsQRModule from 'jsqr'
import { PNG } from 'pngjs'

const jsQR = ((jsQRModule as { default?: unknown }).default ?? jsQRModule) as typeof import('jsqr').default

const PASSWORD = 'nine lime balloons rise'
/** A separate person: their own browser, cookies and storage. */
async function newPerson(browser: Browser, problems: string[], options = {}) {
  const page = await (await browser.newContext(options)).newPage()
  page.on('pageerror', (error) => problems.push(error.message))
  page.on('console', (message) => message.type() === 'error' && !message.text().startsWith('Failed to load resource') && problems.push(message.text()))
  page.on('response', (r) => r.status() >= 400 && !(r.status() === 429 && r.url().includes('/sign-up/')) && problems.push(`${r.status()} ${new URL(r.url()).pathname.replace(/[0-9a-f-]{36}/, ':id')}`))
  return page
}
async function signUp(page: Page, name: string) {
  await page.getByLabel('Your name').fill(name)
  await page.getByLabel('Email').fill(`${name.toLowerCase()}@example.test`)
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD)
  await page.getByRole('checkbox', { name: /terms/i }).check()
  // Real limits are on: 3 new accounts from one address every 10 seconds.
  await expect(async () => {
    await page.getByRole('button', { name: 'Create account' }).click({ timeout: 1000 })
    await expect(page).not.toHaveURL(/sign-up/, { timeout: 2000 })
  }).toPass({ intervals: [3000], timeout: 20_000 })
}
/** Reads the QR code from the pixels on screen, as a phone camera would. */
async function scan(page: Page) {
  const image = page.getByRole('img', { name: /QR code/ }).first()
  await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth)).toBeGreaterThan(0)
  // Like a camera, it keeps looking while a passing note covers the code.
  let found: string | undefined
  await expect.poll(async () => {
    const { data, width, height } = PNG.sync.read(await image.screenshot())
    return (found = jsQR(new Uint8ClampedArray(data), width, height)?.data)
  }).toBeTruthy()
  return found
}
const shot = (page: Page, name: string) => page.screenshot({ path: `test-results/screens/${name}.png`, fullPage: true })
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)

const PHONE = { viewport: { width: 375, height: 740 }, hasTouch: true, isMobile: true }
const heading = (page: Page, name: string | RegExp) => page.getByRole('heading', { name, exact: typeof name === 'string' })
const nav = (page: Page) => page.getByRole('navigation', { name: 'Main', exact: true })
/** Opens a page that waits behind "More". */
const more = async (page: Page, name: string) => {
  await nav(page).getByRole('button', { name: /^More/ }).click()
  await nav(page).locator('[popover]').getByRole('link', { name, exact: true }).click()
}

test('a new team: scan to join, approve, remove', async ({ browser }) => {
  const problems: string[] = []
  const asha = await newPerson(browser, problems)
  await asha.goto('/')
  await asha.getByRole('link', { name: 'Create your account' }).first().click()
  await signUp(asha, 'Asha')
  await asha.getByLabel('Team name').fill('Night Owls')
  await asha.getByLabel('Violet').check()
  await shot(asha, '1-new-team')
  await asha.getByRole('button', { name: 'Create team' }).click()
  await expect(heading(asha, 'Get Night Owls going')).toBeVisible()
  await shot(asha, '2-first-home')
  await asha.getByRole('link', { name: /Bring your people in/ }).click()
  await asha.getByRole('button', { name: 'Create a QR code and link' }).click()
  const link = await scan(asha)
  expect(link).toMatch(/^http:\/\/collabtask\.test:3100\/join\/[\w-]{32}$/)
  await shot(asha, '3-invites')
  await asha.getByRole('button', { name: 'Show full screen' }).click()
  await asha.screenshot({ path: 'test-results/screens/4-full-screen.png' })
  await asha.getByRole('button', { name: 'Close' }).click()
  await more(asha, 'People')
  await expect(asha.getByText("It's just you so far")).toBeVisible()

  // Ravi is on a phone, with no account.
  const ravi = await newPerson(browser, problems, PHONE)
  await ravi.goto(link!)
  await expect(ravi.getByText('Asha invited you to join Night Owls.')).toBeVisible()
  await fits(ravi)
  await shot(ravi, '5-phone-invite')
  await ravi.getByRole('link', { name: 'Create an account to join' }).click()
  await signUp(ravi, 'Ravi')
  await ravi.getByRole('button', { name: 'Join Night Owls' }).click()
  await expect(heading(ravi, /(Morning|Afternoon|Evening), Ravi/)).toBeVisible()
  await fits(ravi)

  // Asha has not touched or refreshed her page.
  await expect(asha.getByRole('listitem').filter({ hasText: 'ravi@example.test' })).toBeVisible()

  // Removing Ravi takes effect on his screen too.
  await asha.getByRole('button', { name: 'Remove Ravi' }).click()
  await asha.getByRole('button', { name: 'Remove', exact: true }).click()
  await expect(heading(ravi, 'Name your team')).toBeVisible()
  await expect(asha.getByText('ravi@example.test')).toBeHidden()

  // Asked to approve this time, by typing the code.
  await more(asha, 'Invites')
  await asha.getByText('Make an invite with different rules').click()
  await asha.getByLabel('An admin approves each person').check()
  await asha.getByRole('button', { name: 'Create invite' }).click()
  await expect(asha.getByText('You approve each person.')).toBeVisible()
  const code = await asha.getByRole('textbox', { name: 'Code' }).inputValue()
  await ravi.getByRole('link', { name: 'I have an invite code' }).click()
  await ravi.getByLabel('Invite code').fill(code.toLowerCase())
  await ravi.getByRole('button', { name: 'Find my team' }).click()
  await ravi.getByRole('button', { name: 'Ask to join' }).click()
  await expect(heading(ravi, 'Waiting for approval')).toBeVisible()
  await more(asha, 'People')
  await expect(heading(asha, 'Waiting to join')).toBeVisible()
  await shot(asha, '6-approval')
  await asha.getByRole('button', { name: 'Approve' }).click()
  await expect(heading(ravi, /, Ravi$/)).toBeVisible()

  // Signing out and back in returns you to your team.
  await asha.getByRole('button', { name: /switch team/ }).click()
  await asha.getByRole('button', { name: 'Sign out' }).click()
  await expect(asha.getByRole('link', { name: 'Create your account' }).first()).toBeVisible()
  await asha.goto('/app')
  await asha.getByLabel('Email').fill('asha@example.test')
  await asha.getByLabel('Password', { exact: true }).fill(PASSWORD)
  await asha.getByRole('button', { name: 'Sign in' }).click()
  await expect(heading(asha, /, Asha$/)).toBeVisible()

  // The only refusals we want: Ravi's page asking for the team he was removed from.
  expect(problems).toContain('404 /api/teams/:id')
  expect(problems.filter((p) => !p.startsWith('404 /api/teams/:id'))).toEqual([])
})

test('two people talk, turn it into a task and finish it, live', async ({ browser }) => {
  const problems: string[] = []
  const mei = await newPerson(browser, problems)
  await mei.goto('/sign-up')
  await signUp(mei, 'Mei')
  await mei.getByLabel('Team name').fill('Fair Crew')
  await mei.getByRole('button', { name: 'Create team' }).click()

  await mei.getByRole('button', { name: 'New project' }).click()
  await mei.getByLabel('Project name').fill('Summer fair')
  await expect(mei.getByLabel('Short letters')).toHaveValue('SF')
  await shot(mei, '10-new-project')
  await mei.getByRole('button', { name: 'Start project' }).click()
  await expect(heading(mei, 'Summer fair')).toBeVisible()

  // A private group, and its own QR code.
  await mei.getByRole('button', { name: 'New group' }).click()
  await mei.getByLabel('Group name').fill('Food stalls')
  await mei.getByRole('checkbox', { name: /Private/ }).check()
  await mei.getByRole('button', { name: 'Create group' }).click()
  await expect(heading(mei, /Food stalls/)).toBeVisible()
  await mei.getByRole('button', { name: /Food stalls details/ }).click()
  await mei.getByRole('link', { name: "Share this group's QR code" }).click()
  await mei.getByRole('button', { name: 'Create a QR code and link' }).click()
  const link = await scan(mei)
  await shot(mei, '11-group-qr')
  await mei.getByRole('link', { name: 'Back to Food stalls' }).click()

  const leo = await newPerson(browser, problems, PHONE)
  await leo.goto(link!)
  await leo.getByRole('link', { name: 'Create an account to join' }).click()
  await signUp(leo, 'Leo')
  await leo.getByRole('button', { name: 'Join Food stalls' }).click()
  await expect(heading(leo, /Food stalls/)).toBeVisible()
  await fits(leo)

  // Chat, both ways, once he is connected.
  await expect(mei.getByRole('button', { name: /Food stalls details, 2 people, 2 online/ })).toBeVisible()
  await mei.getByLabel('Message Food stalls').pressSequentially('The van needs')
  await expect(leo.getByText('Mei is typing…')).toBeVisible()
  await mei.getByLabel('Message Food stalls').pressSequentially(' power')
  await mei.keyboard.press('Enter')
  await expect(leo.getByText('The van needs power')).toBeVisible()
  await leo.getByLabel('Message Food stalls').fill('I can look on Thursday')
  await leo.getByRole('button', { name: 'Send' }).click()
  await expect(mei.getByText('I can look on Thursday')).toHaveCount(1)

  // Leo goes through a tunnel. Nothing is lost in either direction.
  await leo.context().setOffline(true)
  await expect(leo.getByText("You're offline.", { exact: false })).toBeVisible()
  await leo.getByLabel('Message Food stalls').fill('Sent from the tunnel')
  await leo.getByRole('button', { name: 'Send' }).click()
  await expect(leo.getByText('Not sent.', { exact: false })).toBeVisible()
  await shot(leo, '12-offline')
  await mei.getByLabel('Message Food stalls').fill('You missed this one')
  await mei.keyboard.press('Enter')
  await leo.context().setOffline(false)
  await expect(leo.getByText('You missed this one')).toBeVisible({ timeout: 15_000 })
  await expect(mei.getByText('Sent from the tunnel')).toHaveCount(1)
  await expect(leo.getByText('Not sent.', { exact: false })).toBeHidden()

  // A mention finds Leo on another page.
  await leo.getByRole('link', { name: 'Home' }).click()
  await mei.getByLabel('Message Food stalls').pressSequentially('@le')
  await mei.getByRole('option', { name: 'Leo' }).waitFor()
  await mei.keyboard.press('Enter')
  await mei.keyboard.type('can you check the sockets?')
  await mei.keyboard.press('Enter')
  await expect(heading(leo, 'Waiting for you')).toBeVisible()
  await shot(leo, '13-phone-home')
  await leo.getByRole('link', { name: 'Reply' }).click()
  await leo.getByRole('textbox', { name: 'Reply' }).fill('On it')
  await leo.getByRole('region', { name: 'Replies' }).getByRole('button', { name: 'Send' }).click()
  await expect(mei.getByRole('button', { name: '1 reply' })).toBeVisible()
  await shot(leo, '14-phone-thread')
  await leo.getByRole('button', { name: 'Close replies' }).click()

  // The message becomes a task.
  const message = mei.getByRole('listitem').filter({ hasText: 'The van needs power' })
  await message.hover()
  await message.getByRole('button', { name: 'Make a task' }).first().click()
  await expect(mei.getByLabel('What needs doing?')).toHaveValue('The van needs power')
  await mei.getByLabel('Who').selectOption({ label: 'Leo' })
  await shot(mei, '15-new-task')
  await mei.getByRole('button', { name: 'Create task' }).click()
  await expect(leo.getByRole('link', { name: /The van needs power.*SF-1/ })).toBeVisible()
  await shot(mei, '16-chat')

  // Leo ticks it on the phone. Mei's open board follows.
  await nav(mei).getByRole('link', { name: 'Summer fair' }).click()
  const lane = (name: string) => mei.getByRole('region', { name: new RegExp(`^${name}`) })
  await expect(lane('To do').getByText('The van needs power')).toBeVisible()
  await leo.getByRole('link', { name: 'My tasks' }).click()
  await leo.getByRole('checkbox', { name: 'Done: The van needs power' }).click()
  await expect(lane('Done').getByText('The van needs power')).toBeVisible()

  // Dragging by the card's title moves it and keeps it there.
  await lane('To do').getByPlaceholder('Add a task').fill('Print posters')
  await mei.keyboard.press('Enter')
  const card = lane('To do').getByRole('link', { name: 'Print posters' })
  const from = (await card.boundingBox())!, to = (await lane('In progress').boundingBox())!
  await mei.mouse.move(from.x + 20, from.y + 8)
  await mei.mouse.down()
  await mei.mouse.move(to.x + 80, to.y + 90, { steps: 12 })
  await mei.screenshot({ path: 'test-results/screens/17-dragging.png' })
  await mei.mouse.up()
  // Exactly one: the stand-in shown while it drops must go away.
  await expect(mei.getByText('Print posters')).toHaveCount(1)
  await expect(lane('In progress').getByText('Print posters')).toBeVisible()
  await expect(mei).toHaveURL(/board$/)
  await mei.reload()
  await expect(lane('In progress').getByText('Print posters')).toBeVisible()

  // The same with only a keyboard, from the task itself.
  await lane('In progress').getByRole('link', { name: 'Print posters' }).press('Enter')
  await mei.getByLabel('Column').selectOption({ label: 'Review' })
  await mei.getByRole('button', { name: 'Start timer' }).click()
  await expect(mei.getByRole('button', { name: 'Stop timer' }).first()).toBeVisible()
  await mei.getByLabel('Add a subtask').fill('Pick the paper')
  await mei.keyboard.press('Enter')
  await expect(mei.getByRole('region', { name: 'Subtasks' }).getByRole('link', { name: 'Pick the paper' })).toBeVisible()
  await shot(mei, '18-task')
  await mei.keyboard.press('Escape')
  await expect(lane('Review').getByText('Print posters')).toBeVisible()

  // Plan and start a sprint.
  await mei.getByRole('link', { name: 'Backlog' }).click()
  await mei.getByRole('button', { name: 'Plan a sprint' }).click()
  await mei.getByLabel('Sprint for Print posters').selectOption({ label: 'Sprint 1' })
  await mei.getByRole('button', { name: 'Start sprint' }).click()
  await mei.getByRole('dialog').getByRole('button', { name: 'Start sprint' }).click()
  await expect(heading(mei, 'Work left')).toBeVisible()

  // Search with the keyboard.
  await mei.keyboard.press('Control+k')
  await mei.keyboard.type('sockets')
  await expect(mei.getByRole('dialog').getByText('can you check the sockets?')).toBeVisible()
  await shot(mei, '19-search')
  await mei.keyboard.press('ArrowDown')
  await mei.keyboard.press('Enter')
  await expect(mei.getByRole('region', { name: 'Replies' }).getByText('On it')).toBeVisible()

  for (const page of ['Activity', 'Time', 'Reports', 'Workflows', 'Settings']) {
    await more(mei, page)
    await expect(mei.getByRole('heading', { level: 1 })).toContainText(new RegExp(page, 'i'))
    // The menu shows where you are, with the highlight on that very row, and the page uses the whole width.
    const here = nav(mei).getByRole('link', { name: page, exact: true }).first()
    await expect(here).toHaveAttribute('aria-current', 'page')
    await expect.poll(async () => Math.abs((await here.boundingBox())!.y - (await nav(mei).locator('.glide').boundingBox())!.y)).toBeLessThan(2)
    expect(await mei.locator('.sheet').evaluate((el) => el.parentElement!.clientWidth - el.clientWidth)).toBeLessThan(2)
  }
  // The browser itself reports the tunnel.
  expect(problems.filter((p) => !p.includes('ERR_INTERNET_DISCONNECTED'))).toEqual([])
})

test('promises, decisions, a request from outside, and catching up', async ({ browser }) => {
  const problems: string[] = []
  const ana = await newPerson(browser, problems)
  await ana.goto('/sign-up')
  // The rules are shown while typing, and a weak password goes nowhere.
  await ana.getByLabel('Your name').fill('Ana')
  await ana.getByLabel('Email').fill('ana@example.test')
  await ana.getByLabel('Password', { exact: true }).fill('ana@example.test')
  await ana.getByRole('checkbox', { name: /terms/i }).check()
  await ana.getByRole('button', { name: 'Create account' }).click()
  await expect(ana).toHaveURL(/sign-up/)
  await shot(ana, '20-password-rules')
  await ana.getByLabel(/Organisation/).fill('Riverside School')
  await signUp(ana, 'Ana')
  await ana.getByLabel('Team name').fill('Play Crew')
  await ana.getByRole('button', { name: 'Create team' }).click()
  await ana.getByRole('button', { name: 'New project' }).click()
  await ana.getByLabel('Project name').fill('School play')
  await ana.getByLabel('Start from').selectOption('event')
  await ana.getByRole('button', { name: 'Start project' }).click()
  await expect(heading(ana, 'School play')).toBeVisible()
  await ana.goto(ana.url().replace(/\/p\/.*/, '/invites'))
  await ana.getByRole('button', { name: 'Create a QR code and link' }).click()
  const joinLink = await scan(ana)
  const ben = await newPerson(browser, problems, PHONE)
  await ben.goto(joinLink!)
  await ben.getByRole('link', { name: 'Create an account to join' }).click()
  await signUp(ben, 'Ben')
  await ben.getByRole('button', { name: 'Join Play Crew' }).click()
  await expect(heading(ben, /, Ben/)).toBeVisible()

  // A promise typed in chat becomes a dated task.
  await nav(ana).getByRole('link', { name: 'general' }).click()
  const box = ana.getByLabel('Message general')
  await box.fill("I'll paint the backdrop by Friday")
  await ana.keyboard.press('Enter')
  const promise = ana.getByRole('region', { name: 'Promise' })
  await expect(promise).toContainText(/paint the backdrop/i)
  await shot(ana, '21-promise')
  await promise.getByRole('button', { name: 'Make it a task' }).click()
  await expect(ana.getByRole('link', { name: /paint the backdrop.*SP-/i })).toBeVisible()

  // A poll, answered on a phone, whose winner becomes a decision.
  await ana.getByRole('button', { name: 'Formatting and more' }).click()
  await ana.getByRole('button', { name: 'Ask everyone (poll)' }).click()
  await ana.getByLabel('Question').fill('When do we rehearse?')
  await ana.getByLabel('Answer 1').fill('Tuesday')
  await ana.getByLabel('Answer 2').fill('Thursday')
  await ana.getByRole('button', { name: 'Post poll' }).click()
  const general = ana.url()
  await ben.goto(general)
  await ben.getByRole('radio', { name: /Thursday/ }).click()
  await expect(ana.getByRole('radio', { name: /Thursday.*1/ })).toBeVisible()
  await fits(ben)
  await ana.getByRole('button', { name: 'Make it a decision' }).click()
  await ana.getByRole('button', { name: 'Write it down' }).click()
  await expect(ben.getByText('Decided', { exact: true })).toBeVisible()
  await nav(ana).getByRole('link', { name: 'School play' }).click()
  await ana.getByRole('link', { name: 'Decisions' }).click()
  await expect(ana.getByText('When do we rehearse? Thursday')).toBeVisible()

  // Sent later: it waits, then goes out once.
  await ana.goto(general)
  await box.fill('Bring your **scripts**')
  await ana.getByRole('button', { name: 'Formatting and more' }).click()
  await ana.getByRole('button', { name: 'Send later' }).click()
  await ana.getByRole('button', { name: /Tomorrow morning/ }).click()
  await expect(box).toHaveValue('')
  await nav(ana).getByRole('link', { name: 'Saved' }).click()
  await expect(ana.getByText('scripts')).toBeVisible()
  await expect(ben.getByText('scripts')).toHaveCount(0)
  await ana.getByRole('button', { name: 'Send now' }).click()
  await expect(ben.getByText('scripts')).toHaveCount(1, { timeout: 25_000 })
  await expect(ana.getByText('scripts')).toHaveCount(0)

  // Someone with no account asks for something. It becomes a task with a date, on the calendar.
  await nav(ana).getByRole('link', { name: 'School play' }).click()
  await ana.getByRole('link', { name: 'Requests' }).click()
  await ana.getByRole('button', { name: 'Make a form' }).click()
  await ana.getByRole('button', { name: 'Make the form' }).click()
  const formLink = await scan(ana)
  expect(formLink).toMatch(/\/f\/[\w-]{20,}$/)
  const stranger = await newPerson(browser, problems, PHONE)
  await stranger.goto(formLink!)
  await stranger.getByLabel('What do you need?').fill('Two front-row seats')
  await stranger.getByLabel('Your name').fill('Grandma Jo')
  await stranger.getByLabel(/When do you need it/).fill(new Date().toLocaleDateString('en-CA'))
  await fits(stranger)
  await stranger.getByRole('button', { name: 'Send request' }).click()
  await expect(stranger.getByRole('heading', { level: 1 })).toHaveText('On its way')
  await expect(ana.getByText('Two front-row seats')).toBeVisible()
  await shot(ana, '22-requests')
  await ana.getByRole('button', { name: 'Make it a task' }).click()
  await expect(ana.getByRole('button', { name: 'Decline' })).toHaveCount(0)
  await nav(ana).getByRole('link', { name: 'Calendar', exact: true }).click()
  await expect(ana.getByRole('link', { name: 'Two front-row seats' }).first()).toBeVisible()

  // Two people write in the same page. Neither loses anything.
  await nav(ana).getByRole('link', { name: 'Pages' }).click()
  await ana.getByRole('button', { name: 'New page' }).click()
  await ana.getByLabel('What is it about?').fill('Running order')
  await ana.getByRole('button', { name: 'Start writing' }).click()
  await ana.getByLabel('Page', { exact: true }).fill('Opening\n\nMiddle\n\nEnd')
  await ana.getByRole('button', { name: 'Save' }).click()
  await expect(ana.getByText('Middle')).toBeVisible()
  await ben.goto(ana.url().split('?')[0] + '?edit=1')
  await ben.getByLabel('Page', { exact: true }).fill('Opening\n\nMiddle\n\nEnd, then cake')
  await ana.getByRole('button', { name: 'Edit' }).click()
  await ana.getByLabel('Page', { exact: true }).fill('Opening song\n\nMiddle\n\nEnd')
  await ana.getByRole('button', { name: 'Save' }).click()
  await expect(ana.getByText('Opening song')).toBeVisible()
  await expect(ben.getByText('just saved a change', { exact: false })).toBeVisible()
  await ben.getByRole('button', { name: 'Save' }).click()
  await expect(ben.getByText('End, then cake')).toBeVisible()
  await expect(ben.getByText('Opening song')).toBeVisible()

  // Everything that changed, on one page.
  await ben.goto(general.replace(/\/chat\/.*/, '/away'))
  await expect(ben.getByText('When do we rehearse? Thursday')).toBeVisible()
  await fits(ben)
  await shot(ben, '23-phone-catch-up')
  await ben.getByRole('button', { name: "I'm caught up" }).click()
  await expect(heading(ben, /, Ben/)).toBeVisible()
  expect(problems.filter((p) => !p.startsWith('400 /api/auth/sign-up'))).toEqual([])
})
