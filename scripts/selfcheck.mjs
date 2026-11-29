#!/usr/bin/env node
// uTools 提交审核前静态自查：只读扫描 dist 发行包，输出「必须整改 / 建议整改」。
// 与 tests/dist-artifacts.test.mjs 互补：这里查外部脚本、eval、硬编码密钥、
// 同步库用途、剪贴板轮询等静态特征。不执行插件代码，不联网。
import path from 'node:path'
import fs from 'node:fs'
import crypto from 'node:crypto'

const DIST = path.resolve(process.cwd(), 'dist')
const must = []
const suggest = []

function walk (dir) {
  if (!fs.existsSync(dir)) return []
  const out = []
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, d.name)
    if (d.isDirectory()) out.push(...walk(p))
    else out.push(p)
  }
  return out
}
const rel = p => path.relative(DIST, p).replace(/\\/g, '/')

if (!fs.existsSync(path.join(DIST, 'plugin.json'))) {
  console.log('未找到 dist/plugin.json，请先 npm run build。')
  process.exit(0)
}

const files = walk(DIST)
const jsFiles = files.filter(p => /\.(js|mjs)$/i.test(p))
const htmlFiles = files.filter(p => /\.html$/i.test(p))
const read = p => fs.readFileSync(p, 'utf8')

// ---- 必须整改 ----
// 1. 外部脚本引用
for (const f of htmlFiles) {
  if (/<script[^>]+src=["']https?:\/\//i.test(read(f))) {
    must.push(`${rel(f)} 引用了外部 <script src>，运行时加载远程代码`)
  }
}
// 2. eval / new Function
for (const f of jsFiles) {
  const t = read(f)
  if (/(^|[^.])\beval\s*\(|new\s+Function\s*\(/.test(t)) {
    must.push(`${rel(f)} 使用 eval/new Function，需确认未执行远程内容`)
  }
}
// 3. 硬编码密钥 / token（粗扫，排除明显占位）
const secretRe = /(api[_-]?key|secret|token|password)\s*[:=]\s*['"][^'"]{12,}['"]/gi
for (const f of jsFiles) {
  const t = read(f)
  let m
  while ((m = secretRe.exec(t))) {
    if (/example|placeholder|your|xxx|dummy/i.test(m[0])) continue
    must.push(`${rel(f)} 疑似硬编码密钥：${m[0].slice(0, 60)}`)
  }
}
// 4. 默认 logo
try {
  const cfg = JSON.parse(read(path.join(DIST, 'plugin.json')))
  const logo = path.join(DIST, cfg.logo || 'logo.png')
  if (fs.existsSync(logo)) {
    const h = crypto.createHash('sha256').update(fs.readFileSync(logo)).digest('hex')
    if (h === 'c4a8ac6e06310f40e2512d44f5eace46376351f769ac689519a8ff486c18fe62') {
      must.push('logo.png 仍是 uTools 默认图标')
    }
  }
} catch (e) {
  must.push('plugin.json 解析失败：' + e.message)
}

// ---- 建议整改 ----
// 同步库写入用途（日志 / 缓存 / 索引）
for (const f of jsFiles) {
  const t = read(f)
  if (/utools\.(db|dbStorage)\.setItem/.test(t)) {
    const hit = t.match(/.{0,40}utools\.(db|dbStorage)\.setItem.{0,60}/)
    suggest.push(`${rel(f)} 写入同步数据库，确认内容是业务数据而非日志/缓存：${hit ? hit[0].slice(0, 100) : ''}`)
  }
}
// 剪贴板轮询
for (const f of jsFiles) {
  const t = read(f)
  if (/setInterval/.test(t) && /clipboard|readClipboard/i.test(t)) {
    suggest.push(`${rel(f)} 同时出现 setInterval 与剪贴板读取，确认不是持续监听`)
  }
}

const name = (() => {
  try { return JSON.parse(read(path.join(DIST, 'plugin.json'))).features?.[0]?.cmds?.[0] || '插件' } catch { return '插件' }
})()

console.log(`「${name}」静态自查结果：${must.length ? '需要修改后再提交' : '可以提交'}`)
if (must.length) {
  console.log('\n必须整改')
  must.forEach((x, i) => console.log(`${i + 1}. ${x}`))
}
if (suggest.length) {
  console.log('\n建议整改')
  suggest.forEach((x, i) => console.log(`${i + 1}. ${x}`))
}
console.log('\n说明：自查结果仅供参考，最终以官方审核为准。')
process.exit(must.length ? 1 : 0)
