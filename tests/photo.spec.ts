import { expect, test, type Page } from '@playwright/test'
import { TERMS_VERSION } from '../packages/shared/index.ts'

// Cameras need a secure address, and the browser plays the part of one.
test.use({ launchOptions: { args: [
  '--host-resolver-rules=MAP collabtask.test 127.0.0.1', '--unsafely-treat-insecure-origin-as-secure=http://collabtask.test:3100',
  '--disable-gpu', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
] } })

const start = async (page: Page, baseURL: string, email: string) => {
  const made = await page.request.post('/api/auth/sign-up/email', { headers: { origin: baseURL }, data: { name: 'Nila', email, password: 'nine lime balloons rise', termsVersion: TERMS_VERSION } })
  expect(made.ok()).toBe(true)
  await page.goto('/account')
}
const saved = async (page: Page) => {
  await page.getByRole('button', { name: 'Save profile' }).click()
  await expect(page.getByText('Your profile is saved.')).toBeVisible()
  const { avatar } = await (await page.request.get('/api/me')).json()
  expect(avatar).toMatch(/^photo:/)
  return (await page.request.get(`/api/photos/${avatar.slice(6)}`)).body()
}

test('a photo from the gallery is cropped, loses its location, and stays after a refresh', async ({ page, baseURL }) => {
  const problems: string[] = []
  page.on('pageerror', (e) => problems.push(e.message))
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()))
  await start(page, baseURL!, 'gallery@example.test')
  await page.getByLabel('A few words about you').fill('Not saved yet')
  await page.getByLabel('Photo from your device').setInputFiles('tests/with-place.jpg')
  const place = page.getByRole('dialog', { name: 'Place your picture' })
  await place.getByLabel('Zoom').fill('2')
  await place.getByLabel(/^Your picture/).press('ArrowLeft')
  await place.getByRole('button', { name: 'Use this picture' }).click()
  await expect(place).toBeHidden()
  // Using a picture must not send the form by itself.
  await expect(page.getByText('shows after you save')).toBeVisible()
  const bytes = await saved(page)
  expect(bytes.length).toBeLessThan(300_000)
  expect(bytes.includes('SecretCam') || bytes.includes('Exif')).toBe(false)
  await page.reload()
  await expect(page.getByLabel('A few words about you')).toHaveValue('Not saved yet')
  await expect(page.getByRole('radio', { name: 'My photo' })).toBeChecked()
  const shown = page.locator('form img[src^="/api/photos/"]').first()
  await expect.poll(() => shown.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(512)

  // Something that isn't a picture gets a plain answer.
  await page.getByLabel('Photo from your device').setInputFiles({ name: 'notes.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('not a picture') })
  await expect(page.getByText("We can't open that picture.")).toBeVisible()
  expect(problems).toEqual([])
})

test('a photo from the camera, and the camera goes off afterwards', async ({ page, baseURL }) => {
  await page.addInitScript(() => {
    const real = MediaDevices.prototype.getUserMedia
    ;(window as unknown as { tracks: MediaStreamTrack[] }).tracks = []
    MediaDevices.prototype.getUserMedia = async function (c) { const s = await real.call(this, c); (window as unknown as { tracks: MediaStreamTrack[] }).tracks.push(...s.getTracks()); return s }
  })
  await start(page, baseURL!, 'camera@example.test')
  await page.getByRole('button', { name: 'Take a photo' }).click()
  await page.getByRole('button', { name: 'Take the picture' }).click()
  await page.getByRole('button', { name: 'Use this picture' }).click()
  expect(await page.evaluate(() => (window as unknown as { tracks: MediaStreamTrack[] }).tracks.map((t) => t.readyState))).toEqual(['ended'])
  expect((await saved(page)).length).toBeGreaterThan(1000)
})

test('a blocked camera explains itself', async ({ page, baseURL }) => {
  await page.addInitScript(() => { MediaDevices.prototype.getUserMedia = () => Promise.reject(new DOMException('no', 'NotAllowedError')) })
  await start(page, baseURL!, 'blocked@example.test')
  await page.getByRole('button', { name: 'Take a photo' }).click()
  await expect(page.getByText('Your camera is blocked.')).toBeVisible()
})

test('sign-up says so when the page and the server are different versions', async ({ page }) => {
  let old = true, asked = 0
  await page.route('**/api/config', async (route) => {
    const response = await route.fetch(), json = await response.json()
    if (old) delete json.termsVersion
    await route.fulfill({ response, json })
  })
  page.on('request', (r) => { if (r.url().endsWith('/sign-up/email')) asked++ })
  await page.goto('/sign-up')
  await expect(page.getByText('CollabTask is being updated')).toBeVisible()
  await page.getByLabel('Your name').fill('Nila')
  await page.getByLabel('Email').fill('nila@nowhere')
  await page.getByLabel('Password', { exact: true }).fill('nine lime balloons rise')
  await page.getByRole('checkbox').check()
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page.getByText('It should look like name@example.com.')).toBeVisible()
  await page.getByLabel('Email').fill('early@example.test')
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page.getByText('CollabTask is being updated')).toBeVisible()
  expect(asked).toBe(0)
  // Once both match, the same form works without starting over.
  old = false
  await page.getByLabel('Email').fill('gallery@example.test')
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page.getByText('There is already an account with this email.')).toBeVisible()
  await page.getByLabel('Email').fill('between@example.test')
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page.getByRole('heading', { name: 'Name your team' })).toBeVisible()
})
