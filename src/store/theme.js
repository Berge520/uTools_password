import { ref } from 'vue'

const KEY = 'app_theme'
const THEMES = ['light', 'dark', 'sepia']

export const theme = ref('light')

function apply (t) {
  const root = document.documentElement
  // 切换期间禁用所有过渡，避免大量元素同时动画导致卡顿
  root.classList.add('no-anim')
  root.setAttribute('data-theme', t)
  // 双 rAF：确保本次样式计算以“无过渡”状态完成后再恢复动画
  requestAnimationFrame(() => {
    requestAnimationFrame(() => root.classList.remove('no-anim'))
  })
}

// 主题属于本机界面偏好：只存 localStorage，不写入随账号同步的 dbStorage。
// 旧版曾把主题写在 dbStorage，首次读取时迁移一次到 localStorage。
function read () {
  try {
    const v = window.localStorage.getItem(KEY)
    if (v) return v
  } catch (e) {}
  try {
    if (window.utools && window.utools.dbStorage) {
      const v = window.utools.dbStorage.getItem(KEY)
      if (v) {
        try { window.localStorage.setItem(KEY, v) } catch (e) {}
        return v
      }
    }
  } catch (e) {}
  return null
}

function write (t) {
  try {
    window.localStorage.setItem(KEY, t)
  } catch (e) {}
}

export function loadTheme () {
  const t = read()
  theme.value = THEMES.includes(t) ? t : 'light'
  apply(theme.value)
}

export function setTheme (t) {
  theme.value = THEMES.includes(t) ? t : 'light'
  apply(theme.value)
  write(theme.value)
}

export function cycleTheme () {
  const i = THEMES.indexOf(theme.value)
  setTheme(THEMES[(i + 1) % THEMES.length])
}
