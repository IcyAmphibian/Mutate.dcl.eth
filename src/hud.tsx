/** @jsx ReactEcs.createElement */
// Boss-fight health bars. Coded UI on purpose (kept outside src/ui/ so the Creator Hub UI editor never
// regenerates it): the player's skulls are a vertical column on the left (white), the mutant's a row at the
// top (red). One skull = one hit point. Both bars appear when the fight starts.
import { engine, PointerLock } from '@dcl/sdk/ecs'
import ReactEcs, { UiEntity, ReactEcsRenderer } from '@dcl/sdk/react-ecs'
import { whenFightStarts } from './intro'

export const PLAYER_MAX_HP = 4
export const BOSS_MAX_HP = 4

const PLAYER_SKULL = 'assets/Images/skull_player.png'
const BOSS_SKULL = 'assets/Images/skull_boss.png'

// Skull art is 128 x 104 px
const PLAYER_W = 64
const PLAYER_H = 52
const BOSS_W = 72
const BOSS_H = 58

const FULL = { r: 1, g: 1, b: 1, a: 1 }
const LOST = { r: 0.25, g: 0.25, b: 0.25, a: 0.35 } // spent hit points stay as a dim ghost

let visible = false
let playerHp = PLAYER_MAX_HP
let bossHp = BOSS_MAX_HP

export function getPlayerHp() {
  return playerHp
}

export function getBossHp() {
  return bossHp
}

export function showHealthBars() {
  playerHp = PLAYER_MAX_HP
  bossHp = BOSS_MAX_HP
  visible = true
}

export function hideHealthBars() {
  visible = false
}

/** Removes hit points from the player; returns the hit points left. */
export function damagePlayer(amount = 1) {
  playerHp = Math.max(0, playerHp - amount)
  return playerHp
}

/** Removes hit points from the mutant; returns the hit points left. */
export function damageBoss(amount = 1) {
  bossHp = Math.max(0, bossHp - amount)
  return bossHp
}

/** Gives the mutant hit points back (never above its maximum); returns the hit points it has now. */
export function healBoss(amount = 1) {
  bossHp = Math.min(BOSS_MAX_HP, bossHp + amount)
  return bossHp
}

const playerSlots = Array.from({ length: PLAYER_MAX_HP }, (_, i) => i)
const bossSlots = Array.from({ length: BOSS_MAX_HP }, (_, i) => i)

function HealthBars() {
  if (!visible) return null
  return (
    <UiEntity uiTransform={{ width: '100%', height: '100%', positionType: 'absolute' }}>
      <UiEntity
        uiTransform={{
          positionType: 'absolute',
          position: { left: 24, top: '50%' },
          margin: { top: -((PLAYER_MAX_HP * (PLAYER_H + 6)) / 2) },
          width: PLAYER_W,
          height: PLAYER_MAX_HP * (PLAYER_H + 6),
          flexDirection: 'column',
          alignItems: 'center'
        }}
      >
        {playerSlots.map((i) => (
          <UiEntity
            key={`player-skull-${i}`}
            uiTransform={{ width: PLAYER_W, height: PLAYER_H, margin: { top: 3, bottom: 3 } }}
            uiBackground={{
              color: i < playerHp ? FULL : LOST,
              textureMode: 'stretch',
              texture: { src: PLAYER_SKULL }
            }}
          />
        ))}
      </UiEntity>
      <UiEntity
        uiTransform={{
          positionType: 'absolute',
          position: { top: 16, left: '50%' },
          margin: { left: -((BOSS_MAX_HP * (BOSS_W + 6)) / 2) },
          width: BOSS_MAX_HP * (BOSS_W + 6),
          height: BOSS_H,
          flexDirection: 'row',
          justifyContent: 'center'
        }}
      >
        {bossSlots.map((i) => (
          <UiEntity
            key={`boss-skull-${i}`}
            uiTransform={{ width: BOSS_W, height: BOSS_H, margin: { left: 3, right: 3 } }}
            uiBackground={{
              color: i < bossHp ? FULL : LOST,
              textureMode: 'stretch',
              texture: { src: BOSS_SKULL }
            }}
          />
        ))}
      </UiEntity>
    </UiEntity>
  )
}

// Crosshair at the screen centre, where clicks land while the cursor is locked (the custom follow camera
// hides the Explorer's own one). Hidden while the cursor is free, since clicks then follow the mouse.
const CROSS_LEN = 14 // px of each arm
const CROSS_GAP = 6 // px between the centre and each arm
const CROSS_W = 3
const CROSS_COLOR = { r: 1, g: 1, b: 1, a: 0.9 }
const CROSS_EDGE = { r: 0, g: 0, b: 0, a: 0.6 } // dark outline so it reads against bright sky and slime

function CrossArm(props: { x: number; y: number; w: number; h: number }) {
  return (
    <UiEntity
      uiTransform={{ positionType: 'absolute', position: { left: props.x - 1, top: props.y - 1 }, width: props.w + 2, height: props.h + 2 }}
      uiBackground={{ color: CROSS_EDGE }}
    >
      <UiEntity
        uiTransform={{ positionType: 'absolute', position: { left: 1, top: 1 }, width: props.w, height: props.h }}
        uiBackground={{ color: CROSS_COLOR }}
      />
    </UiEntity>
  )
}

function Crosshair() {
  if (!PointerLock.getOrNull(engine.CameraEntity)?.isPointerLocked) return null
  const size = 2 * (CROSS_GAP + CROSS_LEN)
  const mid = size / 2 - CROSS_W / 2
  return (
    <UiEntity
      uiTransform={{
        positionType: 'absolute',
        position: { left: '50%', top: '50%' },
        margin: { left: -size / 2, top: -size / 2 },
        width: size,
        height: size
      }}
    >
      <CrossArm x={0} y={mid} w={CROSS_LEN} h={CROSS_W} />
      <CrossArm x={size - CROSS_LEN} y={mid} w={CROSS_LEN} h={CROSS_W} />
      <CrossArm x={mid} y={0} w={CROSS_W} h={CROSS_LEN} />
      <CrossArm x={mid} y={size - CROSS_LEN} w={CROSS_W} h={CROSS_LEN} />
      <CrossArm x={mid} y={mid} w={CROSS_W} h={CROSS_W} />
    </UiEntity>
  )
}

export function setupHud() {
  // addUiRenderer so this coexists with the (currently unused) src/ui aggregator, which owns setUiRenderer.
  ReactEcsRenderer.addUiRenderer(engine.addEntity(), HealthBars, { virtualWidth: 1920, virtualHeight: 1080 })
  ReactEcsRenderer.addUiRenderer(engine.addEntity(), Crosshair, { virtualWidth: 1920, virtualHeight: 1080 })
  // the bars appear as the mutant lands from its leap, as the fight starts
  whenFightStarts(showHealthBars)
}
