import {} from '@dcl/sdk/math'
import { engine } from '@dcl/sdk/ecs'
import { setupUi } from './ui'
import { setupSky } from './sky'
import { setupAudio } from './audio'
import { setupPlayerTRex } from './playerTRex'
import { setupIntro } from './intro'
import { setupFollowCamera } from './followCamera'
import { setupFootsteps } from './footsteps'
import { setupHud } from './hud'
import { setupFight } from './fight'
import { setupBossAI } from './bossAI'
import { setupWeakSpots } from './weakSpots'
import { setupGameOver } from './gameOver'
import { setupGameWin } from './gameWin'


export function main() {
    // uncomment the line below to initialize UI from src/ui/index.tsx
    //setupUi()

    setupSky()
    setupAudio()
    setupFootsteps()
    setupPlayerTRex()
    setupFollowCamera()
    setupIntro()
    setupHud()
    setupFight()
    setupBossAI()
    setupWeakSpots()
    setupGameOver()
    setupGameWin()
}
