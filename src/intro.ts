import { engine, Entity, Transform, InputModifier, EngineInfo, GltfContainer } from '@dcl/sdk/ecs'
import { Vector3, Quaternion } from '@dcl/sdk/math'
import { movePlayerTo } from '~system/RestrictedActions'
import { EntityNames } from '../assets/scene/entity-names'
import { playAnim } from './anim'
import { SOUNDS, LENGTH, ambience, music, narrator, bossVoice, playerVoice, bodyLand, play, playThen, fadeTo, MUSIC_SCALE } from './audio'
import {
  playPlayerClip,
  releasePlayerClip,
  posePlayerModel,
  unlockPlayerModelRotation,
  freezePlayerClip,
  resetPlayerModel
} from './playerTRex'
import { aimCameraAt, showCloseUp, endCloseUp, orbitCloseUp } from './followCamera'

// Intro sequence (see INTRO_SEQUENCE.md):
// load -> ambience loop, voice 1 after 2 s (locked) -> free
// enter the field -> voice 2 (locked) -> free
// near the mutant -> ambience stops, music + voice 3 (locked; mutant wakes 10 s in) -> voice 4
// -> roar -> run in, bite the neck and throw the player to the side -> mutant leaps back -> fight.
// (Boss_Bite / Boss_TailKick stay in the model for the fight itself.)

const FIELD_CENTRE = Vector3.create(256, 5, 256)
const FIELD_RADIUS = 76
const WAKE_DISTANCE = 35 // metres from the mutant that starts the cutscene
const LEAP_RADIUS = 66 // the mutant leaps back to this far from the field centre, opposite the player
const THROW_DISTANCE = 28 // how far to the side the player is thrown (kept inside LEAP_RADIUS)

const VOICE1_DELAY = 2
const WAKE_AT = 10 // seconds into voice 3
const WAKE_LENGTH = 6.0
const EYES_OPEN = 40 / 24 // seconds into Boss_WakeUp when the lids start to open
// Once the camera has glided in, it circles the mutant and its pool and is back on the front shot
// just before the eyes open.
const ORBIT_START = 3
const ORBIT_END = WAKE_AT + EYES_OPEN - 0.5
const ROAR_LENGTH = 4.04
const RUN_SPEED = 18
export const BITE_DISTANCE = 9 // root-to-jaws reach of the mutant's bite
// The cutscene run stops this far from the player: any closer and the two heads overlap before the bite.
// Boss_Throw then lunges the rest of the way in.
const STRIKE_DISTANCE = 14
// Boss_Throw (3.0 s) and Player_Thrown (5.58 s) start together: the mutant rears, lunges in and its jaws
// close on the back of the player's neck at 0.58 s; the head lifts and swings to the mutant's left,
// releasing at 1.5 s; the player lands at 2.5 s, lies there until 3.33 s, then rolls onto its belly,
// crouches and is back on its feet at 5.58 s.
const THROW_LENGTH = 3.0
const PAIN_AT = 0.6
const CLAMP_AT = 0.58
const RELEASE_AT = 1.5
const FLIGHT_TIME = 1.0
const THROWN_LENGTH = 5.58
const LIE_AT = 3.0 // seconds into Player_Thrown: lying on its side (2.5-3.33 s), where a knocked-out Rex is held
const FLIGHT_HEIGHT = 4
// The player flinches side-on as the mutant strikes, so its neck lies across the jaws instead of its
// head running into the mutant's skull, and the mutant lunges in over the last frames of the strike.
const TURN_START = 4 / 24
const TURN_END = 11 / 24
const LUNGE_START = 9 / 24
const LUNGE_END = 13 / 24
// Player model root in the jaws, Boss_Throw frames 14-37 (24 fps, 0.54-1.5 s), sampled in Blender from
// both clips so the neck stays in the mouth with no skull or body overlap: mutant-local position
// (x, height above the ground, z) and facing (x, z).
const GRIP_FROM = 13 / 24
const GRIP: number[][] = [
  [4.53, 0.01, 8.39, -1.0, -0.025], [4.41, -0.01, 8.79, -1.0, -0.025], [4.2, -0.04, 9.12, -1.0, -0.025],
  [4.33, -0.04, 8.95, -1.0, 0.005], [4.59, -0.04, 8.57, -0.997, 0.071], [4.81, -0.03, 8.17, -0.99, 0.138],
  [4.9, 0.0, 8.01, -0.986, 0.169], [4.85, 0.05, 8.12, -0.987, 0.158], [4.71, 0.11, 8.37, -0.992, 0.128],
  [4.47, 0.18, 8.71, -0.997, 0.081], [4.16, 0.26, 9.09, -1.0, 0.023], [3.77, 0.33, 9.46, -0.999, -0.042],
  [3.35, 0.38, 9.77, -0.994, -0.109], [2.93, 0.4, 9.99, -0.985, -0.174], [2.51, 0.4, 10.15, -0.971, -0.238],
  [2.11, 0.37, 10.24, -0.954, -0.3], [1.69, 0.31, 10.3, -0.932, -0.363], [1.27, 0.24, 10.33, -0.905, -0.426],
  [0.82, 0.15, 10.33, -0.871, -0.491], [0.35, 0.05, 10.32, -0.83, -0.558], [-0.13, -0.07, 10.26, -0.779, -0.626],
  [-0.52, -0.21, 10.15, -0.725, -0.689], [-0.8, -0.31, 10.02, -0.673, -0.74], [-0.96, -0.35, 9.9, -0.633, -0.774]
]

function smoothstep(u: number) {
  const c = Math.min(1, Math.max(0, u))
  return c * c * (3 - 2 * c)
}

// GRIP sampled at time t (clamped to its range), still in the mutant's local space.
function gripAt(t: number) {
  const f = Math.min(GRIP.length - 1, Math.max(0, (t - GRIP_FROM) * 24))
  const i = Math.min(GRIP.length - 2, Math.floor(f))
  const u = f - i
  const a = GRIP[i]
  const b = GRIP[i + 1]
  const v = a.map((x, k) => x + (b[k] - x) * u)
  return { pos: Vector3.create(v[0], v[1], v[2]), facing: Vector3.create(v[3], 0, v[4]) }
}
const LEAP_LENGTH = 3.5
const LEAP_START = 0.75
const LEAP_AIR_TIME = 2.0
const LEAP_HEIGHT = 15

enum Phase {
  Loading,
  Intro,
  Explore,
  FieldVoice,
  Approach,
  Cutscene,
  Fight
}

let phase = Phase.Loading
let boss: Entity | null = null
let arenaWall: Entity | null = null

let clock = 0
let timers: { at: number; fn: () => void }[] = []
export function after(seconds: number, fn: () => void) {
  timers.push({ at: clock + seconds, fn })
}

// Boss motion driven per frame
let bossFacesPlayer = false
// Whether the mutant keeps turning to face the player (the fight AI switches it off while it charges).
export function setBossFacesPlayer(on: boolean) {
  bossFacesPlayer = on
}
type Move = { from: Vector3; to: Vector3; duration: number; t: number; height: number; ease?: boolean; onEnd?: () => void }
let bossMove: Move | null = null

const fightStartListeners: (() => void)[] = []
export function whenFightStarts(fn: () => void) {
  fightStartListeners.push(fn)
}

export function lockPlayer() {
  InputModifier.createOrReplace(engine.PlayerEntity, { mode: InputModifier.Mode.Standard({ disableAll: true }) })
}

export function unlockPlayer() {
  InputModifier.deleteFrom(engine.PlayerEntity)
}

function playerPos() {
  return Transform.get(engine.PlayerEntity).position
}

function flatDistance(a: Vector3, b: Vector3) {
  return Math.hypot(a.x - b.x, a.z - b.z)
}

function flatDir(from: Vector3, to: Vector3) {
  const d = Vector3.create(to.x - from.x, 0, to.z - from.z)
  const len = Math.hypot(d.x, d.z)
  return len > 0.001 ? Vector3.create(d.x / len, 0, d.z / len) : Vector3.create(0, 0, 1)
}

function setArenaWall(solid: boolean) {
  if (!arenaWall || !GltfContainer.has(arenaWall)) return
  GltfContainer.getMutable(arenaWall).invisibleMeshesCollisionMask = solid ? 3 : 0
}

// Where the scene starts (scene.json ForestSpawn) and where the mutant sleeps, for PLAY AGAIN.
const SPAWN = Vector3.create(256, 5.2, 456)
let bossStart: { position: Vector3; rotation: Quaternion; scale: Vector3 } | null = null

export function setupIntro() {
  boss = engine.getEntityOrNullByName(EntityNames.TRex_Boss)
  arenaWall = engine.getEntityOrNullByName(EntityNames.DinoWorld_ArenaWall)
  if (boss && Transform.has(boss)) {
    const t = Transform.get(boss)
    bossStart = { position: Vector3.clone(t.position), rotation: Quaternion.create(t.rotation.x, t.rotation.y, t.rotation.z, t.rotation.w), scale: Vector3.clone(t.scale) }
  }
  setArenaWall(false) // the ring only goes up when the fight starts
  if (boss) playAnim(boss, 'Boss_Sleep', true)
  lockPlayer()
  engine.addSystem(introSystem)
}

function introSystem(dt: number) {
  clock += dt
  if (timers.length > 0) {
    const due = timers.filter((t) => t.at <= clock)
    if (due.length > 0) {
      timers = timers.filter((t) => t.at > clock)
      for (const t of due) t.fn()
    }
  }

  updateBoss(dt)

  if (!Transform.has(engine.PlayerEntity)) return

  switch (phase) {
    case Phase.Loading: {
      // Wait for the loading screen to fade so the player actually hears the opening.
      const info = EngineInfo.getOrNull(engine.RootEntity)
      if (!info || info.sceneHidden) return
      phase = Phase.Intro
      lockPlayer()
      play(ambience, SOUNDS.ambience)
      after(VOICE1_DELAY, () =>
        playThen(narrator, SOUNDS.voice1, LENGTH.voice1, () => {
          unlockPlayer()
          phase = Phase.Explore
        })
      )
      break
    }
    case Phase.Explore:
      if (flatDistance(playerPos(), FIELD_CENTRE) < FIELD_RADIUS) {
        phase = Phase.FieldVoice
        lockPlayer()
        playThen(narrator, SOUNDS.voice2, LENGTH.voice2, () => {
          unlockPlayer()
          phase = Phase.Approach
        })
      }
      break
    case Phase.Approach:
      if (boss && flatDistance(playerPos(), Transform.get(boss).position) < WAKE_DISTANCE) startCutscene()
      break
  }
}

function startCutscene() {
  if (!boss) return
  phase = Phase.Cutscene
  lockPlayer()
  const bossPos = Transform.get(boss).position
  void movePlayerTo({
    newRelativePosition: playerPos(),
    avatarTarget: bossPos,
    cameraTarget: Vector3.create(bossPos.x, bossPos.y + 3, bossPos.z)
  })
  aimCameraAt(bossPos)

  // Close-up on the mutant for voice 3 (and 4): in front of it, a little to one side, slightly
  // above its head. Held until it charges.
  const toward = flatDir(bossPos, playerPos())
  const side = Vector3.create(-toward.z, 0, toward.x)
  const target = Vector3.create(bossPos.x + toward.x * 3, bossPos.y + 4, bossPos.z + toward.z * 3)
  const shot = Vector3.create(target.x + toward.x * 15 + side.x * 6, target.y + 1.5, target.z + toward.z * 15 + side.z * 6)
  showCloseUp(shot, target)
  cutscene = { playerPos: Vector3.clone(playerPos()), bossPos: Vector3.clone(bossPos), shot, target }
  after(ORBIT_START,() => orbitCloseUp(bossPos, shot, target, ORBIT_END - ORBIT_START))

  fadeTo(ambience, 0, 1, true)
  play(music, SOUNDS.music, 0.35 * MUSIC_SCALE) // ducked under the narration
  playThen(narrator, SOUNDS.voice3, LENGTH.voice3, () =>
    playThen(narrator, SOUNDS.voice4, LENGTH.voice4, attack)
  )

  after(WAKE_AT, () => {
    if (!boss) return
    playAnim(boss, 'Boss_WakeUp')
    after(WAKE_LENGTH, () => {
      if (!boss) return
      playAnim(boss, 'Boss_Idle', true)
      bossFacesPlayer = true
    })
  })
}

// Where everyone stood when the cutscene started; RETRY puts them back there.
let cutscene: { playerPos: Vector3; bossPos: Vector3; shot: Vector3; target: Vector3 } | null = null

/**
 * Puts the scene back to the moment voice 4 ends (player in front of the mutant, close-up camera, no fight
 * yet) and replays the attack from the roar. The fight modules reset themselves before calling this.
 */
export function restartFromAttack() {
  if (!boss || !cutscene) return
  timers = []
  bossMove = null
  phase = Phase.Cutscene
  setArenaWall(false)
  lockPlayer()

  const c = cutscene
  resetPlayerModel()
  void movePlayerTo({
    newRelativePosition: c.playerPos,
    avatarTarget: c.bossPos,
    cameraTarget: Vector3.create(c.bossPos.x, c.bossPos.y + 3, c.bossPos.z)
  })
  aimCameraAt(c.bossPos)

  const t = Transform.getMutable(boss)
  t.position = Vector3.clone(c.bossPos)
  t.rotation = Quaternion.fromLookAt(Vector3.Zero(), flatDir(c.bossPos, c.playerPos))
  playAnim(boss, 'Boss_Idle', true)
  showCloseUp(c.shot, c.target)
  attack()
}

/**
 * PLAY AGAIN: the whole scene from the top — player back at the spawn, the mutant asleep in its pool, the
 * ring down, and the intro from the forest ambience and voice 1. The fight modules and audio reset themselves
 * before calling this.
 */
export function restartFromBeginning() {
  timers = []
  bossMove = null
  bossFacesPlayer = false
  cutscene = null
  phase = Phase.Loading // goes straight on to Intro (the scene is already visible)
  setArenaWall(false)
  lockPlayer()

  resetPlayerModel()
  const fieldCentre = Vector3.create(FIELD_CENTRE.x, 6, FIELD_CENTRE.z)
  void movePlayerTo({ newRelativePosition: SPAWN, avatarTarget: fieldCentre, cameraTarget: fieldCentre })
  aimCameraAt(fieldCentre, SPAWN)
  endCloseUp()

  if (boss && bossStart) {
    Transform.createOrReplace(boss, {
      position: Vector3.clone(bossStart.position),
      rotation: Quaternion.create(bossStart.rotation.x, bossStart.rotation.y, bossStart.rotation.z, bossStart.rotation.w),
      scale: Vector3.clone(bossStart.scale)
    })
    playAnim(boss, 'Boss_Sleep', true)
  }
}

function attack() {
  if (!boss) return
  bossFacesPlayer = true
  playAnim(boss, 'Boss_Roar')
  play(bossVoice, SOUNDS.bossRoar)
  fadeTo(music, MUSIC_SCALE, 2)
  after(ROAR_LENGTH, runAtPlayer)
}

function runAtPlayer() {
  if (!boss) return
  const from = Vector3.clone(Transform.get(boss).position)
  const p = playerPos()
  const toward = flatDir(p, from)
  const to = Vector3.create(p.x + toward.x * STRIKE_DISTANCE, p.y, p.z + toward.z * STRIKE_DISTANCE)
  playAnim(boss, 'Boss_Run', true)
  endCloseUp()
  bossMove = { from, to, duration: Math.max(0.3, flatDistance(from, to) / RUN_SPEED), t: 0, height: 0, onEnd: bite }
}

// The bite in the cutscene: after it the mutant leaps back and the fight starts.
function bite() {
  biteAndThrow({
    onThrowEnd: (landing) => {
      // Then the mutant leaps back to the far side of the field, opposite where the player landed.
      const away = flatDir(landing, FIELD_CENTRE)
      const mirror = Vector3.create(
        FIELD_CENTRE.x + away.x * LEAP_RADIUS,
        landing.y - 0.1,
        FIELD_CENTRE.z + away.z * LEAP_RADIUS
      )
      bossFacesPlayer = true
      leapBack(mirror)
    }
  })
}

type BiteOptions = {
  // Fight: where the jaws close on the player. The avatar is moved there and turned to face the mutant
  // (the cutscene run-up already ends with the player in the jaws, facing the mutant).
  playerAt?: Vector3
  // Called when the jaws close on the neck (the moment to take a hit point).
  onClamp?: () => void
  // Fight: lock the player for the throw and give control back once they are back on their feet.
  unlockWhenUp?: boolean
  // Called when Boss_Throw ends, with the spot the player was thrown to.
  onThrowEnd: (landing: Vector3) => void
  // Asked as the player lies on the ground: true keeps it lying there (out of hit points) instead of getting up.
  staysDown?: () => boolean
}

// Boss_Throw (bite the neck, swing the head, release) and Player_Thrown, started together.
export function biteAndThrow(opts: BiteOptions) {
  if (!boss) return
  bossFacesPlayer = false // the swing in Boss_Throw is relative to the body; don't turn after the player
  const bossEntity = boss
  const bossPos = Vector3.clone(Transform.get(boss).position)
  const p = Vector3.clone(opts.playerAt ?? playerPos())
  if (opts.unlockWhenUp) lockPlayer()

  // GRIP is relative to the mutant squared up to the player, so face it exactly, then lunge in until
  // the player's neck is in its jaws.
  const fwd = flatDir(bossPos, p)
  const bossRot = Quaternion.fromLookAt(Vector3.Zero(), fwd)
  Transform.getMutable(boss).rotation = bossRot
  const lunge = Math.max(0, flatDistance(bossPos, p) - GRIP[0][2])
  const bossTo = Vector3.create(bossPos.x + fwd.x * lunge, bossPos.y, bossPos.z + fwd.z * lunge)
  after(LUNGE_START, () => {
    bossMove = { from: bossPos, to: bossTo, duration: LUNGE_END - LUNGE_START, t: 0, height: 0, ease: true }
  })

  // Mutant-local GRIP -> world, on the ground the player stood on.
  const toWorld = (at: Vector3, local: Vector3) => {
    const o = Vector3.rotate(Vector3.create(local.x, 0, local.z), bossRot)
    return Vector3.create(at.x + o.x, p.y + local.y, at.z + o.z)
  }
  const facingRot = (local: Vector3) => Quaternion.fromLookAt(Vector3.Zero(), Vector3.rotate(local, bossRot))
  const standRot = Quaternion.fromLookAt(Vector3.Zero(), flatDir(p, bossPos))
  const release = gripAt(RELEASE_AT)
  const releasePos = toWorld(bossTo, release.pos)
  const releaseRot = facingRot(release.facing)
  const facing = Vector3.rotate(release.facing, bossRot)

  // Thrown towards the mutant's left (its local -x), where Boss_Throw swings its head.
  const side = Vector3.rotate(Vector3.create(-1, 0, 0), bossRot)
  side.y = 0
  const dir = Vector3.normalize(side)
  // Keep the landing inside LEAP_RADIUS: solve |r + s*dir - centre| = LEAP_RADIUS for s > 0.
  const ox = releasePos.x - FIELD_CENTRE.x
  const oz = releasePos.z - FIELD_CENTRE.z
  const b = ox * dir.x + oz * dir.z
  const c = ox * ox + oz * oz - LEAP_RADIUS * LEAP_RADIUS
  const s = Math.min(THROW_DISTANCE, Math.max(0, -b + Math.sqrt(Math.max(0, b * b - c))))
  const landing = Vector3.create(releasePos.x + dir.x * s, p.y + 0.1, releasePos.z + dir.z * s)
  const landed = Vector3.create(landing.x, p.y, landing.z)

  if (opts.playerAt) {
    void movePlayerTo({
      newRelativePosition: p,
      avatarTarget: Vector3.add(p, flatDir(p, bossPos)),
      cameraTarget: Vector3.create(bossPos.x, bossPos.y + 3, bossPos.z)
    })
  }

  playAnim(boss, 'Boss_Throw')
  playPlayerClip('Player_Thrown')
  // The model (not the avatar) flinches side-on, rides the jaws through the swing and is flung in one
  // arc to the landing spot. Player_Thrown lands and gets up in the facing it is released with, which
  // stays held afterwards so turning the avatar can't spin the body round mid-clip.
  posePlayerModel((t) => {
    if (t >= RELEASE_AT + FLIGHT_TIME) return null
    if (t >= RELEASE_AT) {
      const u = (t - RELEASE_AT) / FLIGHT_TIME
      const pos = Vector3.lerp(releasePos, landed, u)
      pos.y += FLIGHT_HEIGHT * Math.sin(Math.PI * u)
      return { position: pos, rotation: releaseRot }
    }
    const at = Transform.has(bossEntity) ? Transform.get(bossEntity).position : bossTo
    const g = gripAt(t)
    const position = toWorld(at, g.pos)
    const rotation = facingRot(g.facing)
    if (t >= GRIP_FROM) return { position, rotation }
    const u = smoothstep((t - TURN_START) / (TURN_END - TURN_START))
    return { position: Vector3.lerp(p, position, u), rotation: Quaternion.slerp(standRot, rotation, u) }
  })
  after(PAIN_AT, () => {
    if (!opts.staysDown?.()) play(playerVoice, SOUNDS.playerPain) // no pain roar on the bite that ends the game
  })
  if (opts.onClamp) after(CLAMP_AT, opts.onClamp)

  // The avatar slides to the landing spot under the flight, ending in the model's facing.
  after(RELEASE_AT, () => {
    void movePlayerTo({
      newRelativePosition: landing,
      avatarTarget: Vector3.add(landing, Vector3.scale(Vector3.normalize(facing), 10)),
      cameraTarget: Vector3.create(bossTo.x, bossTo.y + 3, bossTo.z),
      duration: FLIGHT_TIME
    })
  })
  after(RELEASE_AT + FLIGHT_TIME, () => play(bodyLand, SOUNDS.mutantStomp2))
  let down = false
  after(LIE_AT, () => {
    if (opts.staysDown?.()) {
      down = true
      freezePlayerClip()
    }
  })
  after(THROWN_LENGTH, () => {
    if (down) return
    releasePlayerClip()
    unlockPlayerModelRotation()
    if (opts.unlockWhenUp) unlockPlayer()
  })

  after(THROW_LENGTH, () => opts.onThrowEnd(landing))
}

function leapBack(to: Vector3) {
  if (!boss) return
  const from = Vector3.clone(Transform.get(boss).position)
  playAnim(boss, 'Boss_Leap')
  after(LEAP_START, () => {
    bossMove = { from, to, duration: LEAP_AIR_TIME, t: 0, height: LEAP_HEIGHT }
  })
  after(LEAP_LENGTH, startFight)
}

function startFight() {
  if (boss) playAnim(boss, 'Boss_Idle', true)
  setArenaWall(true)
  unlockPlayer()
  phase = Phase.Fight
  console.log('Boss fight started')
  for (const fn of fightStartListeners) fn()
}

function updateBoss(dt: number) {
  if (!boss) return

  if (bossMove) {
    const m = bossMove
    m.t = Math.min(m.duration, m.t + dt)
    const u = m.ease ? smoothstep(m.t / m.duration) : m.t / m.duration
    const pos = Vector3.lerp(m.from, m.to, u)
    pos.y += m.height * Math.sin(Math.PI * u)
    Transform.getMutable(boss).position = pos
    if (m.t >= m.duration) {
      bossMove = null
      m.onEnd?.()
    }
  }

  if (bossFacesPlayer && Transform.has(engine.PlayerEntity)) {
    const t = Transform.getMutable(boss)
    const dir = flatDir(t.position, playerPos())
    const target = Quaternion.fromLookAt(Vector3.Zero(), dir)
    t.rotation = Quaternion.slerp(t.rotation, target, Math.min(1, dt * 5))
  }
}
