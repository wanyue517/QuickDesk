import { describe, expect, it } from 'vitest'
import { detectTargetLanguage, translateText } from '../src/services/translator'
import { createDefaultSettings } from '../src/stores/useDataStore'
import { migrateServiceSettings, newProfile, resolveService } from '../src/services/serviceProfiles'
describe('service configuration', () => {
  it('preserves explicitly chosen target', () => {
    expect(detectTargetLanguage('hello', 'en')).toBe('en')
    expect(detectTargetLanguage('你好', 'zh')).toBe('zh')
  })
  it('migrates legacy AI but disables obsolete anonymous translation', () => {
    const s = migrateServiceSettings(createDefaultSettings())
    expect(resolveService(s, 'chat')?.id).toBe('legacy-ai')
    expect(resolveService(s, 'translation')).toBeUndefined()
  })
  it('routes individual scenes and does not silently replace disabled services', () => {
    const s = migrateServiceSettings(createDefaultSettings())
    const p = newProfile('ai', 'second')
    s.serviceProfiles.push(p)
    s.serviceScenes.note = p.id
    expect(resolveService(s, 'note')?.id).toBe(p.id)
    expect(resolveService(s, 'tasks')?.id).toBe('legacy-ai')
    p.enabled = false
    expect(resolveService(s, 'note')).toBeUndefined()
  })
  it('does not send a translation request without an enabled selected profile', async () => {
    expect((await translateText('hello', { targetLang: 'zh' })).ok).toBe(false)
  })
})
