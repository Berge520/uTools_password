import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import crypto from 'node:crypto'

// 发行包静态校验：没有原生二进制、没有 sourcemap、logo 不是 uTools 默认图。
// dist 是构建产物且被 gitignore；未构建时跳过（CI 中应在 build 之后运行）。

const DIST = path.resolve(process.cwd(), 'dist')
const DEFAULT_LOGO_SHA256 = 'c4a8ac6e06310f40e2512d44f5eace46376351f769ac689519a8ff486c18fe62'
const BINARY_EXT = new Set(['.exe', '.dll', '.so', '.dylib', '.node', '.jsc', '.wasm'])

function walk (dir) {
  if (!fs.existsSync(dir)) return []
  const out = []
  for (const name of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, name.name)
    if (name.isDirectory()) out.push(...walk(p))
    else out.push(p)
  }
  return out
}

const built = fs.existsSync(path.join(DIST, 'plugin.json'))
const files = walk(DIST)
const rel = p => path.relative(DIST, p).replace(/\\/g, '/')

test('dist 构建产物存在时执行校验', () => {
  assert.ok(files.length > 0 || !built, 'dist/plugin.json 存在时应当有文件')
})

test('发行包不含原生二进制或字节码', { skip: !built }, () => {
  const bad = files.filter(p => BINARY_EXT.has(path.extname(p).toLowerCase()))
  assert.deepEqual(bad.map(rel), [], '发现无法核对安全性的二进制')
})

test('发行包不含 sourcemap 文件', { skip: !built }, () => {
  const bad = files.filter(p => p.endsWith('.map'))
  assert.deepEqual(bad.map(rel), [], '发现 .map 残留')
})

test('发行包不含开发目录与测试残留', { skip: !built }, () => {
  const bad = files.filter(p => /(^|\/)(test|tests|__tests__|\.git|\.github|\.vscode|\.idea)(\/|$)/.test(rel(p)))
  assert.deepEqual(bad.map(rel), [], '发现开发目录残留')
})

test('logo 不是 uTools 默认图标', { skip: !built }, () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(DIST, 'plugin.json'), 'utf8'))
  const logoPath = path.join(DIST, cfg.logo || 'logo.png')
  assert.ok(fs.existsSync(logoPath), 'plugin.json 指向的 logo 应当存在')
  const hash = crypto.createHash('sha256').update(fs.readFileSync(logoPath)).digest('hex')
  assert.notEqual(hash, DEFAULT_LOGO_SHA256, '仍是 uTools 默认 logo，必须替换')
})

test('首屏 bundle 保持轻量', { skip: !built }, () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(DIST, 'plugin.json'), 'utf8'))
  const html = fs.readFileSync(path.join(DIST, cfg.main || 'index.html'), 'utf8')
  const entry = html.match(/src=["']\.?\/?(assets\/[^"']+\.js)["']/)
  assert.ok(entry, 'index.html 应引用入口 bundle')
  const size = fs.statSync(path.join(DIST, entry[1])).size
  assert.ok(size < 250 * 1024, `首屏 bundle 过大：${Math.round(size / 1024)}KB`)
})

test('preload 源码保持明文可读', { skip: !built }, () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(DIST, 'plugin.json'), 'utf8'))
  const preloadPath = path.join(DIST, cfg.preload || 'preload/services.js')
  assert.ok(fs.existsSync(preloadPath), 'plugin.json 指向的 preload 应当存在')
  const text = fs.readFileSync(preloadPath, 'utf8')
  assert.ok(text.includes('window.services'), 'preload 应含可读的 window.services 定义')
  const maxLine = Math.max(...text.split(/\r?\n/).map(l => l.length))
  assert.ok(maxLine < 1000, `preload 行过长（${maxLine}），疑似被压缩或混淆`)
  assert.equal(/_0x[0-9a-f]{4}/.test(text), false, '发现 _0x 式混淆')
})
