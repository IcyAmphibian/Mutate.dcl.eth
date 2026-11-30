import { engine, Entity, Transform, VirtualCamera, MainCamera, PointerLock, PrimaryPointerInfo } from '@dcl/sdk/ecs'
import { Vector3, Quaternion } from '@dcl/sdk/math'

// Third-person camera sized for the ~12 m long, 5.8 m tall Player Rex: it orbits a point above the
// player's root, further back and higher than the stock avatar camera. The mouse still turns it
// (while the cursor is locked), and the player keeps walking relative to where it looks.

const PIVOT_HEIGHT = 6 // look-at point above the player's feet (about the Rex's head height)
const DISTANCE = 13 // metres behind the pivot
const DEFAULT_PITCH = 18 // degrees looking down
const MIN_PITCH = -5
const MAX_PITCH = 60
const MIN_HEIGHT = 1.5 // keep the camera at least this far above the player's feet
const SENSITIVITY = 0.15 // degrees per pixel of mouse movement
const SCENE_MIN = Vector3.create(0.5, 0.5, 0.5) // VirtualCameras outside the parcels are disabled
const SCENE_MAX = Vector3.create(511.5, 300, 511.5)
const RETURN_TIME = 1.2 // seconds to blend back to the follow camera after a close-up
const CLOSE_UP_TIME = 3 // seconds to glide into a close-up
const ORBIT_RISE = 3 // extra metres of height halfway round an orbit

let cam: Entity
let closeUpCam: Entity
let active = false
let yaw = 0
let pitch = DEFAULT_PITCH

export function setupFollowCamera() {
  cam = engine.addEntity()
  Transform.create(cam)
  VirtualCamera.create(cam, {
    defaultTransition: { transitionMode: VirtualCamera.Transition.Time(RETURN_TIME) },
    fov: 60
  })
  closeUpCam = engine.addEntity()
  Transform.create(closeUpCam)
  VirtualCamera.create(closeUpCam, {
    defaultTransition: { transitionMode: VirtualCamera.Transition.Time(CLOSE_UP_TIME) },
    fov: 50
  })
  engine.addSystem(followCameraSystem)
}

// Glides the view to a fixed shot at `position` looking at `target`; endCloseUp() returns to the
// follow camera (which keeps tracking the player meanwhile, so the blend back lands behind the Rex).
export function showCloseUp(position: Vector3, target: Vector3) {
  Transform.createOrReplace(closeUpCam, { position, rotation: Quaternion.fromLookAt(position, target) })
  MainCamera.createOrReplace(engine.CameraEntity, { virtualCameraEntity: closeUpCam })
  active = true
}

export function endCloseUp() {
  orbit = null
  MainCamera.createOrReplace(engine.CameraEntity, { virtualCameraEntity: cam })
}

// Swings the current close-up once round `centre` (both the shot and its look-at point turn
// about the vertical axis), easing in and out, and lands exactly back on the starting shot.
type Orbit = { centre: Vector3; position: Vector3; target: Vector3; duration: number; t: number }
let orbit: Orbit | null = null

export function orbitCloseUp(centre: Vector3, position: Vector3, target: Vector3, duration: number) {
  orbit = { centre, position, target, duration, t: 0 }
}

function turnAbout(p: Vector3, centre: Vector3, angle: number) {
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  const x = p.x - centre.x
  const z = p.z - centre.z
  return Vector3.create(centre.x + x * c + z * s, p.y, centre.z - x * s + z * c)
}

function updateOrbit(dt: number) {
  if (!orbit) return
  orbit.t = Math.min(orbit.duration, orbit.t + dt)
  const u = orbit.t / orbit.duration
  const eased = u * u * (3 - 2 * u)
  const angle = eased * Math.PI * 2
  const position = turnAbout(orbit.position, orbit.centre, angle)
  position.y += ORBIT_RISE * Math.sin(Math.PI * eased) // a little higher round the back, to see into the pool
  const target = turnAbout(orbit.target, orbit.centre, angle)
  const t = Transform.getMutable(closeUpCam)
  t.position = position
  t.rotation = Quaternion.fromLookAt(position, target)
  if (orbit.t >= orbit.duration) orbit = null
}

// Swings the camera round behind the player so it looks toward `point` (used by the intro cutscene).
// `from` overrides the player's position (e.g. where the player is about to be teleported to).
export function aimCameraAt(point: Vector3, from?: Vector3) {
  if (!from && !Transform.has(engine.PlayerEntity)) return
  const p = from ?? Transform.get(engine.PlayerEntity).position
  yaw = (Math.atan2(point.x - p.x, point.z - p.z) * 180) / Math.PI
  pitch = DEFAULT_PITCH
}

function followCameraSystem(dt: number) {
  updateOrbit(dt)
  if (!Transform.has(engine.PlayerEntity)) return
  const player = Transform.get(engine.PlayerEntity)

  if (!active) {
    // Start behind the player, facing the way they face.
    const f = Vector3.rotate(Vector3.Forward(), player.rotation)
    yaw = (Math.atan2(f.x, f.z) * 180) / Math.PI
    active = true
    MainCamera.createOrReplace(engine.CameraEntity, { virtualCameraEntity: cam })
  }

  if (PointerLock.getOrNull(engine.CameraEntity)?.isPointerLocked) {
    const delta = PrimaryPointerInfo.getOrNull(engine.RootEntity)?.screenDelta
    if (delta) {
      yaw += delta.x * SENSITIVITY
      pitch = Math.max(MIN_PITCH, Math.min(MAX_PITCH, pitch + delta.y * SENSITIVITY))
    }
  }

  const rotation = Quaternion.fromEulerDegrees(pitch, yaw, 0)
  const forward = Vector3.rotate(Vector3.Forward(), rotation)
  const p = player.position
  const pos = Vector3.create(
    p.x - forward.x * DISTANCE,
    Math.max(p.y + MIN_HEIGHT, p.y + PIVOT_HEIGHT - forward.y * DISTANCE),
    p.z - forward.z * DISTANCE
  )
  pos.x = Math.max(SCENE_MIN.x, Math.min(SCENE_MAX.x, pos.x))
  pos.y = Math.max(SCENE_MIN.y, Math.min(SCENE_MAX.y, pos.y))
  pos.z = Math.max(SCENE_MIN.z, Math.min(SCENE_MAX.z, pos.z))

  const t = Transform.getMutable(cam)
  t.position = pos
  t.rotation = rotation
}
