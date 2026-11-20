const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')

// child_process 可能被 uTools 预加载环境禁用，先探测
let execSync = null
let execFile = null
let shellErr = ''
try {
  const cp = require('node:child_process')
  execSync = cp.execSync
  execFile = cp.execFile
} catch (e) {
  execSync = null
  execFile = null
  shellErr = 'child_process 不可用：' + (e && e.message ? e.message : e)
}

const IS_WIN = process.platform === 'win32'
const IS_MAC = process.platform === 'darwin'
const IS_LINUX = process.platform === 'linux'

// ---- 本地数据目录 ----
// uTools 8 起用 getPluginLocalDataPath()（文档推荐的插件本地数据目录）；
// uTools 7 无此 API，回退 getPath('userData')。
let localDirCache = ''
function localDataDir () {
  if (localDirCache) return localDirCache
  let dir = ''
  try {
    if (window.utools && typeof window.utools.getPluginLocalDataPath === 'function') {
      dir = window.utools.getPluginLocalDataPath()
    }
  } catch (e) {}
  if (!dir) {
    try { dir = window.utools.getPath('userData') } catch (e) {}
  }
  if (!dir) throw new Error('无法获取插件本地数据目录')
  localDirCache = dir
  migrateLegacyFiles(dir)
  return dir
}

// 首次切换到新目录时，尽力把旧目录（userData）里的本地数据/会话文件复制过来。
// 旧路径探测失败或文件不存在则跳过，不影响正常使用；不删除旧文件。
// 用一次性标记避免每次启动重复复制——否则显式锁定后旧会话文件会被复制回来，
// 复活宽限期自动解锁。探测失败时不写标记，留待以后重试。
function migrateLegacyFiles (newDir) {
  const marker = path.join(newDir, '.legacy-migrated')
  try { if (fs.existsSync(marker)) return } catch (e) { return }
  let oldDir = ''
  try { oldDir = window.utools.getPath('userData') } catch (e) { return }
  if (!oldDir) return
  if (oldDir !== newDir) {
    for (const name of ['password_vault_local.json', 'password_vault_session.json']) {
      try {
        const from = path.join(oldDir, name)
        const to = path.join(newDir, name)
        if (fs.existsSync(from) && !fs.existsSync(to)) fs.copyFileSync(from, to)
      } catch (e) {}
    }
  }
  try { fs.writeFileSync(marker, '1', { encoding: 'utf-8' }) } catch (e) {}
}

// Windows 控制台默认 OEM 编码，中文系统是 GBK；netsh 输出需按 GBK 解码
function decodeWindows (buf) {
  try {
    if (typeof TextDecoder === 'function') return new TextDecoder('gbk').decode(buf)
  } catch (e) {}
  return buf.toString('utf8')
}

function toText (buf) {
  if (!buf) return ''
  return IS_WIN ? decodeWindows(buf) : buf.toString('utf8')
}

// 异步执行（不阻塞），返回原始 Buffer
function execFileP (file, args) {
  return new Promise((resolve) => {
    if (!execFile) {
      resolve(Buffer.alloc(0))
      return
    }
    execFile(file, args, { windowsHide: true, encoding: 'buffer', maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
      resolve(err ? Buffer.alloc(0) : stdout)
    })
  })
}

// ---------- WiFi 配置读取（异步 execFile，避免 shell 拼接）----------
async function listWifiProfilesAsync () {
  if (IS_WIN) {
    const out = toText(await execFileP('netsh', ['wlan', 'show', 'profiles']))
    const names = []
    for (const raw of out.split(/\r?\n/)) {
      const line = raw.trim()
      // 英文系统输出为 "All User Profile : xxx"（无尖括号）
      const m = line.match(/^(?:所有用户配置文件|All User Profile)\s*:\s*(.+)$/i)
      if (m && m[1].trim()) names.push(m[1].trim())
    }
    return names
  }
  if (IS_MAC) {
    const ports = toText(await execFileP('networksetup', ['-listallhardwareports']))
    const devMatch = ports.match(/Hardware Port: Wi-Fi[\s\S]*?Device:\s*(\S+)/)
    const dev = devMatch ? devMatch[1] : 'en0'
    const out = toText(await execFileP('networksetup', ['-listpreferredwirelessnetworks', dev]))
    const names = []
    for (const line of out.split(/\r?\n/)) {
      const t = line.trim()
      if (!t || /Preferred networks on/i.test(t) || t.includes(':')) continue
      names.push(t.replace(/^\d+\.\s*/, '').trim())
    }
    return names
  }
  if (IS_LINUX) {
    const out = toText(await execFileP('nmcli', ['-t', '-f', 'NAME,TYPE', 'connection', 'show']))
    const names = []
    for (const line of out.split(/\r?\n/)) {
      if (!line) continue
      const fields = splitNmcliLine(line)
      // 只列 WiFi 连接，排除以太网/VPN 等
      if (fields[1] === '802-11-wireless' && fields[0]) names.push(fields[0])
    }
    return names
  }
  return []
}

// nmcli -t 输出用未转义的冒号分隔字段，值内冒号转义为 \:、反斜杠为 \\
function splitNmcliLine (line) {
  const fields = []
  let cur = ''
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '\\' && i + 1 < line.length) { cur += line[++i]; continue }
    if (ch === ':') { fields.push(cur); cur = ''; continue }
    cur += ch
  }
  fields.push(cur)
  return fields
}

async function getWifiPasswordAsync (name) {
  const safe = String(name || '').replace(/"/g, '')
  if (IS_WIN) {
    const out = toText(await execFileP('netsh', ['wlan', 'show', 'profile', `name=${safe}`, 'key=clear']))
    const m = out.match(/关键内容\s*:\s*(.+)/) || out.match(/Key Content\s*:\s*(.+)/i)
    return m ? m[1].trim() : ''
  }
  if (IS_MAC) {
    return toText(await execFileP('security', ['find-generic-password', '-ga', safe, '-w'])).trim()
  }
  if (IS_LINUX) {
    return toText(await execFileP('nmcli', ['-s', '-g', '802-11-wireless-security.psk', 'connection', 'show', safe])).trim()
  }
  return ''
}

// PBKDF2 迭代数：密文里记录 iter，解密按记录值进行（无 iter 的旧密文按 10 万次）。
// 暂不提高默认值：旧版本插件不识别 iter，会按 10 万次派生导致跨设备读不了新密文；
// 待下次大版本统一升级时把 PBKDF2_ITER 改为 600000 即可（旧库仍可读）。
const PBKDF2_ITER = 100000
const PBKDF2_ITER_LEGACY = 100000
const PBKDF2_ITER_MAX = 10000000 // 异常/恶意密文不得用超大迭代数拖死解密

// 解析并校验迭代数：缺失视为旧版 10 万次；非法/越界值拒绝（防数据异常与降级攻击）
function resolveIter(iter) {
  if (iter == null) return PBKDF2_ITER_LEGACY
  if (typeof iter !== 'number' || !Number.isFinite(iter) || iter <= 0 || iter > PBKDF2_ITER_MAX) {
    throw new Error('密文迭代数无效')
  }
  return Math.floor(iter)
}

// PBKDF2 派生 AES-256-GCM 密钥
function deriveKey(password, salt, iterations) {
  return crypto.pbkdf2Sync(password, salt, iterations, 32, 'sha256')
}

// 加密明文字符串，返回可直接存入 utools.dbStorage 的对象
function encryptData(plaintext, password) {
  const salt = crypto.randomBytes(16)
  const iv = crypto.randomBytes(12)
  const key = deriveKey(password, salt, PBKDF2_ITER)
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  return {
    mode: 'encrypted',
    iter: PBKDF2_ITER,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    authTag: cipher.getAuthTag().toString('base64'),
    cipher: encrypted.toString('base64')
  }
}

// 解密，密码错误时抛异常
function decryptData(blob, password) {
  const salt = Buffer.from(blob.salt, 'base64')
  const iv = Buffer.from(blob.iv, 'base64')
  const authTag = Buffer.from(blob.authTag, 'base64')
  const key = deriveKey(password, salt, resolveIter(blob.iter))
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv)
  decipher.setAuthTag(authTag)
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(blob.cipher, 'base64')),
    decipher.final()
  ])
  return decrypted.toString('utf8')
}

// 使用已派生密钥加密（自动解锁场景下仍可安全写盘，保留原 salt 与迭代数以保持一致）
function encryptDataWithKey(plaintext, saltBase64, keyBase64, iterations) {
  const salt = Buffer.from(saltBase64, 'base64')
  const iv = crypto.randomBytes(12)
  const key = Buffer.from(keyBase64, 'base64')
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const iter = resolveIter(iterations)
  return {
    mode: 'encrypted',
    iter,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    authTag: cipher.getAuthTag().toString('base64'),
    cipher: encrypted.toString('base64')
  }
}

// 由密码+盐派生密钥并返回 base64（用于宽限期自动解锁）
function deriveKeyBase64(password, saltBase64, iterations) {
  const key = deriveKey(password, Buffer.from(saltBase64, 'base64'), resolveIter(iterations))
  return key.toString('base64')
}

// 直接使用已派生密钥解密（免重输密码的自动解锁）
function decryptDataWithKey(blob, keyBase64) {
  const key = Buffer.from(keyBase64, 'base64')
  const iv = Buffer.from(blob.iv, 'base64')
  const authTag = Buffer.from(blob.authTag, 'base64')
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv)
  decipher.setAuthTag(authTag)
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(blob.cipher, 'base64')),
    decipher.final()
  ])
  return decrypted.toString('utf8')
}

// ---------- WebDAV 云备份（HTTP/HTTPS + Basic 认证）----------
function webdavRequest (method, url, user, pwd, body) {
  return new Promise((resolve) => {
    try {
      let u
      try {
        u = new URL(url)
      } catch (e) {
        resolve({ ok: false, error: '地址无效' })
        return
      }
      const secure = u.protocol === 'https:'
      const mod = secure ? require('node:https') : require('node:http')
      const auth = 'Basic ' + Buffer.from((user || '') + ':' + (pwd || '')).toString('base64')
      const headers = { Authorization: auth }
      if (body) {
        headers['Content-Type'] = 'application/octet-stream'
        headers['Content-Length'] = Buffer.byteLength(body)
      }
      // 用单个 options 对象发起请求（避免 uTools 预加载环境对 node:http/https 包装后 url+options 重载失效）
      const req = mod.request(
        {
          protocol: u.protocol,
          hostname: u.hostname,
          port: u.port || (secure ? 443 : 80),
          path: u.pathname + u.search,
          method,
          timeout: 20000,
          headers
        },
        (res) => {
          const chunks = []
          res.on('data', (c) => chunks.push(c))
          res.on('end', () => {
            resolve({
              ok: res.statusCode >= 200 && res.statusCode < 300,
              status: res.statusCode,
              data: Buffer.concat(chunks).toString('utf8')
            })
          })
          // 响应流中途出错/被中断时也要 resolve，否则调用方永久挂起（webdavBusy 卡死）
          res.on('error', (e) => resolve({ ok: false, status: res.statusCode, error: e.message }))
          res.on('aborted', () => resolve({ ok: false, status: res.statusCode, error: '连接中断' }))
        }
      )
      req.on('error', (e) => resolve({ ok: false, error: e.message }))
      req.on('timeout', () => {
        req.destroy()
        resolve({ ok: false, error: '请求超时' })
      })
      if (body) req.write(body)
      req.end()
    } catch (e) {
      resolve({ ok: false, error: e.message })
    }
  })
}

function webdavPut (url, user, pwd, text) {
  return webdavRequest('PUT', url, user, pwd, text)
}
function webdavGet (url, user, pwd) {
  return webdavRequest('GET', url, user, pwd)
}
function webdavDelete (url, user, pwd) {
  return webdavRequest('DELETE', url, user, pwd)
}
function webdavMkcol (url, user, pwd) {
  return webdavRequest('MKCOL', url, user, pwd)
}

// 计算字符串 SHA-256 十六进制摘要（用于备份完整性校验）
function sha256 (text) {
  if (typeof text !== 'string') text = JSON.stringify(text)
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex')
}

// 弹出保存对话框并写入文本；用户取消返回 { ok:false, canceled:true }
async function saveFileDialog (defaultName, text) {
  try {
    if (window.utools && typeof window.utools.showSaveDialog === 'function') {
      const savePath = await window.utools.showSaveDialog({
        title: '导出备份',
        defaultPath: path.join(window.utools.getPath('downloads'), defaultName),
        buttonLabel: '保存',
        filters: [{ name: 'JSON', extensions: ['json'] }]
      })
      if (!savePath) return { ok: false, canceled: true }
      fs.writeFileSync(savePath, text, { encoding: 'utf-8' })
      return { ok: true, path: savePath }
    }
    // 兜底：无保存对话框 API 时直接写入下载目录
    const fp = path.join(window.utools.getPath('downloads'), defaultName)
    fs.writeFileSync(fp, text, { encoding: 'utf-8' })
    return { ok: true, path: fp }
  } catch (e) {
    return { ok: false, error: e.message }
  }
}

// 列出目录下的条目（PROPFIND Depth:1），用于多版本备份的列举与清理
function webdavPropfind (url, user, pwd) {
  return new Promise((resolve) => {
    try {
      let u
      try {
        u = new URL(url)
      } catch (e) {
        resolve({ ok: false, error: '地址无效' })
        return
      }
      const secure = u.protocol === 'https:'
      const mod = secure ? require('node:https') : require('node:http')
      const auth = 'Basic ' + Buffer.from((user || '') + ':' + (pwd || '')).toString('base64')
      const body = '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:displayname/><d:getlastmodified/><d:getcontentlength/></d:prop></d:propfind>'
      const headers = {
        Authorization: auth,
        Depth: '1',
        'Content-Type': 'application/xml; charset=utf-8',
        'Content-Length': Buffer.byteLength(body)
      }
      const req = mod.request(
        {
          protocol: u.protocol,
          hostname: u.hostname,
          port: u.port || (secure ? 443 : 80),
          path: u.pathname + u.search,
          method: 'PROPFIND',
          timeout: 20000,
          headers
        },
        (res) => {
          const chunks = []
          res.on('data', (c) => chunks.push(c))
          res.on('end', () => {
            resolve({
              ok: res.statusCode >= 200 && res.statusCode < 300,
              status: res.statusCode,
              xml: Buffer.concat(chunks).toString('utf8')
            })
          })
          res.on('error', (e) => resolve({ ok: false, status: res.statusCode, error: e.message }))
          res.on('aborted', () => resolve({ ok: false, status: res.statusCode, error: '连接中断' }))
        }
      )
      req.on('error', (e) => resolve({ ok: false, error: e.message }))
      req.on('timeout', () => {
        req.destroy()
        resolve({ ok: false, error: '请求超时' })
      })
      if (body) req.write(body)
      req.end()
    } catch (e) {
      resolve({ ok: false, error: e.message })
    }
  })
}

// Base32 解码（RFC 4648），忽略空白 / 等号
function base32Decode (str) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  const clean = String(str).toUpperCase().replace(/[\s=\-]/g, '')
  let bits = 0
  let value = 0
  const out = []
  for (const c of clean) {
    const idx = alphabet.indexOf(c)
    if (idx === -1) continue
    value = (value << 5) | idx
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  return Buffer.from(out)
}

// RFC 6238 TOTP：返回当前动态码
function generateTotp (secret, period, digits, algorithm) {
  if (!secret || !period) return ''
  try {
    const key = base32Decode(secret)
    if (key.length === 0) return ''
    const counter = Math.floor(Date.now() / 1000 / period)
    const msg = Buffer.alloc(8)
    let c = counter
    for (let i = 7; i >= 0; i--) {
      msg[i] = c & 0xff
      c = Math.floor(c / 256)
    }
    const hmac = crypto.createHmac(algorithm || 'sha1', key).update(msg).digest()
    const offset = hmac[hmac.length - 1] & 0x0f
    const bin =
      ((hmac[offset] & 0x7f) << 24) |
      (hmac[offset + 1] << 16) |
      (hmac[offset + 2] << 8) |
      hmac[offset + 3]
    const code = bin % Math.pow(10, digits || 6)
    return String(code).padStart(digits || 6, '0')
  } catch (e) {
    return ''
  }
}

// HTTP GET（支持 3xx 重定向，用于版本检查等远程请求）
function _httpGet (url, maxRedirect) {
  return new Promise((resolve) => {
    let mod
    try {
      mod = url.startsWith('https') ? require('node:https') : require('node:http')
    } catch (e) {
      resolve({ ok: false, error: e.message })
      return
    }
    const req = mod.get(url, { timeout: 10000, headers: { 'User-Agent': 'uTools-Password-Plugin' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume()
        if (maxRedirect > 0) {
          // Location 可能是相对路径，需基于当前 URL 解析
          let next
          try {
            next = new URL(res.headers.location, url).href
          } catch (e) {
            return resolve({ ok: false, error: 'invalid redirect location' })
          }
          return resolve(_httpGet(next, maxRedirect - 1))
        }
        return resolve({ ok: false, error: 'too many redirects' })
      }
      const chunks = []
      res.on('data', (chunk) => chunks.push(chunk))
      res.on('end', () => resolve({ ok: res.statusCode === 200, data: Buffer.concat(chunks).toString('utf8'), status: res.statusCode }))
      res.on('error', (err) => resolve({ ok: false, error: err.message }))
    })
    req.on('error', (err) => resolve({ ok: false, error: err.message }))
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, error: 'timeout' }) })
  })
}

// ---------- 受限文件访问 ----------
// 只处理两类来源：preload 自己弹出的对话框所选路径，或渲染层传入但带
// 明确用途、扩展名白名单与大小上限的路径（uTools 文件/图片匹配）。
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.bmp', '.webp'])
const TEXT_EXTS = new Set(['.json', '.csv', '.txt'])
const MAX_IMAGE_BYTES = 20 * 1024 * 1024
const MAX_TEXT_BYTES = 10 * 1024 * 1024

function fileExt (p) {
  return path.extname(String(p || '')).toLowerCase()
}

function readLimited (filePath, allowedExts, maxBytes) {
  if (!filePath || typeof filePath !== 'string') return { ok: false, error: '路径无效' }
  if (!allowedExts.has(fileExt(filePath))) return { ok: false, error: '不支持的文件类型' }
  let size = -1
  try { size = fs.statSync(filePath).size } catch (e) { return { ok: false, error: '文件不存在或不可读' } }
  if (size > maxBytes) return { ok: false, error: '文件过大' }
  try {
    return { ok: true, buf: fs.readFileSync(filePath) }
  } catch (e) {
    return { ok: false, error: e.message }
  }
}

function imageMime (p) {
  return {
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
    '.gif': 'image/gif', '.bmp': 'image/bmp', '.webp': 'image/webp'
  }[fileExt(p)] || ''
}

function imageToDataUrl (filePath) {
  const r = readLimited(filePath, IMAGE_EXTS, MAX_IMAGE_BYTES)
  if (!r.ok) return r
  return { ok: true, dataUrl: `data:${imageMime(filePath)};base64,${r.buf.toString('base64')}` }
}

function textFromFile (filePath) {
  const r = readLimited(filePath, TEXT_EXTS, MAX_TEXT_BYTES)
  if (!r.ok) return r
  return { ok: true, text: r.buf.toString('utf8') }
}

function pickImageDataUrl () {
  const files = window.utools.showOpenDialog({
    title: '选择二维码 / Data Matrix 图片',
    properties: ['openFile'],
    filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp'] }]
  })
  if (!files || !files[0]) return { ok: false, canceled: true }
  return imageToDataUrl(files[0])
}

function pickTextFile () {
  const files = window.utools.showOpenDialog({
    title: '导入密码（JSON 备份 / 浏览器 CSV）',
    properties: ['openFile'],
    filters: [{ name: '密码文件（JSON / CSV）', extensions: ['json', 'csv', 'txt'] }]
  })
  if (!files || !files[0]) return { ok: false, canceled: true }
  return textFromFile(files[0])
}

function saveTextWithDialog (defaultName, text, kind) {
  const ext = kind === 'csv' ? 'csv' : (kind === 'json' ? 'json' : 'txt')
  const title = ext === 'csv' ? '导出浏览器密码 CSV' : (ext === 'json' ? '导出密码备份' : '保存文字')
  const savePath = window.utools.showSaveDialog({
    title,
    defaultPath: path.join(window.utools.getPath('downloads'), String(defaultName || ('export-' + Date.now() + '.' + ext))),
    buttonLabel: '保存',
    filters: [{ name: ext.toUpperCase(), extensions: [ext] }]
  })
  if (!savePath) return { ok: false, canceled: true }
  try {
    fs.writeFileSync(savePath, String(text), { encoding: 'utf-8' })
    return { ok: true, path: savePath }
  } catch (e) {
    return { ok: false, error: e.message }
  }
}

function saveImageWithDialog (defaultName, dataUrl) {
  const m = /^data:image\/([a-z]{1,20});base64,/i.exec(String(dataUrl || ''))
  if (!m) return { ok: false, error: '图片数据无效' }
  const savePath = window.utools.showSaveDialog({
    title: '保存图片',
    defaultPath: path.join(window.utools.getPath('downloads'), String(defaultName || ('image-' + Date.now() + '.png'))),
    buttonLabel: '保存',
    filters: [{ name: 'PNG', extensions: ['png'] }]
  })
  if (!savePath) return { ok: false, canceled: true }
  try {
    fs.writeFileSync(savePath, String(dataUrl).substring(m[0].length), { encoding: 'base64' })
    return { ok: true, path: savePath }
  } catch (e) {
    return { ok: false, error: e.message }
  }
}

// 版本检查：固定官方地址，不接受渲染层传入的任意 URL
const VERSION_URL = 'https://raw.githubusercontent.com/Berge520/uTools_password/refs/heads/main/package.json'
async function checkLatestVersion () {
  let r
  try {
    r = await _httpGet(VERSION_URL, 3)
  } catch (e) {
    return { ok: false, error: e.message }
  }
  if (!r.ok) return { ok: false, error: '请求失败' }
  return { ok: true, text: r.data }
}

// 通过 window 对象向渲染进程注入 nodejs 能力
window.services = {
  // ---- 受限文件访问（对话框选择 + 类型/大小校验）----
  pickImageDataUrl () {
    return pickImageDataUrl()
  },
  readMatchedImage (filePath) {
    return imageToDataUrl(filePath)
  },
  pickTextFile () {
    return pickTextFile()
  },
  readMatchedTextFile (filePath) {
    return textFromFile(filePath)
  },
  saveTextWithDialog (defaultName, text, kind) {
    return saveTextWithDialog(defaultName, text, kind)
  },
  saveImageWithDialog (defaultName, dataUrl) {
    return saveImageWithDialog(defaultName, dataUrl)
  },
  checkLatestVersion () {
    return checkLatestVersion()
  },

  // AES-256-GCM 加密
  encryptData (plaintext, password) {
    return encryptData(plaintext, password)
  },

  // AES-256-GCM 解密
  decryptData (blob, password) {
    return decryptData(blob, password)
  },

  // 派生密钥（base64）用于宽限期自动解锁
  deriveKeyBase64 (password, saltBase64, iterations) {
    return deriveKeyBase64(password, saltBase64, iterations)
  },

  // 使用已派生密钥加密
  encryptDataWithKey (plaintext, saltBase64, keyBase64, iterations) {
    return encryptDataWithKey(plaintext, saltBase64, keyBase64, iterations)
  },

  // 直接使用已派生密钥解密
  decryptDataWithKey (blob, keyBase64) {
    return decryptDataWithKey(blob, keyBase64)
  },

  // ---- 会话密钥文件（宽限期自动解锁，仅本地，不同步）----
  sessionPath () {
    return path.join(localDataDir(), 'password_vault_session.json')
  },
  storeSession (obj) {
    const fp = path.join(localDataDir(), 'password_vault_session.json')
    fs.writeFileSync(fp, JSON.stringify(obj || {}), { encoding: 'utf-8' })
  },
  readSession () {
    const fp = path.join(localDataDir(), 'password_vault_session.json')
    try {
      return JSON.parse(fs.readFileSync(fp, { encoding: 'utf-8' }))
    } catch (e) {
      return null
    }
  },
  clearSession () {
    const fp = path.join(localDataDir(), 'password_vault_session.json')
    try {
      fs.unlinkSync(fp)
    } catch (e) {}
  },

  // ---- WebDAV ----
  webdavPut (url, user, pwd, text) {
    return webdavPut(url, user, pwd, text)
  },
  webdavGet (url, user, pwd) {
    return webdavGet(url, user, pwd)
  },
  webdavDelete (url, user, pwd) {
    return webdavDelete(url, user, pwd)
  },
  webdavMkcol (url, user, pwd) {
    return webdavMkcol(url, user, pwd)
  },
  webdavPropfind (url, user, pwd) {
    return webdavPropfind(url, user, pwd)
  },
  sha256 (text) {
    return sha256(text)
  },
  saveFileDialog (defaultName, text) {
    return saveFileDialog(defaultName, text)
  },

  // 生成 TOTP 动态码
  generateTotp (secret, period, digits, algorithm) {
    return generateTotp(secret, period, digits, algorithm)
  },

  // ---- 本地文件存储（关闭云端同步时使用，不会随 uTools 同步）----
  localDataFilePath () {
    return path.join(localDataDir(), 'password_vault_local.json')
  },

  storeLocalData (text) {
    const fp = path.join(localDataDir(), 'password_vault_local.json')
    fs.writeFileSync(fp, text, { encoding: 'utf-8' })
    return fp
  },

  readLocalData () {
    const fp = path.join(localDataDir(), 'password_vault_local.json')
    try {
      return fs.readFileSync(fp, { encoding: 'utf-8' })
    } catch (e) {
      return ''
    }
  },

  removeLocalData () {
    const fp = path.join(localDataDir(), 'password_vault_local.json')
    try {
      fs.unlinkSync(fp)
    } catch (e) {}
  },

  // ---- WiFi 密码（跨平台：Windows netsh / macOS 钥匙串 / Linux nmcli）----
  async listWifiProfiles () {
    return listWifiProfilesAsync()
  },

  async getWifiPassword (name) {
    return getWifiPasswordAsync(name)
  },

  wifiPlatform () {
    return IS_WIN ? 'windows' : IS_MAC ? 'macos' : IS_LINUX ? 'linux' : 'unknown'
  },

  shellAvailable () {
    return !!execSync
  },

  shellError () {
    return shellErr || ''
  },

  // ---- 剪贴板读取（Electron clipboard；不可用时返回空串）----
  readClipboardText () {
    try {
      const { clipboard } = require('electron')
      return clipboard.readText() || ''
    } catch (e) {
      return ''
    }
  },

  // 读取剪贴板图片，返回 PNG data URL；无图片返回空串
  readClipboardImage () {
    try {
      const { clipboard } = require('electron')
      const img = clipboard.readImage()
      if (img && !img.isEmpty()) return img.toDataURL()
      return ''
    } catch (e) {
      return ''
    }
  }
}
