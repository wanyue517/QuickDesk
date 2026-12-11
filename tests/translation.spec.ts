import { describe, expect, it, vi } from 'vitest'
import { detectTargetLanguage, splitTranslationText, translateText } from '../src/services/translator'

describe('translation settings', () => {
  it('honors explicit target language', () => {
    expect(detectTargetLanguage('hello', 'en')).toBe('en')
    expect(detectTargetLanguage('你好', 'zh')).toBe('zh')
  })
  it('preserves every character and respects UTF-8 byte limits', () => {
    const text = '中文😀hello '.repeat(250)
    const chunks = splitTranslationText(text)
    expect(chunks.join('')).toBe(text)
    expect(chunks.every(c => new TextEncoder().encode(c).length <= 450)).toBe(true)
  })
  it('does not switch a selected AI or custom provider to another provider', async () => {
    expect((await translateText('hello', { provider: 'ai', targetLang: 'zh' })).providerLabel).toBe('AI 翻译')
    expect((await translateText('hello', { provider: 'custom', targetLang: 'zh' })).ok).toBe(false)
    expect((await translateText('hello', { provider: 'builtin', targetLang: 'zh' })).translatedText).toBe('你好')
  })
  it('rejects JSON errors from custom endpoints', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, text: async () => '{"error":"quota exceeded"}' }))
    try {
      const result = await translateText('hello', { provider: 'custom', targetLang: 'zh', customUrl: 'https://example.com' })
      expect(result.ok).toBe(false)
    } finally { vi.unstubAllGlobals() }
  })
})
