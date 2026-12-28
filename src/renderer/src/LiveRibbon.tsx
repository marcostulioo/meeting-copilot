import type { Segment } from '../../engine/types'
import type { SpeakerColours } from './speaker-colours'
import { bandOf, speakerRuns } from './speaker-runs'

/**
 * The live ribbon of the floating window: one band per Speaker run in the Speaker's colour,
 * laid out on the Meeting's timeline so far, so it grows as people talk.
 */
export function LiveRibbon({
  segments,
  colours
}: {
  segments: readonly Segment[]
  colours: SpeakerColours
}): React.JSX.Element {
  const runs = speakerRuns(segments)
  const lengthMs = Math.max(0, ...runs.map((run) => run.endMs))
  return (
    <div className="live-ribbon" role="img" aria-label={`Speaker turns so far: ${runs.length}`}>
      {runs.map((run) => {
        const { left, width } = bandOf(run, lengthMs)
        return (
          <span
            key={`${run.speaker}-${run.startMs}`}
            className="live-ribbon-band"
            data-speaker-colour={colours.get(run.speaker)}
            style={{ left: `${left}%`, width: `${width}%` }}
          />
        )
      })}
    </div>
  )
}
