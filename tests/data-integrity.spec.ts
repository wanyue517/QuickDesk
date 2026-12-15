import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useDataStore } from '@/stores/useDataStore'
import { nativeBridge } from '@/services/bridge'

describe('local data integrity', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.removeItem('quickdesk_state_v1')
    localStorage.removeItem('quickdesk_settings_v1')
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.clearAllTimers()
    vi.restoreAllMocks()
    vi.useRealTimers()
    localStorage.removeItem('quickdesk_state_v1')
    localStorage.removeItem('quickdesk_settings_v1')
  })

  it('does not replace stored data when reading fails', async () => {
    const original = '{"notes":['
    localStorage.setItem('quickdesk_state_v1', original)
    const store = useDataStore()
    const save = vi.spyOn(nativeBridge, 'saveStateBlob')
    await store.initialize()
    expect(store.initialized).toBe(false)
    expect(store.initError).toBeTruthy()
    store.createNote('must not overwrite')
    await vi.runAllTimersAsync()
    await expect(store.persistNow()).rejects.toThrow('历史数据尚未成功加载')
    expect(save).not.toHaveBeenCalled()
    expect(localStorage.getItem('quickdesk_state_v1')).toBe(original)
  })

  it('loads old records and merges only missing IDs', async () => {
    const store = useDataStore()
    await store.initialize()
    expect(store.initialized).toBe(true)
    const existing = store.createNote('current content', 'Current')
    const old = { ...existing, id: 'recovered-old-id', title: 'Old', markdown: 'recovered content' }
    const count = await store.mergeRecoveredState({ notes: [{ ...existing, markdown: 'stale copy' }, old] })
    expect(count).toBe(1)
    expect(store.notes.find(n => n.id === existing.id)?.markdown).toBe('current content')
    expect(store.notes.find(n => n.id === old.id)?.markdown).toBe('recovered content')
    const saved = JSON.parse(localStorage.getItem('quickdesk_state_v1') || '{}')
    expect(saved.notes).toHaveLength(2)
  })
})
