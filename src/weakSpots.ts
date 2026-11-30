import {
  engine,
  Entity,
  Transform,
  MeshRenderer,
  MeshCollider,
  Material,
  MaterialTransparencyMode,
  ColliderLayer,
  PointerEvents,
  PointerEventType,
  InputAction,
  inputSystem,
  GltfContainer,
  ParticleSystem,
  PBParticleSystem_BlendMode,
  PBParticleSystem_SimulationSpace,
  PBParticleSystem_PlaybackState
} from '@dcl/sdk/ecs'
import { Vector3, Quaternion, Color4, Color3 } from '@dcl/sdk/math'
import { movePlayerTo } from '~system/RestrictedActions'
import { EntityNames } from '../assets/scene/entity-names'
import { lockPlayer, unlockPlayer } from './intro'
import { playPlayerClip, releasePlayerClip, holdPlayerModelFacing, unlockPlayerModelRotation } from './playerTRex'
import { SOUNDS, play, bossVoice, playerVoice, ripping } from './audio'
import { damageBoss, getBossHp } from './hud'
import { startGameWin } from './gameWin'
import { holdBossDown } from './bossAI'
import { groundHeight } from './groundHeight'

// The two gaping rib wounds on the mutant's flanks. While it lies on the ground after a missed charge they
// spurt blood and can be clicked (mouse or E). The player Rex then dashes beside the wound and plays
// Player_RipGuts: it bites into the wound, tugs, rips out a red and a blue gut, swings its head to its right
// and spits them out. The mutant loses 1 hit point when the guts tear free. The clip is the same from either
// side: the Rex is placed facing the wound, so only the placement is mirrored.

// Wound centres in the mutant's local space, in the Boss_Fall lying pose (read from TRex_Boss_v13.glb):
// at the flank surface x = +-2.9, 2.0 m up, 3.05 m ahead of the root. The cavity reaches in to x = +-1.4.
const WOUND = { x: 2.7, y: 2.0, z: 3.05 }
// The clickable glow covers the opening (1.8 m long, 2.2 m tall) and bulges out of the flank, clear of the
// mutant's own collision hulls (which would otherwise catch the pointer ray first).
const GLOW_X = 3.0
const WOUND_SIZE = Vector3.create(1.8, 2.4, 2.1)
const BITE_X = 2.4 // the jaws close this far out from the mutant's centre line (just inside the opening)
const MAX_CLICK_DISTANCE = 20 // metres from the player

// Player_RipGuts (TRex_Player_v13.glb, 84 frames at 24 fps).
const RIP_CLIP = 'Player_RipGuts'
const RIP_LENGTH = 3.5
const BITE_AT = 17 / 24 // jaws clamp in the wound
const TEAR_AT = 41 / 24 // guts rip free (the hit)
const SPIT_AT = 52 / 24 // jaw snaps open with the head swung to its right
const DASH_TIME = 0.5 // into position beside the wound before the clip starts

// Mouth position (centre of the front 1.2 m of the snout) in the player model's local space
// (x right, y up from the feet, z forward), every 2nd frame of Player_RipGuts: frames 1, 3, ... 83.
// prettier-ignore
const MOUTH: number[][] = [
  [-0.99, 4.44, 5.28], [-0.99, 4.68, 5.26], [-1.0, 5.17, 5.18], [-1.0, 5.55, 5.07], [-1.01, 5.33, 5.16],
  [-1.02, 3.81, 5.28], [-1.02, 2.25, 4.52], [-1.02, 1.73, 3.8], [-1.01, 1.75, 3.92], [-1.08, 1.88, 4.05],
  [-1.42, 2.27, 4.14], [-1.36, 2.42, 4.36], [-0.58, 2.29, 4.74], [-0.59, 2.35, 4.79], [-1.42, 2.67, 4.51],
  [-1.44, 2.83, 4.6], [-0.65, 2.84, 5.07], [-0.58, 2.92, 5.12], [-1.15, 3.12, 4.97], [-1.36, 4.01, 5.07],
  [-1.21, 5.9, 4.75], [-0.73, 6.53, 4.54], [-0.27, 6.64, 4.55], [0.17, 6.52, 4.68], [0.64, 6.02, 4.97],
  [0.93, 4.88, 5.26], [0.89, 4.18, 5.22], [0.83, 4.19, 5.24], [0.72, 4.35, 5.31], [0.37, 4.65, 5.41],
  [-0.43, 4.88, 5.39], [-1.09, 4.96, 5.18], [-1.19, 4.91, 5.14], [-1.04, 4.79, 5.24], [-0.87, 4.67, 5.32],
  [-0.82, 4.61, 5.34], [-0.83, 4.57, 5.34], [-0.86, 4.53, 5.33], [-0.9, 4.5, 5.32], [-0.93, 4.47, 5.3],
  [-0.97, 4.45, 5.29], [-0.99, 4.44, 5.28]
]
const MOUTH_AT_BITE = Vector3.create(-1.01, 1.75, 3.9)

// Guts: GLBs hang from their origin (the end held in the jaws) down local -y.
const GUTS = [
  { src: 'assets/Models/Guts_Red.glb', length: 2.0, side: 0.15, spit: Vector3.create(0.8, 0.5, 0.3), speed: 10 },
  { src: 'assets/Models/Guts_Blue.glb', length: 1.6, side: -0.15, spit: Vector3.create(0.65, 0.6, 0.45), speed: 8 }
]
const GUTS_STAY = 8 // seconds spat-out guts stay on the ground before shrinking away
const GRAVITY = 9.8

type Spot = { side: 1 | -1; glow: Entity; spurt: Entity; open: boolean; used: boolean }
type Gut = {
  entity: Entity
  length: number
  side: number
  spit: Vector3
  speed: number
  state: 'held' | 'flying' | 'landed'
  vel: Vector3
  spin: Quaternion
  t: number
}
type Attack = {
  spot: Spot
  t: number
  root: Vector3 // the player's position beside the wound
  facing: Vector3
  bite: Vector3 // world point the jaws close on
  clipStarted: boolean
  bitten: boolean
  torn: boolean
  spat: boolean
  guts: Gut[]
}

let boss: Entity | null = null
const spots: Spot[] = []
let attack: Attack | null = null
let looseGuts: Gut[] = [] // spat out, flying or lying on the ground
let pulse = 0
let lying = false

export function setupWeakSpots() {
  boss = engine.getEntityOrNullByName(EntityNames.TRex_Boss)
  if (!boss) return
  for (const side of [1, -1] as const) {
    const at = Vector3.create(side * GLOW_X, WOUND.y, WOUND.z)

    // The highlight: a glowing blob over the opening, which is also what gets hovered and clicked.
    const glow = engine.addEntity()
    Transform.create(glow, { parent: boss, position: at, scale: Vector3.Zero() })
    MeshRenderer.setSphere(glow)
    Material.setPbrMaterial(glow, {
      albedoColor: Color4.create(1, 0.2, 0.05, 0.25),
      emissiveColor: Color3.create(1, 0.15, 0.02),
      emissiveIntensity: 1.5,
      transparencyMode: MaterialTransparencyMode.MTM_ALPHA_BLEND
    })

    // Blood spurting out of the wound in pulses, sideways and up.
    const spurt = engine.addEntity()
    Transform.create(spurt, {
      parent: boss,
      position: Vector3.create(side * (WOUND.x - 0.2), WOUND.y, WOUND.z),
      rotation: Quaternion.fromLookAt(Vector3.Zero(), Vector3.create(side, 0.7, 0))
    })
    // Stopped, not inactive: bursts fire even on an inactive system.
    ParticleSystem.create(spurt, {
      playbackState: PBParticleSystem_PlaybackState.PS_STOPPED,
      rate: 10,
      bursts: { values: [{ time: 0, count: 28, cycles: 0, interval: 0.6, probability: 1 }] },
      lifetime: 1.2,
      maxParticles: 140,
      gravity: 1,
      initialSize: { start: 0.15, end: 0.4 },
      sizeOverTime: { start: 1, end: 0.6 },
      initialVelocitySpeed: { start: 3, end: 7 },
      initialColor: { start: Color4.create(0.45, 0.01, 0.02, 1), end: Color4.create(0.8, 0.04, 0.05, 1) },
      colorOverTime: { start: Color4.create(1, 1, 1, 1), end: Color4.create(0.6, 0.2, 0.2, 0) },
      texture: { src: 'assets/Images/blood_drop.png' },
      blendMode: PBParticleSystem_BlendMode.PSB_ALPHA,
      simulationSpace: PBParticleSystem_SimulationSpace.PSS_WORLD,
      shape: ParticleSystem.Shape.Cone({ angle: 18, radius: 0.35 })
    })

    spots.push({ side, glow, spurt, open: false, used: false })
  }
  engine.addSystem(weakSpotSystem)
}

/** The mutant is lying down: wounds bleed and the ones not yet attacked this fall can be clicked. */
export function openWeakSpots() {
  lying = true
  for (const s of spots) {
    s.used = false
    ParticleSystem.getMutable(s.spurt).playbackState = PBParticleSystem_PlaybackState.PS_PLAYING
    setClickable(s, true)
  }
}

/** The mutant gets up: wounds stop bleeding and can't be clicked. */
export function closeWeakSpots() {
  lying = false
  for (const s of spots) {
    ParticleSystem.getMutable(s.spurt).playbackState = PBParticleSystem_PlaybackState.PS_STOPPED
    setClickable(s, false)
  }
}

export function isRippingGuts() {
  return attack !== null
}

/** Game reset: no wounds open, no attack in progress, no guts lying around. */
export function resetWeakSpots() {
  closeWeakSpots()
  if (attack) for (const g of attack.guts) engine.removeEntity(g.entity)
  attack = null
  for (const g of looseGuts) engine.removeEntity(g.entity)
  looseGuts = []
}

function setClickable(s: Spot, on: boolean) {
  s.open = on
  Transform.getMutable(s.glow).scale = on ? WOUND_SIZE : Vector3.Zero()
  if (on) {
    MeshCollider.setSphere(s.glow, ColliderLayer.CL_POINTER)
    const info = { hoverText: 'Rip out its guts', maxDistance: MAX_CLICK_DISTANCE, showFeedback: true, showHighlight: true }
    PointerEvents.createOrReplace(s.glow, {
      pointerEvents: [
        { eventType: PointerEventType.PET_DOWN, eventInfo: { ...info, button: InputAction.IA_POINTER } },
        { eventType: PointerEventType.PET_DOWN, eventInfo: { ...info, button: InputAction.IA_PRIMARY } }
      ]
    })
  } else {
    MeshCollider.deleteFrom(s.glow)
    PointerEvents.deleteFrom(s.glow)
  }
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

function startAttack(spot: Spot) {
  if (!boss || attack) return
  for (const s of spots) setClickable(s, false)
  spot.used = true
  holdBossDown(true)

  const bt = Transform.get(boss)
  const out = Vector3.rotate(Vector3.create(spot.side, 0, 0), bt.rotation)
  out.y = 0
  const outward = Vector3.normalize(out)
  const facing = Vector3.scale(outward, -1)
  const bite = Vector3.add(bt.position, Vector3.rotate(Vector3.create(spot.side * BITE_X, WOUND.y, WOUND.z), bt.rotation))
  // Stand so the mouth, at the moment of the bite, is on the wound.
  const flatRoot = toWorld(Vector3.create(-MOUTH_AT_BITE.x, 0, -MOUTH_AT_BITE.z), bite, facing)
  const root = Vector3.create(flatRoot.x, groundHeight(flatRoot.x, flatRoot.z) + 0.1, flatRoot.z)

  lockPlayer()
  holdPlayerModelFacing(facing)
  playPlayerClip('Player_Run', true)
  void movePlayerTo({
    newRelativePosition: root,
    avatarTarget: Vector3.add(root, Vector3.scale(facing, 10)),
    cameraTarget: bite,
    duration: DASH_TIME
  })
  attack = { spot, t: 0, root, facing, bite, clipStarted: false, bitten: false, torn: false, spat: false, guts: [] }
  console.log(`Player attacks the ${spot.side > 0 ? 'right' : 'left'} wound`)
}

function bloodBurst(at: Vector3, dir: Vector3) {
  const e = engine.addEntity()
  Transform.create(e, { position: at, rotation: Quaternion.fromLookAt(Vector3.Zero(), dir) })
  ParticleSystem.create(e, {
    loop: false,
    rate: 0,
    bursts: { values: [{ time: 0, count: 60, cycles: 1, interval: 0.01, probability: 1 }] },
    lifetime: 1.4,
    maxParticles: 60,
    gravity: 1,
    initialSize: { start: 0.2, end: 0.5 },
    initialVelocitySpeed: { start: 3, end: 8 },
    initialColor: { start: Color4.create(0.5, 0.01, 0.02, 1), end: Color4.create(0.8, 0.04, 0.05, 1) },
    colorOverTime: { start: Color4.create(1, 1, 1, 1), end: Color4.create(0.6, 0.2, 0.2, 0) },
    texture: { src: 'assets/Images/blood_drop.png' },
    simulationSpace: PBParticleSystem_SimulationSpace.PSS_WORLD,
    shape: ParticleSystem.Shape.Cone({ angle: 40, radius: 0.4 })
  })
  removeLater.push({ entity: e, at: 2 })
}
let removeLater: { entity: Entity; at: number }[] = []

function weakSpotSystem(dt: number) {
  // The open wounds' glow throbs like a heartbeat.
  pulse += dt
  const beat = 0.5 + 0.5 * Math.sin(pulse * 7)
  for (const s of spots) {
    if (!s.open) continue
    const m = Material.getMutable(s.glow)
    if (m.material?.$case === 'pbr') {
      m.material.pbr.emissiveIntensity = 0.8 + 1.6 * beat
      m.material.pbr.albedoColor = Color4.create(1, 0.2, 0.05, 0.15 + 0.2 * beat)
    }
    if (!attack && (inputSystem.isTriggered(InputAction.IA_POINTER, PointerEventType.PET_DOWN, s.glow) ||
      inputSystem.isTriggered(InputAction.IA_PRIMARY, PointerEventType.PET_DOWN, s.glow))) {
      startAttack(s)
    }
  }

  if (attack) updateAttack(dt)
  updateLooseGuts(dt)

  if (removeLater.length > 0) {
    for (const r of removeLater) r.at -= dt
    for (const r of removeLater.filter((r) => r.at <= 0)) engine.removeEntity(r.entity)
    removeLater = removeLater.filter((r) => r.at > 0)
  }
}

function updateAttack(dt: number) {
  const a = attack!
  a.t += dt
  if (!a.clipStarted && a.t >= DASH_TIME) {
    a.clipStarted = true
    playPlayerClip(RIP_CLIP)
  }
  const ct = a.t - DASH_TIME // time into Player_RipGuts
  const outward = Vector3.scale(a.facing, -1)

  if (!a.bitten && ct >= BITE_AT) {
    a.bitten = true
    play(ripping, SOUNDS.rippingGuts)
    play(bossVoice, SOUNDS.bossPain)
    bloodBurst(a.bite, Vector3.create(outward.x, 0.8, outward.z))
    for (const g of GUTS) {
      const e = engine.addEntity()
      Transform.create(e, { position: a.bite })
      GltfContainer.create(e, { src: g.src, visibleMeshesCollisionMask: 0, invisibleMeshesCollisionMask: 0 })
      a.guts.push({ entity: e, ...g, state: 'held', vel: Vector3.Zero(), spin: Quaternion.Identity(), t: 0 })
    }
  }
  if (!a.torn && ct >= TEAR_AT) {
    a.torn = true
    const left = damageBoss(1)
    bloodBurst(a.bite, Vector3.create(outward.x, 1, outward.z))
    console.log(`Guts ripped out: mutant has ${left} hit points left`)
  }
  if (!a.spat && ct >= SPIT_AT) {
    a.spat = true
    play(playerVoice, SOUNDS.playerRoar, 2.4)
    for (const g of a.guts) {
      const dir = Vector3.normalize(toWorld(g.spit, Vector3.Zero(), a.facing))
      g.state = 'flying'
      g.vel = Vector3.scale(dir, g.speed * (0.9 + Math.random() * 0.2))
      g.spin = Quaternion.fromEulerDegrees(200 + Math.random() * 200, Math.random() * 300, 150)
      looseGuts.push(g)
    }
    a.guts = []
  }

  // Held guts: from the bite until the tear they stretch from the mouth back into the wound; after it they
  // dangle from the jaws, swinging with the head.
  const mouth = toWorld(mouthAt(ct), a.root, a.facing)
  const side = Vector3.create(a.facing.z, 0, -a.facing.x)
  for (const g of a.guts) {
    const at = Vector3.add(mouth, Vector3.scale(side, g.side))
    const t = Transform.getMutable(g.entity)
    let dir: Vector3
    let stretch = 1
    if (!a.torn) {
      const toWound = Vector3.subtract(Vector3.add(a.bite, Vector3.scale(side, g.side)), at)
      const d = Vector3.length(toWound)
      dir = d > 0.05 ? Vector3.scale(toWound, 1 / d) : Vector3.Down()
      stretch = Math.max(0.5, Math.min(2.5, d / g.length + 0.15))
    } else {
      const swing = Math.sin(ct * 9 + g.side * 20) * 0.35
      dir = Vector3.normalize(Vector3.create(side.x * swing, -1, side.z * swing))
      stretch = 1
    }
    t.position = at
    t.rotation = Quaternion.fromToRotation(Vector3.Down(), dir)
    t.scale = Vector3.create(1, stretch, 1)
  }

  if (ct >= RIP_LENGTH) {
    attack = null
    if (getBossHp() <= 0) {
      // Out of hit points: the mutant stays held down and the player stays locked for the win sequence.
      startGameWin(a.root, a.facing)
      return
    }
    releasePlayerClip()
    unlockPlayerModelRotation()
    unlockPlayer()
    holdBossDown(false)
    // still lying: the other wound can be attacked too
    for (const s of spots) if (lying && !s.used) setClickable(s, true)
  }
}

function updateLooseGuts(dt: number) {
  for (const g of looseGuts) {
    g.t += dt
    const t = Transform.getMutable(g.entity)
    if (g.state === 'flying') {
      g.vel = Vector3.create(g.vel.x, g.vel.y - GRAVITY * dt, g.vel.z)
      t.position = Vector3.add(t.position, Vector3.scale(g.vel, dt))
      t.rotation = Quaternion.slerp(t.rotation, Quaternion.multiply(g.spin, t.rotation), Math.min(1, dt * 1.5))
      t.scale = Vector3.One()
      const floor = groundHeight(t.position.x, t.position.z) + 0.15
      if (g.vel.y < 0 && t.position.y <= floor) {
        // splat down flat, stretched out along the ground
        g.state = 'landed'
        g.t = 0
        const lay = Vector3.normalize(Vector3.create(g.vel.x, 0, g.vel.z))
        t.position = Vector3.create(t.position.x, floor, t.position.z)
        t.rotation = Quaternion.fromToRotation(Vector3.Down(), lay)
        bloodBurst(t.position, Vector3.Up())
      }
    } else if (g.t > GUTS_STAY) {
      const s = Math.max(0, 1 - (g.t - GUTS_STAY))
      t.scale = Vector3.create(s, s, s)
    }
  }
  const gone = looseGuts.filter((g) => g.state === 'landed' && g.t > GUTS_STAY + 1)
  for (const g of gone) engine.removeEntity(g.entity)
  if (gone.length > 0) looseGuts = looseGuts.filter((g) => !gone.includes(g))
}
