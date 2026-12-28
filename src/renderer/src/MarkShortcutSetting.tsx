import { ShortcutPicker } from './ShortcutPicker'

/**
 * The Mark moment shortcut, next to the recording one in Settings: pressed during a call, from
 * any app, it adds "★ Marked at <time>" to the Meeting's User Notes. Self-contained (it reads and
 * saves only its own shortcut, apart from any Settings form), so a Settings pane mounts it as is.
 */
export function MarkShortcutSetting(): React.JSX.Element {
  const api = window.meetingCopilot
  return (
    <section className="mark-shortcut" aria-labelledby="mark-shortcut-heading">
      <h3 id="mark-shortcut-heading">Mark moment</h3>
      <ShortcutPicker
        load={() => api.getMarkShortcut()}
        change={(accelerator) => api.changeMarkShortcut(accelerator)}
        changeLabel="Change Mark moment shortcut"
        works="During a Meeting, adds the time to its User Notes from any app; the Summary weighs what was said then."
      />
    </section>
  )
}
