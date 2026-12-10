/**
 * Local calendar date (YYYY-MM-DD) & reminder preset calculations.
 * Strictly avoids UTC midnight shifting for local calendar dates (PRD F06).
 */

const WEEKDAY_LABELS_SHORT = ['日', '一', '二', '三', '四', '五', '六']

export function formatLocalDate(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function parseLocalDate(localDate: string): Date {
  const [y, m, d] = localDate.split('-').map(Number)
  return new Date(y, (m || 1) - 1, d || 1, 0, 0, 0, 0)
}

export function todayLocalDate(now = new Date()): string {
  return formatLocalDate(now)
}

export function addDaysLocal(localDate: string, delta: number): string {
  const dt = parseLocalDate(localDate)
  dt.setDate(dt.getDate() + delta)
  return formatLocalDate(dt)
}

/** ISO weekday: 1=Mon .. 7=Sun */
export function getIsoWeekday(localDate: string): number {
  const day = parseLocalDate(localDate).getDay()
  return day === 0 ? 7 : day
}

export function formatChineseDateHeading(localDate: string): string {
  const dt = parseLocalDate(localDate)
  const m = dt.getMonth() + 1
  const d = dt.getDate()
  const wd = WEEKDAY_LABELS_SHORT[dt.getDay()]
  return `${m}月${d}日 周${wd}`
}

export function formatShortMonthDay(localDate: string): string {
  const dt = parseLocalDate(localDate)
  const m = String(dt.getMonth() + 1).padStart(2, '0')
  const d = String(dt.getDate()).padStart(2, '0')
  return `${m}/${d}`
}

export function formatTimeHHmm(date: Date): string {
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}

export function formatReminderDisplay(isoUtc: string, now = new Date()): string {
  const dt = new Date(isoUtc)
  if (Number.isNaN(dt.getTime())) return '时间无效'
  const today = formatLocalDate(now)
  const tomorrow = addDaysLocal(today, 1)
  const target = formatLocalDate(dt)
  const hhmm = formatTimeHHmm(dt)

  if (target === today) return `今天 ${hhmm}`
  if (target === tomorrow) return `明天 ${hhmm}`
  if (dt.getFullYear() === now.getFullYear()) {
    return `${dt.getMonth() + 1}月${dt.getDate()}日 ${hhmm}`
  }
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')} ${hhmm}`
}

export function formatRelativeTime(isoUtc: string, now = new Date()): string {
  const dt = new Date(isoUtc)
  const diffMs = now.getTime() - dt.getTime()
  const diffSec = Math.floor(diffMs / 1000)

  if (diffSec < 60) return '刚刚'
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin} 分钟前`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24 && formatLocalDate(dt) === formatLocalDate(now)) {
    return `${diffHr} 小时前`
  }
  const yesterday = addDaysLocal(formatLocalDate(now), -1)
  if (formatLocalDate(dt) === yesterday) {
    return `昨天 ${formatTimeHHmm(dt)}`
  }
  return formatShortMonthDay(formatLocalDate(dt))
}

export type ReminderPresetKey = '15m' | '30m' | '1h' | 'tonight' | 'tomorrow_morning'

export interface ReminderPresetResult {
  key: ReminderPresetKey
  label: string
  fireAt: Date
  fireAtUtc: string
  displayText: string
  shiftedToNextDay: boolean
}

export function computeReminderPreset(
  key: ReminderPresetKey,
  options: {
    now?: Date
    tonightTime?: string // "20:00"
    tomorrowMorningTime?: string // "09:00"
  } = {}
): ReminderPresetResult {
  const now = options.now ? new Date(options.now.getTime()) : new Date()
  const tonightTime = options.tonightTime || '20:00'
  const tomorrowMorningTime = options.tomorrowMorningTime || '09:00'

  if (key === '15m') {
    const fireAt = new Date(now.getTime() + 15 * 60_000)
    return {
      key,
      label: '15 分钟',
      fireAt,
      fireAtUtc: fireAt.toISOString(),
      displayText: formatReminderDisplay(fireAt.toISOString(), now),
      shiftedToNextDay: false,
    }
  }

  if (key === '30m') {
    const fireAt = new Date(now.getTime() + 30 * 60_000)
    return {
      key,
      label: '30 分钟',
      fireAt,
      fireAtUtc: fireAt.toISOString(),
      displayText: formatReminderDisplay(fireAt.toISOString(), now),
      shiftedToNextDay: false,
    }
  }

  if (key === '1h') {
    const fireAt = new Date(now.getTime() + 60 * 60_000)
    return {
      key,
      label: '1 小时',
      fireAt,
      fireAtUtc: fireAt.toISOString(),
      displayText: formatReminderDisplay(fireAt.toISOString(), now),
      shiftedToNextDay: false,
    }
  }

  if (key === 'tonight') {
    const [hh, mm] = tonightTime.split(':').map(Number)
    const fireAt = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hh || 20, mm || 0, 0, 0)
    let shifted = false
    if (fireAt.getTime() <= now.getTime()) {
      fireAt.setDate(fireAt.getDate() + 1)
      shifted = true
    }
    return {
      key,
      label: shifted ? `明晚 ${tonightTime}` : '今晚',
      fireAt,
      fireAtUtc: fireAt.toISOString(),
      displayText: formatReminderDisplay(fireAt.toISOString(), now),
      shiftedToNextDay: shifted,
    }
  }

  // tomorrow_morning
  const [hh, mm] = tomorrowMorningTime.split(':').map(Number)
  const fireAt = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, hh || 9, mm || 0, 0, 0)
  return {
    key,
    label: '明早',
    fireAt,
    fireAtUtc: fireAt.toISOString(),
    displayText: formatReminderDisplay(fireAt.toISOString(), now),
    shiftedToNextDay: false,
  }
}

export function getWorkweekRange(offsetWeeks = 0, now = new Date()): { startDate: string; endDate: string } {
  const base = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const day = base.getDay() // 0=Sun, 1=Mon..6=Sat
  const diffToMonday = day === 0 ? -6 : 1 - day
  const monday = new Date(base)
  monday.setDate(base.getDate() + diffToMonday + offsetWeeks * 7)
  const friday = new Date(monday)
  friday.setDate(monday.getDate() + 4)
  return {
    startDate: formatLocalDate(monday),
    endDate: formatLocalDate(friday),
  }
}

export function getFullWeekDates(offsetWeeks = 0, now = new Date()): string[] {
  const base = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const day = base.getDay()
  const diffToMonday = day === 0 ? -6 : 1 - day
  const monday = new Date(base)
  monday.setDate(base.getDate() + diffToMonday + offsetWeeks * 7)
  const dates: string[] = []
  for (let i = 0; i < 7; i++) {
    const d = new Date(monday)
    d.setDate(monday.getDate() + i)
    dates.push(formatLocalDate(d))
  }
  return dates
}

export function getMonthDates(offsetMonths = 0, now = new Date()): string[] {
  const year = now.getFullYear()
  const month = now.getMonth() + offsetMonths
  const first = new Date(year, month, 1)
  const targetMonth = first.getMonth()
  const dates: string[] = []
  const cursor = new Date(first)
  while (cursor.getMonth() === targetMonth) {
    dates.push(formatLocalDate(cursor))
    cursor.setDate(cursor.getDate() + 1)
  }
  return dates
}

export const CALENDAR_BATCH_MAX_ENTRIES = 366

export function enumerateBatchDates(
  startDate: string,
  endDate: string,
  weekdays: number[]
): { dates: string[]; error: string | null } {
  if (!startDate || !endDate) {
    return { dates: [], error: '请选择完整的起止日期' }
  }
  const start = parseLocalDate(startDate)
  const end = parseLocalDate(endDate)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return { dates: [], error: '日期格式无效' }
  }
  if (start.getTime() > end.getTime()) {
    return { dates: [], error: '结束日期不能早于开始日期' }
  }
  if (!weekdays.length) {
    return { dates: [], error: '请至少选择一天星期' }
  }

  const weekdaySet = new Set(weekdays)
  const dates: string[] = []
  const cursor = new Date(start.getTime())
  let guard = 0
  while (cursor.getTime() <= end.getTime() && guard < 2000) {
    guard++
    const local = formatLocalDate(cursor)
    if (weekdaySet.has(getIsoWeekday(local))) {
      dates.push(local)
      if (dates.length > CALENDAR_BATCH_MAX_ENTRIES) {
        return {
          dates: dates.slice(0, CALENDAR_BATCH_MAX_ENTRIES),
          error: `单次最多生成 ${CALENDAR_BATCH_MAX_ENTRIES} 条，请缩小日期范围`,
        }
      }
    }
    cursor.setDate(cursor.getDate() + 1)
  }

  if (dates.length === 0) {
    return { dates: [], error: '所选范围内没有符合星期条件的日期' }
  }
  return { dates, error: null }
}

export function getMonthGrid(year: number, monthIndex0: number): Array<{ localDate: string; inMonth: boolean; day: number }> {
  const firstDay = new Date(year, monthIndex0, 1)
  const startOffset = firstDay.getDay() === 0 ? 6 : firstDay.getDay() - 1 // Monday-first
  const gridStart = new Date(year, monthIndex0, 1 - startOffset)
  const cells: Array<{ localDate: string; inMonth: boolean; day: number }> = []
  for (let i = 0; i < 42; i++) {
    const dt = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i)
    cells.push({
      localDate: formatLocalDate(dt),
      inMonth: dt.getMonth() === monthIndex0,
      day: dt.getDate(),
    })
  }
  return cells
}
