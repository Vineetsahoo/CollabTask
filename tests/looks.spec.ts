import { expect, test } from '@playwright/test'
import { TERMS_VERSION } from '../packages/shared/index.ts'

test('skies, a profile, a sticker and a rocket', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ colorScheme: 'dark' })
  const page = await context.newPage()
  const problems: string[] = []
  page.on('pageerror', (e) => problems.push(e.message))
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()))

  // The form is there at once, even while the server hasn't answered who you are.
  let release = () => {}
  const held = new Promise<void>((r) => { release = r })
  await page.route('**/api/auth/get-session*', async (route) => { await held; await route.continue().catch(() => {}) })
  await page.goto('/sign-up')
  await expect(page.getByLabel('Your name')).toBeVisible()
  release()
  await page.unroute('**/api/auth/get-session*')

  const made = await context.request.post('/api/auth/sign-up/email', { headers: { origin: baseURL! }, data: { name: 'Nila', email: 'nila@example.test', password: 'nine lime balloons rise', termsVersion: TERMS_VERSION } })
  expect(made.ok()).toBe(true)
  const { id: team } = await (await context.request.post('/api/teams', { headers: { origin: baseURL! }, data: { name: 'Kite club', color: '#c5f82a' } })).json()

  // A dark device starts at night, and a choice is remembered.
  const sky = () => page.evaluate(() => document.documentElement.dataset.sky)
  await page.goto('/account')
  expect(await sky()).toBe('night')
  await page.getByRole('radio', { name: 'Golden hour Warm evening light' }).click({ force: true })
  await expect.poll(sky).toBe('golden')
  await page.reload()
  expect(await sky()).toBe('golden')

  await page.getByRole('radio', { name: 'Peacock' }).check({ force: true })
  await page.getByLabel('A few words about you').fill('I fly things.')
  await page.getByRole('button', { name: 'Save profile' }).click()
  await expect(page.getByText('Your profile is saved.')).toBeVisible()

  await page.goto(`/t/${team}/projects`)
  await page.getByRole('button', { name: 'Start a project' }).click()
  await page.getByLabel('Project name').fill('Kite day')
  await page.getByRole('radio', { name: 'Rocket' }).check({ force: true })
  await page.getByRole('radio', { name: 'Mint' }).check({ force: true })
  await page.getByRole('dialog').getByRole('button', { name: /^(Create|Start)/ }).click()
  await expect(page.getByRole('heading', { name: 'Kite day' })).toBeVisible()
  await expect(page.locator('header .art.tint')).toBeVisible()

  await page.getByRole('link', { name: 'general' }).click()
  await page.getByRole('button', { name: 'Stickers' }).click()
  await page.getByRole('button', { name: 'High five' }).click()
  await expect(page.getByText('Sticker: High five')).toHaveCount(1)
  await page.getByRole('button', { name: "Open Nila's profile" }).first().click()
  await expect(page.getByRole('dialog').getByText('I fly things.')).toBeVisible()
  await expect(page.getByRole('dialog').getByText('Here before version 3')).toBeVisible()
  expect(problems).toEqual([])
  await context.close()
})
