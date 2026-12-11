import type { AiAction, AiStructuredOutput, AiTargetType, ReminderRepeat } from '@/types/models'
import { isTauriRuntime, nativeBridge } from './bridge'
import { createUuid } from '@/utils/cn'
import {
  addDaysLocal,
  formatLocalDate,
  formatTimeHHmm,
  getFullWeekDates,
  getMonthDates,
  getWorkweekRange,
} from '@/utils/dateUtils'

export interface AiRequestConfig {
  baseUrl: string
  model: string
  timeoutMs: number
  profileId?: string
  proxyUrl?: string
}

export interface AiTestResult {
  ok: boolean
  status: 'ok' | 'auth_error' | 'rate_limit' | 'network_error' | 'timeout' | 'not_configured'
  message: string
  latencyMs?: number
}

function normalizeEndpoint(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, '')
  if (clean.endsWith('/chat/completions')) return clean
  return `${clean}/chat/completions`
}

function getLocalTimezoneOffsetString(now: Date): string {
  const offsetMin = -now.getTimezoneOffset()
  const sign = offsetMin >= 0 ? '+' : '-'
  const abs = Math.abs(offsetMin)
  const hh = String(Math.floor(abs / 60)).padStart(2, '0')
  const mm = String(abs % 60).padStart(2, '0')
  return `${sign}${hh}:${mm}`
}

/**
 * Builds a strict intent-routing system prompt injected with exact local calendar/time context.
 * Ensures AI understands natural Chinese/English requests like "明天早上9点提醒我配置数据库"
 * or "下周周一到周五每天写复盘" and emits strictly validated JSON actions.
 */
export function buildAiSystemPrompt(
  now = new Date(),
  hasContext = false,
  targetType: AiTargetType = 'auto'
): string {
  const today = formatLocalDate(now)
  const tomorrow = addDaysLocal(today, 1)
  const dayAfter = addDaysLocal(today, 2)
  const timeStr = formatTimeHHmm(now)
  const tzOffset = getLocalTimezoneOffsetString(now)
  const weekdaysCn = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
  const todayWd = weekdaysCn[now.getDay()]
  const thisWeekWork = getWorkweekRange(0, now)
  const nextWeekWork = getWorkweekRange(1, now)
  const thisFullWeek = getFullWeekDates(0, now)
  const nextFullWeek = getFullWeekDates(1, now)
  const thisMonth = getMonthDates(0, now)

  const forceHintMap: Record<Exclude<AiTargetType, 'auto'>, string> = {
    note: '【强制目标类型】用户已指定生成「笔记」，你必须仅输出包含 create_note 的 JSON 代码块。',
    tasks: '【强制目标类型】用户已指定生成「待办事项」，你必须仅输出包含 create_tasks 的 JSON 代码块。',
    reminder: '【强制目标类型】用户已指定生成「提醒」，你必须仅输出包含 create_reminder 的 JSON 代码块。',
    journal: '【强制目标类型】用户已指定生成「周记 / 月记 / 区间记事」，你必须仅输出包含 create_journal 的 JSON 代码块，绝对不能输出 create_note。',
  }

  const forceInstruction = targetType !== 'auto' ? `\n${forceHintMap[targetType]}\n` : ''

  return `你是 QuickDesk 的智能助手。你必须精准区分用户的目标类型，严格按规定 JSON 格式输出。

【当前本地日期时间参考（必须以此为准）】
- 当前日期：${today}（${todayWd}），时间：${timeStr}（时区 ${tzOffset}）
- 明天：${tomorrow}，后天：${dayAfter}
- 本周完整日期（周一至周日）：${thisFullWeek.join(', ')}
- 下周完整日期（周一至周日）：${nextFullWeek.join(', ')}
- 本周工作日：${thisWeekWork.startDate} 至 ${thisWeekWork.endDate}
- 下周工作日：${nextWeekWork.startDate} 至 ${nextWeekWork.endDate}
- 本月范围：${thisMonth[0]} 至 ${thisMonth[thisMonth.length - 1]}（共 ${thisMonth.length} 天）
${forceInstruction}
【严格类型区分规则（严禁混淆）】
1. 提到“周记、周报、月记、月度记录、某一周/某一月/某几天每天的记录” → 必须使用 **create_journal**（绝对不能用 create_note！）。
2. 提到“提醒我、定时、几点叫我、每天提醒” → 必须使用 **create_reminder**（支持 repeat: "none"|"daily"|"weekdays"|"weekly"）。
3. 提到“待办、任务、清单、TODO、要做的事” → 必须使用 **create_tasks**。
4. 提到“写笔记、整理文章、知识总结、会议纪要、代码笔记” → 必须使用 **create_note**。

【唯一允许的 JSON 输出格式（输出 JSON 时严禁在代码块外添加多余文字）】
\`\`\`json
{
  "summary": "简短说明将创建的内容",
  "actions": [ ... ]
}
\`\`\`
可用 action 定义：
- 周记/月记/多日区间记事：
  {"type":"create_journal","kind":"week"|"month"|"custom","title":"例如：本周周记","days":[{"localDate":"YYYY-MM-DD","content":"当天预设内容或空字符串"}]}
- 提醒：
  {"type":"create_reminder","content":"提醒内容","fireAt":"YYYY-MM-DDTHH:mm:00${tzOffset}","repeat":"none"|"daily"|"weekdays"|"weekly"}
- 待办：
  {"type":"create_tasks","groupTitle":"可选分组名","tasks":[{"title":"待办标题","description":"可选说明","dueDate":"YYYY-MM-DD或null"}]}
- 普通笔记：
  {"type":"create_note","title":"笔记标题","markdown":"完整 Markdown 正文"}

【示例】
- 「给我生成本周周记」→
\`\`\`json
{"summary":"创建本周周记（7 天）","actions":[{"type":"create_journal","kind":"week","title":"本周周记","days":[${thisFullWeek.map((d) => `{"localDate":"${d}","content":""}`).join(',')}]}]}
\`\`\`
- 「明天早上9点提醒我配置数据库，每天重复」→
\`\`\`json
{"summary":"创建每天重复提醒（${tomorrow} 09:00）","actions":[{"type":"create_reminder","content":"配置数据库","fireAt":"${tomorrow}T09:00:00${tzOffset}","repeat":"daily"}]}
\`\`\`

${
    hasContext && targetType === 'auto'
      ? '若用户仅要求润色、精简、翻译当前引用的文本，则直接输出改写后的正文，不包裹 JSON。'
      : targetType === 'auto'
        ? '仅当用户纯闲聊或纯知识问答且完全不涉及创建任何记录时，才直接输出纯文本回答。'
        : ''
  }`
}

async function callTauriAiProxy(params: {
  endpoint: string
  model: string
  systemPrompt: string
  userPrompt: string
  timeoutMs: number
  maxTokens?: number
  overrideApiKey?: string
  profileId?: string
  proxyUrl?: string
  history?: Array<{ role: 'user' | 'assistant'; content: string }>
}): Promise<{ status: number; body: string }> {
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke<{ status: number; body: string }>('ai_chat_proxy', {
    endpoint: params.endpoint,
    model: params.model,
    systemPrompt: params.systemPrompt,
    userPrompt: params.userPrompt,
    timeoutMs: params.timeoutMs,
    maxTokens: params.maxTokens ?? null,
    overrideApiKey: params.overrideApiKey ?? null,
    history: params.history ?? null,
    profileId: params.profileId ?? null,
    proxyUrl: params.proxyUrl ?? null,
  })
}

export async function testAiConnection(
  config: AiRequestConfig,
  overrideApiKey?: string
): Promise<AiTestResult> {
  const hasSavedKey = config.profileId ? await nativeBridge.hasServiceKey(config.profileId) : await nativeBridge.hasAiApiKey()
  const apiKey =
    overrideApiKey?.trim() ||
    (isTauriRuntime()
      ? hasSavedKey
        ? '__saved__'
        : ''
      : (await nativeBridge.getAiApiKeyForRequest()) || '')

  if (!config.baseUrl.trim() || !config.model.trim() || (!apiKey && !config.profileId)) {
    return {
      ok: false,
      status: 'not_configured',
      message: '请先填写 API Base URL、模型名称与 API Key',
    }
  }

  const start = performance.now()
  if (isTauriRuntime()) {
    try {
      const res = await callTauriAiProxy({
        endpoint: normalizeEndpoint(config.baseUrl),
        model: config.model.trim(),
        systemPrompt: 'You are a helpful assistant.',
        userPrompt: 'ping',
        timeoutMs: Math.min(config.timeoutMs || 15000, 15000),
        maxTokens: 4,
        overrideApiKey: overrideApiKey?.trim() || undefined,
        profileId: config.profileId,
        proxyUrl: config.proxyUrl,
      })
      const latencyMs = Math.round(performance.now() - start)
      if (res.status === 401 || res.status === 403) {
        return { ok: false, status: 'auth_error', message: '鉴权失败（401/403），请检查 API Key', latencyMs }
      }
      if (res.status === 429) {
        return { ok: false, status: 'rate_limit', message: '请求限流（429），请稍后再试', latencyMs }
      }
      if (res.status < 200 || res.status >= 300) {
        return { ok: false, status: 'network_error', message: `接口返回异常状态码 (${res.status})`, latencyMs }
      }
      return {
        ok: true,
        status: 'ok',
        message: `连接成功（${latencyMs} ms）`,
        latencyMs,
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return {
        ok: false,
        status: msg.includes('超时') ? 'timeout' : 'network_error',
        message: msg || '网络异常，无法连接到目标接口',
      }
    }
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), Math.min(config.timeoutMs || 15000, 15000))

  try {
    const res = await fetch(normalizeEndpoint(config.baseUrl), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: config.model.trim(),
        messages: [{ role: 'user', content: 'ping' }],
        max_tokens: 4,
      }),
      signal: controller.signal,
    })
    clearTimeout(timer)
    const latencyMs = Math.round(performance.now() - start)

    if (res.status === 401 || res.status === 403) {
      return { ok: false, status: 'auth_error', message: '鉴权失败（401/403），请检查 API Key', latencyMs }
    }
    if (res.status === 429) {
      return { ok: false, status: 'rate_limit', message: '请求限流（429），请稍后再试', latencyMs }
    }
    if (!res.ok) {
      return { ok: false, status: 'network_error', message: `接口返回异常状态码 (${res.status})`, latencyMs }
    }
    return {
      ok: true,
      status: 'ok',
      message: `连接成功（${latencyMs} ms）`,
      latencyMs,
    }
  } catch (err) {
    clearTimeout(timer)
    if (err instanceof Error && err.name === 'AbortError') {
      return { ok: false, status: 'timeout', message: '连接超时，请检查网络或代理设置' }
    }
    return { ok: false, status: 'network_error', message: '网络异常，无法连接到目标接口' }
  }
}

export async function streamAiCompletion(params: {
  config: AiRequestConfig
  systemPrompt: string
  userPrompt: string
  history?: Array<{ role: 'user' | 'assistant'; content: string }>
  signal: AbortSignal
  onChunk: (chunk: string) => void
}): Promise<{ text: string; error?: string }> {
  if (!params.config.baseUrl.trim() || !params.config.model.trim()) {
    return { text: '', error: '请先在设置中填写 API Base URL 与模型名称。' }
  }

  if (isTauriRuntime()) {
    try {
      const res = await callTauriAiProxy({
        endpoint: normalizeEndpoint(params.config.baseUrl),
        model: params.config.model.trim(),
        systemPrompt: params.systemPrompt,
        userPrompt: params.userPrompt,
        timeoutMs: params.config.timeoutMs || 30000,
        history: params.history,
        profileId: params.config.profileId,
        proxyUrl: params.config.proxyUrl,
      })
      if (params.signal.aborted) {
        return { text: '', error: '已停止生成' }
      }
      if (res.status === 401 || res.status === 403) {
        return { text: '', error: '鉴权失败（401/403），请检查 API Key 是否有效。' }
      }
      if (res.status === 429) {
        return { text: '', error: '触发接口限流（429），请稍后重试。' }
      }
      if (res.status < 200 || res.status >= 300) {
        return { text: '', error: `接口错误（HTTP ${res.status}），请稍后重试。` }
      }
      const parsed = JSON.parse(res.body)
      const content = parsed?.choices?.[0]?.message?.content || ''
      if (content) params.onChunk(content)
      return { text: content }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return { text: '', error: msg || '网络请求失败，请检查接口地址与网络连接。' }
    }
  }

  const apiKey = await nativeBridge.getAiApiKeyForRequest()
  if (!apiKey) {
    return { text: '', error: '尚未配置 AI 接口，请前往设置完成配置。' }
  }

  let res: Response
  try {
    res = await fetch(normalizeEndpoint(params.config.baseUrl), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: params.config.model.trim(),
        stream: true,
        messages: [
          { role: 'system', content: params.systemPrompt },
          ...(params.history ?? []),
          { role: 'user', content: params.userPrompt },
        ],
      }),
      signal: params.signal,
    })
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return { text: '', error: '已停止生成' }
    }
    return { text: '', error: '网络请求失败，请检查接口地址与网络连接。' }
  }

  if (res.status === 401 || res.status === 403) {
    return { text: '', error: '鉴权失败（401/403），请检查 API Key 是否有效。' }
  }
  if (res.status === 429) {
    return { text: '', error: '触发接口限流（429），请稍后重试。' }
  }
  if (!res.ok) {
    return { text: '', error: `接口错误（HTTP ${res.status}），请稍后重试。` }
  }

  const reader = res.body?.getReader()
  if (!reader) {
    const json = await res.json().catch(() => null)
    const content = json?.choices?.[0]?.message?.content || ''
    if (content) params.onChunk(content)
    return { text: content }
  }

  const decoder = new TextDecoder('utf-8')
  let accumulated = ''
  let buffer = ''

  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() || ''

      for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed.startsWith('data:')) continue
        const data = trimmed.slice(5).trim()
        if (data === '[DONE]') continue
        try {
          const parsed = JSON.parse(data)
          const delta = parsed?.choices?.[0]?.delta?.content
          if (typeof delta === 'string' && delta.length > 0) {
            accumulated += delta
            params.onChunk(delta)
          }
        } catch {
          // ignore malformed SSE fragment
        }
      }
    }
    return { text: accumulated }
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return { text: accumulated, error: '已停止生成（保留已输出内容）' }
    }
    return { text: accumulated, error: '流式接收中断（保留已输出内容）' }
  }
}

/**
 * Parse local/ISO datetime string safely into a valid UTC ISO string.
 */
function parseSafeDateTime(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  // Handle "YYYY-MM-DD HH:mm" or "YYYY-MM-DD HH:mm:ss" as local time
  const localMatch = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?$/)
  if (localMatch) {
    const [, y, m, d, hh, mm, ss] = localMatch
    const dt = new Date(
      Number(y),
      Number(m) - 1,
      Number(d),
      Number(hh),
      Number(mm),
      Number(ss || 0),
      0
    )
    return Number.isNaN(dt.getTime()) ? null : dt.toISOString()
  }
  const dt = new Date(trimmed)
  return Number.isNaN(dt.getTime()) ? null : dt.toISOString()
}

function normalizeSingleAction(raw: Record<string, unknown>): AiAction | null {
  const type = String(raw.type || '').trim()

  if (type === 'create_reminder') {
    const content = typeof raw.content === 'string' ? raw.content.trim().slice(0, 200) : ''
    const fireAtRaw = typeof raw.fireAt === 'string' ? raw.fireAt : typeof raw.fireAtIso === 'string' ? raw.fireAtIso : ''
    const fireAtIso = parseSafeDateTime(fireAtRaw)
    const repeatRaw = String(raw.repeat || 'none')
    const repeat: ReminderRepeat =
      repeatRaw === 'daily' || repeatRaw === 'weekdays' || repeatRaw === 'weekly'
        ? repeatRaw
        : 'none'
    if (content && fireAtIso) {
      return { id: createUuid(), type: 'create_reminder', content, fireAtIso, repeat }
    }
    return null
  }

  if (type === 'create_journal') {
    const kindRaw = String(raw.kind || 'week')
    const kind = kindRaw === 'month' || kindRaw === 'custom' ? kindRaw : 'week'
    const title = typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim().slice(0, 80) : kind === 'month' ? '月记' : '周记'
    const rawDays = Array.isArray(raw.days) ? raw.days : []
    const days = rawDays
      .filter(
        (d): d is Record<string, unknown> =>
          Boolean(
            d &&
              typeof d === 'object' &&
              typeof (d as Record<string, unknown>).localDate === 'string' &&
              /^\d{4}-\d{2}-\d{2}$/.test(String((d as Record<string, unknown>).localDate))
          )
      )
      .slice(0, 62)
      .map((d) => ({
        localDate: String(d.localDate),
        content: typeof d.content === 'string' ? d.content : '',
      }))
    if (days.length > 0) {
      return { id: createUuid(), type: 'create_journal', kind, title, days }
    }
    return null
  }

  if (type === 'create_tasks' && Array.isArray(raw.tasks)) {
    const tasks = raw.tasks
      .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === 'object' && typeof (t as Record<string, unknown>).title === 'string'))
      .slice(0, 50)
      .map((t) => ({
        title: String(t.title).trim().slice(0, 200),
        description: typeof t.description === 'string' ? t.description.trim().slice(0, 500) : '',
        dueDate:
          typeof t.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(t.dueDate)
            ? t.dueDate
            : null,
      }))
      .filter((t) => t.title.length > 0)

    if (tasks.length > 0) {
      return {
        id: createUuid(),
        type: 'create_tasks',
        groupTitle: typeof raw.groupTitle === 'string' && raw.groupTitle.trim() ? raw.groupTitle.trim().slice(0, 60) : undefined,
        tasks,
      }
    }
    return null
  }

  if (type === 'create_note') {
    const markdown = typeof raw.markdown === 'string' ? raw.markdown.trim() : typeof raw.content === 'string' ? raw.content.trim() : ''
    const title = typeof raw.title === 'string' ? raw.title.trim().slice(0, 80) : ''
    if (markdown || title) {
      return {
        id: createUuid(),
        type: 'create_note',
        title: title || 'AI 生成笔记',
        markdown: markdown || title,
      }
    }
    return null
  }

  if (type === 'create_calendar_entries' && Array.isArray(raw.entries)) {
    const entries = raw.entries
      .filter(
        (e): e is Record<string, unknown> =>
          Boolean(
            e &&
              typeof e === 'object' &&
              typeof (e as Record<string, unknown>).localDate === 'string' &&
              /^\d{4}-\d{2}-\d{2}$/.test(String((e as Record<string, unknown>).localDate))
          )
      )
      .slice(0, 60)
      .map((e) => ({
        localDate: String(e.localDate),
        title: typeof e.title === 'string' ? e.title.trim().slice(0, 120) : '',
        markdown: typeof e.markdown === 'string' ? e.markdown : '',
      }))
    if (entries.length > 0) {
      return { id: createUuid(), type: 'create_calendar_entries', entries }
    }
    return null
  }

  if (type === 'create_calendar_batch') {
    const startDate = typeof raw.startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.startDate) ? raw.startDate : ''
    const endDate = typeof raw.endDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.endDate) ? raw.endDate : ''
    const weekdays = Array.isArray(raw.weekdays)
      ? raw.weekdays.map(Number).filter((d) => Number.isInteger(d) && d >= 1 && d <= 7)
      : [1, 2, 3, 4, 5]
    if (startDate && endDate && weekdays.length > 0) {
      return {
        id: createUuid(),
        type: 'create_calendar_batch',
        startDate,
        endDate,
        weekdays: Array.from(new Set(weekdays)).sort((a, b) => a - b),
        titleTemplate: typeof raw.titleTemplate === 'string' ? raw.titleTemplate.trim().slice(0, 120) : '',
        markdownTemplate: typeof raw.markdownTemplate === 'string' ? raw.markdownTemplate : '',
      }
    }
    return null
  }

  return null
}

function extractJsonString(raw: string): string | null {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fenced) return fenced[1].trim()
  const firstBrace = raw.indexOf('{')
  const lastBrace = raw.lastIndexOf('}')
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return raw.slice(firstBrace, lastBrace + 1).trim()
  }
  return null
}

/**
 * Local strict schema validation for structured AI outputs (PRD F09 / Interaction 6.2).
 * Supports multi-action JSON (`actions: [...]`) and legacy single-kind JSON.
 */
export function parseStructuredAiOutput(raw: string): AiStructuredOutput {
  const candidate = extractJsonString(raw)
  if (!candidate) return { kind: 'text', text: raw }

  try {
    const parsed = JSON.parse(candidate) as Record<string, unknown>

    // New unified multi-action format: { summary, actions: [...] }
    if (Array.isArray(parsed.actions)) {
      const actions = parsed.actions
        .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
        .map(normalizeSingleAction)
        .filter((a): a is AiAction => a !== null)

      if (actions.length > 0) {
        return {
          kind: 'actions',
          summary: typeof parsed.summary === 'string' ? parsed.summary.trim() : undefined,
          actions,
        }
      }
    }

    // Direct single-action object { type: "create_reminder", ... }
    if (typeof parsed.type === 'string') {
      const single = normalizeSingleAction(parsed)
      if (single) {
        return { kind: 'actions', actions: [single] }
      }
    }

    // Legacy single-kind format compatibility
    if (parsed.kind === 'tasks' && Array.isArray(parsed.tasks)) {
      const act = normalizeSingleAction({ type: 'create_tasks', ...parsed })
      if (act) return { kind: 'actions', actions: [act] }
    }
    if (parsed.kind === 'calendar' && Array.isArray(parsed.calendarEntries)) {
      const act = normalizeSingleAction({ type: 'create_calendar_entries', entries: parsed.calendarEntries })
      if (act) return { kind: 'actions', actions: [act] }
    }
    if (parsed.kind === 'reminders' && Array.isArray(parsed.reminders)) {
      const acts = parsed.reminders
        .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
        .map((r) => normalizeSingleAction({ type: 'create_reminder', ...r }))
        .filter((a): a is AiAction => a !== null)
      if (acts.length > 0) return { kind: 'actions', actions: acts }
    }
  } catch {
    // Fallback to plain text output
  }

  return { kind: 'text', text: raw }
}
