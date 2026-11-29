import { ref, computed } from 'vue'
import { store } from '../store/vault'
import { pref } from '../store/pref'
import {
  cloud, saveCloud, testConnection, backupNow, restoreNow,
  previewRemote, listRemoteBackups, exportLocal
} from '../store/cloud'
import { showToast } from '../utils/toast'

// WebDAV 云备份面板的全部状态与逻辑。
// onRestored：恢复成功后的回调（父组件通常据此关闭设置弹层）。
// loadCloud 由外层 onMounted 统一调用，cloud 是模块级单例，这里直接读。
export function useWebDav (onRestored) {
  const webdavBusy = ref(false)
  const webdavMsg = ref('')
  const webdavInsecure = computed(() => /^http:\/\//i.test(String(cloud.url || '').trim()))
  const restoreConfirm = ref(false)
  const backupConfirm = ref(false)
  const restorePreview = ref(null)
  const restoreList = ref([])
  const restoreSelecting = ref(false)
  const selectedBackup = ref(null)

  function toggleCloud () {
    if (pref.offlineMode) {
      showToast('离线模式下云备份已停用，请先关闭离线模式')
      return
    }
    cloud.enabled = !cloud.enabled
    saveCloud()
    webdavMsg.value = ''
  }

  async function onWebdavTest () {
    saveCloud()
    webdavBusy.value = true
    webdavMsg.value = ''
    try {
      const r = await testConnection()
      webdavMsg.value = r.ok ? '✅ 连接成功' : ('❌ ' + (r.error || '失败'))
    } catch (e) {
      webdavMsg.value = '❌ ' + (e && e.message ? e.message : '连接失败')
    } finally {
      webdavBusy.value = false
    }
  }

  function onWebdavBackupClick () {
    if (!store.secured) {
      backupConfirm.value = true
      webdavMsg.value = ''
      return
    }
    onWebdavBackup()
  }

  async function onWebdavBackup () {
    backupConfirm.value = false
    webdavBusy.value = true
    webdavMsg.value = ''
    try {
      const r = await backupNow()
      if (!r.ok) {
        webdavMsg.value = '❌ ' + (r.error || '失败')
      } else if (r.plain) {
        webdavMsg.value = '✅ 备份成功（数据为明文，未加密上传；云端已保留最近 ' + (r.kept || 3) + ' 份）'
      } else {
        webdavMsg.value = '✅ 备份成功（已加密上传；云端已保留最近 ' + (r.kept || 3) + ' 份）'
      }
    } catch (e) {
      webdavMsg.value = '❌ ' + (e && e.message ? e.message : '备份失败')
    } finally {
      webdavBusy.value = false
    }
  }

  async function openRestoreConfirm () {
    webdavMsg.value = ''
    restoreConfirm.value = true
    restoreSelecting.value = true
    restorePreview.value = null
    selectedBackup.value = null
    webdavBusy.value = true
    try {
      const r = await listRemoteBackups()
      if (!r.ok) {
        restoreConfirm.value = false
        webdavMsg.value = '❌ ' + (r.error || '失败')
      } else if (!r.backups.length) {
        restoreConfirm.value = false
        webdavMsg.value = '❌ 云端暂无备份'
      } else {
        restoreList.value = r.backups
      }
    } catch (e) {
      restoreConfirm.value = false
      webdavMsg.value = '❌ ' + (e && e.message ? e.message : '读取备份列表失败')
    } finally {
      webdavBusy.value = false
    }
  }

  async function selectBackup (name) {
    webdavBusy.value = true
    try {
      const r = await previewRemote(name)
      if (!r.ok) {
        webdavMsg.value = '❌ ' + (r.error || '失败')
        return
      }
      selectedBackup.value = name
      restorePreview.value = r
      restoreSelecting.value = false
    } catch (e) {
      webdavMsg.value = '❌ ' + (e && e.message ? e.message : '读取备份失败')
    } finally {
      webdavBusy.value = false
    }
  }

  function backToList () {
    restoreSelecting.value = true
    restorePreview.value = null
    selectedBackup.value = null
  }

  async function onWebdavRestore () {
    restoreConfirm.value = false
    webdavBusy.value = true
    webdavMsg.value = ''
    try {
      const r = await restoreNow(selectedBackup.value)
      webdavMsg.value = r.ok ? ('✅ 已从云端恢复' + (r.encrypted ? '（加密数据，需输入主密码）' : '')) : ('❌ ' + (r.error || '失败'))
      if (r.ok && typeof onRestored === 'function') onRestored()
    } catch (e) {
      webdavMsg.value = '❌ ' + (e && e.message ? e.message : '恢复失败')
    } finally {
      webdavBusy.value = false
    }
  }

  async function onWebdavExport () {
    webdavBusy.value = true
    webdavMsg.value = ''
    try {
      const r = await exportLocal()
      if (r.ok) {
        webdavMsg.value = '✅ 已导出到本地：' + r.path
      } else if (!r.canceled) {
        webdavMsg.value = '❌ ' + (r.error || '导出失败')
      }
    } catch (e) {
      webdavMsg.value = '❌ ' + (e && e.message ? e.message : '导出失败')
    } finally {
      webdavBusy.value = false
    }
  }

  return {
    webdavBusy, webdavMsg, webdavInsecure,
    restoreConfirm, backupConfirm, restorePreview, restoreList, restoreSelecting, selectedBackup,
    toggleCloud, onWebdavTest, onWebdavBackupClick, onWebdavBackup,
    openRestoreConfirm, selectBackup, backToList, onWebdavRestore, onWebdavExport
  }
}
