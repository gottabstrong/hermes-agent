import { describe, expect, it } from 'vitest'

import {
  interceptsTypedVoiceStop,
  isVoiceAudioStopCommand,
  isVoiceEndCommand,
  isVoiceStopCommand
} from './voice-stop-word'

describe('isVoiceStopCommand', () => {
  it('matches bare stop commands', () => {
    for (const phrase of ['stop', 'Stop', 'STOP', 'stop.', 'stop!', ' stop ', 'stop…']) {
      expect(isVoiceStopCommand(phrase, { mode: 'default' })).toBe(true)
    }
  })

  it('matches multi-word stop phrases', () => {
    for (const phrase of [
      'stop listening',
      'stop it',
      'please stop',
      'stop please',
      "that's all",
      'that is all',
      'never mind',
      'nevermind',
      'end conversation',
      'end the conversation',
      'goodbye',
      'bye',
      'cancel'
    ]) {
      expect(isVoiceStopCommand(phrase, { mode: 'default' })).toBe(true)
    }
  })

  it('matches stop commands addressed to Hermes', () => {
    for (const phrase of ['hermes stop', 'hey hermes stop', 'hey hermes, stop', 'ok stop', 'okay stop']) {
      expect(isVoiceStopCommand(phrase, { mode: 'default' })).toBe(true)
    }
  })

  it('does NOT match substantive requests that merely contain "stop"', () => {
    for (const phrase of [
      'stop the docker container',
      'how do I stop a running process',
      'can you stop the deployment',
      'stop the music and play something else',
      "don't stop now",
      'the bus stop is closed'
    ]) {
      expect(isVoiceStopCommand(phrase, { mode: 'default' })).toBe(false)
    }
  })

  it('does not match bare address words or empty input', () => {
    for (const phrase of ['', '  ', 'hermes', 'hey hermes', 'ok', 'okay', 'hey']) {
      expect(isVoiceStopCommand(phrase, { mode: 'default' })).toBe(false)
    }
  })

  it('does not match unrelated short utterances', () => {
    for (const phrase of ['hello', 'yes', 'what time is it', 'thanks']) {
      expect(isVoiceStopCommand(phrase, { mode: 'default' })).toBe(false)
    }
  })

  it('honours configured voice.stop_phrases in any language (#117801)', () => {
    const config = { mode: 'custom' as const, phrases: ['отбой', 'стоп', 'stop'] }

    expect(isVoiceStopCommand('отбой', config)).toBe(true)
    expect(isVoiceStopCommand('Стоп!', config)).toBe(true)
    expect(isVoiceStopCommand('hermes отбой', config)).toBe(true)
    expect(isVoiceStopCommand('stop the docker container', config)).toBe(false)
    // Built-in English extras are NOT active when the key is set.
    expect(isVoiceStopCommand('goodbye', config)).toBe(false)
  })

  it('matches configured phrases regardless of Unicode form and script punctuation (#117801)', () => {
    const config = { mode: 'custom' as const, phrases: ['отбой', 'стоп', '停止'] }

    // Whisper can emit decomposed (NFD) Cyrillic: "й" as "и" + combining breve.
    expect(isVoiceStopCommand('Отбой.'.normalize('NFD'), config)).toBe(true)
    expect(isVoiceStopCommand('«Стоп»', config)).toBe(true)
    expect(isVoiceStopCommand('停止。', config)).toBe(true)
    expect(isVoiceStopCommand('стоп машина', config)).toBe(false)
  })

  it('matches the built-in list with typographic apostrophes', () => {
    expect(isVoiceStopCommand('That’s all.', { mode: 'default' })).toBe(true)
  })

  it('disables spoken stop when voice.stop_phrases is an empty list', () => {
    expect(isVoiceStopCommand('stop', { mode: 'disabled' })).toBe(false)
    expect(isVoiceStopCommand('отбой', { mode: 'disabled' })).toBe(false)
  })
})

describe('interceptsTypedVoiceStop', () => {
  it('intercepts a typed explicit dismissal while the conversation is active', () => {
    for (const text of ['you are dismissed', 'You are dismissed.', 'hey hermes, you are dismissed']) {
      expect(interceptsTypedVoiceStop(true, text)).toBe(true)
    }
  })

  it('never intercepts legacy stop words — only an explicit dismissal ends', () => {
    for (const text of ['stop', 'Stop.', 'never mind', 'goodbye', 'bye']) {
      expect(interceptsTypedVoiceStop(true, text)).toBe(false)
    }
  })

  it('never intercepts when the voice conversation is inactive', () => {
    for (const text of ['stop', 'never mind', 'goodbye']) {
      expect(interceptsTypedVoiceStop(false, text)).toBe(false)
    }
  })

  it('passes through substantive messages during a conversation', () => {
    for (const text of ['stop the docker container', 'how do I stop a process', 'hello']) {
      expect(interceptsTypedVoiceStop(true, text)).toBe(false)
    }
  })

  it('passes through when attachments ride along (real payload)', () => {
    expect(interceptsTypedVoiceStop(true, 'stop', 1)).toBe(false)
  })
})

// Split semantics: bare playback-only stops ("stop", "never mind", "cancel", …)
// cut audio only and never end hands-free conversation. Explicit dismissals
// ("you are dismissed") end the conversation. Audio-stop wins when both match.
describe('isVoiceAudioStopCommand', () => {
  it('matches bare playback-only stops', () => {
    for (const phrase of ['stop', 'Stop.', 'STOP!', 'stop listening', 'stop it', 'stop please', 'please stop', 'never mind', 'nevermind', 'cancel', ' stop ']) {
      expect(isVoiceAudioStopCommand(phrase)).toBe(true)
    }
  })

  it('does not match explicit dismissals (those end the conversation)', () => {
    for (const phrase of ['you are dismissed', 'stop conversation', 'end the conversation', 'we are done']) {
      expect(isVoiceAudioStopCommand(phrase)).toBe(false)
    }
  })

  it('does not match substantive requests or empty input', () => {
    for (const phrase of ['', 'stop the docker container', 'how do I stop a process', 'the bus stop is closed', 'hello']) {
      expect(isVoiceAudioStopCommand(phrase)).toBe(false)
    }
  })
})

describe('isVoiceEndCommand', () => {
  it('matches only the explicit dismissal phrase', () => {
    for (const phrase of ['you are dismissed', 'You are dismissed.', 'you are dismissed hermes', "you're dismissed", 'you are dismissed, hermes, please']) {
      expect(isVoiceEndCommand(phrase, { mode: 'default' })).toBe(true)
    }
  })

  it('does NOT match legacy end-style phrases — only an explicit dismissal ends', () => {
    for (const phrase of ['stop conversation', 'end the conversation', "we're done", 'quit conversation', 'terminate conversation', 'exit conversation']) {
      expect(isVoiceEndCommand(phrase, { mode: 'default' })).toBe(false)
    }
  })

  it('does NOT match bare playback-only stops (audio-stop owns them)', () => {
    for (const phrase of ['stop', 'never mind', 'cancel', 'bye', 'please stop']) {
      expect(isVoiceEndCommand(phrase, { mode: 'default' })).toBe(false)
    }
  })

  it('honours the user\'s custom stop_phrases dismissal ("you are dismissed")', () => {
    const config = { mode: 'custom' as const, phrases: ['you are dismissed'] }

    expect(isVoiceEndCommand('you are dismissed', config)).toBe(true)
    expect(isVoiceEndCommand('You are dismissed.', config)).toBe(true)
    // Audio-only stops from the user's config are still NOT dismissals.
    expect(isVoiceEndCommand('stop', config)).toBe(false)
    expect(isVoiceEndCommand('stop the docker container', config)).toBe(false)
    expect(isVoiceEndCommand('goodbye', config)).toBe(false)
  })

  it('audio-stop classification wins even when stop_phrases includes "stop"', () => {
    const config = { mode: 'custom' as const, phrases: ['stop', 'you are dismissed'] }

    expect(isVoiceAudioStopCommand('stop')).toBe(true)
    expect(isVoiceEndCommand('stop', config)).toBe(false)
    expect(isVoiceEndCommand('you are dismissed', config)).toBe(true)
  })
})
