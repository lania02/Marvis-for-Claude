export const quadVertex = `
attribute vec2 aPosition;
varying vec2 vUV;
void main(){ vUV=aPosition;gl_Position=vec4(aPosition,0.0,1.0); }
`;
export const nebulaFragment = `
precision highp float;
varying vec2 vUV;
uniform vec2 uResolution;
uniform vec2 uPointer;
uniform float uTime;
uniform float uExposure;
float hash(vec3 p){p=fract(p*.3183099+vec3(.17,.13,.11));p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
float noise(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z);}
float fbm(vec3 p){float a=.5,r=0.;for(int i=0;i<4;i++){r+=a*noise(p);p=p*2.03+vec3(13.1,7.8,9.2);a*=.5;}return r;}
void main(){
 float aspect=uResolution.x/uResolution.y;
 vec2 uv=vUV*vec2(aspect,1.);vec2 center=vec2(aspect*.17,.04);
 vec2 p=uv-center-uPointer*.022;
 float a=.28+uPointer.x*.028; p=mat2(cos(a),-sin(a),sin(a),cos(a))*p;
 vec2 plane=vec2(p.x,p.y/.335);float r=length(plane),angle=atan(plane.y,plane.x);
 float t=uTime*.016;
 float n=fbm(vec3(plane*3.3,t));float fine=fbm(vec3(plane*11.+n*1.5,t*.8+4.));
 float spiral=.035*sin(angle*3.+r*9.-t);
 float band=exp(-pow((r-.77+spiral)/.28,2.));
 float thread=exp(-pow((r-.72+.065*sin(angle*2.+r*8.))/ .075,2.));
 float cloud=band*pow(n,1.7)*(.4+fine)*.65;
 float silhouette=smoothstep(.17,.48,r);
 float warm=cloud*silhouette+thread*fine*.06;
 vec3 color=vec3(.018,.023,.033);
 float haze=fbm(vec3(uv*1.1,1.7));
 color+=vec3(.026,.021,.025)*haze;
 color+=vec3(.72,.46,.25)*warm;
 color+=vec3(.045,.033,.046)*exp(-pow(length(uv-center)/1.15,2.))*n;
 color*=mix(.25,1.,smoothstep(.10,.43,r));
 float vignette=1.-.30*smoothstep(.55,1.6,length(vUV*vec2(.82,1.)));
 color*=vignette*uExposure;
 float grain=(hash(vec3(gl_FragCoord.xy,1.))-.5)/380.;
 gl_FragColor=vec4(max(vec3(0),color+grain),1.);
}
`;
export const particleVertex = `
precision highp float;
attribute vec4 aOrbit;
attribute vec4 aLight;
uniform vec2 uResolution;
uniform vec2 uPointer;
uniform float uTime;
uniform float uPixelRatio;
uniform float uEnergy;
varying vec3 vColor;
varying float vAlpha;
varying float vStar;
void main(){
 float aspect=uResolution.x/uResolution.y;
 vec2 center=vec2(aspect*.17,.04);vec2 position;float depth=0.;float brightness;
 vStar=aLight.z;
 if(aLight.z>.5){
   position=aOrbit.xy*vec2(aspect,1.);
   position+=uPointer*.006*(.3+aOrbit.z);
   brightness=aLight.x*.30;
   vColor=mix(vec3(.60,.67,.78),vec3(.92,.79,.59),aLight.w);
   gl_PointSize=aLight.y*uPixelRatio;
 }else{
   float r=aOrbit.y;
   float theta=aOrbit.x+uTime*.025/(.8+r*r);
   float tube=.035+r*.044;
   float v=aOrbit.z+theta*.37;
   vec4 p=vec4(cos(theta)*r,sin(theta)*r,cos(v)*tube+aOrbit.w*.018,sin(v)*tube);
   float alpha=.095+.016*sin(uTime*.013)+uPointer.x*.18;
   float beta=.12+.018*cos(uTime*.017)+uPointer.y*.15;
   p.xz=mat2(cos(alpha),-sin(alpha),sin(alpha),cos(alpha))*p.xz;
   p.yw=mat2(cos(beta),-sin(beta),sin(beta),cos(beta))*p.yw;
   vec3 q=p.xyz*(2.8/(2.8-p.w*.65));
   depth=-q.y*.84+q.z*.33;
   vec2 disk=vec2(q.x,q.y*.335+q.z*.86);
   float tilt=.28+uPointer.x*.028;
   disk=mat2(cos(tilt),sin(tilt),-sin(tilt),cos(tilt))*disk;
   position=center+disk*.45+uPointer*.022;
   float filaments=.45+.55*pow(.5+.5*sin(theta*5.+r*19.+sin(theta*3.)),2.);
   float farSide=.45+.55*smoothstep(-2.5,2.5,depth);
   float radiusFade=smoothstep(.46,.77,r)*(1.-smoothstep(2.1,3.,r));
   brightness=aLight.x*filaments*farSide*radiusFade*.53;
   brightness*=1.+min(.10,uEnergy*.12);
   vColor=mix(vec3(.70,.43,.21),vec3(1.,.88,.68),pow(aLight.w,2.));
   vColor=mix(vColor,vec3(.70,.73,.79),smoothstep(.90,1.,aLight.w)*.7);
   gl_PointSize=(aLight.y+max(0.,depth)*.17)*uPixelRatio;
 }
 vAlpha=brightness;
 gl_PointSize=clamp(gl_PointSize,1.,14.);
 gl_Position=vec4(position/vec2(aspect,1.),0.,1.);
}
`;
export const particleFragment = `
precision mediump float;
uniform float uExposure;
varying vec3 vColor;
varying float vAlpha;
varying float vStar;
void main(){vec2 p=gl_PointCoord*2.-1.;float r=dot(p,p);if(r>1.)discard;float glow=exp(-r*4.0)*(1.-smoothstep(.75,1.,r));gl_FragColor=vec4(vColor*vAlpha*glow*uExposure,0.);}
`;
