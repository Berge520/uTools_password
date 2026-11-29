// SHA-256 十六进制摘要（WebCrypto），用于备份完整性校验。
// 放在渲染层执行，preload 不再提供哈希能力。
export async function sha256Hex (text) {
  const bytes = new TextEncoder().encode(String(text))
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}
