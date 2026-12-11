import type { AppSettings, ServiceProfile, ServiceProvider, ServiceScene } from '@/types/models'
import type { AiRequestConfig } from './aiClient'
import { createUuid } from '@/utils/cn'

export const providerOptions: { value: ServiceProvider; label: string }[] = [
  { value: 'ai', label: 'AI / OpenAI 兼容（含本地模型）' },
  { value: 'qwen_mt', label: '通义千问 Qwen-MT' },
  { value: 'aliyun', label: '阿里云机器翻译' },
  { value: 'azure', label: 'Azure Translator' },
  { value: 'deepl', label: 'DeepL API' },
  { value: 'google_cloud', label: 'Google Cloud Translation' },
  { value: 'baidu', label: '百度翻译开放平台' },
  { value: 'libretranslate', label: 'LibreTranslate / Argos 本地服务' },
  { value: 'custom', label: '自定义翻译接口' },
]
export const sceneOptions: { value: ServiceScene; label: string }[] = [
  { value: 'chat', label: '默认 AI 对话' },
  { value: 'selection', label: '划词 AI' },
  { value: 'note', label: '笔记生成与处理' },
  { value: 'tasks', label: '待办拆解' },
  { value: 'reminder', label: '提醒生成' },
  { value: 'journal', label: '周记 / 月记' },
  { value: 'translation', label: '划词翻译' },
]
export function newProfile(provider: ServiceProvider, id = createUuid()): ServiceProfile {
  const defaults: Partial<Record<ServiceProvider, [string, string]>> = {
    ai: ['https://api.openai.com/v1', 'gpt-4o-mini'],
    qwen_mt: ['https://dashscope.aliyuncs.com/compatible-mode/v1', 'qwen-mt-flash'],
    libretranslate: ['http://127.0.0.1:5000/translate', ''],
  }
  const [baseUrl, model] = defaults[provider] ?? ['', '']
  return { id, name: providerOptions.find(p => p.value === provider)?.label ?? provider, provider,
    enabled: true, baseUrl, model, timeoutMs: 30000, proxyUrl: '', region: '', accessId: '' }
}
export function emptyScenes(): Record<ServiceScene, string> {
  return { chat: '', selection: '', note: '', tasks: '', reminder: '', journal: '', translation: '' }
}
export function migrateServiceSettings(settings: AppSettings): AppSettings {
  if (settings.serviceConfigVersion === 1) return settings
  const ai = { ...newProfile('ai', 'legacy-ai'), name: '原 AI 配置',
    baseUrl: settings.aiBaseUrl, model: settings.aiModel, timeoutMs: settings.aiTimeoutMs }
  const profiles: ServiceProfile[] = [ai]
  const scenes = { ...emptyScenes(), chat: ai.id }
  if (settings.translationProvider === 'ai') scenes.translation = ai.id
  if (settings.translationProvider === 'azure' || settings.translationProvider === 'deepl' || settings.translationProvider === 'custom') {
    const provider = settings.translationProvider
    const profile = { ...newProfile(provider, 'legacy-' + provider),
      baseUrl: provider === 'custom' ? settings.customTranslationUrl : '',
      proxyUrl: settings.translationProxyUrl, region: settings.translationAzureRegion }
    profiles.push(profile)
    scenes.translation = profile.id
  }
  return { ...settings, serviceConfigVersion: 1, serviceProfiles: profiles, serviceScenes: scenes }
}
export function resolveService(settings: AppSettings, scene: ServiceScene): ServiceProfile | undefined {
  const id = settings.serviceScenes[scene] || (scene !== 'translation' && scene !== 'chat' ? settings.serviceScenes.chat : '')
  return settings.serviceProfiles.find(p => p.id === id && p.enabled && (scene === 'translation' || p.provider === 'ai'))
}
export function toAiConfig(p: ServiceProfile): AiRequestConfig {
  return { baseUrl: p.baseUrl, model: p.model, timeoutMs: p.timeoutMs, profileId: p.id, proxyUrl: p.proxyUrl }
}
export function isLocalUrl(url: string): boolean {
  try { return ['localhost','127.0.0.1','[::1]'].includes(new URL(url).hostname) } catch { return false }
}
