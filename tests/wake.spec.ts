import { expect, test, type Page } from '@playwright/test'
import { TERMS_VERSION } from '../packages/shared/index.ts'

/** Plays the part of a sleeping server: everything answers 502 until it wakes. */
async function sleep(page: Page) {
  let asleep = true
  await page.route('**/api/**', (route) => (asleep ? route.fulfill({ status: 502, contentType: 'text/plain', body: 'Bad Gateway' }) : route.continue()))
  return () => { asleep = false }
}
const waking = (page: Page) => page.getByText('Waking CollabTask up')

test('a sleeping server is woken, and nobody is signed out or has to try twice', async ({ page, baseURL }) => {
  const data = { name: 'Nila', email: 'sleepy@example.test', password: 'nine lime balloons rise', termsVersion: TERMS_VERSION }
  expect((await page.request.post('/api/auth/sign-up/email', { headers: { origin: baseURL! }, data })).ok()).toBe(true)

  // Coming back to a page while it sleeps: wait, then carry on, still signed in.
  let wake = await sleep(page)
  await page.goto('/account')
  await expect(waking(page)).toBeVisible()
  await page.screenshot({ path: 'test-results/screens/waking.png' })
  wake()
  await expect(page.getByRole('heading', { name: 'Your account' })).toBeVisible()
  await expect(waking(page)).toBeHidden()

  // Signing in while it sleeps takes one press.
  await page.unroute('**/api/**')
  await page.context().clearCookies()
  await page.goto('/sign-in')
  await page.getByLabel('Email').fill(data.email)
  await page.getByLabel('Password').fill(data.password)
  wake = await sleep(page)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(waking(page)).toBeVisible()
  wake()
  await expect(page).toHaveURL(/new-team|\/app|\/t\//)

  // A change is not sent twice. The person is told, and can press again.
  await page.unroute('**/api/**')
  await page.goto('/account')
  await page.getByLabel('Your name').fill('Nila Rao')
  wake = await sleep(page)
  await page.getByRole('button', { name: 'Save changes' }).first().click()
  await expect(waking(page)).toBeVisible()
  wake()
  await expect(page.getByText("CollabTask was asleep, so that didn't go through. Try again now.")).toBeVisible()
})
