// 解析 otpauth:// URI 或裸 Base32 密钥
// 返回 { secret, period, digits, algorithm, issuer, account }，无法识别时返回 null
export function parseOtpauth (input) {
  if (!input) return null
  const value = String(input).trim()
  if (!value) return null

  // 完整 otpauth:// URI（支持自定义协议）
  if (/^otpauth:\/\//i.test(value)) {
    try {
      const url = new URL(value)
      const params = url.searchParams
      const secret = (params.get('secret') || '').replace(/[\s=\-]/g, '').toUpperCase()
      if (!secret) return null

      const label = decodeURIComponent((url.pathname || '').replace(/^\//, ''))
      let issuer = params.get('issuer') || ''
      let account = ''
      if (label.includes(':')) {
        const i = label.indexOf(':')
        issuer = issuer || label.slice(0, i)
        account = label.slice(i + 1)
      } else {
        account = label
      }

      return {
        secret,
        period: parseInt(params.get('period') || '30', 10) || 30,
        digits: parseInt(params.get('digits') || '6', 10) || 6,
        algorithm: (params.get('algorithm') || 'SHA1').toLowerCase(),
        issuer: issuer || '',
        account: account || ''
      }
    } catch (e) {
      return null
    }
  }

  // 裸 Base32 密钥
  const secret = value.replace(/[\s=\-]/g, '').toUpperCase()
  if (!secret) return null
  return { secret, period: 30, digits: 6, algorithm: 'sha1', issuer: '', account: '' }
}

// 密钥是否看起来合法（可解码且长度合理）
export function isValidSecret (secret) {
  if (!secret) return false
  const clean = String(secret).replace(/[\s=\-]/g, '')
  if (clean.length < 8) return false
  return /^[A-Z2-7]+$/i.test(clean)
}

// Base32 → 字节；非法字符抛错
function base32ToBytes (input) {
  const clean = String(input || '').replace(/[\s=\-]/g, '').toUpperCase()
  if (!clean) return new Uint8Array(0)
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = 0
  let value = 0
  const out = []
  for (const ch of clean) {
    const idx = alphabet.indexOf(ch)
    if (idx === -1) throw new Error('invalid base32')
    value = (value << 5) | idx
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  return Uint8Array.from(out)
}

const TOTP_HASH = { sha1: 'SHA-1', sha256: 'SHA-256', sha512: 'SHA-512' }

/**
 * 生成 TOTP 动态码（RFC 6238）。在渲染层用 WebCrypto 完成，preload 不再参与。
 * @param {string} secret Base32 密钥
 * @param {number} period 周期秒数
 * @param {number} digits 位数
 * @param {string} algorithm sha1 | sha256 | sha512
 * @param {number} timestamp 毫秒时间戳（默认当前时间，测试可注入）
 * @returns {Promise<string>} 动态码；非法输入返回空串
 */
export async function generateTotp (secret, period = 30, digits = 6, algorithm = 'sha1', timestamp = Date.now()) {
  if (!secret || !period || period <= 0) return ''
  let keyBytes
  try {
    keyBytes = base32ToBytes(secret)
  } catch (e) {
    return ''
  }
  if (!keyBytes.length) return ''
  const hash = TOTP_HASH[String(algorithm).toLowerCase()] || 'SHA-1'
  const counter = Math.floor(timestamp / 1000 / period)
  const msg = new Uint8Array(8)
  let c = counter
  for (let i = 7; i >= 0; i--) {
    msg[i] = c & 0xff
    c = Math.floor(c / 256)
  }
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash }, false, ['sign'])
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, msg))
  const offset = sig[sig.length - 1] & 0x0f
  const bin =
    ((sig[offset] & 0x7f) << 24) |
    (sig[offset + 1] << 16) |
    (sig[offset + 2] << 8) |
    sig[offset + 3]
  const code = bin % Math.pow(10, digits)
  return String(code).padStart(digits, '0')
}

// 把解析结果重组为 otpauth:// URI（用于回填表单）；保留自定义 period/digits/algorithm
export function toOtpauthUri (otp, label) {
  const issuer = encodeURIComponent(otp.issuer || '')
  const secret = otp.secret || ''
  let query = `secret=${secret}&issuer=${issuer}`
  if (otp.period && otp.period !== 30) query += `&period=${otp.period}`
  if (otp.digits && otp.digits !== 6) query += `&digits=${otp.digits}`
  if (otp.algorithm && String(otp.algorithm).toLowerCase() !== 'sha1') query += `&algorithm=${String(otp.algorithm).toUpperCase()}`
  const name = label || (otp.account || otp.issuer || '')
  return `otpauth://totp/${encodeURIComponent(name)}?${query}`
}
