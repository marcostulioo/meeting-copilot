import { useEffect, useId, useState } from 'react'
import type { Settings, SettingsState } from '../../engine/types'
import { errorText } from './format'

/** Where one Setting's last change stands: shown next to it, never in a banner. */
export type ApplyStatus =
  { state: 'idle' } | { state: 'saving' } | { state: 'saved' } | { state: 'failed'; reason: string }

export interface Apply {
  status: ApplyStatus
  /** Sends the change to the engine; resolves with whether it was applied. */
  apply(changes: Partial<Settings>): Promise<boolean>
  /** Forgets the last outcome, e.g. once the User edits the value again. */
  clear(): void
}

/**
 * Applies changes to one Setting as soon as the User makes them, and keeps its outcome for the
 * inline confirmation or the engine's reason for refusing it. `onSaved` gets the Settings the
 * engine answers with, so every pane shows what is really stored.
 */
export function useApply(onSaved: (settings: SettingsState) => void): Apply {
  const api = window.meetingCopilot
  const [status, setStatus] = useState<ApplyStatus>({ state: 'idle' })

  async function apply(changes: Partial<Settings>): Promise<boolean> {
    setStatus({ state: 'saving' })
    try {
      onSaved(await api.updateSettings(changes))
      setStatus({ state: 'saved' })
      return true
    } catch (error) {
      setStatus({ state: 'failed', reason: errorText(error) })
      return false
    }
  }

  return { status, apply, clear: () => setStatus({ state: 'idle' }) }
}

/** A short "Saved" beside a Setting once its change is applied; it fades (not under reduced motion). */
export function SavedMark({ status }: { status: ApplyStatus }): React.JSX.Element | null {
  if (status.state !== 'saved') return null
  return (
    <span role="status" className="setting-saved">
      Saved
    </span>
  )
}

/** Why the engine refused a change, under the Setting, until the value is edited again. */
export function RefusalText({
  status,
  id
}: {
  status: ApplyStatus
  /** For the control's aria-describedby, so a screen reader reads the refusal with it. */
  id?: string
}): React.JSX.Element | null {
  if (status.state !== 'failed') return null
  return (
    <p role="alert" id={id} className="error setting-error">
      {status.reason}
    </p>
  )
}

/** What a field's control needs to be labelled and described by its shell. */
export interface FieldControlProps {
  id: string
  'aria-describedby'?: string
  'aria-invalid'?: true
}

/**
 * One Setting with a control of its own (text field, menu): the label with the inline
 * confirmation beside it (not inside it, so the control's name stays the label), the control,
 * the refusal and the hint under it.
 */
export function SettingField({
  label,
  status,
  hint,
  children,
  extra
}: {
  label: string
  status: ApplyStatus
  hint?: React.ReactNode
  children(props: FieldControlProps): React.ReactNode
  /** Shown under the hint, e.g. a warning about the applied value. */
  extra?: React.ReactNode
}): React.JSX.Element {
  const id = useId()
  const errorId = useId()
  const hintId = useId()
  const failed = status.state === 'failed'
  const describedBy = [hint && hintId, failed && errorId].filter(Boolean).join(' ')
  return (
    <div className="setting-field">
      <div className="field-head">
        <label htmlFor={id}>{label}</label>
        <SavedMark status={status} />
      </div>
      {children({
        id,
        ...(describedBy && { 'aria-describedby': describedBy }),
        ...(failed && { 'aria-invalid': true })
      })}
      <RefusalText status={status} id={errorId} />
      {hint && (
        <p className="hint" id={hintId}>
          {hint}
        </p>
      )}
      {extra}
    </div>
  )
}

/**
 * A text Setting applied when the User is done with it: on leaving the field, or on Enter in a
 * one-line field (Enter starts a new line in a multi-line one). Escape puts back the applied
 * value. Nothing is sent when the text did not change. A refused value stays in the field,
 * marked invalid with the reason under it, for the User to fix.
 */
export function TextSetting({
  label,
  value,
  onCommit,
  multiline = false,
  type = 'text',
  placeholder,
  rows,
  min,
  step,
  hint,
  extra
}: {
  label: string
  /** The applied value, as the field shows it. */
  value: string
  /** Applies the text; rejects with the engine's reason when it refuses it. */
  onCommit(text: string): Promise<unknown>
  multiline?: boolean
  type?: 'text' | 'number'
  placeholder?: string
  rows?: number
  min?: number
  step?: number
  hint?: React.ReactNode
  extra?: React.ReactNode
}): React.JSX.Element {
  const [draft, setDraft] = useState(value)
  const [status, setStatus] = useState<ApplyStatus>({ state: 'idle' })

  // The applied value changed (e.g. the engine normalized it): show it.
  useEffect(() => setDraft(value), [value])

  async function commit(): Promise<void> {
    if (draft === value) return
    setStatus({ state: 'saving' })
    try {
      await onCommit(draft)
      setStatus({ state: 'saved' })
    } catch (error) {
      setStatus({ state: 'failed', reason: errorText(error) })
    }
  }

  const handlers = {
    value: draft,
    placeholder,
    onChange(event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>): void {
      setDraft(event.target.value)
      setStatus({ state: 'idle' })
    },
    onBlur: () => void commit(),
    onKeyDown(event: React.KeyboardEvent): void {
      if (event.key === 'Escape') {
        setDraft(value)
        setStatus({ state: 'idle' })
      } else if (event.key === 'Enter' && !multiline) {
        event.preventDefault()
        void commit()
      }
    }
  }

  return (
    <SettingField label={label} status={status} hint={hint} extra={extra}>
      {(control) =>
        multiline ? (
          <textarea rows={rows} {...control} {...handlers} />
        ) : (
          <input type={type} min={min} step={step} {...control} {...handlers} />
        )
      }
    </SettingField>
  )
}

/** A Setting that is on or off, applied when ticked, with its outcome beside it. */
export function CheckboxSetting({
  label,
  checked,
  apply,
  onChange,
  hint
}: {
  label: string
  checked: boolean
  apply: Apply
  onChange(checked: boolean): void
  hint?: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="setting-field">
      <div className="choice-row">
        <label className="choice">
          <input
            type="checkbox"
            checked={checked}
            disabled={apply.status.state === 'saving'}
            onChange={(event) => onChange(event.target.checked)}
          />
          {label}
        </label>
        <SavedMark status={apply.status} />
      </div>
      <RefusalText status={apply.status} />
      {hint && <p className="hint">{hint}</p>}
    </div>
  )
}

/** A titled group of Settings in a pane, boxed like System Settings' grouped rows. */
export function SettingGroup({
  title,
  children
}: {
  title: string
  children: React.ReactNode
}): React.JSX.Element {
  const id = useId()
  return (
    <section className="setting-group" aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      <div className="setting-group-body">{children}</div>
    </section>
  )
}
