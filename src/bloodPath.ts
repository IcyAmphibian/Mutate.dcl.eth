import {
  engine,
  Entity,
  Transform,
  MeshRenderer,
  Material,
  MaterialTransparencyMode,
  TextureWrapMode,
  ParticleSystem,
  PBParticleSystem_BlendMode,
  PBParticleSystem_SimulationSpace
} from '@dcl/sdk/ecs'
import { Vector3, Quaternion, Color4, Color3 } from '@dcl/sdk/math'
import { groundHeight } from './groundHeight'

// The bloody track the mutant paints when it locks on: a smear from its feet to the locked spot, ending in a
// round splat with blood splashing up out of the ground. It follows the terrain (and the slime pool's dip),
// spreads out from the mutant over SPREAD_TIME, and is removed when the charge ends (bite or fall).

const MUTANT_WIDTH = 9.66 // TRex_Boss_v13 model width (scale 1)
const PATH_WIDTH = (MUTANT_WIDTH * 2) / 3
const SEGMENT = 2 // metres per strip piece (the height map is on a 2 m grid too)
const TILE = 8 // metres of path per repeat of the smear texture
const LIFT = 0.12 // above the ground, so the grass base doesn't swallow it
const SPLAT_SIZE = PATH_WIDTH * 1.7
const SPREAD_TIME = 0.6 // seconds for the smear to run from the mutant to the locked spot

const PATH_TEX = 'assets/Images/blood_path.png'
const SPLAT_TEX = 'assets/Images/blood_splat.png'
const DROP_TEX = 'assets/Images/blood_drop.png'

type Piece = { entity: Entity; at: number; scale: Vector3 } // `at`: seconds after lock-on when it appears
let pieces: Piece[] = []
let splash: Entity | null = null
let clock = 0
let setup = false

function bloodMaterial(entity: Entity, src: string, repeat: boolean) {
  const texture = Material.Texture.Common({ src, wrapMode: repeat ? TextureWrapMode.TWM_REPEAT : TextureWrapMode.TWM_CLAMP })
  Material.setPbrMaterial(entity, {
    texture,
    emissiveTexture: texture,
    emissiveColor: Color3.create(0.6, 0.05, 0.05),
    emissiveIntensity: 0.6, // reads as blood at dusk, not as a black stripe
    transparencyMode: MaterialTransparencyMode.MTM_ALPHA_TEST,
    alphaTest: 0.5,
    roughness: 0.15, // wet
    metallic: 0,
    specularIntensity: 1
  })
}

function ground(x: number, z: number) {
  return groundHeight(x, z) + LIFT
}

/** Paints the track from `from` (the mutant's feet) to `to` (the locked spot). */
export function showBloodPath(from: Vector3, to: Vector3) {
  hideBloodPath()
  if (!setup) {
    engine.addSystem(bloodPathSystem)
    setup = true
  }
  clock = 0

  const length = Math.hypot(to.x - from.x, to.z - from.z)
  const dx = length > 0.01 ? (to.x - from.x) / length : 0
  const dz = length > 0.01 ? (to.z - from.z) / length : 1
  const count = Math.max(1, Math.ceil(length / SEGMENT))
  const step = length / count

  for (let i = 0; i < count; i++) {
    const s0 = i * step
    const s1 = (i + 1) * step
    const a = Vector3.create(from.x + dx * s0, 0, from.z + dz * s0)
    const b = Vector3.create(from.x + dx * s1, 0, from.z + dz * s1)
    a.y = ground(a.x, a.z)
    b.y = ground(b.x, b.z)
    // Neighbouring pieces share their end heights, so the strip stays joined over bumps.
    const span = Vector3.subtract(b, a)
    const e = engine.addEntity()
    const scale = Vector3.create(PATH_WIDTH, Vector3.length(span), 1)
    Transform.create(e, {
      position: Vector3.lerp(a, b, 0.5),
      // a plane turned 90 deg about x lies flat with its length along the look direction
      rotation: Quaternion.multiply(Quaternion.fromLookAt(Vector3.Zero(), span), Quaternion.fromEulerDegrees(90, 0, 0)),
      scale: Vector3.create(0, 0, 0)
    })
    // v runs along the path, continuous from piece to piece, so the smear has no seams
    const v0 = s0 / TILE
    const v1 = s1 / TILE
    const uv = [0, v0, 1, v0, 1, v1, 0, v1]
    MeshRenderer.setPlane(e, [...uv, ...uv])
    bloodMaterial(e, PATH_TEX, true)
    pieces.push({ entity: e, at: (s0 / Math.max(length, 0.01)) * SPREAD_TIME, scale })
  }

  // The splat at the end, flat on the ground and turned randomly so it never looks stamped.
  const end = Vector3.create(to.x, ground(to.x, to.z) + 0.02, to.z)
  const splat = engine.addEntity()
  Transform.create(splat, {
    position: end,
    rotation: Quaternion.multiply(Quaternion.fromEulerDegrees(0, Math.random() * 360, 0), Quaternion.fromEulerDegrees(90, 0, 0)),
    scale: Vector3.create(0, 0, 0)
  })
  MeshRenderer.setPlane(splat)
  bloodMaterial(splat, SPLAT_TEX, false)
  pieces.push({ entity: splat, at: SPREAD_TIME, scale: Vector3.create(SPLAT_SIZE, SPLAT_SIZE, 1) })

  // Blood spurting up out of the splat.
  splash = engine.addEntity()
  Transform.create(splash, { position: end, rotation: Quaternion.fromEulerDegrees(-90, 0, 0) }) // cone axis up
  ParticleSystem.create(splash, {
    active: false, // switched on when the splat appears
    rate: 70,
    lifetime: 1.3,
    maxParticles: 160,
    gravity: 1,
    initialSize: { start: 0.18, end: 0.45 },
    sizeOverTime: { start: 1, end: 0.5 },
    initialVelocitySpeed: { start: 4, end: 9 },
    initialColor: { start: Color4.create(0.45, 0.01, 0.02, 1), end: Color4.create(0.75, 0.03, 0.04, 1) },
    colorOverTime: { start: Color4.create(1, 1, 1, 1), end: Color4.create(0.6, 0.2, 0.2, 0) },
    texture: { src: DROP_TEX },
    blendMode: PBParticleSystem_BlendMode.PSB_ALPHA,
    simulationSpace: PBParticleSystem_SimulationSpace.PSS_WORLD,
    shape: ParticleSystem.Shape.Cone({ angle: 28, radius: SPLAT_SIZE * 0.2 })
  })
}

/** Removes the track (the charge is over). */
export function hideBloodPath() {
  for (const p of pieces) engine.removeEntity(p.entity)
  pieces = []
  if (splash !== null) engine.removeEntity(splash)
  splash = null
}

function bloodPathSystem(dt: number) {
  if (pieces.length === 0) return
  const before = clock
  clock += dt
  for (const p of pieces) {
    if (p.at > before && p.at <= clock) Transform.getMutable(p.entity).scale = p.scale
    else if (before === 0 && p.at <= 0) Transform.getMutable(p.entity).scale = p.scale
  }
  if (splash !== null && before < SPREAD_TIME && clock >= SPREAD_TIME) ParticleSystem.getMutable(splash).active = true
}
