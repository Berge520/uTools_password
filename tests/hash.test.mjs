import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sha256Hex } from '../src/utils/hash.js'

// SHA-256 校验和已下沉到前端 WebCrypto（preload 不再提供）

test('sha256Hex 符合标准向量', async () => {
  assert.equal(await sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  assert.equal(await sha256Hex(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
})

test('sha256Hex 对非 ASCII 文本按 UTF-8 计算', async () => {
  const hex = await sha256Hex('密码')
  assert.equal(hex.length, 64)
  assert.match(hex, /^[0-9a-f]{64}$/)
  assert.notEqual(hex, await sha256Hex('mima'))
})
