import { api } from './api.ts'

/** Browsers only allow alerts on https, or on this computer. */
export const canAlert = isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
export const alertsBlocked = () => canAlert && Notification.permission === 'denied'
export const alertsOn = async () => !!canAlert && Notification.permission === 'granted' && !!(await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription())

const bytes = (key: string) => Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))

export async function turnOnAlerts(key: string) {
  // Asked only when someone presses the button, never when the page opens.
  if (await Notification.requestPermission() !== 'granted') throw new Error("Your browser is blocking alerts from CollabTask. Allow them in the browser's site settings, then try again.")
  await navigator.serviceWorker.register('/sw.js')
  const { pushManager } = await navigator.serviceWorker.ready
  // One made for an older copy of the server would never arrive.
  await (await pushManager.getSubscription())?.unsubscribe()
  const made = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) })
    .catch(() => { throw new Error("This browser couldn't reach its alert service. Try again, or use another browser.") })
  const { endpoint, keys } = made.toJSON()
  await api('POST', '/me/devices', { endpoint, keys })
}
export async function turnOffAlerts() {
  if (!canAlert) return
  const made = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription()
  if (!made) return
  await api('POST', '/me/devices/remove', { endpoint: made.endpoint }).catch(() => {})
  await made.unsubscribe()
}
