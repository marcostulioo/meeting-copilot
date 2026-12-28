import type { MeetingListItem } from '../../engine/types'
import { stageLabel } from './format'

/** A Meeting's stage as a small badge (Recording, Transcribing…), shown until it is ready. */
export function StageBadge({
  meeting
}: {
  meeting: Pick<MeetingListItem, 'stage'>
}): React.JSX.Element {
  return <span className={`stage stage-${meeting.stage}`}>{stageLabel[meeting.stage]}</span>
}
