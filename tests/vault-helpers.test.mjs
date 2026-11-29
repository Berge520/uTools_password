import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateId, toPlain, blobBytes, flattenGroups } from '../src/store/vaultHelpers.js'

test('generateId 生成非空且带随机性的字符串', () => {
  const a = generateId()
  const b = generateId()
  assert.ok(typeof a === 'string' && a.length > 6)
  assert.notEqual(a, b)
})

test('toPlain 浅拷贝数组与对象，透传原始值', () => {
  const src = [{ id: 1, name: 'a' }, { id: 2 }]
  const out = toPlain(src)
  assert.deepEqual(out, src)
  assert.notEqual(out[0], src[0], '元素应是新对象，断开响应式代理')
  assert.equal(toPlain(5), 5)
  assert.equal(toPlain('x'), 'x')
})

test('blobBytes 计算序列化后的 UTF-8 字节数', () => {
  assert.ok(blobBytes({ a: 1 }) > 0)
  assert.ok(blobBytes({ 中文: '值' }) >= '中文'.length)
})

test('flattenGroups 按树先序摊平并标注深度', () => {
  const groups = [
    { id: 'a', name: 'A', parentId: null },
    { id: 'b', name: 'B', parentId: 'a' },
    { id: 'c', name: 'C', parentId: 'b' },
    { id: 'd', name: 'D', parentId: null }
  ]
  assert.deepEqual(flattenGroups(groups), [
    { id: 'a', name: 'A', depth: 0 },
    { id: 'b', name: 'B', depth: 1 },
    { id: 'c', name: 'C', depth: 2 },
    { id: 'd', name: 'D', depth: 0 }
  ])
})
