import { Animator, Entity } from '@dcl/sdk/ecs'
import { clipStarted } from './footsteps'

// Plays one GLB clip on an entity, registering the clip in Animator.states first if needed
// (playSingleAnimation silently does nothing for clips that aren't registered).
// `speed` scales the playback rate (the footstep sounds follow it).
export function playAnim(entity: Entity, clip: string, loop = false, speed = 1) {
  if (!Animator.has(entity)) Animator.create(entity, { states: [] })
  const a = Animator.getMutable(entity)
  const state = a.states.find((s) => s.clip === clip)
  if (state) {
    state.loop = loop
    state.speed = speed
  } else {
    a.states.push({ clip, playing: false, loop, shouldReset: true, speed, weight: 1 })
  }
  Animator.playSingleAnimation(entity, clip, true)
  clipStarted(entity, clip, speed)
}

// Changes the playback rate of a clip that is already playing, without restarting it (0 holds the pose).
// playSingleAnimation leaves shouldReset on the clip; it must be cleared here, or re-sending the Animator
// rewinds the clip to frame 0 (the mutant held down while lying popped back to its standing pose).
export function setClipSpeed(entity: Entity, clip: string, speed: number) {
  if (!Animator.has(entity)) return
  const state = Animator.getMutable(entity).states.find((s) => s.clip === clip)
  if (state) {
    state.speed = speed
    state.shouldReset = false
  }
}
