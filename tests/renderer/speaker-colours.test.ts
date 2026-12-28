import { describe, expect, test } from 'vitest'
import type { Segment } from '../../src/engine/types'
import {
  assignSpeakerColours,
  coloursOfSpeakers,
  coloursOfTranscript,
  speakerColourOf,
  speakerShown
} from '../../src/renderer/src/speaker-colours'

const said = (speaker: string | null, channel: Segment['channel'] = 'system') => ({
  speaker,
  channel
})

describe('Speaker colours', () => {
  test('the User is always graphite, the others take the palette in order of first appearance', () => {
    const colours = coloursOfTranscript([
      said('Ana'),
      said('Marcos', 'microphone'),
      said('Bruno'),
      said('Ana'),
      said(null),
      said('Carla')
    ])

    expect([...colours]).toEqual([
      ['Ana', 1],
      ['Marcos', 'me'],
      ['Bruno', 2],
      ['Carla', 3]
    ])
  })

  test('is the same every time for the same Meeting', () => {
    const transcript = [said('Speaker 2'), said('Me', 'microphone'), said('Speaker 1')]

    expect([...coloursOfTranscript(transcript)]).toEqual([...coloursOfTranscript(transcript)])
  })

  test('cycles the palette after five other Speakers', () => {
    const names = ['A', 'B', 'C', 'D', 'E', 'F', 'G']
    const colours = assignSpeakerColours(names.map((name) => ({ name, isUser: false })))

    expect(names.map((name) => colours.get(name))).toEqual([1, 2, 3, 4, 5, 1, 2])
  })

  test('"Me" is the User even when no Channel says so', () => {
    expect(coloursOfTranscript([said('Speaker 1', null), said('Me', null)]).get('Me')).toBe('me')
  })

  test('from the Speakers of a Meeting, the label "Me" is the User whatever it is named', () => {
    const colours = coloursOfSpeakers([
      { label: 'Speaker 1', name: 'Ana' },
      { label: 'Me', name: 'Marcos' },
      { label: 'Others', name: 'Others' }
    ])

    expect([...colours]).toEqual([
      ['Ana', 1],
      ['Marcos', 'me'],
      ['Others', 2]
    ])
  })

  describe('the colour of a name, e.g. an Action Item owner', () => {
    const colours = coloursOfTranscript([said('Ana Paula'), said('Marcos', 'microphone')])

    test('matches a Speaker whatever the case and spaces around it', () => {
      expect(speakerColourOf(colours, 'Ana Paula')).toBe(1)
      expect(speakerColourOf(colours, '  ana paula ')).toBe(1)
      expect(speakerColourOf(colours, 'MARCOS')).toBe('me')
    })

    test('"Me" is always the User, even in a Summary written before the User gave a name', () => {
      expect(speakerColourOf(colours, 'Me')).toBe('me')
      expect(speakerColourOf(new Map(), 'me')).toBe('me')
    })

    test('has none for someone who did not speak, or no name', () => {
      expect(speakerColourOf(colours, 'João')).toBeUndefined()
      expect(speakerColourOf(colours, null)).toBeUndefined()
      expect(speakerColourOf(colours, '')).toBeUndefined()
    })
  })

  describe('a name as the app shows it', () => {
    const transcript = [said('Ana'), said('Marcos', 'microphone')]

    test('"Me" is the name the User\'s Segments show', () => {
      expect(speakerShown('Me', transcript)).toBe('Marcos')
      expect(speakerShown(' me', transcript)).toBe('Marcos')
    })

    test('stays "Me" when the User did not speak, and any other name stays as it is', () => {
      expect(speakerShown('Me', [said('Ana')])).toBe('Me')
      expect(speakerShown('Ana', transcript)).toBe('Ana')
    })
  })
})
