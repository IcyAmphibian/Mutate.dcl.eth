import { engine, Entity, Transform } from '@dcl/sdk/ecs'
import { EntityNames } from '../assets/scene/entity-names'
import { whenFightStarts } from './intro'
import { SOUNDS, play, playerVoice } from './audio'
import { damagePlayer, getPlayerHp, healBoss, getBossHp, BOSS_MAX_HP } from './hud'
import { triggerGameOver } from './gameOver'

// Fight rules. Hit points live in hud.tsx (one skull each); this file gives and takes them away.

// The slime pool in the middle of the field. Centre and size read off the model: the terrain dips and the
// emissive slime / PoolBones_collider cover x -9..16, z -9..15 around the field centre (256, 256).
export const POOL_CENTRE = { x: 258.5, z: 259 }
const POOL_RADIUS = 11
const POOL_DAMAGE_INTERVAL = 1.5 // seconds between hit points while the player stands in the slime
// The slime hurts the player but heals the mutant: it gains 1 hit point each time it enters the pool.
const POOL_HEAL = 1

let fighting = false
let poolCooldown = 0
let boss: Entity | null = null
let bossWasInPool = false

function inPool(x: number, z: number) {
  return Math.hypot(x - POOL_CENTRE.x, z - POOL_CENTRE.z) < POOL_RADIUS
}

export function setupFight() {
  boss = engine.getEntityOrNullByName(EntityNames.TRex_Boss)
  whenFightStarts(() => {
    fighting = true
    poolCooldown = 0
    bossWasInPool = false
  })
  engine.addSystem(fightSystem)
}

function hurtPlayer(source: string) {
  const left = damagePlayer(1)
  if (left > 0) play(playerVoice, SOUNDS.playerPain) // no pain roar on the hit that ends the game
  console.log(`Player hit by ${source}: ${left} hit points left`)
  if (left <= 0) triggerGameOver(false)
}

/** Game reset: no slime damage until the fight starts again. */
export function resetFight() {
  fighting = false
}

function fightSystem(dt: number) {
  if (!fighting) return
  updatePlayerInPool(dt)
  updateBossInPool()
}

function updatePlayerInPool(dt: number) {
  if (!Transform.has(engine.PlayerEntity) || getPlayerHp() <= 0) return

  const p = Transform.get(engine.PlayerEntity).position
  if (!inPool(p.x, p.z)) {
    poolCooldown = 0 // stepping back in hurts straight away
    return
  }

  poolCooldown -= dt
  if (poolCooldown <= 0) {
    poolCooldown = POOL_DAMAGE_INTERVAL
    hurtPlayer('slime')
  }
}

function updateBossInPool() {
  if (!boss || !Transform.has(boss)) return

  const p = Transform.get(boss).position
  const inside = inPool(p.x, p.z)
  if (inside && !bossWasInPool && getBossHp() < BOSS_MAX_HP) {
    const now = healBoss(POOL_HEAL)
    console.log(`Mutant healed by the slime: ${now} hit points`)
  }
  bossWasInPool = inside
}
