import type { Segment } from '../../engine/types'
import type { SpeakerColours } from './speaker-colours'
import { bandOf, speakerTurns } from './speaker-turns'

/**
 * The live ribbon of the floating window: one band per Speaker turn in the Speaker's colour,
 * laid out on the Meeting's timeline so far, so it grows as people talk.
 */
export function LiveRibbon({
  segments,
  colours
}: {
  segments: readonly Segment[]
  colours: SpeakerColours
}): React.JSX.Element {
  const turns = speakerTurns(segments)
  const lengthMs = Math.max(0, ...turns.map((turn) => turn.endMs))
  return (
    <div className="live-ribbon" role="img" aria-label={`Speaker turns so far: ${turns.length}`}>
      {turns.map((turn) => {
        const { left, width } = bandOf(turn, lengthMs)
        return (
          <span
            key={`${turn.speaker}-${turn.startMs}`}
            className="live-ribbon-band"
            data-speaker-colour={colours.get(turn.speaker)}
            style={{ left: `${left}%`, width: `${width}%` }}
          />
        )
      })}
    </div>
  )
}
