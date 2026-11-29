import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import http from 'node:http'

// preload 文件能力收窄：只保留按用途、带类型/大小校验的接口，
// 通用 readFile/saveTextFile/fetchUrl 等门面必须移除。

const require = createRequire(import.meta.url)
const PRELOAD = path.resolve(process.cwd(), 'public/preload/services.js')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'utools-preload-'))

const imgPath = path.join(tmp, 'a.png')
fs.writeFileSync(imgPath, Buffer.from([0x89, 0x50, 0x4e, 0x47]))
const txtPath = path.join(tmp, 'b.json')
fs.writeFileSync(txtPath, '{"a":1}')
const exePath = path.join(tmp, 'c.exe')
fs.writeFileSync(exePath, 'MZ')
const outPath = path.join(tmp, 'out.bin')

let nextOpen = [imgPath]
let nextSave = outPath

let webdavConfig = null
global.window = {
  utools: {
    getPath: () => tmp,
    getPluginLocalDataPath: () => tmp,
    showOpenDialog: () => nextOpen,
    showSaveDialog: () => nextSave
  },
  localStorage: {
    getItem: (k) => (k === 'password_webdav' ? webdavConfig : null)
  }
}

function load () {
  delete require.cache[require.resolve(PRELOAD)]
  require(PRELOAD)
  return global.window.services
}

after(() => fs.rmSync(tmp, { recursive: true, force: true }))

test('通用文件/网络门面已移除', () => {
  const s = load()
  for (const name of ['readFile', 'saveTextFile', 'saveImage', 'readImageBase64', 'fetchUrl', 'wifiRaw', 'writeTextFile', 'writeImageFile', 'saveFileDialog', 'generateTotp', 'sessionPath', 'sha256']) {
    assert.equal(s[name], undefined, `${name} 不应再暴露给渲染层`)
  }
})

test('WebDAV 仅接受 http/https 地址', async () => {
  webdavConfig = null
  const s = load()
  const r = await s.webdavGet('ftp://example.com/a', 'u', 'p')
  assert.equal(r.ok, false)
  assert.equal(r.error, '仅支持 http/https 地址')
})

test('WebDAV 已配置 host 时拒绝发往其他主机，同源放行', async () => {
  // 起一个本地 HTTP server 承载「已配置」的同源请求，避免真实外网请求
  const server = http.createServer((req, res) => {
    res.statusCode = 200
    res.end('ok')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  const base = `http://127.0.0.1:${port}`

  webdavConfig = JSON.stringify({ url: base + '/webdav/' })
  const s = load()

  const bad = await s.webdavGet('http://evil.com/steal', 'u', 'p')
  assert.equal(bad.ok, false)
  assert.match(bad.error, /不一致/)

  const good = await s.webdavGet(base + '/other', 'u', 'p')
  assert.equal(good.ok, true)
  assert.equal(good.data, 'ok')

  await new Promise(resolve => server.close(resolve))
  webdavConfig = null
})

test('pickImageDataUrl 仅读对话框选中的图片并返回 data URL', () => {
  const s = load()
  nextOpen = [imgPath]
  const r = s.pickImageDataUrl()
  assert.equal(r.ok, true)
  assert.ok(r.dataUrl.startsWith('data:image/png;base64,'))
})

test('pickImageDataUrl 取消时返回 canceled', () => {
  const s = load()
  nextOpen = []
  const r = s.pickImageDataUrl()
  assert.equal(r.ok, false)
  assert.equal(r.canceled, true)
})

test('readMatchedImage 拒绝非图片与不存在的文件', () => {
  const s = load()
  assert.equal(s.readMatchedImage(exePath).ok, false)
  assert.equal(s.readMatchedImage(path.join(tmp, 'nope.png')).ok, false)
  assert.equal(s.readMatchedImage(imgPath).ok, true)
})

test('渲染层传入的路径必须在允许目录内，对话框路径不受限', () => {
  const s = load()
  // 项目目录下造一个合法扩展名的文件：不在 downloads / 临时目录，渲染层传入应被拒
  const outside = path.join(process.cwd(), '.selfcheck-outside.png')
  fs.writeFileSync(outside, Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  try {
    const r = s.readMatchedImage(outside)
    assert.equal(r.ok, false)
    assert.match(r.error, /允许范围/)
  } finally {
    fs.rmSync(outside, { force: true })
  }
  // 临时目录内的文件（测试 tmp 就在 os.tmpdir 下）放行
  assert.equal(s.readMatchedImage(imgPath).ok, true)
})

test('pickTextFile / readMatchedTextFile 仅接受 json/csv/txt', () => {
  const s = load()
  nextOpen = [txtPath]
  const picked = s.pickTextFile()
  assert.equal(picked.ok, true)
  assert.equal(picked.text, '{"a":1}')
  assert.equal(s.readMatchedTextFile(exePath).ok, false)
  assert.equal(s.readMatchedTextFile(txtPath).ok, true)
})

test('saveTextWithDialog 写入用户选择的路径，取消时不写', () => {
  const s = load()
  nextSave = outPath
  const r = s.saveTextWithDialog('x.json', 'hello', 'json')
  assert.equal(r.ok, true)
  assert.equal(fs.readFileSync(outPath, 'utf-8'), 'hello')
  nextSave = ''
  const r2 = s.saveTextWithDialog('x.json', 'hello', 'json')
  assert.equal(r2.ok, false)
  assert.equal(r2.canceled, true)
})

test('saveImageWithDialog 校验 data URL 并按 base64 写盘', () => {
  const s = load()
  const bad = s.saveImageWithDialog('x.png', 'not-a-data-url')
  assert.equal(bad.ok, false)
  nextSave = path.join(tmp, 'img.png')
  const ok = s.saveImageWithDialog('x.png', 'data:image/png;base64,AAAA')
  assert.equal(ok.ok, true)
  assert.equal(fs.readFileSync(path.join(tmp, 'img.png'), 'base64'), 'AAAA')
})

test('会话密钥文件权限为仅本人可读写（0600）', { skip: process.platform === 'win32' }, () => {
  const s = load()
  s.storeSession({ key: 'secret', expireAt: Date.now() + 1000 })
  const fp = path.join(tmp, 'password_vault_session.json')
  const mode = fs.statSync(fp).mode & 0o777
  assert.equal(mode, 0o600, '会话密钥落盘权限应收到 0600，实际 ' + mode.toString(8))
})
