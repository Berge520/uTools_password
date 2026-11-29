import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateTotp } from '../src/utils/totp.js'

// RFC 6238 附录 B：SHA1/SHA256/SHA512 使用不同长度的 ASCII 密钥
const S1 = '12345678901234567890'
const S256 = '12345678901234567890123456789012'
const S512 = '1234567890123456789012345678901234567890123456789012345678901234'

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
function toBase32 (str) {
  const bytes = Buffer.from(str, 'utf8')
  let bits = 0
  let value = 0
  let out = ''
  for (const b of bytes) {
    value = (value << 8) | b
    bits += 8
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31]
  return out
}

const VECTORS = [
  // [时间戳(秒), sha1, sha256, sha512]
  [59, '94287082', '46119246', '90693936'],
  [1111111109, '07081804', '68084774', '25091201'],
  [1111111111, '14050471', '67062674', '99943326'],
  [1234567890, '89005924', '91819424', '93441116'],
  [2000000000, '69279037', '90698825', '38618901']
]

test('TOTP 生成符合 RFC 6238（sha1/sha256/sha512）', async () => {
  for (const [t, s1, s256, s512] of VECTORS) {
    assert.equal(await generateTotp(toBase32(S1), 30, 8, 'sha1', t * 1000), s1, 'sha1 @' + t)
    assert.equal(await generateTotp(toBase32(S256), 30, 8, 'sha256', t * 1000), s256, 'sha256 @' + t)
    assert.equal(await generateTotp(toBase32(S512), 30, 8, 'sha512', t * 1000), s512, 'sha512 @' + t)
  }
})

test('TOTP 兼容小写/空格分隔的密钥，非法密钥返回空串', async () => {
  const spaced = toBase32(S1).toLowerCase().replace(/(.{4})/g, '$1 ').trim()
  assert.equal(await generateTotp(spaced, 30, 8, 'sha1', 59000), '94287082')
  assert.equal(await generateTotp('', 30, 6, 'sha1', 59000), '')
  assert.equal(await generateTotp('INVALID!', 30, 6, 'sha1', 59000), '')
  assert.equal(await generateTotp(toBase32(S1), 0, 6, 'sha1', 59000), '')
})
