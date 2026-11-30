import { engine, Entity, Transform, AudioSource } from '@dcl/sdk/ecs'

export const SOUNDS = {
  ambience: 'assets/Sounds/Prehistoric Forest Ambience.mp3',
  music: 'assets/Sounds/Mutated T-Rex Boss Fight (Music).mp3',
  voice1: 'assets/Sounds/Introduction (voice 1).mp3',
  voice2: 'assets/Sounds/Walk into Field (voice 2).mp3',
  voice3: 'assets/Sounds/Mutated T-Rex Description (voice 3).mp3',
  voice4: 'assets/Sounds/The Mutant Attacks (voice 4).mp3',
  voice5: 'assets/Sounds/Defeat (voice 5).mp3',
  voice6: 'assets/Sounds/Victory (voice 6).mp3',
  bossRoar: 'assets/Sounds/Mutated T-Rex Roar 1.mp3',
  bossPain: 'assets/Sounds/Mutated T-Rex Roar 2 (in pain).mp3',
  playerRoar: 'assets/Sounds/Player T-Rex Roar 1.mp3',
  playerVictory: 'assets/Sounds/Player T-Rex Victory Roar.mp3',
  playerPain: 'assets/Sounds/Player T-Rex Roar 2 (in pain).mp3',
  mutantStomp2: 'assets/Sounds/Mutated T-Rex Stomp 2.mp3',
  mutantKick: 'assets/Sounds/Mutant Kick.mp3',
  rippingGuts: 'assets/Sounds/Ripping Guts Out.mp3'
}

// Clip lengths in seconds, measured from the files. Used to detect the end of a clip
// even if the engine's "finished" signal never arrives.
export const LENGTH = {
  voice1: 10.53,
  voice2: 17.32,
  voice3: 24.45,
  voice4: 12.43,
  voice5: 7.39,
  roar: 4.08
}

// One global (non-spatial) AudioSource per channel, so overlapping sounds don't cut each other off.
export let ambience: Entity
export let music: Entity
export let narrator: Entity
export let bossVoice: Entity
export let playerVoice: Entity
export let bodyLand: Entity
export let kickHit: Entity
export let ripping: Entity

function makeChannel(clip: string, volume: number, loop = false): Entity {
  const e = engine.addEntity()
  Transform.create(e) // an AudioSource without a Transform never plays
  AudioSource.create(e, { audioClipUrl: clip, playing: false, loop, volume, global: true })
  return e
}

type Fade = { target: number; perSecond: number; stopAtEnd: boolean }
const fades = new Map<Entity, Fade>()

type Watch = { entity: Entity; length: number; elapsed: number; onEnd: () => void }
let watches: Watch[] = []

// Forest bed was 0.7; narration was 1. Every voice line shares the narrator channel.
const AMBIENCE_VOLUME = 0.44625 // 15% lower, then 25% lower again
const VOICE_VOLUME = 1.15 // 15% higher
const ROAR_VOLUME = 4 // every roar, including pain and the victory roar
export const MUSIC_SCALE = 0.4875 // boss music 35% lower, then 25% lower again; every music level is multiplied by this

export function setupAudio() {
  ambience = makeChannel(SOUNDS.ambience, AMBIENCE_VOLUME, true)
  music = makeChannel(SOUNDS.music, MUSIC_SCALE, true)
  narrator = makeChannel(SOUNDS.voice1, VOICE_VOLUME)
  bossVoice = makeChannel(SOUNDS.bossRoar, ROAR_VOLUME)
  playerVoice = makeChannel(SOUNDS.playerRoar, ROAR_VOLUME)
  bodyLand = makeChannel(SOUNDS.mutantStomp2, 1)
  kickHit = makeChannel(SOUNDS.mutantKick, 1)
  ripping = makeChannel(SOUNDS.rippingGuts, 1)
  engine.addSystem(audioSystem)
}

export function play(entity: Entity, clip: string, volume?: number) {
  if (volume !== undefined) AudioSource.getMutable(entity).volume = volume
  fades.delete(entity)
  AudioSource.playSound(entity, clip)
}

// Plays a one-shot clip and calls onEnd when it finishes.
export function playThen(entity: Entity, clip: string, length: number, onEnd: () => void) {
  play(entity, clip)
  watches = watches.filter((w) => w.entity !== entity)
  watches.push({ entity, length, elapsed: 0, onEnd })
}

// Eases a channel's volume to `target` over `seconds`; optionally stops it once it gets there.
export function fadeTo(entity: Entity, target: number, seconds: number, stopAtEnd = false) {
  const from = AudioSource.get(entity).volume ?? 1
  fades.set(entity, { target, perSecond: Math.abs(target - from) / Math.max(seconds, 0.01), stopAtEnd })
}

/** Game restart: everything silent, no fades or end-of-clip callbacks pending, volumes back to the start. */
export function resetAudio() {
  for (const e of [ambience, music, narrator, bossVoice, playerVoice, bodyLand, kickHit, ripping]) AudioSource.stopSound(e)
  fades.clear()
  watches = []
  AudioSource.getMutable(ambience).volume = AMBIENCE_VOLUME
  AudioSource.getMutable(music).volume = MUSIC_SCALE
  AudioSource.getMutable(bossVoice).volume = ROAR_VOLUME
  AudioSource.getMutable(playerVoice).volume = ROAR_VOLUME
}

function audioSystem(dt: number) {
  for (const [entity, f] of fades) {
    const src = AudioSource.getMutable(entity)
    const v = src.volume ?? 1
    const step = f.perSecond * dt
    src.volume = Math.abs(f.target - v) <= step ? f.target : v + Math.sign(f.target - v) * step
    if (src.volume === f.target) {
      fades.delete(entity)
      if (f.stopAtEnd) AudioSource.stopSound(entity)
    }
  }

  if (watches.length === 0) return
  const done: Watch[] = []
  for (const w of watches) {
    w.elapsed += dt
    const stopped = !(AudioSource.get(w.entity).playing ?? false)
    // The engine flips `playing` to false when a clip ends on its own; the length is the fallback.
    if ((stopped && w.elapsed >= w.length * 0.9) || w.elapsed >= w.length + 0.75) done.push(w)
  }
  if (done.length === 0) return
  watches = watches.filter((w) => !done.includes(w))
  for (const w of done) w.onEnd()
}
