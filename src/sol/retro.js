import * as THREE from 'three';

// Low polygon geometry is authored in each model. These shared effects add
// screen-space vertex snapping and ordered dithering into a 15-bit palette.
export function applyRetroMaterials(model, resolution) {
  const materials = new Set();
  model.traverse(object => {
    if (!object.isMesh) return;
    const list = Array.isArray(object.material) ? object.material : [object.material];
    list.forEach(material => materials.add(material));
  });
  for (const material of materials) {
    material.flatShading = true;
    material.onBeforeCompile = shader => {
      shader.uniforms.retroResolution = { value: resolution };
      shader.vertexShader = `uniform vec2 retroResolution;\n${shader.vertexShader}`;
      shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', `
        #include <project_vertex>
        vec2 grid = retroResolution * 0.5;
        vec2 projected = gl_Position.xy / gl_Position.w;
        gl_Position.xy = floor(projected * grid + 0.5) / grid * gl_Position.w;
      `);
      shader.fragmentShader = shader.fragmentShader.replace('#include <dithering_fragment>', `
        // Recursive 4x4 Bayer matrix in native low-resolution pixels.
        vec2 pixel = mod(floor(gl_FragCoord.xy), 4.0);
        vec2 lo = mod(pixel, 2.0);
        vec2 hi = floor(pixel / 2.0);
        float small = 2.0 * lo.x + 3.0 * lo.y - 4.0 * lo.x * lo.y;
        float large = 2.0 * hi.x + 3.0 * hi.y - 4.0 * hi.x * hi.y;
        float threshold = ((4.0 * small + large + 0.5) / 16.0 - 0.5) / 31.0;
        gl_FragColor.rgb = floor(clamp(gl_FragColor.rgb + threshold, 0.0, 1.0) * 31.0 + 0.5) / 31.0;
      `);
    };
    material.customProgramCacheKey = () => 'sol-ps1-v1';
    material.needsUpdate = true;
  }
}

export function retroDimensions(width, height) {
  const scale = Math.min(1, 320 / Math.max(width, 1), 160 / Math.max(height, 1));
  return new THREE.Vector2(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
}
