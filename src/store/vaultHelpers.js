// 保险库纯工具函数：无副作用、不依赖响应式状态，便于独立测试与复用。

export function generateId () {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
}

// 生成可跨上下文克隆的纯对象（Vue 响应式代理不能被 structuredClone，须先转纯数据）。
// 条目/分组均为原始类型字段，浅拷贝即可，避免对全量数据做 JSON 序列化深拷贝（大库卡顿主因）。
export function toPlain (value) {
  if (Array.isArray(value)) return value.map((v) => (v && typeof v === 'object' ? { ...v } : v))
  if (value && typeof value === 'object') return { ...value }
  return value
}

export function blobBytes (blob) {
  try {
    return new TextEncoder().encode(JSON.stringify(blob)).length
  } catch (e) {
    return 0
  }
}

// 分组摊平成带深度的列表（用于选择器/展示），保持树的先序顺序。
export function flattenGroups (groups) {
  const list = []
  const walk = (parentId, depth) => {
    groups.filter((g) => (g.parentId || null) === parentId).forEach((g) => {
      list.push({ id: g.id, name: g.name, depth })
      walk(g.id, depth + 1)
    })
  }
  walk(null, 0)
  return list
}
