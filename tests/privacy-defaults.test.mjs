import { test } from 'node:test'
import assert from 'node:assert/strict'
import { KEY, A, plainBlob, encBlob, freshVault } from './helpers.mjs'

// 商店审核「必须整改」1+2：默认仅本机；明文数据永不上云。

test('全新安装默认仅本机（同步关闭）', async () => {
  const { v } = await freshVault({})
  await v.initialize()
  assert.equal(v.store.syncEnabled, false)
})

test('老用户（无开关且云端已有数据）保持同步', async () => {
  const { env, v } = await freshVault({ db: { [KEY]: encBlob('pw', A) } })
  await v.initialize()
  assert.equal(v.store.syncEnabled, true, '无开关且云端有数据的老用户应保持同步')
  assert.equal(env.ls.get('password_vault_sync'), '1', '应写入开关避免下次判定漂移')
})

test('显式关闭过同步的用户保持关闭', async () => {
  const { v } = await freshVault({ db: { [KEY]: encBlob('pw', A) }, ls: { password_vault_sync: '0' } })
  await v.initialize()
  assert.equal(v.store.syncEnabled, false)
})

test('明文数据永不写入 uTools 云端', async () => {
  const { env, v } = await freshVault({ ls: { password_vault_sync: '1' } })
  await v.initialize()
  v.addEntries([{ title: 'plain', password: 'p1' }])
  assert.equal(env.dbStore.has(KEY), false, '明文不得进入 dbStorage')
  assert.ok(env.file && env.file.includes('plain'), '明文应写入本地文件')
  assert.equal(v.store.syncEnabled, false, '明文模式应自动关闭同步')
})

test('云端遗留明文迁移到本地并移除云端副本', async () => {
  const { env, v } = await freshVault({ db: { [KEY]: plainBlob(A) } })
  await v.initialize()
  assert.deepEqual(v.store.entries, A)
  assert.ok(env.file && env.file.includes('"a"'), '应写入本地文件')
  assert.equal(env.dbStore.has(KEY), false, '云端明文必须移除')
  assert.equal(v.store.syncEnabled, false)
})

test('关闭主密码后转为仅本地明文且同步关闭', async () => {
  const { env, v } = await freshVault({ db: { [KEY]: encBlob('pw', A) }, ls: { password_vault_sync: '1' } })
  await v.initialize()
  assert.equal(v.unlock('pw').ok, true)
  assert.equal(v.disableMasterPassword('pw').ok, true)
  assert.equal(v.store.syncEnabled, false)
  assert.ok(env.file && env.file.includes('"a"'), '明文写入本地文件')
  const dbBlob = env.dbStore.get(KEY)
  assert.equal(dbBlob.mode, 'encrypted', '云端不得出现明文')
})

test('明文模式下开启同步被拒绝', async () => {
  const { v } = await freshVault({})
  await v.initialize()
  assert.equal(v.store.secured, false)
  const res = v.setSyncEnabled(true)
  assert.equal(res.ok, false)
  assert.equal(v.store.syncEnabled, false)
})

test('加密模式下同步仍正常写入云端（回归守卫）', async () => {
  const { env, v } = await freshVault({ db: { [KEY]: encBlob('pw', A) } })
  await v.initialize()
  assert.equal(v.unlock('pw').ok, true)
  v.addEntries([{ title: 't', password: 'p' }])
  assert.equal(env.dbStore.has(KEY), true)
  assert.equal(env.dbStore.get(KEY).mode, 'encrypted')
})

test('会话密钥有效期最长 5 分钟（即使自动锁定设得更长）', async () => {
  const { env, v } = await freshVault({
    db: { [KEY]: encBlob('pw', A) },
    ls: { password_autolock: '30' }
  })
  await v.initialize()
  assert.equal(v.unlock('pw').ok, true)
  assert.ok(env.session && env.session.expireAt, '应写入会话')
  const ttl = env.session.expireAt - Date.now()
  assert.ok(ttl <= 5 * 60000 + 2000, '会话有效期应被限制在 5 分钟内，实际 ' + Math.round(ttl / 1000) + 's')
})
