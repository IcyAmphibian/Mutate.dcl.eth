import { engine, Skybox, Sun, EnvironmentFog, ColorGradient } from '@dcl/sdk/ecs'
import { Color4, Vector3 } from '@dcl/sdk/math'

const constant = (color: Color4): ColorGradient => ({ keys: [{ time: 0, color }] })

// Sunset panorama: sun half-hidden behind the tallest peak (seen from the forest exit,
// 34.6 deg up, due south) and a full moon low over the saddle left of the smaller peak (21 deg W of S, 27 deg up).
export function setupSky() {
  Skybox.createOrReplace(engine.RootEntity, {
    skyboxTexture: 'assets/Images/sunset_sky_v4.jpg',
    // With a sky texture these only drive the ambient light; keep them matched to the image.
    skyColors: {
      zenith: constant(Color4.create(0.42, 0.22, 0.45, 1)),
      horizon: constant(Color4.create(1.0, 0.55, 0.3, 1)),
      nadir: constant(Color4.create(0.3, 0.16, 0.12, 1))
    }
  })

  // Light comes from the painted sun; hide the engine's own sun/moon discs so they don't double up.
  Sun.createOrReplace(engine.RootEntity, {
    direction: Vector3.create(0.024, -0.568, 0.823),
    color: constant(Color4.create(1.0, 0.62, 0.36, 1)),
    intensity: 1.0,
    visible: false
  })

  // Warm haze so the distant mountains pick up the sunset colour.
  EnvironmentFog.createOrReplace(engine.RootEntity, {
    color: constant(Color4.create(0.9, 0.5, 0.33, 1)),
    density: 0.0012
  })
}
