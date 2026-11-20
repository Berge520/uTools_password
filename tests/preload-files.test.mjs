import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'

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

global.window = {
  utools: {
    getPath: () => tmp,
    getPluginLocalDataPath: () => tmp,
    showOpenDialog: () => nextOpen,
    showSaveDialog: () => nextSave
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
  for (const name of ['readFile', 'saveTextFile', 'saveImage', 'readImageBase64', 'fetchUrl', 'wifiRaw', 'writeTextFile', 'writeImageFile']) {
    assert.equal(s[name], undefined, `${name} 不应再暴露给渲染层`)
  }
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
