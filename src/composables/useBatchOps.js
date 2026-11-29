import { ref, computed } from 'vue'
import { store, deleteEntries, moveEntries } from '../store/vault'
import { copyText } from '../utils/clipboard'
import { showToast } from '../utils/toast'

// 批量管理模式：多选、全选/反选、批量复制/删除/移动。
// filtered 与 confirmState 由组件传入（confirmState 与单条删除等共用）。
export function useBatchOps (filtered, confirmState) {
  const batchMode = ref(false)
  const selectedIds = ref({})      // id -> true
  const moveMenuOpen = ref(false)
  const moveMenuRef = ref(null)

  const selectedCount = computed(() => Object.keys(selectedIds.value).length)
  const hasSelection = computed(() => selectedCount.value > 0)

  function enterBatch () {
    batchMode.value = true
    selectedIds.value = {}
    moveMenuOpen.value = false
  }

  function exitBatch () {
    batchMode.value = false
    selectedIds.value = {}
    moveMenuOpen.value = false
  }

  function toggleSelect (id) {
    if (selectedIds.value[id]) delete selectedIds.value[id]
    else selectedIds.value[id] = true
  }

  function selectAllVisible () {
    filtered.value.forEach((e) => { selectedIds.value[e.id] = true })
  }

  function invertVisible () {
    filtered.value.forEach((e) => {
      if (selectedIds.value[e.id]) delete selectedIds.value[e.id]
      else selectedIds.value[e.id] = true
    })
  }

  function batchCopy () {
    const list = store.entries.filter((e) => selectedIds.value[e.id])
    if (!list.length) return
    const lines = list.map((e) => `${e.title || ''}\t${e.username || ''}\t${e.password || ''}\t${e.url || ''}`)
    copyText(lines.join('\n'), { label: ` ${list.length} 条（标题/账号/密码/网址）` })
  }

  function batchDelete () {
    const ids = Object.keys(selectedIds.value)
    if (!ids.length) return
    confirmState.value = {
      open: true,
      title: '删除所选',
      message: `确定删除选中的 ${ids.length} 条密码？此操作不可恢复。`,
      confirmText: '删除',
      danger: true,
      onConfirm: () => {
        deleteEntries(ids)
        showToast(`已删除 ${ids.length} 条`)
        exitBatch()
      }
    }
  }

  function batchMoveTo (groupId) {
    const ids = Object.keys(selectedIds.value)
    if (!ids.length) return
    moveEntries(ids, groupId)
    showToast(`已移动 ${ids.length} 条`)
    moveMenuOpen.value = false
    exitBatch()
  }

  function onDocClickMoveMenu (e) {
    if (moveMenuOpen.value && moveMenuRef.value && !moveMenuRef.value.contains(e.target)) {
      moveMenuOpen.value = false
    }
  }

  return {
    batchMode, selectedIds, moveMenuOpen, moveMenuRef,
    selectedCount, hasSelection,
    enterBatch, exitBatch, toggleSelect, selectAllVisible, invertVisible,
    batchCopy, batchDelete, batchMoveTo, onDocClickMoveMenu
  }
}
