# Dino Boss World — Intro Sequence Spec

World: 32x32 parcels (512 x 512 m). All coordinates below are Decentraland scene coordinates (x, y, z), y = up.
Blender -> DCL conversion used: x = 256 + x_blender, z = 256 - y_blender, y = z_blender + 5.17.

## Assets (models/)
| File | Place at | Notes |
|---|---|---|
| DinoWorld_Environment.glb | (256, 0, 256) | terrain, redwoods, ferns, mountains, sun, colliders (*_collider meshes) |
| DinoWorld_Field.glb | (256, 0, 256) | Meshy field + grass/flowers (12 sector meshes, for sway later) |
| DinoWorld_ArenaWall.glb | (256, 0, 256) | invisible ring collider, r = 77.5 m. Add only when the fight starts |
| TRex_Boss.glb | (258.7, 4.35, 256.1), no rotation | origin at feet; faces the player's approach (+z) |
| TRex_Player.glb | follows the player | origin at feet; ~12 m long, 5.8 m tall |

skyboxConfig.fixedTime = 66600 (dusk).

## Key places
- Spawn: (256, ~5.2, 456), facing the arena (toward -z).
- Field centre: (256, ~5, 256). Field radius 76 m. Entry strip runs z 332 -> 386 (x 244..268).
- Slime pool / boss: centre (258.7, ~4.6, 256.1), radius ~16 m.

## Animations
Boss (TRex_Boss.glb): Boss_Sleep (4.04 s loop), Boss_WakeUp (6.0), Boss_Roar (4.04), Boss_Idle (4.04 loop),
Boss_Run (1.04 loop), Boss_Bite (2.0), Boss_TailKick (2.5, fight only), Boss_Throw (3.0), Boss_Leap (3.5).
Player (TRex_Player.glb): Player_Idle (4.04 loop), Player_Walk (1.21 loop), Player_Run (0.79 loop), Player_Bitten (2.0), Player_KnockedBack (3.5), Player_Thrown (5.58). Walk/Run keep the jaw shut.
TRex_Player has no physics collision (masks 0/0): it follows the avatar, and its colliders used to push the avatar up into the sky.
All animations are in place (no root motion): scene code moves the entities.

## Audio (assets/Sounds/)
| File | Length |
|---|---|
| Prehistoric Forest Ambience.mp3 | 22.07 s (loop) |
| Mutated T-Rex Boss Fight (Music).mp3 | 330.0 s (loop) |
| Introduction (voice 1).mp3 | 10.53 s |
| Walk into Field (voice 2).mp3 | 17.32 s |
| Mutated T-Rex Description (voice 3).mp3 | 24.45 s |
| The Mutant Attacks (voice 4).mp3 | 12.43 s |
| Mutated T-Rex Roar 1.mp3 / Roar 2 (in pain).mp3 | 4.08 s each |
| Player T-Rex Roar 1.mp3 / Roar 2 (in pain).mp3 | 4.08 s each (sound ends ~3.4-3.6 s) |
| Mutated T-Rex Stomp 1/2.mp3, Player T-Rex Stomp 1/2.mp3 | ~1.1 s each; alternate on every foot strike (src/footsteps.ts) |

## Timeline
| # | Trigger | Player | Boss | Audio |
|---|---|---|---|---|
| 1 | Scene loads (loading screen gone) | LOCKED | Boss_Sleep (loop) | Forest Ambience (loop); voice 1 at +2 s |
| 2 | voice 1 ends | free to walk | Boss_Sleep | — |
| 3 | Player enters field circle (dist to field centre < 76 m) | LOCKED | Boss_Sleep | voice 2 |
| 4 | voice 2 ends | free | Boss_Sleep | — |
| 5 | Player within 35 m of the boss | LOCKED (face boss) | Boss_Sleep | Ambience stops (1 s fade); Boss Fight Music (loop, ducked) + voice 3. Camera glides (3 s) to a close-up of the mutant, then circles the mutant and pool once (eased, a bit higher round the back), back on the front shot 0.5 s before the eyes open (voice 3 at ~11.2 s); held through voice 4 and the roar |
| 6 | voice 3 at 10.0 s | locked | Boss_WakeUp (once, 6 s) | — |
| 7 | voice 3 at 16.0 s | locked | Boss_Idle (loop) | — |
| 8 | voice 3 ends | locked | Boss_Idle | voice 4 |
| 9 | voice 4 ends | locked | Boss_Roar (once) | Mutant Roar 1; music up to full |
| 10 | roar ends (+4.04 s) | locked, Player_Idle | Boss_Run, move to 9 m in front of player at ~18 m/s | — |
| 11 | boss arrives (camera blends back behind the Rex as the boss starts its run) | Player_Thrown (5.58 s) | Boss_Throw (3.0 s), same start: bite the neck at 0.58 s, lift and swing the head to its left, release at 1.5 s | Player Roar 2 (in pain) at +0.6 s |
| 12 | release (+1.5 s) | thrown ~28 m to the mutant's left (kept inside 66 m from centre): one 4 m arc, lands at +2.5 s, lies on its side until +3.33 s, rolls onto its belly, crouches and is up at +5.58 s | — | — |
| 13 | Boss_Throw ends (+3.0 s) | — | Boss_Leap (3.5 s) to 66 m from centre, opposite the landing point; arc ~15 m, keeps facing the player | — |
| 15 | Leap ends | FREE: fight starts | Boss_Idle -> fight AI | (optional: both roar) |

At step 15: add DinoWorld_ArenaWall.glb so neither T-Rex can leave the field.

## Implementation notes (SDK7)
- Lock/unlock movement: InputModifier on the player entity (disable all input while locked).
- Player as T-Rex: hide the avatar (AvatarModifierArea covering the World) and have TRex_Player follow the player transform. Switch Player_Idle / Walk / Run by the player's speed.
- Play clips with the Animator component using the names above. Loops: Sleep, Idle, Run, Walk. One-shots: the rest.
- Moves in steps 10, 13, 14: Tween (or a system that lerps the Transform each frame).
- Optional: a VirtualCamera for the cinematic part (steps 5-14).
- Weak spot idea for the fight: the boss's exposed rib window (left side of the torso).
