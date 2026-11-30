import { engine, Entity, Transform, AudioSource } from '@dcl/sdk/ecs'
import { EntityNames } from '../assets/scene/entity-names'

// Stomps on each foot strike, alternating Stomp 1 / Stomp 2 per Rex. Strike times (seconds into
// the clip) were read from the toe bones in DinoBossWorld.blend at 24 fps; looping clips repeat
// every `period`. Each stomp has its own channel so a stomp isn't cut off by the next one.
// A run stride asks for the same stomp again before that clip has finished, and a channel
// that is still playing does not restart — so one copy of each stomp sounds on a stride and
// stays silent on the next. A second copy of each lets every stride start on a channel that
// has already finished.
type Steps = { times: number[]; period?: number }
const STEPS: Record<string, Steps> = {
  Player_Walk: { times: [8 / 24, 22 / 24], period: 28 / 24 },
  Player_Run: { times: [5 / 24, 14 / 24], period: 18 / 24 },
  Boss_Run: { times: [6 / 24, 18 / 24], period: 24 / 24 },
  // Boss_Walk (authored for the fight): the right foot lands at the loop start, the left half a loop later
  Boss_Walk: { times: [1 / 24, 37 / 24], period: 72 / 24 },
  Boss_Leap: { times: [65 / 24] } // both feet land together
}

const CLIPS = {
  boss: ['assets/Sounds/Mutated T-Rex Stomp 1.mp3', 'assets/Sounds/Mutated T-Rex Stomp 2.mp3'],
  player: ['assets/Sounds/Player T-Rex Stomp 1.mp3', 'assets/Sounds/Player T-Rex Stomp 2.mp3']
}
const VOLUME = { boss: 1, player: 0.195 }

type Walker = { channels: Entity[]; next: number; clip: string; t: number; speed: number }
const walkers = new Map<Entity, Walker>()

function channel(clip: string, volume: number): Entity {
  const e = engine.addEntity()
  Transform.create(e)
  AudioSource.create(e, { audioClipUrl: clip, playing: false, loop: false, volume, global: true })
  return e
}

function makeChannels(kind: 'boss' | 'player'): Entity[] {
  const channels: Entity[] = []
  for (let copy = 0; copy < 2; copy++) {
    for (const c of CLIPS[kind]) channels.push(channel(c, VOLUME[kind]))
  }
  return channels
}

export function setupFootsteps() {
  const register = (name: EntityNames, kind: 'boss' | 'player') => {
    const e = engine.getEntityOrNullByName(name)
    if (e) walkers.set(e, { channels: makeChannels(kind), next: 0, clip: '', t: 0, speed: 1 })
  }
  register(EntityNames.TRex_Boss, 'boss')
  register(EntityNames.TRex_Player, 'player')
  engine.addSystem(footstepSystem)
}

// Called by playAnim whenever a clip (re)starts on an entity.
export function clipStarted(entity: Entity, clip: string, speed = 1) {
  const w = walkers.get(entity)
  if (!w) return
  w.clip = clip
  w.t = 0
  w.speed = speed
}

function footstepSystem(dt: number) {
  for (const w of walkers.values()) {
    const steps = STEPS[w.clip]
    if (!steps) continue
    const before = w.t
    w.t += dt * w.speed // clip time, so a clip played faster strikes sooner
    // Strikes crossed this frame, unrolling loops (at most one period per frame in practice).
    const cycles = steps.period ? Math.floor(before / steps.period) : 0
    for (let c = cycles; c <= cycles + 1; c++) {
      if (c > 0 && !steps.period) break
      for (const s of steps.times) {
        const at = s + c * (steps.period ?? 0)
        if (at > before && at <= w.t) stomp(w)
      }
    }
  }
}

function stomp(w: Walker) {
  const ch = w.channels[w.next]
  w.next = (w.next + 1) % w.channels.length
  AudioSource.playSound(ch, AudioSource.get(ch).audioClipUrl)
}
