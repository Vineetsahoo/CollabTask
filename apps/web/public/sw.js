// Shows alerts while CollabTask is closed. It keeps no copies of pages or messages.
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

// Safari stops alerts for a site that receives one and doesn't show it.
const mustShow = /Safari/.test(navigator.userAgent) && !/Chrom/.test(navigator.userAgent)

self.addEventListener('push', (event) => {
  const { title, body, url, tag } = event.data.json()
  event.waitUntil((async () => {
    const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    // You're already looking at it. The test alert is the exception.
    if (!mustShow && url !== '/app' && pages.some((p) => p.visibilityState === 'visible')) return
    await self.registration.showNotification(title, { body, tag, icon: '/icon-192.png', data: { url } })
  })())
})
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = new URL(event.notification.data.url, self.location.origin)
  if (url.origin !== self.location.origin) return
  event.waitUntil((async () => {
    const [page] = await self.clients.matchAll({ type: 'window' })
    if (!page) return self.clients.openWindow(url.href)
    await page.focus()
    await page.navigate(url.href).catch(() => self.clients.openWindow(url.href))
  })())
})
