import type { TranscriptionModel } from '../../engine/types'

/** "~22× real time": how many seconds of audio one second of transcription covers. */
const speed = (model: TranscriptionModel): string =>
  `~${Math.round(1 / model.realTimeFactor)}× real time`

/**
 * The Whisper model that transcribes, among the ones Meeting Copilot knows, with what the evals
 * measured of each. One that is not downloaded cannot be picked; it shows the command that
 * downloads it instead.
 */
export function TranscriptionModelSetting({
  models,
  picked,
  onPick,
  status
}: {
  models: TranscriptionModel[]
  /** The picked model's file name; null for the default one. */
  picked: string | null
  onPick(file: string): void
  /** Beside the title, e.g. the confirmation that the pick was applied. */
  status?: React.ReactNode
}): React.JSX.Element {
  const isPicked = (model: TranscriptionModel): boolean =>
    picked === null ? model.default : picked === model.file

  return (
    <fieldset className="transcription-models">
      <legend>Transcription model</legend>
      {status}
      <ul>
        {models.map((model) => (
          <li key={model.file}>
            <label className="choice">
              <input
                type="radio"
                name="transcription-model"
                checked={isPicked(model)}
                disabled={!model.installed}
                onChange={() => onPick(model.file)}
              />
              <span>
                <strong>
                  {model.name}
                  {model.default && ' (default)'}
                </strong>{' '}
                · {model.sizeMb} MB download · ~{model.memoryMb} MB of memory · {speed(model)} ·{' '}
                {model.werPercent.toFixed(1)}% WER
              </span>
            </label>
            {!model.installed && (
              <p className="hint">
                Not downloaded. Download it with <code>{model.downloadCommand}</code>
              </p>
            )}
          </li>
        ))}
      </ul>
      <p className="hint">
        Used from the next transcription on. Word error rate (WER) on the evals&apos; Portuguese
        meetings and speed on an Apple M5; memory is whisper-server&apos;s while it transcribes.
      </p>
    </fieldset>
  )
}
