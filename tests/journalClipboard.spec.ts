import { describe, expect, it } from 'vitest'
import { formatJournalClipboard } from '../src/utils/journalClipboard'

describe('journal clipboard', () => {
  it('copies names and multiline content separated by one blank line', () => {
    expect(formatJournalClipboard([
      { localDate: '2026-12-07', content: '完成开发\n修复问题\n' },
      { localDate: '2026-12-08', content: '提交测试' },
    ])).toBe('12月7日 周一\n完成开发\n修复问题\n\n12月8日 周二\n提交测试')
  })
  it('preserves the displayed date order, including empty dates', () => {
    expect(formatJournalClipboard([
      { localDate: '2026-12-08', content: '' },
      { localDate: '2026-12-07', content: '内容' },
    ])).toBe('12月8日 周二\n\n12月7日 周一\n内容')
  })
  it('returns empty text for an empty journal', () => {
    expect(formatJournalClipboard([])).toBe('')
  })
})
