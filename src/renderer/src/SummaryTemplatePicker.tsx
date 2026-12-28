import { useCallback, useEffect, useId, useState } from 'react'
import type { SummaryTemplate, SummaryTemplateId } from '../../engine/types'

/** The Summary templates the engine lists, and whether "custom" has instructions to send. */
export interface TemplateChoices {
  templates: SummaryTemplate[]
  /** The template a Meeting with none of its own is summarized with (Settings). */
  defaultTemplate: SummaryTemplateId
  customReady: boolean
}

/**
 * The Summary templates from the engine's Settings, read again whenever the window comes back
 * to the front (e.g. after writing custom instructions in the Settings window). Null until
 * they are read, or when they cannot be.
 */
export function useTemplateChoices(): TemplateChoices | null {
  const api = window.meetingCopilot
  const [choices, setChoices] = useState<TemplateChoices | null>(null)

  const load = useCallback(async () => {
    try {
      const settings = await api.getSettings()
      setChoices({
        templates: settings.summaryTemplates,
        defaultTemplate: settings.defaultSummaryTemplate,
        customReady: settings.customSummaryInstructions !== ''
      })
    } catch {
      // Without Settings there is nothing to pick from: the picker stays hidden.
      setChoices(null)
    }
  }, [api])

  useEffect(() => {
    void load()
    const reload = (): void => void load()
    window.addEventListener('focus', reload)
    return () => window.removeEventListener('focus', reload)
  }, [load])

  return choices
}

/** "Stand-up", or the id itself for a template the engine no longer lists. */
export const templateName = (choices: TemplateChoices, id: SummaryTemplateId): string =>
  choices.templates.find((template) => template.id === id)?.name ?? id

/**
 * The per-Meeting Summary template menu, next to Regenerate: picking one keeps it for the
 * Meeting's next Summary. "Custom" can only be picked once its instructions are written in
 * Settings.
 */
export function SummaryTemplatePicker({
  choices,
  value,
  disabled,
  onPick
}: {
  choices: TemplateChoices
  value: SummaryTemplateId
  disabled?: boolean
  onPick(template: SummaryTemplateId): void
}): React.JSX.Element {
  const id = useId()
  const described = choices.templates.find((template) => template.id === value)
  return (
    <div className="summary-template">
      <label htmlFor={id}>Template</label>
      <select
        id={id}
        value={value}
        disabled={disabled}
        title={described?.description}
        onChange={(event) => onPick(event.target.value as SummaryTemplateId)}
      >
        {choices.templates.map((template) => {
          const unwritten = template.id === 'custom' && !choices.customReady
          return (
            <option
              key={template.id}
              value={template.id}
              disabled={unwritten}
              title={template.description}
            >
              {unwritten ? `${template.name} (write it in Settings)` : template.name}
            </option>
          )
        })}
      </select>
    </div>
  )
}
