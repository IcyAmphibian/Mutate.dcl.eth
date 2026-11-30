import {
  engine,
  Entity,
  Transform,
  AvatarModifierArea,
  AvatarModifierType
} from '@dcl/sdk/ecs'
import { Vector3, Quaternion } from '@dcl/sdk/math'
import { EntityNames } from '../assets/scene/entity-names'
import { playAnim, setClipSpeed } from './anim'

// The player is the young T-Rex: the avatar is hidden scene-wide and TRex_Player follows it,
// switching Idle / Walk / Run by speed unless the intro is playing a scripted clip on it.

let model: Entity | null = null
let scripted = false
let currentClip = ''
let smoothedSpeed = 0
let lastPos: Vector3 | null = null

// Scripted offset of the model from the avatar (being carried and thrown) — the avatar itself
// slides along the ground; the offset fn gets the elapsed time and must return to zero at `duration`.
let offset: { fn: (t: number) => Vector3; duration: number; t: number } | null = null

export function getPlayerModel() {
  return model
}

// Holds the clip that is playing on the player T-Rex at its current frame (e.g. lying on the ground).
export function freezePlayerClip() {
  if (model && currentClip) setClipSpeed(model, currentClip, 0)
}

// Plays a one-shot (or looping) clip on the player T-Rex and stops the speed-based switching.
export function playPlayerClip(clip: string, loop = false) {
  if (!model) return
  scripted = true
  currentClip = clip
  playAnim(model, clip, loop)
}

// Returns control of the player T-Rex's clips to the speed-based locomotion.
export function releasePlayerClip() {
  scripted = false
  currentClip = ''
}

export function offsetPlayerModel(duration: number, fn: (t: number) => Vector3) {
  offset = { fn, duration, t: 0 }
}

// Scripted world pose of the model (held in the mutant's jaws and flung), overriding the avatar follow.
// fn gets the elapsed time; when it returns null the override ends and the last facing stays held.
type Pose = { position: Vector3; rotation: Quaternion }
let pose: { fn: (t: number) => Pose | null; t: number } | null = null

export function posePlayerModel(fn: (t: number) => Pose | null) {
  pose = { fn, t: 0 }
}

// Holds the model's facing (e.g. while it lies on the ground in Player_Thrown) so turning the hidden
// avatar doesn't spin the body; unlockPlayerModelRotation() eases it back onto the avatar's facing.
let heldRotation: Quaternion | null = null
let rejoin = 0 // seconds left easing back onto the avatar's facing
const REJOIN_TIME = 0.4

export function lockPlayerModelRotation() {
  if (!model) return
  const r = Transform.get(model).rotation
  heldRotation = Quaternion.create(r.x, r.y, r.z, r.w)
  rejoin = 0
}

export function unlockPlayerModelRotation() {
  heldRotation = null
  rejoin = REJOIN_TIME
}

// Turns the model to face `dir` and holds it there (e.g. while it attacks the mutant's wound).
export function holdPlayerModelFacing(dir: Vector3) {
  if (!model || !Transform.has(model)) return
  const r = Quaternion.fromLookAt(Vector3.Zero(), dir)
  Transform.getMutable(model).rotation = r
  heldRotation = r
  rejoin = 0
}

// Back to plain following (used by the game reset): no carry offset, no held facing, speed-based clips.
export function resetPlayerModel() {
  offset = null
  pose = null
  heldRotation = null
  rejoin = 0
  scripted = false
  currentClip = ''
}

export function setupPlayerTRex() {
  model = engine.getEntityOrNullByName(EntityNames.TRex_Player)

  const hideArea = engine.addEntity()
  const size = Vector3.create(520, 200, 520)
  Transform.create(hideArea, { position: Vector3.create(256, 60, 256), scale: size })
  AvatarModifierArea.create(hideArea, { area: size, modifiers: [AvatarModifierType.AMT_HIDE_AVATARS], excludeIds: [] })

  engine.addSystem(followPlayer)
}

function followPlayer(dt: number) {
  if (!model || !Transform.has(engine.PlayerEntity)) return
  const player = Transform.get(engine.PlayerEntity)
  const pos = player.position

  if (lastPos && dt > 0) {
    const speed = Math.hypot(pos.x - lastPos.x, pos.z - lastPos.z) / dt
    smoothedSpeed += (speed - smoothedSpeed) * Math.min(1, dt * 8)
  }
  lastPos = Vector3.clone(pos)

  if (pose) {
    pose.t += dt
    const p = pose.fn(pose.t)
    if (p) {
      const t = Transform.getMutable(model)
      t.position = p.position
      t.rotation = p.rotation
      return
    }
    pose = null
    const r = Transform.get(model).rotation
    heldRotation = Quaternion.create(r.x, r.y, r.z, r.w)
    rejoin = 0
  }

  let off = Vector3.Zero()
  if (offset) {
    offset.t = Math.min(offset.duration, offset.t + dt)
    off = offset.fn(offset.t)
    if (offset.t >= offset.duration) offset = null
  }

  const t = Transform.getMutable(model)
  t.position = Vector3.add(pos, off)
  if (heldRotation) {
    t.rotation = heldRotation
  } else if (rejoin > 0) {
    rejoin = Math.max(0, rejoin - dt)
    t.rotation = Quaternion.slerp(t.rotation, player.rotation, Math.min(1, dt / (rejoin + dt)))
  } else {
    t.rotation = player.rotation
  }

  if (scripted) return
  const clip = smoothedSpeed < 0.4 ? 'Player_Idle' : smoothedSpeed < 5 ? 'Player_Walk' : 'Player_Run'
  if (clip !== currentClip) {
    currentClip = clip
    playAnim(model, clip, true)
  }
}
