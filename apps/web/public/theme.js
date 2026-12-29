// Picks the sky before anything is drawn, so no screen flashes the wrong one. The app uses the same rules later.
window.collabSky = (function () {
  var KEY = 'collabtask:sky', BAR = { day: '#1557ee', golden: '#7d4a52', monsoon: '#3c4c4c', night: '#0a1230', clear: '#ffffff' }
  function chosen() { try { return localStorage.getItem(KEY) || 'device' } catch (e) { return 'device' } }
  function now(choice) {
    if (BAR[choice]) return choice
    if (choice === 'sun') { var h = new Date().getHours(); return h >= 6 && h < 17 ? 'day' : h >= 17 && h < 19 ? 'golden' : 'night' }
    return matchMedia('(prefers-contrast: more)').matches ? 'clear' : matchMedia('(prefers-color-scheme: dark)').matches ? 'night' : 'day'
  }
  function apply() {
    var sky = now(chosen()), bar = document.querySelector('meta[name=theme-color]')
    document.documentElement.dataset.sky = sky
    if (bar) bar.content = BAR[sky]
    return sky
  }
  apply()
  return { chosen: chosen, apply: apply, save: function (choice) { try { localStorage.setItem(KEY, choice) } catch (e) {} } }
})()
