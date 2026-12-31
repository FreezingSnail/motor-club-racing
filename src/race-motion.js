const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
function smoothstep(value,min,max) {
  const t=clamp((value-min)/(max-min),0,1);
  return t*t*(3-2*t);
}
export function raceMotionAmount(speed,motionLevel=1,cameraMode=0) {
  const level=clamp(Number(motionLevel)||0,0,1);
  return cameraMode===0 ? smoothstep(Math.max(0,Number(speed)||0),18,58)*level*.009 : 0;
}

// Draw the normal scene once, then copy the presented framebuffer into a
// full-size raw texture for a peripheral-only overlay. The center is discarded
// by the shader, preserving the original pixels exactly through the threshold.
export function createRaceMotion({THREE,canvas}) {
  let renderer=null,frameTexture=null,material=null,quad=null,passScene=null,width=0,height=0;
  const passCamera=new THREE.OrthographicCamera(-1,1,1,-1,0,1);
  function attach(next) {
    renderer=next;
    frameTexture?.dispose();
    frameTexture=new THREE.FramebufferTexture(Math.max(1,canvas.width),Math.max(1,canvas.height));
    frameTexture.colorSpace=THREE.NoColorSpace;
    frameTexture.minFilter=THREE.LinearFilter;
    frameTexture.magFilter=THREE.LinearFilter;
    frameTexture.generateMipmaps=false;
    material=new THREE.ShaderMaterial({uniforms:{colorMap:{value:frameTexture},amount:{value:0}},vertexShader:`
      varying vec2 vUv;
      void main(){vUv=uv;gl_Position=vec4(position.xy,0.0,1.0);}
      `,fragmentShader:`
      uniform sampler2D colorMap;
      uniform float amount;
      varying vec2 vUv;
      void main(){
        vec2 point=(vUv-0.5)*vec2(1.0,0.78);
        float radius=length(point);
        if(radius<0.29) discard;
        float edge=smoothstep(0.29,0.54,radius);
        vec2 radial=(vUv-0.5)*amount*edge;
        vec3 color=texture2D(colorMap,vUv).rgb*0.38;
        color+=texture2D(colorMap,vUv-radial*0.25).rgb*0.27;
        color+=texture2D(colorMap,vUv-radial*0.52).rgb*0.20;
        color+=texture2D(colorMap,vUv-radial*0.78).rgb*0.10;
        color+=texture2D(colorMap,vUv-radial).rgb*0.05;
        gl_FragColor=vec4(color,1.0);
      }
      `,depthWrite:false,depthTest:false,toneMapped:false});
    quad=new THREE.Mesh(new THREE.PlaneGeometry(2,2),material);
    quad.frustumCulled=false;
    passScene=new THREE.Scene();passScene.add(quad);
    width=canvas.width;height=canvas.height;
  }
  function render(world,camera,telemetry={},motionLevel=1) {
    if(!renderer) return false;
    const amount=raceMotionAmount(telemetry.speed,motionLevel,telemetry.cameraMode??0);
    renderer.render(world,camera);
    if(amount<.00003) return true;
    if(width!==canvas.width || height!==canvas.height) {
      frameTexture.dispose();
      frameTexture=new THREE.FramebufferTexture(Math.max(1,canvas.width),Math.max(1,canvas.height));
      frameTexture.colorSpace=THREE.NoColorSpace;
      frameTexture.minFilter=THREE.LinearFilter;frameTexture.magFilter=THREE.LinearFilter;
      frameTexture.generateMipmaps=false;
      material.uniforms.colorMap.value=frameTexture;
      width=canvas.width;height=canvas.height;
    }
    material.uniforms.amount.value=amount;
    renderer.copyFramebufferToTexture(frameTexture);
    const autoClear=renderer.autoClear;
    renderer.autoClear=false;
    try { renderer.render(passScene,passCamera); }
    finally { renderer.autoClear=autoClear; }
    return true;
  }
  return {attach,render};
}
