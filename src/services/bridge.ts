import type { WindowMode } from '@/types/models'

/**
 * Tauri 2 IPC bridge with graceful browser/test fallback.
 * Web UI never claims to fake native OS capabilities when running outside Tauri.
 */

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

const WINDOW_SIZES: Record<WindowMode, { width: number; height: number }> = {
  W01: { width: 800, height: 500 },
  W03: { width: 1100, height: 520 },
  W04: { width: 800, height: 500 },
  W05: { width: 800, height: 500 },
}

async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke<T>(cmd, args)
}

export const nativeBridge = {
  isNative(): boolean {
    return isTauriRuntime()
  },

  async setWindowMode(mode: WindowMode): Promise<void> {
    if (!isTauriRuntime()) return
    const size = WINDOW_SIZES[mode]
    try {
      await tauriInvoke('set_window_size_mode', {
        mode,
        width: size.width,
        height: size.height,
      })
    } catch {
      // Fallback to direct window API if custom command unavailable
      try {
        const { getCurrentWindow, LogicalSize } = await import('@tauri-apps/api/window')
        await getCurrentWindow().setSize(new LogicalSize(size.width, size.height))
      } catch {
        // ignore in unsupported environment
      }
    }
  },

  async setAlwaysOnTop(pinned: boolean): Promise<boolean> {
    if (!isTauriRuntime()) return pinned
    try {
      const { getCurrentWindow } = await import('@tauri-apps/api/window')
      await getCurrentWindow().setAlwaysOnTop(pinned)
      return pinned
    } catch {
      return false
    }
  },

  async hideWindow(): Promise<void> {
    if (!isTauriRuntime()) return
    try {
      const { getCurrentWindow } = await import('@tauri-apps/api/window')
      await getCurrentWindow().hide()
    } catch {
      // ignore
    }
  },

  async startDragging(): Promise<void> {
    if (!isTauriRuntime()) return
    try {
      const { getCurrentWindow } = await import('@tauri-apps/api/window')
      await getCurrentWindow().startDragging()
    } catch {
      // ignore
    }
  },

  async writeClipboardText(text: string): Promise<boolean> {
    if (isTauriRuntime()) {
      try {
        await tauriInvoke('write_clipboard_text', { text })
        return true
      } catch {
        // fall through to navigator clipboard
      }
    }
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text)
        return true
      } catch {
        return false
      }
    }
    return false
  },

  async readClipboardText(): Promise<string | null> {
    if (isTauriRuntime()) {
      try {
        return await tauriInvoke<string | null>('read_clipboard_text')
      } catch {
        return null
      }
    }
    if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
      try {
        return await navigator.clipboard.readText()
      } catch {
        return null
      }
    }
    return null
  },

  async registerShortcut(id: string, accelerator: string): Promise<{ ok: boolean; error?: string }> {
    if (!isTauriRuntime()) {
      return { ok: true }
    }
    try {
      await tauriInvoke('register_global_shortcut', { id, accelerator })
      return { ok: true }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  },

  async setAutostart(enabled: boolean): Promise<{ ok: boolean; error?: string }> {
    if (!isTauriRuntime()) {
      return { ok: true }
    }
    try {
      await tauriInvoke('set_autostart', { enabled })
      return { ok: true }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  },

  async sendSystemNotification(title: string, body: string): Promise<{ ok: boolean; reason?: string }> {
    if (isTauriRuntime()) {
      try {
        await tauriInvoke('send_reminder_notification', { title, body })
        return { ok: true }
      } catch (err) {
        return { ok: false, reason: err instanceof Error ? err.message : String(err) }
      }
    }
    if (typeof window !== 'undefined' && 'Notification' in window) {
      if (Notification.permission === 'granted') {
        new Notification(title, { body })
        return { ok: true }
      }
      if (Notification.permission !== 'denied') {
        const perm = await Notification.requestPermission()
        if (perm === 'granted') {
          new Notification(title, { body })
          return { ok: true }
        }
      }
      return { ok: false, reason: '系统通知权限未开启' }
    }
    return { ok: false, reason: '当前运行环境不支持系统通知' }
  },

  /**
   * AI API key storage:
   * - In Tauri: stored in Windows Credential Manager / DPAPI via Rust command.
   * - Never exported in backups, never logged, never stored in plain settings JSON.
   */
  async saveAiApiKey(apiKey: string): Promise<void> {
    if (isTauriRuntime()) {
      await tauriInvoke('save_ai_api_key', { apiKey })
      return
    }
    // Session-only memory/sessionStorage fallback in browser preview (never localStorage export)
    if (typeof sessionStorage !== 'undefined') {
      if (apiKey.trim()) {
        sessionStorage.setItem('qd_ai_key_session', apiKey.trim())
      } else {
        sessionStorage.removeItem('qd_ai_key_session')
      }
    }
  },

  async hasAiApiKey(): Promise<boolean> {
    if (isTauriRuntime()) {
      try {
        return await tauriInvoke<boolean>('has_ai_api_key')
      } catch {
        return false
      }
    }
    if (typeof sessionStorage !== 'undefined') {
      return Boolean(sessionStorage.getItem('qd_ai_key_session'))
    }
    return false
  },

  async getAiApiKeyForRequest(): Promise<string | null> {
    if (isTauriRuntime()) {
      try {
        return await tauriInvoke<string | null>('get_ai_api_key_internal')
      } catch {
        return null
      }
    }
    if (typeof sessionStorage !== 'undefined') {
      return sessionStorage.getItem('qd_ai_key_session')
    }
    return null
  },

  async saveServiceKey(profileId: string, apiKey: string): Promise<void> {
    if (!isTauriRuntime()) throw new Error('请在桌面客户端配置密钥')
    await tauriInvoke('save_service_key', { profileId, apiKey })
  },
  async hasServiceKey(profileId: string): Promise<boolean> {
    if (!isTauriRuntime()) return false
    return tauriInvoke<boolean>('has_service_key', { profileId })
  },

  async loadStateBlob<T>(key: string): Promise<T | null> {
    if (isTauriRuntime()) {
      const raw = await tauriInvoke<string | null>('db_load_blob', { key })
      if (raw === null) return null
      const value = JSON.parse(raw) as T
      if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('本地数据格式无效')
      return value
    }
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(`quickdesk_${key}`)
      if (raw === null) return null
      const value = JSON.parse(raw) as T
      if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('本地数据格式无效')
      return value
    }
    return null
  },

  async saveStateBlob(key: string, value: unknown): Promise<void> {
    const serialized = JSON.stringify(value)
    if (isTauriRuntime()) {
      await tauriInvoke('db_save_blob', { key, value: serialized })
      return
    }
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(`quickdesk_${key}`, serialized)
    }
  },
}
