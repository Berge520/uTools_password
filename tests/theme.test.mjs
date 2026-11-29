import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

// 主题偏好只存 localStorage（本机），并一次性迁移旧版写在 dbStorage 的值

const ls = new Map()
const db = new Map()
let dbSetCalls = 0

global.window = {
  localStorage: {
    getItem: (k) => (ls.has(k) ? ls.get(k) : null),
    setItem: (k, v) => ls.set(k, String(v)),
    removeItem: (k) => ls.delete(k)
  },
  utools: {
    dbStorage: {
      getItem: (k) => (db.has(k) ? db.get(k) : null),
      setItem: (k, v) => { dbSetCalls++; db.set(k, v) },
      removeItem: (k) => db.delete(k)
    }
  }
}
global.document = {
  createElement: () => ({ content: {}, setAttribute () {}, appendChild () {}, addEventListener () {}, removeEventListener () {} }),
  documentElement: {
    classList: { add () {}, remove () {} },
    setAttribute () {}
  }
}
global.requestAnimationFrame = (cb) => { cb(); return 0 }

const { loadTheme, setTheme, theme } = await import('../src/store/theme.js')

beforeEach(() => {
  ls.clear()
  db.clear()
  dbSetCalls = 0
})

test('旧版主题从 dbStorage 迁移到 localStorage', () => {
  db.set('app_theme', 'dark')
  loadTheme()
  assert.equal(theme.value, 'dark')
  assert.equal(ls.get('app_theme'), 'dark', '迁移后应写入 localStorage')
})

test('localStorage 优先于 dbStorage', () => {
  ls.set('app_theme', 'sepia')
  db.set('app_theme', 'dark')
  loadTheme()
  assert.equal(theme.value, 'sepia')
})

test('切换主题只写 localStorage，不再写同步库', () => {
  loadTheme()
  setTheme('dark')
  assert.equal(ls.get('app_theme'), 'dark')
  assert.equal(dbSetCalls, 0, '不得写入 dbStorage')
})
