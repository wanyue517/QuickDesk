import { formatChineseDateHeading } from './dateUtils'
import type { CalendarJournalDay } from '@/types/models'

/** Copy the visible entries in display order, without removed dates or extra markup. */
export function formatJournalClipboard(days: readonly Pick<CalendarJournalDay, 'localDate' | 'content'>[]): string {
  return days.map(day => {
    const heading = formatChineseDateHeading(day.localDate)
    const content = day.content.replace(/\r\n?/g, '\n').trimEnd()
    return content ? `${heading}\n${content}` : heading
  }).join('\n\n')
}
