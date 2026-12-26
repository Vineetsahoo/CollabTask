import { expect, test, type Browser, type Page } from '@playwright/test'
import jsQRModule from 'jsqr'
import { PNG } from 'pngjs'

const jsQR = ((jsQRModule as { default?: unknown }).default ?? jsQRModule) as typeof import('jsqr').default

/** A separate person: their own browser, cookies and storage. */
async function newPerson(browser: Browser, problems: string[], options = {}) {
  const page = await (await browser.newContext(options)).newPage()
  page.on('pageerror', (error) => problems.push(error.message))
  page.on('console', (message) => message.type() === 'error' && !message.text().startsWith('Failed to load resource') && problems.push(message.text()))
  page.on('response', (r) => r.status() >= 400 && problems.push(`${r.status()} ${new URL(r.url()).pathname.replace(/[0-9a-f-]{36}/, ':id')}`))
  return page
}
async function signUp(page: Page, name: string) {
  await page.getByLabel('Your name').fill(name)
  await page.getByLabel('Email').fill(`${name.toLowerCase()}@example.test`)
  await page.getByLabel('Password').fill('a-long-test-password')
  await page.getByRole('button', { name: 'Create account' }).click()
}
/** Reads the QR code from the pixels on screen, as a phone camera would. */
async function scan(page: Page) {
  const image = page.getByRole('img', { name: /QR code/ }).first()
  await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth)).toBeGreaterThan(0)
  const { data, width, height } = PNG.sync.read(await image.screenshot())
  return jsQR(new Uint8ClampedArray(data), width, height)?.data
}
const shot = (page: Page, name: string) => page.screenshot({ path: `test-results/screens/${name}.png`, fullPage: true })
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)

test('a friend scans the QR code, signs up and appears live', async ({ browser }) => {
  const problems: string[] = []
  const asha = await newPerson(browser, problems)
  await asha.goto('/')
  await asha.waitForTimeout(1000)
  await shot(asha, '1-home')
  await asha.getByRole('link', { name: 'Create your account' }).click()
  await shot(asha, '2-sign-up')
  await signUp(asha, 'Asha')
  await asha.getByLabel('Team name').fill('Night Owls')
  await asha.getByLabel('Plum').check()
  await shot(asha, '3-new-team')
  await asha.getByRole('button', { name: 'Create team' }).click()
  await asha.getByRole('button', { name: 'Create a QR code and link' }).click()
  const link = await scan(asha)
  expect(link).toMatch(/^http:\/\/localhost:3100\/join\/[\w-]{32}$/)
  await shot(asha, '4-invites')
  await asha.getByRole('button', { name: 'Show full screen' }).click()
  await asha.screenshot({ path: 'test-results/screens/5-full-screen.png' })
  await asha.getByRole('button', { name: 'Close' }).click()
  await asha.getByRole('link', { name: 'People', exact: true }).click()
  await expect(asha.getByText("It's just you so far")).toBeVisible()

  // Ravi is on a phone, with no account.
  const ravi = await newPerson(browser, problems, { viewport: { width: 375, height: 740 }, hasTouch: true, isMobile: true })
  await ravi.goto(link!)
  await expect(ravi.getByText('Asha invited you to join Night Owls.')).toBeVisible()
  await fits(ravi)
  await shot(ravi, '6-phone-invite')
  await ravi.getByRole('link', { name: 'Create an account to join' }).click()
  await signUp(ravi, 'Ravi')
  await ravi.getByRole('button', { name: 'Join Night Owls' }).click()
  await expect(ravi.getByRole('heading', { name: 'People' })).toBeVisible()
  await fits(ravi)
  await shot(ravi, '7-phone-people')

  // Asha has not touched or refreshed her page.
  await expect(asha.getByRole('listitem').filter({ hasText: 'ravi@example.test' })).toBeVisible()
  await asha.waitForTimeout(400)
  await shot(asha, '8-people')

  // Removing Ravi takes effect on his screen too.
  await asha.getByRole('button', { name: 'Remove Ravi' }).click()
  await asha.screenshot({ path: 'test-results/screens/9-confirm.png' })
  await asha.getByRole('button', { name: 'Remove', exact: true }).click()
  await expect(ravi.getByRole('heading', { name: 'Name your team' })).toBeVisible()
  await expect(asha.getByText('ravi@example.test')).toBeHidden()

  // Asked to approve this time, by typing the code.
  await asha.getByRole('link', { name: 'Invites' }).click()
  await asha.getByText('Make an invite with different rules').click()
  await asha.getByLabel('An admin approves each person').check()
  await asha.getByRole('button', { name: 'Create invite' }).click()
  await expect(asha.getByText('You approve each person.')).toBeVisible()
  const code = await asha.getByRole('textbox', { name: 'Code' }).inputValue()
  await ravi.getByRole('link', { name: 'I have an invite code' }).click()
  await ravi.getByLabel('Invite code').fill(code.toLowerCase())
  await ravi.getByRole('button', { name: 'Find my team' }).click()
  await ravi.getByRole('button', { name: 'Ask to join' }).click()
  await expect(ravi.getByRole('heading', { name: 'Waiting for approval' })).toBeVisible()
  await asha.getByRole('link', { name: 'People', exact: true }).click()
  await expect(asha.getByRole('heading', { name: 'Waiting to join' })).toBeVisible()
  await shot(asha, '10-approval')
  await asha.getByRole('button', { name: 'Approve' }).click()
  await expect(ravi.getByRole('heading', { name: 'People' })).toBeVisible()

  await asha.getByRole('link', { name: 'Settings' }).click()
  await shot(asha, '11-settings')

  // Signing out and back in returns you to your team.
  await asha.getByRole('button', { name: 'Sign out' }).click()
  await expect(asha.getByRole('link', { name: 'Create your account' })).toBeVisible()
  await asha.goto('/app')
  await asha.getByLabel('Email').fill('asha@example.test')
  await asha.getByLabel('Password').fill('a-long-test-password')
  await asha.getByRole('button', { name: 'Sign in' }).click()
  await expect(asha.getByRole('heading', { name: 'People' })).toBeVisible()

  // The one refusal we want: Ravi's page asking for the team he was removed from.
  expect(problems).toEqual(['404 /api/teams/:id'])
})
