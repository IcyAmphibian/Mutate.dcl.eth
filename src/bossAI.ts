import { engine, Entity, Transform } from '@dcl/sdk/ecs'
import { Vector3, Quaternion } from '@dcl/sdk/math'
import { EntityNames } from '../assets/scene/entity-names'
import { playAnim, setClipSpeed } from './anim'
import { movePlayerTo } from '~system/RestrictedActions'
import { SOUNDS, play, bossVoice, playerVoice, bodyLand, kickHit } from './audio'
import { whenFightStarts, after, setBossFacesPlayer, biteAndThrow, BITE_DISTANCE, lockPlayer, unlockPlayer } from './intro'
import { damagePlayer } from './hud'
import {
  playPlayerClip,
  releasePlayerClip,
  freezePlayerClip,
  holdPlayerModelFacing,
  unlockPlayerModelRotation,
  offsetPlayerModel
} from './playerTRex'
import { groundHeight } from './groundHeight'
import { showBloodPath, hideBloodPath } from './bloodPath'
import { openWeakSpots, closeWeakSpots } from './weakSpots'
import { isGameOver, triggerGameOver, whenDefeatEnds } from './gameOver'

// Mutant movement rule (fight phase):
//  - It always faces the player and walks towards them, one step every STEP_TIME seconds.
//  - From the moment it starts walking, a random counter of 3-8 steps decides when it charges.
//  - Charge: it roars, locks on to where the player is at that moment (a bloody track appears from its feet
//    to that spot), then runs there at 6x its old charge speed. The player may move away; the mutant still
//    runs to the locked spot.
//  - If its head reaches the player it bites and throws them (the player loses 1 hit point).
//  - If the player isn't there when it arrives it falls forward, lies for 4 s, gets up (Boss_Fall, 8.25 s,
//    the lie is exactly 4 s of it) and starts over: walking, with a new random counter. While it lies, the
//    wounds on its flanks bleed and can be attacked (weakSpots.ts); an attack holds it down until it's done.
//  - The track disappears when the charge ends (bite or fall).
//  - Kick: if the player gets too close to its head while it walks, it stops and kicks with both feet
//    (Boss_TailKick); the player is knocked back (Player_KnockedBack) and loses 1 hit point. Then it walks on.
//  - When the player runs out of hit points the mutant stops, roars over them and stands idle.

const STEP_TIME = 1.5 // seconds per step
// Boss_Walk is a 3.0 s loop (two steps). Its stance foot sweeps 3.7 m in 1.8 s, so the body moves at 2.05 m/s
// to keep the planted foot from sliding (about 3.1 m per step).
const WALK_SPEED = 2.05
// The charge used to be twice the walking speed (4.1 m/s); it is now six times that.
const CHARGE_SPEED = WALK_SPEED * 2 * 6 // 24.6 m/s
// Boss_Run's stride matches the intro run at 18 m/s, so it is slowed to keep the feet planted at this speed.
const RUN_CLIP_SPEED = CHARGE_SPEED / 18
const MIN_STEPS = 3
const MAX_STEPS = 8
const HIT_RADIUS = 4 // metres from the jaws (BITE_DISTANCE ahead of the mutant) that count as "head reaches the player"
const STOP_DISTANCE = BITE_DISTANCE // it doesn't walk into the player; it just keeps stepping on the spot
const ROAR_LENGTH = 4.04
const FALL_LENGTH = 8.25 // Boss_Fall: tumbles 0-1.65 s, lies 1.65-5.65 s (4 s), gets up 5.65-8.25 s
const FALL_PAIN_AT = 1.4 // seconds into Boss_Fall that it hits the ground
const LIE_START = 1.65
const LIE_END = 5.65
// Boss_TailKick (2.5 s): rears up 0-0.6 s, both feet thrust forward at 0.75-0.92 s, back down by 1.9 s.
const KICK_LENGTH = 2.5
const KICK_HIT_AT = 0.85
const HEAD_AHEAD = 7 // metres ahead of the root where the head is while walking
const KICK_TRIGGER = 4.5 // the player this close to the head starts a kick
const KICK_REACH = 7 // at the hit, the player must still be this close to the head to be struck
const KICK_COOLDOWN = 1.5 // seconds of walking before it can kick again
// Player_KnockedBack (3.5 s): recoils, drops at 1.0-1.33 s, lies until 2.0 s, back up at 3.3 s.
const KNOCKED_LENGTH = 3.5
const KNOCKED_LIE_AT = 1.5
const KNOCKED_LAND_AT = 32 / 24 // end of the drop (1.0-1.33 s), when the body hits the ground
const KNOCKBACK_DISTANCE = 14
const KNOCKBACK_TIME = 0.9
const KNOCKBACK_HOP = 2.5
const ARENA_CENTRE = Vector3.create(256, 0, 256)
const ARENA_RADIUS = 64 // knock-backs land inside the arena ring

enum State {
  Off,
  Walk,
  Roar,
  Charge,
  Bite,
  Fall,
  Kick,
  Victory
}

let state = State.Off
let boss: Entity | null = null
let walkTime = 0
let stepsTaken = 0
let chargeAtStep = 0
let lockedAt = Vector3.Zero()
let chargeDir = Vector3.Forward()
let chargeLeft = 0
let fallTime = 0
let heldDown = false
let kickTime = 0
let kickLanded = false
let kickCooldown = 0

export function setupBossAI() {
  boss = engine.getEntityOrNullByName(EntityNames.TRex_Boss)
  whenFightStarts(startWalking)
  engine.addSystem(bossSystem)
}

/** Game reset: the mutant stops whatever it was doing (the intro takes it over). */
export function resetBossAI() {
  state = State.Off
  heldDown = false
  hideBloodPath()
  closeWeakSpots()
}

/** The mutant is beaten: the AI lets go of it (still held lying down) for the win sequence. */
export function bossDefeated() {
  state = State.Off
  hideBloodPath()
  closeWeakSpots()
}

/** While the player rips its guts out the mutant stays down (its Boss_Fall clock and clip are paused). */
export function holdBossDown(hold: boolean) {
  heldDown = hold
  if (boss) setClipSpeed(boss, 'Boss_Fall', hold ? 0 : 1)
}

/** The player is out of hit points: the mutant finishes the move it is in, then roars over them. */
export function bossWins() {
  hideBloodPath()
  if (state === State.Walk || state === State.Roar || state === State.Charge) victory()
  // Bite: victory() follows the throw. Fall: it gets up first.
}

function victory() {
  if (!boss) return
  state = State.Victory
  setBossFacesPlayer(true)
  const roar = () => {
    if (!boss || state !== State.Victory) return
    playAnim(boss, 'Boss_Roar')
    play(bossVoice, SOUNDS.bossRoar)
    after(ROAR_LENGTH, () => {
      if (boss && state === State.Victory) playAnim(boss, 'Boss_Idle', true)
    })
  }
  // The roar waits until Defeat has finished; until then the mutant holds still.
  if (!whenDefeatEnds(roar)) playAnim(boss, 'Boss_Idle', true)
}

function playerPos() {
  return Transform.get(engine.PlayerEntity).position
}

function flatDistance(a: Vector3, b: Vector3) {
  return Math.hypot(a.x - b.x, a.z - b.z)
}

function flatDir(from: Vector3, to: Vector3) {
  const len = flatDistance(from, to)
  return len > 0.001 ? Vector3.create((to.x - from.x) / len, 0, (to.z - from.z) / len) : Vector3.create(0, 0, 1)
}

function turnTowards(dir: Vector3, dt: number, rate: number) {
  if (!boss) return
  const t = Transform.getMutable(boss)
  t.rotation = Quaternion.slerp(t.rotation, Quaternion.fromLookAt(Vector3.Zero(), dir), Math.min(1, dt * rate))
}

function startWalking() {
  if (!boss) return
  if (isGameOver()) return victory()
  state = State.Walk
  walkTime = 0
  stepsTaken = 0
  kickCooldown = 0
  chargeAtStep = MIN_STEPS + Math.floor(Math.random() * (MAX_STEPS - MIN_STEPS + 1))
  setBossFacesPlayer(true)
  playAnim(boss, 'Boss_Walk', true)
  console.log(`Mutant walking: charges after ${chargeAtStep} steps`)
}

function bossSystem(dt: number) {
  if (!boss || state === State.Off || !Transform.has(boss) || !Transform.has(engine.PlayerEntity)) return
  switch (state) {
    case State.Walk:
      walk(dt)
      break
    case State.Roar:
      turnTowards(flatDir(Transform.get(boss).position, lockedAt), dt, 8)
      break
    case State.Charge:
      charge(dt)
      break
    case State.Fall:
      fall(dt)
      break
    case State.Kick:
      kick(dt)
      break
  }
}

function walk(dt: number) {
  if (!boss) return
  kickCooldown = Math.max(0, kickCooldown - dt)
  if (kickCooldown <= 0 && flatDistance(headAt(), playerPos()) < KICK_TRIGGER) return startKick()

  const t = Transform.getMutable(boss)
  const dir = flatDir(t.position, playerPos())
  if (flatDistance(t.position, playerPos()) > STOP_DISTANCE) {
    t.position = Vector3.create(t.position.x + dir.x * WALK_SPEED * dt, t.position.y, t.position.z + dir.z * WALK_SPEED * dt)
  }

  walkTime += dt
  while (walkTime >= (stepsTaken + 1) * STEP_TIME) stepsTaken++
  if (stepsTaken >= chargeAtStep) startRoar()
}

function headAt() {
  const t = Transform.get(boss!)
  const f = flatDir(Vector3.Zero(), Vector3.rotate(Vector3.Forward(), t.rotation))
  return Vector3.create(t.position.x + f.x * HEAD_AHEAD, t.position.y, t.position.z + f.z * HEAD_AHEAD)
}

function startKick() {
  if (!boss) return
  state = State.Kick
  kickTime = 0
  kickLanded = false
  setBossFacesPlayer(false)
  playAnim(boss, 'Boss_TailKick')
  console.log('Mutant kicks')
}

function kick(dt: number) {
  if (!boss) return
  kickTime += dt
  // squares up to the player while it rears up; the kick itself goes straight ahead
  if (kickTime < KICK_HIT_AT) turnTowards(flatDir(Transform.get(boss).position, playerPos()), dt, 6)
  if (!kickLanded && kickTime >= KICK_HIT_AT) {
    kickLanded = true
    if (!isGameOver() && flatDistance(headAt(), playerPos()) < KICK_REACH) knockBackPlayer()
  }
  if (kickTime >= KICK_LENGTH) {
    if (isGameOver()) return victory()
    state = State.Walk
    kickCooldown = KICK_COOLDOWN
    setBossFacesPlayer(true)
    playAnim(boss, 'Boss_Walk', true)
  }
}

// Kicked: the player flies back away from the mutant in a short hop, drops and gets back up (or stays down
// when that was its last hit point).
function knockBackPlayer() {
  if (!boss) return
  const p = Vector3.clone(playerPos())
  const away = flatDir(Transform.get(boss).position, p)
  let to = Vector3.create(p.x + away.x * KNOCKBACK_DISTANCE, 0, p.z + away.z * KNOCKBACK_DISTANCE)
  const fromCentre = flatDistance(to, ARENA_CENTRE)
  if (fromCentre > ARENA_RADIUS) {
    const k = ARENA_RADIUS / fromCentre
    to = Vector3.create(ARENA_CENTRE.x + (to.x - ARENA_CENTRE.x) * k, 0, ARENA_CENTRE.z + (to.z - ARENA_CENTRE.z) * k)
  }
  to.y = groundHeight(to.x, to.z) + 0.1
  const facing = Vector3.scale(away, -1) // knocked back still facing the mutant

  lockPlayer()
  holdPlayerModelFacing(facing)
  playPlayerClip('Player_KnockedBack')
  offsetPlayerModel(KNOCKBACK_TIME, (t) => Vector3.create(0, KNOCKBACK_HOP * Math.sin((Math.PI * t) / KNOCKBACK_TIME), 0))
  void movePlayerTo({
    newRelativePosition: to,
    avatarTarget: Vector3.add(to, Vector3.scale(facing, 10)),
    cameraTarget: Vector3.create(to.x + facing.x * 10, to.y + 3, to.z + facing.z * 10),
    duration: KNOCKBACK_TIME
  })

  const left = damagePlayer(1)
  play(kickHit, SOUNDS.mutantKick)
  if (left > 0) play(playerVoice, SOUNDS.playerPain) // no pain roar on the kick that ends the game
  after(KNOCKED_LAND_AT, () => play(bodyLand, SOUNDS.mutantStomp2))
  console.log(`Player kicked: ${left} hit points left`)
  if (left <= 0) triggerGameOver(true)

  after(KNOCKED_LIE_AT, () => {
    if (isGameOver()) freezePlayerClip() // out of hit points: stays down
  })
  after(KNOCKED_LENGTH, () => {
    if (isGameOver()) return
    releasePlayerClip()
    unlockPlayerModelRotation()
    unlockPlayer()
  })
}

function startRoar() {
  if (!boss) return
  state = State.Roar
  // It locks on to wherever the player is as the roar begins, and turns to that spot.
  lockedAt = Vector3.clone(playerPos())
  setBossFacesPlayer(false)
  playAnim(boss, 'Boss_Roar')
  play(bossVoice, SOUNDS.bossRoar)
  showBloodPath(Transform.get(boss).position, lockedAt)
  console.log('Mutant roars: locked on')
  after(ROAR_LENGTH, startCharge)
}

function startCharge() {
  if (!boss || state !== State.Roar) return
  const pos = Transform.get(boss).position
  chargeDir = flatDir(pos, lockedAt)
  chargeLeft = Math.max(0, flatDistance(pos, lockedAt) - BITE_DISTANCE) // stops with its jaws on the locked spot
  state = State.Charge
  playAnim(boss, 'Boss_Run', true, RUN_CLIP_SPEED)
}

function jawsAt(pos: Vector3) {
  return Vector3.create(pos.x + chargeDir.x * BITE_DISTANCE, pos.y, pos.z + chargeDir.z * BITE_DISTANCE)
}

function charge(dt: number) {
  if (!boss) return
  const t = Transform.getMutable(boss)
  const step = Math.min(chargeLeft, CHARGE_SPEED * dt)
  t.position = Vector3.create(t.position.x + chargeDir.x * step, t.position.y, t.position.z + chargeDir.z * step)
  chargeLeft -= step
  turnTowards(chargeDir, dt, 8)

  // The head reaching the player at any point of the run counts, not only at the locked spot.
  const jaws = jawsAt(t.position)
  if (flatDistance(jaws, playerPos()) < HIT_RADIUS) {
    bitePlayer(jaws)
  } else if (chargeLeft <= 0) {
    fallOver()
  }
}

function bitePlayer(jaws: Vector3) {
  state = State.Bite
  hideBloodPath()
  console.log('Mutant bites the player')
  biteAndThrow({
    playerAt: Vector3.create(jaws.x, playerPos().y, jaws.z),
    unlockWhenUp: true,
    onClamp: () => {
      const left = damagePlayer(1)
      console.log(`Player bitten: ${left} hit points left`)
      if (left <= 0) triggerGameOver(true)
    },
    staysDown: isGameOver,
    onThrowEnd: () => (isGameOver() ? victory() : startWalking())
  })
}

function fallOver() {
  if (!boss) return
  state = State.Fall
  fallTime = 0
  heldDown = false
  hideBloodPath()
  console.log('Mutant misses and falls')
  playAnim(boss, 'Boss_Fall')
}

// Boss_Fall runs on its own clock so an attack on a wound can pause it while the mutant lies there.
function fall(dt: number) {
  if (heldDown) return
  const before = fallTime
  fallTime += dt
  const crossed = (at: number) => before < at && fallTime >= at
  if (crossed(FALL_PAIN_AT)) play(bodyLand, SOUNDS.mutantStomp2)
  if (crossed(LIE_START) && !isGameOver()) openWeakSpots()
  if (crossed(LIE_END)) closeWeakSpots()
  if (fallTime >= FALL_LENGTH) startWalking()
}
