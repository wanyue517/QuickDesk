import { describe, expect, it, beforeEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { splitTextToTodos } from '@/utils/taskSplitter'
import {
  CALENDAR_BATCH_MAX_ENTRIES,
  computeReminderPreset,
  enumerateBatchDates,
} from '@/utils/dateUtils'
import {
  extractNoteTitle,
  renderMarkdownToSafeHtml,
  toggleMarkdownTaskLine,
} from '@/utils/markdown'
import { useDataStore } from '@/stores/useDataStore'
import { buildAiSystemPrompt, parseStructuredAiOutput } from '@/services/aiClient'
import { detectTargetLanguage, translateText } from '@/services/translator'

describe('Smart Todo Splitter (Interaction Design 5.2 & PRD A03)', () => {
  it('splits explicit numbered list with high confidence', () => {
    const res = splitTextToTodos('1. 修复登录问题\n2. 检查接口\n3. 提交测试')
    expect(res.confidence).toBe('high')
    expect(res.candidates).toHaveLength(3)
    expect(res.candidates.map((c) => c.title)).toEqual(['修复登录问题', '检查接口', '提交测试'])
  })

  it('merges soft-wrapped continuation into single task with description', () => {
    const res = splitTextToTodos('修复登录问题\n需要兼容旧版本用户')
    expect(res.candidates).toHaveLength(1)
    expect(res.candidates[0].title).toBe('修复登录问题')
    expect(res.candidates[0].description).toContain('需要兼容旧版本用户')
  })

  it('keeps unlabeled action lines as medium confidence candidates for preview', () => {
    const res = splitTextToTodos('检查接口\n联系测试同事\n提交代码')
    expect(res.confidence).toBe('medium')
    expect(res.candidates).toHaveLength(3)
  })

  it('attaches indented note under preceding bullet and ignores lead-in line', () => {
    const res = splitTextToTodos('今天需要完成：\n- 修复页面\n  注意移动端布局\n- 更新文档')
    expect(res.confidence).toBe('high')
    expect(res.candidates).toHaveLength(2)
    expect(res.candidates[0].title).toBe('修复页面')
    expect(res.candidates[0].description).toContain('注意移动端布局')
    expect(res.candidates[1].title).toBe('更新文档')
  })

  it('conservatively merges sentence split across comma', () => {
    const res = splitTextToTodos('和测试同事确认问题，\n并更新对应的测试记录')
    expect(res.candidates).toHaveLength(1)
  })

  it('splits semicolon separated items with medium confidence', () => {
    const res = splitTextToTodos('修复登录；检查支付；更新文档')
    expect(res.confidence).toBe('medium')
    expect(res.candidates).toHaveLength(3)
  })

  it('does not mis-split version numbers, dates, and URLs', () => {
    const res = splitTextToTodos('v1.2.3\n2026-12-09\nhttps://example.com')
    expect(res.candidates).toHaveLength(1)
    expect(res.suggestedMode).toBe('note')
  })
})

describe('Markdown Engine (PRD F03 & A02)', () => {
  it('auto-extracts title up to 40 chars when explicit title is empty', () => {
    expect(extractNoteTitle('', '# 第一行标题\n正文内容')).toBe('第一行标题')
    const longLine = '这是一个非常非常非常非常非常非常非常非常非常非常非常非常非常非常长的标题文本用来测试截断'
    expect(extractNoteTitle('', longLine).length).toBeLessThanOrEqual(41)
  })

  it('escapes raw HTML/script tags safely', () => {
    const html = renderMarkdownToSafeHtml('<script>alert(1)</script>\n\n**加粗**')
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;')
    expect(html).toContain('<strong>加粗</strong>')
  })

  it('toggles task list checkbox line losslessly', () => {
    const md = '- [ ] 第一项\n- [x] 第二项'
    const toggled = toggleMarkdownTaskLine(md, 0)
    expect(toggled).toBe('- [x] 第一项\n- [x] 第二项')
  })
})

describe('Reminder & Calendar Date Calculations (PRD A04 & A06)', () => {
  it('computes +1h preset and rolls over past tonight time to tomorrow', () => {
    const lateEvening = new Date(2026, 11, 9, 21, 30, 0) // 21:30 local
    const oneHour = computeReminderPreset('1h', { now: lateEvening })
    expect(oneHour.fireAt.getHours()).toBe(22)
    expect(oneHour.fireAt.getMinutes()).toBe(30)

    const tonight = computeReminderPreset('tonight', { now: lateEvening, tonightTime: '20:00' })
    expect(tonight.shiftedToNextDay).toBe(true)
    expect(tonight.fireAt.getDate()).toBe(10)
  })

  it('enumerates Mon-Fri workweek as 5 dates and enforces 366 max', () => {
    const res = enumerateBatchDates('2026-12-07', '2026-12-11', [1, 2, 3, 4, 5])
    expect(res.error).toBeNull()
    expect(res.dates).toEqual([
      '2026-12-07',
      '2026-12-08',
      '2026-12-09',
      '2026-12-10',
      '2026-12-11',
    ])

    const tooLarge = enumerateBatchDates('2026-01-01', '2028-01-01', [1, 2, 3, 4, 5, 6, 7])
    expect(tooLarge.error).toContain(String(CALENDAR_BATCH_MAX_ENTRIES))
  })
})

describe('DataStore Integration (PRD A06, A07, A08, A11)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('keeps 200 normal clipboard items + pinned items intact and respects pause (A07)', () => {
    const store = useDataStore()
    store.updateSettings({ clipboardEnabled: true, clipboardConsentGiven: true, clipboardHistoryLimit: 200 })

    // Pin 1 item first
    const pinnedRes = store.captureClipboardText('pinned-secret-note')
    expect(pinnedRes.item).toBeDefined()
    store.togglePinClipboardItem(pinnedRes.item!.id)

    // Capture 201 distinct normal items
    for (let i = 1; i <= 201; i++) {
      store.captureClipboardText(`clip-item-${i}`)
    }

    expect(store.normalClipboardCount).toBe(200)
    expect(store.pinnedClipboardCount).toBe(1)

    // Pause stops capture
    store.updateSettings({ clipboardEnabled: false })
    const pausedRes = store.captureClipboardText('should-not-capture')
    expect(pausedRes.status).toBe('skipped_disabled')
  })

  it('deduplicates calendar batch by requestId (A06)', () => {
    const store = useDataStore()
    const reqId = 'batch-req-1'
    const first = store.createCalendarBatch({
      startDate: '2026-12-07',
      endDate: '2026-12-11',
      weekdays: [1, 2, 3, 4, 5],
      titleTemplate: '工作日记录',
      markdownTemplate: '',
      skipExistingSameTemplate: true,
      requestId: reqId,
    })
    expect(first.created).toHaveLength(5)
    expect(first.deduplicated).toBe(false)

    const second = store.createCalendarBatch({
      startDate: '2026-12-07',
      endDate: '2026-12-11',
      weekdays: [1, 2, 3, 4, 5],
      titleTemplate: '工作日记录',
      markdownTemplate: '',
      skipExistingSameTemplate: true,
      requestId: reqId,
    })
    expect(second.deduplicated).toBe(true)
    expect(store.activeCalendarEntries).toHaveLength(5)
  })

  it('cancels linked reminders when task is completed or deleted (A11)', () => {
    const store = useDataStore()
    const task = store.createTask({ title: '提交代码' })
    const future = new Date(Date.now() + 3600_000).toISOString()
    const rem = store.createReminder({
      content: '提交代码',
      fireAtUtc: future,
      targetType: 'task',
      targetId: task.id,
    })
    expect(rem.status).toBe('scheduled')

    store.softDeleteTask(task.id, true)
    const updatedRem = store.reminders.find((r) => r.id === rem.id)
    expect(updatedRem?.status).toBe('cancelled')
  })

  it('excludes clipboard by default and never leaks secrets in backup (A08)', () => {
    const store = useDataStore()
    store.updateSettings({ clipboardEnabled: true })
    store.captureClipboardText('temp-clip')
    const backup = store.buildBackupPayload(false)
    expect(backup.clipboardItems).toBeUndefined()
    expect(JSON.stringify(backup)).not.toContain('apiKey')
  })

  it('validates structured AI task output safely', () => {
    const parsed = parseStructuredAiOutput(
      '```json\n{"kind":"tasks","groupTitle":"今日计划","tasks":[{"title":"写单测","description":"覆盖核心逻辑"}]}\n```'
    )
    expect(parsed.kind).toBe('actions')
    expect(parsed.actions?.[0].type).toBe('create_tasks')
  })

  it('routes AI reminder, note, and calendar_batch actions with exact local datetime', () => {
    const prompt = buildAiSystemPrompt(new Date(2026, 11, 10, 8, 30, 0), false)
    expect(prompt).toContain('2026-12-10')
    expect(prompt).toContain('2026-12-11')

    const parsed = parseStructuredAiOutput(
      '```json\n{"summary":"创建提醒与批量日历","actions":[{"type":"create_reminder","content":"配置数据库","fireAt":"2026-12-11 09:00"},{"type":"create_calendar_batch","startDate":"2026-12-14","endDate":"2026-12-18","weekdays":[1,2,3,4,5],"titleTemplate":"每日复盘","markdownTemplate":""},{"type":"create_note","title":"数据库配置清单","markdown":"# 步骤\\n- 初始化"}]}\n```'
    )
    expect(parsed.kind).toBe('actions')
    expect(parsed.actions).toHaveLength(3)
    expect(parsed.actions?.[0].type).toBe('create_reminder')
    expect(parsed.actions?.[1].type).toBe('create_calendar_batch')
    expect(parsed.actions?.[2].type).toBe('create_note')
  })

  it('auto-schedules next occurrence for daily repeating reminders on completion', () => {
    const store = useDataStore()
    const soon = new Date(Date.now() + 60_000).toISOString()
    const rem = store.createReminder({
      content: '每天站会',
      fireAtUtc: soon,
      repeat: 'daily',
    })
    const { nextScheduledIso } = store.markReminderDone(rem.id)
    expect(nextScheduledIso).not.toBeNull()
    const updated = store.reminders.find((r) => r.id === rem.id)!
    expect(updated.status).toBe('scheduled')
    expect(new Date(updated.fireAtUtc).getTime()).toBeGreaterThan(new Date(soon).getTime())
  })

  it('creates single-document weekly journal and supports adding/removing days', () => {
    const store = useDataStore()
    const j = store.createCalendarJournal({
      title: '本周周记',
      kind: 'week',
      dates: ['2026-12-07', '2026-12-08', '2026-12-09'],
    })
    expect(store.activeCalendarJournals).toHaveLength(1)
    expect(j.days).toHaveLength(3)

    store.addDayToJournal(j.id, '2026-12-10')
    expect(j.days).toHaveLength(4)

    store.removeDayFromJournal(j.id, j.days[0].id)
    expect(j.days).toHaveLength(3)

    store.updateJournalDay(j.id, j.days[0].id, { content: '完成接口联调', completed: true })
    expect(j.days[0].content).toBe('完成接口联调')
    expect(j.days[0].completed).toBe(true)
  })

  it('routes AI weekly journal requests to create_journal instead of create_note', () => {
    const prompt = buildAiSystemPrompt(new Date(2026, 11, 10, 9, 0, 0), false, 'journal')
    expect(prompt).toContain('create_journal')
    expect(prompt).toContain('绝对不能输出 create_note')

    const parsed = parseStructuredAiOutput(
      '```json\n{"summary":"创建本周周记","actions":[{"type":"create_journal","kind":"week","title":"本周周记","days":[{"localDate":"2026-12-07","content":"周一计划"},{"localDate":"2026-12-08","content":""}]}]}\n```'
    )
    expect(parsed.kind).toBe('actions')
    expect(parsed.actions).toHaveLength(1)
    expect(parsed.actions?.[0].type).toBe('create_journal')
  })

  it('auto-detects translation direction and translates offline glossary words', async () => {
    expect(detectTargetLanguage('配置数据库', 'auto')).toBe('en')
    expect(detectTargetLanguage('database', 'auto')).toBe('zh')

    const res = await translateText('database', {
      provider: 'builtin',
      targetLang: 'auto',
    })
    expect(res.ok).toBe(true)
    expect(res.translatedText).toBe('数据库')
  })

  it('binds one AI session per item and refreshes global AI session daily while preserving history', () => {
    const store = useDataStore()

    // Per-item isolated sessions
    const noteSess1 = store.getOrCreateAiSession({ scopeType: 'note', targetId: 'n1', title: '笔记A' })
    store.appendAiMessage(noteSess1.id, 'user', '润色一下')
    const noteSess2 = store.getOrCreateAiSession({ scopeType: 'note', targetId: 'n1', title: '笔记A' })
    expect(noteSess2.id).toBe(noteSess1.id)
    expect(noteSess2.messages).toHaveLength(1)

    const remSess = store.getOrCreateAiSession({ scopeType: 'reminder', targetId: 'r1', title: '配置数据库' })
    expect(remSess.id).not.toBe(noteSess1.id)

    // Global AI session refreshes daily
    const day1 = new Date(2026, 11, 10, 10, 0, 0)
    const day2 = new Date(2026, 11, 11, 9, 0, 0)
    const g1 = store.getOrCreateAiSession({ scopeType: 'global', now: day1 })
    store.appendAiMessage(g1.id, 'user', '今天的全局问题')
    const g1Again = store.getOrCreateAiSession({ scopeType: 'global', now: day1 })
    expect(g1Again.id).toBe(g1.id)

    const g2 = store.getOrCreateAiSession({ scopeType: 'global', now: day2 })
    expect(g2.id).not.toBe(g1.id)
    expect(g2.scopeKey).toBe('global:2026-12-11')
    expect(store.sortedAiSessions.some((s) => s.id === g1.id)).toBe(true)
  })
})
