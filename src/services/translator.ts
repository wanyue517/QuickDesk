import { isTauriRuntime } from './bridge'
import { streamAiCompletion, type AiRequestConfig } from './aiClient'

export interface TranslationOptions {
  provider: 'builtin' | 'edge' | 'youdao' | 'mymemory' | 'google' | 'azure' | 'deepl' | 'ai' | 'custom'
  targetLang: 'auto' | 'zh' | 'en'
  customUrl?: string
  proxyUrl?: string
  azureRegion?: string
  aiConfig?: AiRequestConfig
}

export interface TranslationResult {
  ok: boolean
  translatedText: string
  detectedDirection: string
  providerLabel: string
  error?: string
}

// Lightweight built-in offline dictionary for instant fallback without internet
const OFFLINE_DICT: Record<string, string> = {
  hello: '你好',
  world: '世界',
  database: '数据库',
  config: '配置',
  configuration: '配置',
  reminder: '提醒',
  note: '笔记',
  task: '待办任务',
  todo: '待办事项',
  calendar: '日历',
  clipboard: '剪贴板',
  settings: '设置',
  search: '搜索',
  translate: '翻译',
  translation: '翻译',
  update: '更新',
  error: '错误',
  warning: '警告',
  success: '成功',
  failed: '失败',
  loading: '加载中',
  save: '保存',
  cancel: '取消',
  delete: '删除',
  confirm: '确认',
  deploy: '部署',
  release: '发布',
  build: '构建',
  test: '测试',
  debug: '调试',
  fix: '修复',
  feature: '功能',
  document: '文档',
  schedule: '日程安排',
  meeting: '会议',
  summary: '总结',
  review: '复盘 / 评审',
}

export function detectTargetLanguage(text: string, pref: 'auto' | 'zh' | 'en'): 'zh' | 'en' {
  if (pref === 'zh' || pref === 'en') return pref
  const cjkMatches = text.match(/[\u4e00-\u9fff]/g) || []
  const ratio = cjkMatches.length / Math.max(1, text.replace(/\s/g, '').length)
  return ratio > 0.25 ? 'en' : 'zh'
}

async function httpGetText(url: string, proxyUrl?: string): Promise<string> {
  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<string>('http_get_proxy', { url, proxyUrl: proxyUrl?.trim() || null })
  }
  const res = await fetch(url)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.text()
}

const freeLabels = {
  builtin: '自动翻译', edge: '微软 Edge 翻译', youdao: '有道翻译',
  mymemory: 'MyMemory 翻译', google: 'Google 翻译',
} as const
type FreeProvider = keyof typeof freeLabels

// MyMemory limits the request to 500 UTF-8 bytes. Preserve the entire input.
export function splitTranslationText(text: string, maxBytes = 450): string[] {
  const encoder = new TextEncoder()
  const chunks: string[] = []
  let chunk = '', size = 0
  for (const char of text) {
    const bytes = encoder.encode(char).length
    if (size + bytes > maxBytes && chunk) {
      chunks.push(chunk)
      chunk = ''
      size = 0
    }
    chunk += char
    size += bytes
  }
  if (chunk) chunks.push(chunk)
  return chunks
}

async function translateBuiltin(text: string, target: 'zh' | 'en', provider: FreeProvider, proxyUrl?: string): Promise<string> {
  const trimmed = text.trim()
  if (provider === 'builtin' && target === 'zh' && OFFLINE_DICT[trimmed.toLowerCase()]) {
    return OFFLINE_DICT[trimmed.toLowerCase()]!
  }
  const chunks = splitTranslationText(trimmed, 450)
  const results: string[] = []
  for (const chunk of chunks) {
    if (!chunk.trim()) { results.push(chunk); continue }
    if (isTauriRuntime()) {
      const { invoke } = await import('@tauri-apps/api/core')
      const translated = await invoke<string>('builtin_translate', { text: chunk, target, provider, proxyUrl: proxyUrl?.trim() || null })
      if (!translated?.trim()) throw new Error('翻译服务返回空结果')
      results.push(translated)
    } else {
      if (provider !== 'builtin' && provider !== 'mymemory') throw new Error('该翻译源仅支持桌面客户端')
      const pair = target === 'zh' ? 'en|zh-CN' : 'zh-CN|en'
      const raw = await httpGetText(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(chunk)}&langpair=${encodeURIComponent(pair)}`)
      const data = JSON.parse(raw) as { responseStatus?: number; responseData?: { translatedText?: string } }
      if (data.responseStatus !== 200 || !data.responseData?.translatedText?.trim()) throw new Error('MyMemory 翻译失败或额度不足')
      results.push(data.responseData.translatedText)
    }
  }
  return results.join('\n').trim()
}

export async function translateText(
  text: string,
  options: TranslationOptions
): Promise<TranslationResult> {
  const clean = text.trim()
  if (!clean) {
    return {
      ok: false,
      translatedText: '',
      detectedDirection: '',
      providerLabel: '翻译',
      error: '没有可翻译的内容',
    }
  }

  const target = detectTargetLanguage(clean, options.targetLang)
  const direction = target === 'zh' ? '译为中文' : '译为英文'

  if (options.provider === 'azure' || options.provider === 'deepl') {
    const providerLabel = options.provider === 'azure' ? 'Azure Translator' : 'DeepL API'
    try {
      if (!isTauriRuntime()) throw new Error('正式翻译 API 仅支持桌面客户端')
      const { invoke } = await import('@tauri-apps/api/core')
      const translatedText = await invoke<string>('official_translate', {
        text: clean, target, provider: options.provider,
        proxyUrl: options.proxyUrl?.trim() || null, azureRegion: options.azureRegion?.trim() || null,
      })
      return { ok: true, translatedText, detectedDirection: direction, providerLabel }
    } catch (error) {
      return { ok: false, translatedText: '', detectedDirection: direction, providerLabel,
        error: error instanceof Error ? error.message : String(error) }
    }
  }

  // Provider: AI
  if (options.provider === 'ai') {
    if (!options.aiConfig?.baseUrl || !options.aiConfig?.model) {
      return {
        ok: false,
        translatedText: '',
        detectedDirection: direction,
        providerLabel: 'AI 翻译',
        error: '请先在设置中配置 AI 服务',
      }
    }
    const controller = new AbortController()
    const res = await streamAiCompletion({
      config: options.aiConfig,
      systemPrompt:
        target === 'zh'
          ? '你是一位专业翻译。请将用户提供的文本准确、自然地翻译为简体中文，只输出译文本身，不要添加任何解释。'
          : 'You are a professional translator. Translate the user text accurately and naturally into English. Output only the translation with no extra commentary.',
      userPrompt: clean,
      signal: controller.signal,
      onChunk: () => {},
    })
    if (res.error || !res.text.trim()) {
      return {
        ok: false,
        translatedText: '',
        detectedDirection: direction,
        providerLabel: 'AI 翻译',
        error: res.error || 'AI 翻译失败',
      }
    }
    return {
      ok: true,
      translatedText: res.text.trim(),
      detectedDirection: direction,
      providerLabel: 'AI 翻译',
    }
  }

  // Provider: Custom HTTP endpoint
  if (options.provider === 'custom') {
    const endpoint = options.customUrl?.trim()
    if (!endpoint) {
      return {
        ok: false,
        translatedText: '',
        detectedDirection: direction,
        providerLabel: '自定义翻译',
        error: '请先在设置中填写自定义翻译接口地址',
      }
    }
    try {
      const url = endpoint.includes('{text}')
        ? endpoint
            .replaceAll('{text}', encodeURIComponent(clean))
            .replaceAll('{to}', target)
        : `${endpoint}${endpoint.includes('?') ? '&' : '?'}text=${encodeURIComponent(clean)}&to=${target}`
      const raw = await httpGetText(url, options.proxyUrl)
      let out = raw.trim()
      if (out.startsWith('{') || out.startsWith('[')) {
        const parsed = JSON.parse(out) as Record<string, unknown>
        const data = parsed.data as Record<string, unknown> | undefined
        const candidate = parsed.translatedText ?? parsed.result ?? (typeof parsed.data === 'string' ? parsed.data : data?.translatedText)
        if (parsed.error || parsed.success === false || typeof candidate !== 'string') throw new Error('自定义接口返回了错误或不支持的响应格式')
        out = candidate.trim()
      }
      if (!out || /^</.test(out)) throw new Error('自定义接口返回空内容或 HTML')
      return { ok: true, translatedText: out, detectedDirection: direction, providerLabel: '自定义翻译' }
    } catch (err) {
      return {
        ok: false,
        translatedText: '',
        detectedDirection: direction,
        providerLabel: '自定义翻译',
        error: err instanceof Error ? err.message : String(err),
      }
    }
  }

  // Explicitly selected free providers never fall back to AI or other providers.
  const provider = options.provider
  if (!Object.prototype.hasOwnProperty.call(freeLabels, provider)) return { ok: false, translatedText: '', detectedDirection: direction, providerLabel: '翻译', error: '不支持的翻译源' }
  try {
    const translated = await translateBuiltin(clean, target, provider, options.proxyUrl)
    return {
      ok: true,
      translatedText: translated,
      detectedDirection: direction,
      providerLabel: freeLabels[provider],
    }
  } catch (err) {
    return {
      ok: false,
      translatedText: '',
      detectedDirection: direction,
      providerLabel: freeLabels[provider],
      error: err instanceof Error ? err.message : String(err),
    }
  }
}
