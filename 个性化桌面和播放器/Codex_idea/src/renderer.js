import { createSceneData, QUALITY } from './scene-data.js';
import { quadVertex, nebulaFragment, particleVertex, particleFragment } from './shaders.js';

function program(gl, vs, fs) {
  const compile = (type, source) => { const shader = gl.createShader(type); gl.shaderSource(shader, source); gl.compileShader(shader); if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) { const error = gl.getShaderInfoLog(shader); gl.deleteShader(shader); throw new Error(error); } return shader; };
  const vertex = compile(gl.VERTEX_SHADER, vs), fragment = compile(gl.FRAGMENT_SHADER, fs), result = gl.createProgram();
  gl.attachShader(result, vertex); gl.attachShader(result, fragment); gl.linkProgram(result); gl.deleteShader(vertex); gl.deleteShader(fragment);
  if (!gl.getProgramParameter(result, gl.LINK_STATUS)) { const error = gl.getProgramInfoLog(result); gl.deleteProgram(result); throw new Error(error); }
  return { id: result, uniforms: Object.fromEntries(['uResolution','uPointer','uTime','uExposure','uPixelRatio','uEnergy'].map(key => [key, gl.getUniformLocation(result, key)])) };
}

export class UniverseRenderer {
  constructor(canvas, quality = 'balanced') {
    this.canvas = canvas; this.quality = quality; this.backend = 'WebGL'; this.lost = false;
    const gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power', preserveDrawingBuffer: false });
    if (!gl) throw new Error('WebGL is unavailable');
    this.gl = gl;
    this.background = program(gl, quadVertex, nebulaFragment);
    this.particles = program(gl, particleVertex, particleFragment);
    this.quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.quad); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1,1,-1,-1,1,-1,1,1,-1,1,1]), gl.STATIC_DRAW);
    this.cloud = gl.createBuffer(); this.setQuality(quality);
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE);
  }
  setQuality(quality) {
    this.quality = QUALITY[quality] ? quality : 'balanced'; this.config = QUALITY[this.quality];
    this.count = this.config.particles; const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.cloud); gl.bufferData(gl.ARRAY_BUFFER, createSceneData(this.count), gl.STATIC_DRAW); this.resize();
  }
  resize() {
    const width = Math.max(1,this.canvas.clientWidth), height = Math.max(1,this.canvas.clientHeight);
    this.ratio = Math.min(window.devicePixelRatio || 1, this.config.dpr, Math.sqrt(this.config.pixels/(width*height)));
    this.canvas.width = Math.max(1,Math.round(width*this.ratio)); this.canvas.height = Math.max(1,Math.round(height*this.ratio));
    this.gl.viewport(0,0,this.canvas.width,this.canvas.height);
  }
  uniforms(p, time, state, exposure) {
    const gl=this.gl,u=p.uniforms;gl.useProgram(p.id);
    gl.uniform2f(u.uResolution,this.canvas.width,this.canvas.height); gl.uniform2f(u.uPointer,state.x,state.y);
    gl.uniform1f(u.uTime,time);gl.uniform1f(u.uExposure,exposure);gl.uniform1f(u.uPixelRatio,this.ratio);gl.uniform1f(u.uEnergy,state.energy);
  }
  draw(time, state, exposure = 1) {
    if(this.lost)return;const gl=this.gl;
    gl.disable(gl.BLEND);this.uniforms(this.background,time,state,exposure);gl.bindBuffer(gl.ARRAY_BUFFER,this.quad);
    const pos=gl.getAttribLocation(this.background.id,'aPosition');gl.enableVertexAttribArray(pos);gl.vertexAttribPointer(pos,2,gl.FLOAT,false,0,0);gl.drawArrays(gl.TRIANGLES,0,6);gl.disableVertexAttribArray(pos);
    this.uniforms(this.particles,time,state,exposure);gl.bindBuffer(gl.ARRAY_BUFFER,this.cloud);
    const orbit=gl.getAttribLocation(this.particles.id,'aOrbit'),light=gl.getAttribLocation(this.particles.id,'aLight');
    gl.enableVertexAttribArray(orbit);gl.vertexAttribPointer(orbit,4,gl.FLOAT,false,32,0);gl.enableVertexAttribArray(light);gl.vertexAttribPointer(light,4,gl.FLOAT,false,32,16);
    gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE);gl.drawArrays(gl.POINTS,0,this.count);gl.disableVertexAttribArray(orbit);gl.disableVertexAttribArray(light);gl.disable(gl.BLEND);
  }
  destroy() {const gl=this.gl;gl.deleteBuffer(this.quad);gl.deleteBuffer(this.cloud);gl.deleteProgram(this.background.id);gl.deleteProgram(this.particles.id);}
}

export class CanvasFallback {
  constructor(canvas) {this.canvas=canvas;this.ctx=canvas.getContext('2d',{alpha:false});if(!this.ctx)throw new Error('Canvas is unavailable');this.backend='Canvas 2D';this.config={fps:24};this.data=createSceneData(5500);this.count=5500;this.resize();}
  setQuality(){this.resize();}
  resize(){this.ratio=Math.min(devicePixelRatio||1,1.25);this.canvas.width=Math.round(this.canvas.clientWidth*this.ratio);this.canvas.height=Math.round(this.canvas.clientHeight*this.ratio);}
  draw(time,state,exposure=1){const c=this.ctx,w=this.canvas.width,h=this.canvas.height,scale=h*.225,cx=w*.585+state.x*h*.01,cy=h*.48-state.y*h*.01;c.fillStyle='#090c13';c.fillRect(0,0,w,h);let g=c.createRadialGradient(cx,cy,0,cx,cy,h*.7);g.addColorStop(0,'#161519');g.addColorStop(.35,'#282019');g.addColorStop(1,'#090c13');c.fillStyle=g;c.fillRect(0,0,w,h);c.globalCompositeOperation='lighter';for(let i=0;i<this.data.length;i+=8){const d=this.data,r=d[i+1],a=d[i]+time*.025/(.8+r*r);let x,y;if(d[i+6]>.5){x=(d[i]+1)*w/2;y=(d[i+1]+1)*h/2;}else{const px=Math.cos(a)*r*scale,py=(Math.sin(a)*r*.335+Math.cos(d[i+2])*.085)*scale;x=cx+px*.96+py*.276;y=cy-px*.276+py*.96;}const size=d[i+5]*this.ratio;c.fillStyle=`rgba(210,174,117,${Math.min(.7,d[i+4]*.52*exposure)})`;c.fillRect(x,y,size,size);}c.globalCompositeOperation='source-over';}
  destroy(){}
}
