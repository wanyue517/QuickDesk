import { ref } from 'vue'
import { isTauriRuntime } from './bridge'
import { useDataStore } from '@/stores/useDataStore'

export interface AvailableUpdateInfo {
  version: string
  currentVersion: string
  date?: string
  body?: string
}

export type UpdaterStatus =
  | 'idle'
  | 'checking'
  | 'up_to_date'
  | 'available'
  | 'downloading'
  | 'installing'
  | 'error'

export const updaterStatus = ref<UpdaterStatus>('idle')
export const availableUpdate = ref<AvailableUpdateInfo | null>(null)
export const downloadProgress = ref<number>(0) // 0..100
export const updaterError = ref<string | null>(null)

// Hold active Tauri Update handle in memory for in-place install
let pendingUpdateHandle: {
  version: string
  currentVersion: string
  date?: string
  body?: string
  downloadAndInstall: (
    onEvent?: (event: { event: string; data?: { contentLength?: number; chunkLength?: number } }) => void
  ) => Promise<void>
} | null = null

let activeCheck: Promise<AvailableUpdateInfo | null> | null = null
export function checkForAppUpdate(silent = false): Promise<AvailableUpdateInfo | null> {
  if (updaterStatus.value === 'downloading' || updaterStatus.value === 'installing') return Promise.resolve(null)
  if (activeCheck) return activeCheck
  activeCheck = performCheck(silent).finally(() => { activeCheck = null })
  return activeCheck
}

async function performCheck(silent: boolean): Promise<AvailableUpdateInfo | null> {
  if (!isTauriRuntime()) {
    if (!silent) {
      updaterStatus.value = 'error'
      updaterError.value = '浏览器预览模式不支持自动更新，请在 Windows 客户端中使用'
    }
    return null
  }

  updaterStatus.value = 'checking'
  updaterError.value = null

  try {
    const { check } = await import('@tauri-apps/plugin-updater')
    const update = await check({ timeout: 15000 })
    if (update) {
      pendingUpdateHandle = update
      const info: AvailableUpdateInfo = {
        version: update.version,
        currentVersion: update.currentVersion,
        date: update.date,
        body: update.body,
      }
      availableUpdate.value = info
      updaterStatus.value = 'available'
      return info
    }
    pendingUpdateHandle = null
    availableUpdate.value = null
    updaterStatus.value = 'up_to_date'
    return null
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err)
    const lower = raw.toLowerCase()
    if (!silent) {
      if (lower.includes('404') || lower.includes('not found') || lower.includes('could not fetch a valid release json')) {
        updaterStatus.value = availableUpdate.value ? 'available' : 'error'
        updaterError.value = '更新清单不可用，请稍后重试'
      } else if (lower.includes('signature') || lower.includes('pubkey')) {
        updaterStatus.value = 'error'
        updaterError.value = '更新包签名校验失败，请确认发布密钥一致'
      } else {
        updaterStatus.value = 'error'
        updaterError.value = `无法连接 GitHub 更新源（${raw}），请检查网络或代理`
      }
    } else {
      updaterStatus.value = availableUpdate.value ? 'available' : 'error'
      updaterError.value = `自动检查更新失败（${raw}），稍后将自动重试`
    }
    return null
  }
}

export async function downloadAndInstallUpdate(): Promise<boolean> {
  if (!isTauriRuntime() || !pendingUpdateHandle || updaterStatus.value === 'downloading' || updaterStatus.value === 'installing') {
    return false
  }

  updaterStatus.value = 'downloading'
  downloadProgress.value = 0
  updaterError.value = null

  let downloadedBytes = 0
  let totalBytes = 0

  try {
    const dataStore = useDataStore()
    await dataStore.persistNow()
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke('backup_before_update')
    await pendingUpdateHandle.downloadAndInstall((event) => {
      if (event.event === 'Started') {
        totalBytes = event.data?.contentLength ?? 0
        downloadedBytes = 0
        downloadProgress.value = 0
      } else if (event.event === 'Progress') {
        downloadedBytes += event.data?.chunkLength ?? 0
        if (totalBytes > 0) {
          downloadProgress.value = Math.min(100, Math.round((downloadedBytes / totalBytes) * 100))
        }
      } else if (event.event === 'Finished') {
        downloadProgress.value = 100
        updaterStatus.value = 'installing'
      }
    })

    const { relaunch } = await import('@tauri-apps/plugin-process')
    await relaunch()
    return true
  } catch (err) {
    updaterStatus.value = 'error'
    updaterError.value = err instanceof Error ? err.message : '下载或安装更新失败'
    return false
  }
}
