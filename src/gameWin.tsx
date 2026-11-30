/** @jsx ReactEcs.createElement */
// Game win: when the mutant loses its last hit point (its guts ripped out while it lies on the ground) the
// player Rex bites into it again, heaves it up, turns to the slime pool and hurls it in (Player_ThrowBoss /
// Boss_Thrown). It lands with a splash, thrashes and roars in pain and sinks out of sight (Boss_SinkInSlime); the camera follows the throw and the sinking, then swings round to
// the player Rex's face. The screen fades to white, "GAME WIN" fades in in green bloody letters and,
// 1 s later, "PLAY AGAIN", which restarts the whole scene from the beginning.
import {
  engine,
  Entity,
  Transform,
  VirtualCamera,
  MainCamera,
  PointerLock,
  ParticleSystem,
  PBParticleSystem_SimulationSpace
} from '@dcl/sdk/ecs'
import ReactEcs, { UiEntity, ReactEcsRenderer } from '@dcl/sdk/react-ecs'
import { Vector3, Quaternion, Color4 } from '@dcl/sdk/math'
import { EntityNames } from '../assets/scene/entity-names'
import { playAnim } from './anim'
import { SOUNDS, play, narrator, music, bossVoice, playerVoice, resetAudio, fadeTo } from './audio'
import { restartFromBeginning } from './intro'
import { playPlayerClip, releasePlayerClip, holdPlayerModelFacing } from './playerTRex'
import { hideHealthBars } from './hud'
import { bossDefeated, resetBossAI } from './bossAI'
import { resetWeakSpots } from './weakSpots'
import { resetFight, POOL_CENTRE } from './fight'
import { groundHeight } from './groundHeight'
import { BloodyText } from './gameOver'

// Player_ThrowBoss (TRex_Player_v15.glb, 96 frames at 24 fps): lunges into the wound and bites at f18, strains,
// heaves the mutant up (f31-48) and winds up leaning back, whips forward and lets go at f53 (jaw snaps open),
// follows through, lifts its head in triumph and is back in idle at f96. The mutant hangs from the jaws until
// the release; while it heaves, the Rex turns on the spot to face the pool, so the hurl goes straight ahead.
const GRAB_CLIP = 'Player_ThrowBoss'
const GRAB_LENGTH = 4.0
const BITE_AT = 17 / 24
const TURN_START = 30 / 24
const TURN_END = 48 / 24
const RELEASE_AT = 52 / 24

// Mouth position (centre of the front 1.2 m of the snout) in the player model's local space
// (x right, y up from the feet, z forward), every 2nd frame of Player_ThrowBoss: frames 1, 3, ... 95.
// prettier-ignore
const MOUTH: number[][] = [
  [-0.99, 4.44, 5.28], [-0.99, 4.68, 5.26], [-1.0, 5.17, 5.18], [-1.0, 5.54, 5.07], [-1.01, 5.31, 5.17],
  [-1.02, 3.69, 5.26], [-1.02, 2.08, 4.38], [-1.02, 1.6, 3.59], [-1.01, 1.61, 3.74], [-1.05, 1.67, 3.83],
  [-1.24, 1.76, 3.83], [-1.19, 1.78, 3.91], [-0.77, 1.78, 4.2], [-0.7, 1.84, 4.3], [-0.89, 2.0, 4.39],
  [-1.05, 2.43, 4.68], [-1.11, 3.31, 5.1], [-1.07, 4.54, 5.24], [-1.01, 5.72, 4.94], [-0.98, 6.49, 4.44],
  [-1.02, 6.77, 4.14], [-1.06, 6.87, 3.98], [-1.1, 6.91, 3.91], [-1.12, 6.91, 3.89], [-1.11, 6.89, 3.93],
  [-1.04, 6.49, 4.4], [-1.0, 4.66, 5.3], [-1.03, 2.28, 4.64], [-1.02, 1.46, 3.58], [-1.02, 1.42, 3.53],
  [-1.02, 1.72, 4.1], [-1.01, 2.46, 4.81], [-1.01, 3.55, 5.26], [-1.02, 4.69, 5.31], [-1.02, 5.6, 5.07],
  [-1.02, 6.09, 4.82], [-1.02, 6.13, 4.8], [-1.02, 5.97, 4.89], [-1.01, 5.71, 5.01], [-1.01, 5.4, 5.12],
  [-1.0, 5.12, 5.2], [-1.0, 4.9, 5.24], [-0.99, 4.73, 5.26], [-0.99, 4.61, 5.27], [-0.99, 4.52, 5.28],
  [-0.99, 4.47, 5.28], [-0.99, 4.45, 5.28], [-0.99, 4.44, 5.28]
]

// Boss_Thrown (TRex_Boss_v14.glb, 4.5 s) starts at the bite from the Boss_Fall lying pose: jolts and roars,
// dangles and kicks while lifted, thrashes in the air. Boss_SinkInSlime (7 s = SINK_TIME) plays from the splash:
// thrashing and roaring chest-deep, then straining its head up to the sky as it goes under.
const THROWN_CLIP = 'Boss_Thrown'
const SINK_CLIP = 'Boss_SinkInSlime'

// Centre of the mutant's body in its Boss_Fall lying pose (root-local): what it is thrown and spun about.
const BODY = Vector3.create(0, 2, 3)
const THROW_SPEED = 30 // m/s across the ground; the flight time is clamped below
const MIN_FLIGHT = 1.4
const MAX_FLIGHT = 2.6
const ARC_BASE = 8 // apex height above a straight line, plus a quarter of the distance thrown

// Sinking: lands standing chest-deep in the slime, thrashing and roaring (Boss_SinkInSlime), and goes under.
const ROAR_LENGTH = 4.04 // second pain roar this long after the splash
const SINK_START = 1.5 // metres the root is below the slime surface at the splash
const SINK_DEPTH = 18 // ... and at the end (the roaring head reaches ~12 m above the root)
const SINK_TIME = 7

// After the sinking (seconds after the splash):
const FACE_AT = SINK_TIME + 1 // camera swings to the player Rex's face
const ROAR_AT = FACE_AT + 2.5 // ... which roars in triumph, mouth open until the screen is white
const ROAR_CLIP = 'Player_Roar'
const WHITE_AT = FACE_AT + 5
const WHITE_TIME = 2
const TITLE_AT = WHITE_AT + WHITE_TIME
const AGAIN_AT = TITLE_AT + 1
const FADE_IN = 1

const FOLLOW_BLEND = 1.2 // seconds to blend from the follow camera onto the throw
const FACE_BLEND = 2.5 // seconds to blend from the pool onto the Rex's face
const SCENE_MIN = 0.5
const SCENE_MAX = 511.5

const GREEN = { r: 0.36, g: 0.92, b: 0.12 }
const GREEN_HOVER = { r: 0.6, g: 1, b: 0.35 }
const GREEN_CLOT = { r: 0.03, g: 0.2, b: 0.02 }

type Win = {
  t: number // seconds since the win started
  root0: Vector3 // the mutant where it lay
  rot0: Quaternion
  body0: Vector3
  landing: Vector3 // body centre as it hits the slime
  surfaceY: number
  flight: number
  arc: number
  splashAt: number // t of the splash
  camStart: Vector3
  camPool: Vector3
  player: Vector3
  facing0: Vector3 // the Rex's facing when it bites (towards the wound)
  facing: Vector3 // ... and after it has turned to the pool
  turn: Quaternion // the turn from facing0 to facing
  held: Vector3 // body centre relative to the mouth at the bite (world axes, before the turn)
  bitten: boolean
  splashed: boolean
  secondRoar: boolean
  faced: boolean
  roared: boolean
  titled: boolean
  barsHidden: boolean
  sunk: boolean
  pointerFreed: boolean
}

let boss: Entity | null = null
let throwCam: Entity
let faceCam: Entity
let win: Win | null = null
let effects: Entity[] = []
let againHover = false

export function setupGameWin() {
  boss = engine.getEntityOrNullByName(EntityNames.TRex_Boss)
  throwCam = engine.addEntity()
  Transform.create(throwCam)
  VirtualCamera.create(throwCam, { defaultTransition: { transitionMode: VirtualCamera.Transition.Time(FOLLOW_BLEND) }, fov: 55 })
  faceCam = engine.addEntity()
  Transform.create(faceCam)
  VirtualCamera.create(faceCam, { defaultTransition: { transitionMode: VirtualCamera.Transition.Time(FACE_BLEND) }, fov: 50 })
  ReactEcsRenderer.addUiRenderer(engine.addEntity(), GameWinUi, { virtualWidth: 1920, virtualHeight: 1080 })
  engine.addSystem(gameWinSystem)
}

function flatDir(from: Vector3, to: Vector3) {
  const len = Math.hypot(to.x - from.x, to.z - from.z)
  return len > 0.001 ? Vector3.create((to.x - from.x) / len, 0, (to.z - from.z) / len) : Vector3.create(0, 0, 1)
}

function smooth(u: number) {
  const c = Math.max(0, Math.min(1, u))
  return c * c * (3 - 2 * c)
}

function inScene(p: Vector3) {
  const x = Math.max(SCENE_MIN, Math.min(SCENE_MAX, p.x))
  const z = Math.max(SCENE_MIN, Math.min(SCENE_MAX, p.z))
  return Vector3.create(x, Math.max(groundHeight(x, z) + 2, p.y), z)
}

/**
 * The mutant is out of hit points. Called as the last gut-rip ends: the mutant is still held lying down and
 * the player is locked beside it at `playerAt`, facing it along `facing`.
 */
export function startGameWin(playerAt: Vector3, facing: Vector3) {
  if (!boss || win) return
  console.log('Game win')
  bossDefeated()
  resetFight() // no more slime damage, and the slime doesn't heal it

  const bt = Transform.get(boss)
  const root0 = Vector3.clone(bt.position)
  const rot0 = Quaternion.create(bt.rotation.x, bt.rotation.y, bt.rotation.z, bt.rotation.w)
  const body0 = Vector3.add(root0, Vector3.rotate(BODY, rot0))
  const surfaceY = groundHeight(POOL_CENTRE.x, POOL_CENTRE.z)
  const landing = Vector3.create(POOL_CENTRE.x, surfaceY + 1, POOL_CENTRE.z)
  const dist = Math.hypot(landing.x - body0.x, landing.z - body0.z)
  const flight = Math.max(MIN_FLIGHT, Math.min(MAX_FLIGHT, dist / THROW_SPEED))

  // Cameras: first beside and behind the throw, on the player's side, then closing in on the pool.
  const dir = flatDir(body0, landing)
  let side = Vector3.create(dir.z, 0, -dir.x)
  if ((playerAt.x - body0.x) * side.x + (playerAt.z - body0.z) * side.z < 0) side = Vector3.scale(side, -1)
  const camStart = inScene(Vector3.create(body0.x - dir.x * 20 + side.x * 14, body0.y + 10, body0.z - dir.z * 20 + side.z * 14))
  const camPool = inScene(Vector3.create(landing.x - dir.x * 24 + side.x * 10, surfaceY + 10, landing.z - dir.z * 24 + side.z * 10))

  // The Rex turns from the wound to face the pool while it heaves; the mutant hangs from its jaws.
  const toPool = flatDir(playerAt, landing)
  const turn = Quaternion.fromToRotation(facing, toPool)
  const held = Vector3.subtract(body0, toWorld(mouthAt(BITE_AT), playerAt, facing))

  win = {
    t: 0,
    root0,
    rot0,
    body0,
    landing,
    surfaceY,
    flight,
    arc: ARC_BASE + dist * 0.25,
    splashAt: RELEASE_AT + flight,
    camStart,
    camPool,
    player: Vector3.clone(playerAt),
    facing0: Vector3.clone(facing),
    facing: toPool,
    turn,
    held,
    bitten: false,
    splashed: false,
    secondRoar: false,
    faced: false,
    roared: false,
    titled: false,
    barsHidden: false,
    sunk: false,
    pointerFreed: false
  }
  againHover = false

  playPlayerClip(GRAB_CLIP)
  const ct = Transform.getMutable(throwCam)
  ct.position = camStart
  ct.rotation = Quaternion.fromLookAt(camStart, body0)
  MainCamera.createOrReplace(engine.CameraEntity, { virtualCameraEntity: throwCam })
}

function toWorld(local: Vector3, origin: Vector3, facing: Vector3) {
  // x right, z forward, for a body facing `facing` (flat)
  return Vector3.create(
    origin.x + facing.z * local.x + facing.x * local.z,
    origin.y + local.y,
    origin.z - facing.x * local.x + facing.z * local.z
  )
}

function mouthAt(t: number) {
  const f = Math.max(0, Math.min(MOUTH.length - 1, t * 12)) // samples are 2 frames = 1/12 s apart
  const i = Math.min(MOUTH.length - 2, Math.floor(f))
  const u = f - i
  const a = MOUTH[i]
  const b = MOUTH[i + 1]
  return Vector3.create(a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u)
}

// How far the Rex has turned from the wound towards the pool, t seconds into the win.
function turnAt(w: Win, t: number) {
  return Quaternion.slerp(Quaternion.Identity(), w.turn, smooth((t - TURN_START) / (TURN_END - TURN_START)))
}

// The mutant's body centre and rotation while it hangs from the Rex's jaws (bite to release).
function heldAt(w: Win, t: number): { centre: Vector3; rotation: Quaternion } {
  const q = turnAt(w, t)
  const facing = Vector3.rotate(w.facing0, q)
  const centre = Vector3.add(toWorld(mouthAt(t), w.player, facing), Vector3.rotate(w.held, q))
  return { centre, rotation: Quaternion.multiply(q, w.rot0) }
}

// Where the mutant's body centre is and how it is turned, t seconds into the win (until the splash).
function bodyAt(w: Win): { centre: Vector3; rotation: Quaternion } {
  if (w.t < BITE_AT) return { centre: w.body0, rotation: w.rot0 }
  if (w.t < RELEASE_AT) return heldAt(w, w.t)
  const from = heldAt(w, RELEASE_AT)
  const u = Math.min(1, (w.t - RELEASE_AT) / w.flight)
  const centre = Vector3.lerp(from.centre, w.landing, u)
  centre.y += w.arc * Math.sin(Math.PI * u)
  // one full roll about its long axis on the way
  const rotation = Quaternion.multiply(from.rotation, Quaternion.fromAngleAxis(360 * u, Vector3.Forward()))
  return { centre, rotation }
}

function gameWinSystem(dt: number) {
  if (!win || !boss) return
  const w = win
  const before = w.t
  w.t += dt
  const crossed = (at: number) => before < at && w.t >= at
  const sinceSplash = w.t - w.splashAt

  if (!w.bitten && w.t >= BITE_AT) {
    w.bitten = true
    playAnim(boss, THROWN_CLIP)
    play(bossVoice, SOUNDS.bossPain)
  }
  if (before < TURN_END + 0.1 && w.t >= TURN_START) holdPlayerModelFacing(Vector3.rotate(w.facing0, turnAt(w, w.t)))
  if (crossed(RELEASE_AT)) {
    play(playerVoice, SOUNDS.playerRoar, 3.2)
    play(narrator, SOUNDS.voice6)
    fadeTo(music, 0, 0.25)
  }
  if (crossed(GRAB_LENGTH)) releasePlayerClip() // back to idle; the held facing stays

  const bt = Transform.getMutable(boss)
  let lookAt: Vector3
  if (!w.splashed && w.t < w.splashAt) {
    // Grabbed, heaved up and thrown: the body centre follows the throw and the root is placed around it.
    const b = bodyAt(w)
    bt.rotation = b.rotation
    bt.position = Vector3.subtract(b.centre, Vector3.rotate(BODY, b.rotation))
    lookAt = b.centre
  } else {
    if (!w.splashed) splash(w)
    // Standing in the slime, roaring in pain, going under.
    const u = Math.min(1, sinceSplash / SINK_TIME)
    const y = w.surfaceY - SINK_START - (SINK_DEPTH - SINK_START) * Math.pow(u, 1.6)
    bt.position = Vector3.create(w.landing.x, y, w.landing.z)
    if (!w.secondRoar && sinceSplash >= ROAR_LENGTH) {
      w.secondRoar = true
      play(bossVoice, SOUNDS.bossPain)
    }
    if (!w.sunk && u >= 1) {
      w.sunk = true
      bt.scale = Vector3.Zero() // completely gone, whatever the slime surface lets through
      for (const e of effects) {
        if (ParticleSystem.has(e)) ParticleSystem.getMutable(e).active = false
      }
    }
    lookAt = Vector3.create(w.landing.x, Math.max(w.surfaceY + 1, y + 9), w.landing.z)
  }

  // The throw camera glides from beside the throw to the pool while the mutant flies, always looking at it.
  const camU = smooth((w.t - RELEASE_AT) / w.flight)
  const camPos = Vector3.lerp(w.camStart, w.camPool, camU)
  const ct = Transform.getMutable(throwCam)
  ct.position = camPos
  ct.rotation = Quaternion.fromLookAt(camPos, lookAt)

  if (w.splashed) {
    if (!w.faced && sinceSplash >= FACE_AT) {
      w.faced = true
      // In front of the player Rex, a little to its side, looking at its head.
      const side = Vector3.create(w.facing.z, 0, -w.facing.x)
      const pos = inScene(Vector3.create(w.player.x + w.facing.x * 13 + side.x * 3, w.player.y + 5.5, w.player.z + w.facing.z * 13 + side.z * 3))
      const head = Vector3.create(w.player.x + w.facing.x * 4, w.player.y + 5, w.player.z + w.facing.z * 4)
      Transform.createOrReplace(faceCam, { position: pos, rotation: Quaternion.fromLookAt(pos, head) })
      MainCamera.createOrReplace(engine.CameraEntity, { virtualCameraEntity: faceCam })
    }
    if (!w.roared && sinceSplash >= ROAR_AT) {
      w.roared = true
      play(playerVoice, SOUNDS.playerRoar, 4)
      // Player_Roar: idle with the jaw snapping open (0.25 s) and held open for 8 s, through the fade to white.
      playPlayerClip(ROAR_CLIP)
    }
    if (!w.titled && sinceSplash >= TITLE_AT) {
      w.titled = true // GAME WIN appears
      play(playerVoice, SOUNDS.playerVictory, 4)
    }
    if (!w.barsHidden && sinceSplash >= WHITE_AT) {
      w.barsHidden = true
      hideHealthBars()
    }
    if (!w.pointerFreed && sinceSplash >= AGAIN_AT) {
      w.pointerFreed = true // free the cursor so PLAY AGAIN can be clicked
      PointerLock.createOrReplace(engine.CameraEntity, { isPointerLocked: false })
    }
  }
}

function splash(w: Win) {
  if (!boss) return
  w.splashed = true
  // Lands upright facing the player (the switch from the lying pose is hidden in the splash).
  const bt = Transform.getMutable(boss)
  bt.rotation = Quaternion.fromLookAt(Vector3.Zero(), flatDir(w.landing, w.player))
  playAnim(boss, SINK_CLIP)
  play(bossVoice, SOUNDS.bossPain)

  const at = Vector3.create(w.landing.x, w.surfaceY + 0.3, w.landing.z)
  const up = Quaternion.fromEulerDegrees(-90, 0, 0) // emitters fire along their forward axis
  const burst = engine.addEntity()
  Transform.create(burst, { position: at, rotation: up })
  ParticleSystem.create(burst, {
    loop: false,
    rate: 0,
    bursts: { values: [{ time: 0, count: 160, cycles: 1, interval: 0.01, probability: 1 }] },
    lifetime: 2.2,
    maxParticles: 160,
    gravity: 1,
    initialSize: { start: 0.5, end: 1.3 },
    initialVelocitySpeed: { start: 8, end: 17 },
    initialColor: { start: Color4.create(0.25, 0.8, 0.08, 1), end: Color4.create(0.5, 1, 0.2, 1) },
    colorOverTime: { start: Color4.create(1, 1, 1, 1), end: Color4.create(0.4, 0.7, 0.3, 0) },
    simulationSpace: PBParticleSystem_SimulationSpace.PSS_WORLD,
    shape: ParticleSystem.Shape.Cone({ angle: 35, radius: 4 })
  })
  // Slime bubbling round it as it goes under.
  const bubbles = engine.addEntity()
  Transform.create(bubbles, { position: at, rotation: up })
  ParticleSystem.create(bubbles, {
    rate: 35,
    lifetime: 1.2,
    maxParticles: 80,
    gravity: 0.6,
    initialSize: { start: 0.25, end: 0.7 },
    initialVelocitySpeed: { start: 1.5, end: 4 },
    initialColor: { start: Color4.create(0.3, 0.85, 0.1, 1), end: Color4.create(0.55, 1, 0.25, 1) },
    colorOverTime: { start: Color4.create(1, 1, 1, 1), end: Color4.create(0.5, 0.8, 0.4, 0) },
    simulationSpace: PBParticleSystem_SimulationSpace.PSS_WORLD,
    shape: ParticleSystem.Shape.Cone({ angle: 20, radius: 5 })
  })
  effects.push(burst, bubbles)
}

function playAgain() {
  if (!win || win.t - win.splashAt < AGAIN_AT + 0.3) return
  console.log('Play again')
  win = null
  for (const e of effects) engine.removeEntity(e)
  effects = []
  resetWeakSpots()
  resetBossAI()
  resetFight()
  hideHealthBars()
  resetAudio()
  if (PointerLock.has(engine.CameraEntity)) PointerLock.getMutable(engine.CameraEntity).isPointerLocked = true
  restartFromBeginning()
}

function fade(start: number) {
  if (!win) return 0
  return Math.max(0, Math.min(1, (win.t - win.splashAt - start) / FADE_IN))
}

function GameWinUi() {
  if (!win || !win.splashed) return null
  const white = Math.max(0, Math.min(1, (win.t - win.splashAt - WHITE_AT) / WHITE_TIME))
  if (white <= 0) return null
  const titleAlpha = fade(TITLE_AT)
  const againAlpha = fade(AGAIN_AT)
  return (
    <UiEntity
      uiTransform={{
        width: '100%',
        height: '100%',
        positionType: 'absolute',
        flexDirection: 'column',
        justifyContent: 'center',
        alignItems: 'center'
      }}
      uiBackground={{ color: Color4.create(1, 1, 1, white) }}
    >
      {titleAlpha > 0 && <BloodyText value="GAME WIN" size={130} alpha={titleAlpha} color={GREEN} shadow={GREEN_CLOT} />}
      {againAlpha > 0 && (
        <UiEntity uiTransform={{ width: 900, height: 150, margin: { top: 30 }, justifyContent: 'center', alignItems: 'center' }}>
          <BloodyText
            value="PLAY AGAIN"
            size={againHover ? 100 : 90}
            alpha={againAlpha}
            color={againHover ? GREEN_HOVER : GREEN}
            shadow={GREEN_CLOT}
          />
          {/* click target on top of the letters */}
          <UiEntity
            uiTransform={{ positionType: 'absolute', width: '100%', height: '100%' }}
            onMouseDown={playAgain}
            onMouseEnter={() => (againHover = true)}
            onMouseLeave={() => (againHover = false)}
          />
        </UiEntity>
      )}
    </UiEntity>
  )
}
