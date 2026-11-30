/** @jsx ReactEcs.createElement */
// Game over: when the player runs out of hit points the Rex stays down, the screen bleeds red from the edges to
// the middle over 2 s, "GAME OVER" fades in, and 1 s later "RETRY". Clicking RETRY resets the fight to the
// mutant's first roar (right after voice 4). Coded UI, kept outside src/ui/ like the health bars.
import { engine, PointerLock, AudioSource } from '@dcl/sdk/ecs'
import ReactEcs, { UiEntity, Label, ReactEcsRenderer } from '@dcl/sdk/react-ecs'
import { Color4 } from '@dcl/sdk/math'
import { lockPlayer, restartFromAttack } from './intro'
import { playPlayerClip, freezePlayerClip, lockPlayerModelRotation } from './playerTRex'
import { hideHealthBars } from './hud'
import { bossWins, resetBossAI } from './bossAI'
import { resetWeakSpots } from './weakSpots'
import { resetFight } from './fight'
import { SOUNDS, LENGTH, narrator, music, playThen, fadeTo } from './audio'

const BLEED_TIME = 2 // edges to middle
const DEFEAT_AT = 0.5
const TITLE_AT = BLEED_TIME
const RETRY_AT = TITLE_AT + 1
const FADE_IN = 1
const LIE_AT = 3.0 // seconds into Player_Thrown where the Rex lies on its side

// blood_vignette.png: opaque blood with a drippy transparent hole whose edge is at 62% of the image size.
// It starts big enough for the hole to clear the screen corners and shrinks to nothing.
const VIGNETTE = 'assets/Images/blood_vignette.png'
const HOLE = 0.62
const START_SIZE = 4200 // virtual px (screen is 1920 x 1080)
const BLOOD = Color4.create(0.33, 0.015, 0.025, 1) // matches the vignette's outer colour
const FONT = 'assets/fonts/Nosifer-Regular.ttf'
const ORANGE = { r: 1, g: 0.47, b: 0.05 }

let over = false
let t = 0
let slimeDeath = false
let retryHover = false
let defeatDone = false
let defeatGen = 0
let whenDefeatDone: (() => void) | null = null

/** Runs `fn` once Defeat (voice 5) has finished. If it already has, runs `fn` now and returns true. */
export function whenDefeatEnds(fn: () => void) {
  if (defeatDone) {
    fn()
    return true
  }
  whenDefeatDone = fn
  return false
}

function resetDefeatWait() {
  defeatGen++
  defeatDone = false
  whenDefeatDone = null
}

function defeatEnded(gen: number) {
  if (gen !== defeatGen) return
  defeatDone = true
  const fn = whenDefeatDone
  whenDefeatDone = null
  if (over) fn?.()
}

export function isGameOver() {
  return over
}

/**
 * The player is out of hit points. `thrown`: the mutant's bite already has the Rex flying (it is held lying
 * down by the bite code); otherwise (the slime) it collapses where it stands.
 */
export function triggerGameOver(thrown: boolean) {
  if (over) return
  over = true
  t = 0
  resetDefeatWait()
  slimeDeath = !thrown
  retryHover = false
  lockPlayer()
  bossWins()
  if (slimeDeath) {
    playPlayerClip('Player_Thrown')
    lockPlayerModelRotation()
  }
  fadeTo(music, 0, 0.25)
  console.log('Game over')
}

function retry() {
  if (!over || t < RETRY_AT + 0.3) return
  over = false
  resetDefeatWait()
  AudioSource.stopSound(narrator)
  console.log('Retry')
  resetWeakSpots()
  resetBossAI()
  resetFight()
  hideHealthBars()
  if (PointerLock.has(engine.CameraEntity)) PointerLock.getMutable(engine.CameraEntity).isPointerLocked = true
  restartFromAttack()
}

function gameOverSystem(dt: number) {
  if (!over) return
  const before = t
  t += dt
  if (before < DEFEAT_AT && t >= DEFEAT_AT) {
    const gen = defeatGen
    playThen(narrator, SOUNDS.voice5, LENGTH.voice5, () => defeatEnded(gen))
  }
  if (slimeDeath && before < LIE_AT && t >= LIE_AT) freezePlayerClip()
  // free the cursor so RETRY can be clicked
  if (before < RETRY_AT && t >= RETRY_AT) {
    PointerLock.createOrReplace(engine.CameraEntity, { isPointerLocked: false })
  }
}

function fade(start: number) {
  return Math.max(0, Math.min(1, (t - start) / FADE_IN))
}

type Rgb = { r: number; g: number; b: number }
const CLOT = { r: 0.22, g: 0, b: 0.01 }

export function BloodyText(props: { value: string; size: number; alpha: number; color: Rgb; shadow?: Rgb }) {
  const { value, size, alpha, color } = props
  const shadow = props.shadow ?? CLOT
  return (
    <UiEntity uiTransform={{ width: '100%', height: size * 1.6, justifyContent: 'center', alignItems: 'center' }}>
      {/* dark clotted shadow behind the letters */}
      <Label
        value={value}
        fontSize={size}
        font="sans-serif"
        fontSrc={FONT}
        textWrap="nowrap"
        color={Color4.create(shadow.r, shadow.g, shadow.b, alpha * 0.9)}
        uiTransform={{ positionType: 'absolute', position: { left: 7, top: 9 }, width: '100%', height: '100%' }}
        textAlign="middle-center"
      />
      <Label
        value={value}
        fontSize={size}
        font="sans-serif"
        fontSrc={FONT}
        textWrap="nowrap"
        color={Color4.create(color.r, color.g, color.b, alpha)}
        uiTransform={{ positionType: 'absolute', width: '100%', height: '100%' }}
        textAlign="middle-center"
      />
    </UiEntity>
  )
}

function GameOverUi() {
  if (!over) return null
  const u = Math.min(1, t / BLEED_TIME)
  const eased = u * u * (3 - 2 * u)
  const size = START_SIZE * (1 - eased)
  const far = 6000 // filler size: everything outside the vignette image is solid blood
  const titleAlpha = fade(TITLE_AT)
  const retryAlpha = fade(RETRY_AT)
  return (
    <UiEntity uiTransform={{ width: '100%', height: '100%', positionType: 'absolute' }}>
      <UiEntity
        uiTransform={{
          positionType: 'absolute',
          position: { left: '50%', top: '50%' },
          margin: { left: -size / 2, top: -size / 2 },
          width: size,
          height: size
        }}
        uiBackground={{ textureMode: 'stretch', texture: { src: VIGNETTE }, color: Color4.create(1, 1, 1, size > 1 ? 1 : 0) }}
      >
        <UiEntity uiTransform={{ positionType: 'absolute', position: { bottom: '100%', left: -far }, width: size + 2 * far, height: far }} uiBackground={{ color: BLOOD }} />
        <UiEntity uiTransform={{ positionType: 'absolute', position: { top: '100%', left: -far }, width: size + 2 * far, height: far }} uiBackground={{ color: BLOOD }} />
        <UiEntity uiTransform={{ positionType: 'absolute', position: { right: '100%', top: 0 }, width: far, height: size }} uiBackground={{ color: BLOOD }} />
        <UiEntity uiTransform={{ positionType: 'absolute', position: { left: '100%', top: 0 }, width: far, height: size }} uiBackground={{ color: BLOOD }} />
      </UiEntity>
      {size <= 1 && <UiEntity uiTransform={{ positionType: 'absolute', width: '100%', height: '100%' }} uiBackground={{ color: BLOOD }} />}

      <UiEntity
        uiTransform={{
          positionType: 'absolute',
          width: '100%',
          height: '100%',
          flexDirection: 'column',
          justifyContent: 'center',
          alignItems: 'center'
        }}
      >
        {titleAlpha > 0 && <BloodyText value="GAME OVER" size={130} alpha={titleAlpha} color={ORANGE} />}
        {retryAlpha > 0 && (
          <UiEntity
            uiTransform={{ width: 560, height: 150, margin: { top: 30 }, justifyContent: 'center', alignItems: 'center' }}
          >
            <BloodyText
              value="RETRY"
              size={retryHover ? 100 : 90}
              alpha={retryAlpha}
              color={retryHover ? { r: 1, g: 0.68, b: 0.2 } : ORANGE}
            />
            {/* click target on top of the letters */}
            <UiEntity
              uiTransform={{ positionType: 'absolute', width: '100%', height: '100%' }}
              onMouseDown={retry}
              onMouseEnter={() => (retryHover = true)}
              onMouseLeave={() => (retryHover = false)}
            />
          </UiEntity>
        )}
      </UiEntity>
    </UiEntity>
  )
}

export function setupGameOver() {
  ReactEcsRenderer.addUiRenderer(engine.addEntity(), GameOverUi, { virtualWidth: 1920, virtualHeight: 1080 })
  engine.addSystem(gameOverSystem)
}
