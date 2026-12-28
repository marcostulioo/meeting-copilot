import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { SetupWindow } from '../../src/renderer/src/SetupWindow'
import { aModel, FakeMeetingCopilotApi } from './fake-api'

const MB = 1024 * 1024

let api: FakeMeetingCopilotApi
beforeEach(() => {
  api = new FakeMeetingCopilotApi()
  window.meetingCopilot = api
})

describe('the first-run window', () => {
  test('says all is set when whisper-server and the models are installed, and closes on Done', async () => {
    const user = userEvent.setup()
    const close = vi.spyOn(window, 'close').mockImplementation(() => {})
    render(<SetupWindow />)

    expect(await screen.findByText(/all set/i)).toBeInTheDocument()
    expect(screen.getByText(/\/opt\/homebrew\/bin\/whisper-server/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Done' }))
    expect(close).toHaveBeenCalled()
  })

  test('without whisper-server, explains how to install it and checks again on request', async () => {
    const user = userEvent.setup()
    api.setup = {
      ...api.setup,
      whisperServer: { installed: false, path: 'whisper-server' },
      ready: false
    }
    render(<SetupWindow />)

    expect(await screen.findByText('brew install whisper.cpp')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Done' })).not.toBeInTheDocument()

    api.setup = {
      ...api.setup,
      whisperServer: { installed: true, path: '/opt/homebrew/bin/whisper-server' },
      ready: true
    }
    await user.click(screen.getByRole('button', { name: 'Check again' }))

    expect(await screen.findByText(/all set/i)).toBeInTheDocument()
    expect(screen.queryByText('brew install whisper.cpp')).not.toBeInTheDocument()
  })

  test('downloads the missing models with progress, then says all is set', async () => {
    const user = userEvent.setup()
    api.setup = {
      ...api.setup,
      models: [
        aModel({ file: 'ggml-large-v3-turbo-q5_0.bin', bytes: 600 * MB, installed: false }),
        aModel({ file: 'ggml-silero-v6.2.0.bin', bytes: 1 * MB, installed: true }),
        aModel({ file: 'pyannote-segmentation-3-0.onnx', bytes: 6 * MB, installed: false })
      ],
      ready: false
    }
    render(<SetupWindow />)

    const models = await screen.findByRole('list', { name: 'Models' })
    expect(within(models).getByText('ggml-large-v3-turbo-q5_0.bin')).toBeInTheDocument()
    expect(within(models).getAllByText('Missing')).toHaveLength(2)
    expect(within(models).getAllByText('Installed')).toHaveLength(1)

    await user.click(screen.getByRole('button', { name: 'Download models (606 MB)' }))
    expect(api.downloadRequests).toBe(1)
    expect(screen.getByRole('button', { name: /Download models/ })).toBeDisabled()

    act(() =>
      api.sendSetupProgress({
        file: 'pyannote-segmentation-3-0.onnx',
        fileIndex: 1,
        fileCount: 2,
        received: 303 * MB,
        total: 606 * MB
      })
    )
    const progress = screen.getByRole('progressbar', { name: 'Download progress' })
    expect(progress).toHaveAttribute('value', String(303 * MB))
    expect(progress).toHaveAttribute('max', String(606 * MB))
    expect(
      screen.getByText('Downloading pyannote-segmentation-3-0.onnx (2 of 2): 303 of 606 MB')
    ).toBeInTheDocument()

    await act(async () => api.finishDownload())

    expect(await screen.findByText(/all set/i)).toBeInTheDocument()
    expect(within(models).queryByText('Missing')).not.toBeInTheDocument()
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
  })

  test('a failed download shows why and can be tried again', async () => {
    const user = userEvent.setup()
    api.setup = {
      ...api.setup,
      models: [aModel({ file: 'ggml-silero-v6.2.0.bin', installed: false })],
      ready: false
    }
    render(<SetupWindow />)

    await user.click(await screen.findByRole('button', { name: /Download models/ }))
    await act(async () =>
      api.failDownload(new Error('Download of ggml-silero-v6.2.0.bin failed its checksum'))
    )

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Download of ggml-silero-v6.2.0.bin failed its checksum'
    )
    await user.click(screen.getByRole('button', { name: /Download models/ }))
    expect(api.downloadRequests).toBe(2)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  test('lists the steps in its sidebar, each with whether it is done', async () => {
    api.setup = {
      ...api.setup,
      models: [aModel({ file: 'ggml-silero-v6.2.0.bin', installed: false })],
      ready: false
    }
    render(<SetupWindow />)

    const steps = await screen.findByRole('list', { name: 'Setup steps' })
    await within(steps).findByText('Missing')
    const items = within(steps).getAllByRole('listitem')
    expect(items.map((item) => item.textContent)).toEqual([
      'whisper.cpp' + 'Done',
      'Models' + 'Missing',
      'Ready' + 'Not yet'
    ])
  })

  test('a step in the sidebar shows its section', async () => {
    const user = userEvent.setup()
    const scrolled: string[] = []
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this.id)
    }
    render(<SetupWindow />)

    await user.click(await screen.findByRole('button', { name: /Models/ }))

    expect(scrolled).toEqual(['models-heading'])
  })

  test('says so when the status cannot be read', async () => {
    api.getSetupStatus = () => Promise.reject(new Error('main process gone'))
    render(<SetupWindow />)

    expect(await screen.findByRole('alert')).toHaveTextContent('main process gone')
  })
})
