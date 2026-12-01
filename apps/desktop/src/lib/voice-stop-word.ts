// Spoken stop-word detection for the voice conversation loop.
//
// When someone is in a hands-free "Hey Hermes" voice chat, the natural way to
// end it is to SAY "stop" — not reach for the mouse. Without this, a spoken
// "stop" is just transcribed and sent to the agent as a normal turn, so the
// conversation never ends (the reported bug). This matcher recognises a short
// utterance whose entire content is a stop command and ends the conversation
// instead of submitting it.
//
// Deliberately conservative: it only fires when the WHOLE utterance is a stop
// phrase (optionally addressed to Hermes), so a real turn that merely contains
// the word "stop" — e.g. "stop the docker container" or "how do I stop a
// running process" — is never swallowed.
//
// Config: a customised `voice.stop_phrases` replaces the built-in English list
// (any language). Absent or left at the backend default, the English list below
// is used. An explicit empty list disables spoken stop entirely — mirroring
// `speech.voice.mode.is_voice_stop_phrase` (#117801).

import { $voiceStopPhraseConfig, type VoiceStopPhraseConfig } from '@/store/voice-prefs'

// Canonical English stop commands used while `voice.stop_phrases` is unset or
// still the backend default (see `applyVoiceStopPhraseFromConfig`).
const STOP_PHRASES: readonly string[] = [
  'stop',
  'stop listening',
  'stop it',
  'stop please',
  'please stop',
  'stop stop',
  'that is all',
  "that's all",
  'never mind',
  'nevermind',
  'end conversation',
  'end the conversation',
  'goodbye',
  'good bye',
  'bye',
  'cancel'
]

// Optional address prefixes so "hermes stop" / "ok stop" / "hey hermes, stop"
// still count. Stripped before matching the core phrase.
const ADDRESS_PREFIXES: readonly string[] = ['hey hermes', 'hey hermes,', 'hermes', 'hermes,', 'ok', 'okay', 'hey']

// Normalise: Unicode-compose (so an NFD "отбой" from STT equals the NFC phrase
// in config.yaml), lowercase, turn punctuation from ANY script into spaces
// ("стоп!", "«отбой»", "停止。"), collapse whitespace. Transcripts and
// configured phrases go through the same function, so the match stays exact —
// like the backend's `is_voice_stop_phrase` — just punctuation-insensitive.
function normalize(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\p{P}+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function stripAddress(text: string): string {
  for (const prefix of ADDRESS_PREFIXES) {
    if (text === prefix) {
      // Bare address ("hermes") is not a stop command on its own.
      continue
    }

    if (text.startsWith(`${prefix} `)) {
      return text.slice(prefix.length + 1).trim()
    }
  }

  return text
}

const DEFAULT_PHRASES = STOP_PHRASES.map(normalize)

function phrasesForConfig(config: VoiceStopPhraseConfig): readonly string[] | null {
  if (config.mode === 'disabled') {
    return null
  }

  if (config.mode === 'custom') {
    return config.phrases.map(normalize).filter(phrase => phrase.length > 0)
  }

  return DEFAULT_PHRASES
}

/**
 * True when the entire spoken utterance is a stop command (optionally addressed
 * to Hermes). Returns false for anything that merely contains "stop" as part of
 * a longer, substantive request.
 *
 * Pass `config` in tests; production reads `$voiceStopPhraseConfig`.
 */
export function isVoiceStopCommand(
  transcript: string,
  config: VoiceStopPhraseConfig = $voiceStopPhraseConfig.get()
): boolean {
  if (!transcript) {
    return false
  }

  const phrases = phrasesForConfig(config)

  if (phrases == null || phrases.length === 0) {
    return false
  }

  const normalized = normalize(transcript)

  if (!normalized) {
    return false
  }

  // Match with the address prefix stripped, and also as-is (so a bare "stop"
  // with no prefix still matches, and "please stop" — where "please" isn't a
  // prefix — matches directly).
  const candidates = new Set([normalized, stripAddress(normalized)])

  for (const candidate of candidates) {
    if (phrases.includes(candidate)) {
      return true
    }
  }

  return false
}

// ── Split spoken stop into two classes ──────────────────────────────────────
//
// A spoken "stop" is most often a playback-only request: the user wants the
// current reply to quit talking NOW, but they are still in the hands-free
// conversation and expect to speak next. Ending the whole loop on that bare
// "stop" is the bug this split fixes.
//
//   • Audio-stop  — cut the reply's audio, keep the mic live ("stop", "never
//                   mind", "please stop", "cancel", …). These never end the
//                   conversation; they only interrupt playback.
//   • End-command — end hands-free conversation mode ("you are dismissed",
//                   "stop conversation", "end the conversation", …). These run
//                   the existing onStopWord teardown.
//
// Audio-stop wins when an utterance matches both lists (bare "stop" stays an
// audio cut, not a conversation end). Explicit dismissal words can only ever
// come from the end list — a config `voice.stop_phrases: [stop]` or a custom
// "stop"-style phrase is treated as audio-stop unless it reads as a dismissal.
//
// Only WHOLE utterances match, the same conservative rule the original matcher
// uses: "stop the docker container" is never swallowed, and neither is "you are
// dismissed but first run the build".

// Audio-only stop phrases (English). These cut playback without ending the
// conversation, so a bare "stop" from a user who may want to resume the reply
// keeps the mic open. Kept fixed (not config-driven) so a custom stop_phrases
// cannot accidentally make audio-stop disappear.
//
// The legacy playback-only defaults ("goodbye", "bye", "that is all") stay here
// too: saying one cuts the reply audio but never ends hands-free mode. Only an
// explicit dismissal ends the loop.
const AUDIO_STOP_PHRASES: readonly string[] = [
  'stop',
  'stop listening',
  'stop it',
  'stop please',
  'please stop',
  'stop stop',
  'never mind',
  'nevermind',
  'cancel',
  'goodbye',
  'good bye',
  'bye',
  'that is all',
  "that's all",
  'enough',
  'silence',
  'shut up',
  'halte mal',
  'parar'
]

// Explicit conversation-end commands. ONLY an explicit dismissal ends hands-free
// mode: the user must say "you are dismissed" (optionally addressed to Hermes or
// with a trailing courtesy word). Every other spoken phrase — "stop", "bye",
// "we're done", "end the conversation", "quit conversation" — is playback-only
// and never tears the loop down. The list is anchored, whole-utterance, and
// deliberately narrow so ambient noise, STT hallucination, or a reply echo can
// never accidentally be classified as a dismissal.
const DISMISSAL_CORES: readonly string[] = ['you are dismissed', 'you re dismissed']


// Tokens a dismissal utterance may carry after the core phrase, so
// "you are dismissed, hermes" / "you're dismissed please" still count.
const DISMISSAL_ALLOWED_TOKENS = new Set([
  'hermes',
  'please',
  'thank',
  'you',
  'thanks',
  'now',
  'ok',
  'okay',
  'that',
  'is',
  'all'
])

/** True when a normalized candidate is exactly a dismissal phrase plus an
 *  optional address / courtesy suffix. */
function isDismissalPhrase(candidate: string): boolean {
  for (const core of DISMISSAL_CORES) {
    if (candidate === core) {
      return true
    }

    if (!candidate.startsWith(`${core} `)) {
      continue
    }

    const rest = candidate.slice(core.length).trim()

    if (!rest) {
      return true
    }

    let allowed = true

    for (const token of rest.split(' ')) {
      if (!DISMISSAL_ALLOWED_TOKENS.has(token)) {
        allowed = false

        break
      }
    }

    if (allowed) {
      return true
    }
  }

  return false
}

const DEFAULT_AUDIO_STOP = AUDIO_STOP_PHRASES.map(normalize)

function matchesAny(candidates: readonly string[], phrases: readonly string[]): boolean {
  return candidates.some(candidate => phrases.includes(candidate))
}

function candidatesFor(transcript: string): readonly string[] | null {
  if (!transcript) {
    return null
  }

  const normalized = normalize(transcript)

  if (!normalized) {
    return null
  }

  // Match with the address prefix stripped and also as-is.
  return Array.from(new Set([normalized, stripAddress(normalized)]))
}

/**
 * True when the utterance is a playback-only stop: it should cut the reply's
 * audio but leave hands-free conversation running. Never ends the loop.
 *
 * Fixed English list, irrespective of `voice.stop_phrases`, so custom config
 * cannot silently lose audio-stop. Whole-utterance match only.
 */
export function isVoiceAudioStopCommand(transcript: string): boolean {
  const candidates = candidatesFor(transcript)

  if (!candidates) {
    return false
  }

  return matchesAny(candidates, DEFAULT_AUDIO_STOP)
}

/**
 * True when the utterance is an explicit dismissal that ends the hands-free
 * conversation. Built-in explicit dismissals plus any configured
 * `voice.stop_phrases` entries that read as dismissals (e.g. the user's
 * "you are dismissed"). Bare audio-stop phrases ("stop", "never mind", …) are
 * excluded from the end list on purpose — audio-stop owns those.
 *
 * A custom config replaces the built-in English dismissal list with its own
 * phrases, mirroring `isVoiceStopCommand`; "stop"/"bye"/"cancel" entries in
 * config are still treated as audio-stop, not conversation-ends.
 */
export function isVoiceEndCommand(
  transcript: string,
  config: VoiceStopPhraseConfig = $voiceStopPhraseConfig.get()
): boolean {
  const candidates = candidatesFor(transcript)

  if (!candidates) {
    return false
  }

  // The only spoken dismissal that ends hands-free mode: "you are dismissed"
  // (plus address / courtesy suffixes). Everything else is playback-only.
  if (candidates.some(isDismissalPhrase)) {
    return true
  }

  // A custom config may add explicit dismissal phrases, but only ones that
  // normalize to the dismissal rule; audio-stop phrases never end the loop.
  if (config.mode !== 'custom' || config.phrases.length === 0) {
    return false
  }

  const configured = config.phrases.map(normalize).filter(isDismissalPhrase)

  return candidates.some(candidate => configured.includes(candidate))
}

/**
 * Typed-stop interception decision for the composer: a bare stop command
 * typed while the voice conversation is live ends the conversation instead of
 * being sent as a turn. Attachments mean the message is a real payload —
 * never intercepted. Outside a voice conversation typed text always passes
 * through unchanged.
 */
export function interceptsTypedVoiceStop(conversationActive: boolean, text: string, attachmentCount = 0): boolean {
  return conversationActive && attachmentCount === 0 && isVoiceEndCommand(text)
}
