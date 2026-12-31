"use strict";

// All geometry is built in metres. Colours are authored in display space
// so the painted lighting ramps are shared by both camera passes.
function moonStage(view, canvas, context) {
  const T = THREE, {sin, cos, PI, pow, abs, max, min, sqrt} = Math, TAU = PI*2;
  const V = (x=0,y=0,z=0)=>new T.Vector3(x,y,z);
  const clamp = x=>max(0,min(1,x));
  const ease = (a,b,x)=>{const t=clamp((x-a)/(b-a)); return t*t*(3-2*t)};
  const mix = (a,b,t)=>a+(b-a)*t;
  const rgb = hex => typeof hex==="number" ? [hex>>16,(hex>>8)&255,hex&255].map(x=>x/255) : hex;
  const blend = (a,b,t)=>rgb(a).map((c,i)=>mix(c,rgb(b)[i],t));
  let seed=65421;
  const rand=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296);
  const random=(a,b)=>mix(a,b,rand());
  const scene=new T.Scene();
  const renderer=new T.WebGLRenderer({canvas,context,alpha:false,antialias:false,powerPreference:"high-performance"});
  const camera=new T.PerspectiveCamera(31,1,.1,170);
  const reflection=new T.PerspectiveCamera(31,1,.1,170);
  const clock={value:0},gust={value:0},alert={value:0};
  // Sunrise after a rest, 0 to 1. The lens grades the whole picture with it.
  const dawn={value:0};
  const cover={value:0},meteor={value:new T.Vector2(-1,0)};
  const contacts=[V(),V(),V(),V()];
  const chinContact=new T.Vector4();
  const lamps=[new T.Vector4(),new T.Vector4()];
  const sun=new T.OrthographicCamera(-7.6,7.6,6.4,-6.4,.2,48);
  sun.position.set(-9,16,4);
  sun.lookAt(1.5,0,0);sun.updateMatrixWorld();
  const sunMap=new T.WebGLRenderTarget(1024,1024);
  sunMap.depthTexture=new T.DepthTexture(1024,1024);
  const lightTransform=new T.Matrix4().multiplyMatrices(sun.projectionMatrix,sun.matrixWorldInverse);
  const lightUniforms={lightSpace:{value:lightTransform},lightMap:{value:sunMap.depthTexture}};
  const depthMat=new T.MeshDepthMaterial({side:T.BackSide,polygonOffset:true,polygonOffsetFactor:2.5,polygonOffsetUnits:2});
  function shadows(){
    scene.overrideMaterial=depthMat;
    renderer.setRenderTarget(sunMap);
    renderer.render(scene,sun);
    renderer.setRenderTarget(null);
    scene.overrideMaterial=null;
  }
  const vertexShader=`
    attribute vec3 tint;
    varying vec3 pos,N,dye;
    varying vec2 st;
    uniform float time,gust;
    #ifdef VIBRISSA
      uniform float tension;
    #endif
    void main(){
      pos=(modelMatrix*vec4(position,1.)).xyz;
      N=normalize(vec3(vec4(normalMatrix*normal,0.)*viewMatrix));
      dye=tint;
      st=uv;
      #ifdef MASK
        // The breeze only moves free cheek tips, leaving the eyes,
        // markings and short coat attached to the head.
        float freeEnd=smoothstep(1.027,1.345,abs(position.x));
        float wind=sin(time*2.36+position.x*1.6+position.y*4.4)
          +.38*sin(time*4.22+position.y*6.7);
        pos.xy+=freeEnd*wind*vec2(.009,.023);
      #endif
      #ifdef VIBRISSA
        float lever=smoothstep(.26,1.32,abs(position.x));
        float tremor=sin(time*4.17+position.x*1.37+position.y*22.);
        vec3 flex=vec3(.034*gust,.098*tension+.016*tremor,.12*tension-.033);
        pos+=mat3(modelMatrix)*flex*lever;
      #endif
      #ifdef MAPLE
        float phase=time*1.46+pos.x*.83+pos.z*.92;
        float tip=uv.y*uv.y;
        float flutter=sin(time*3.8+pos.z*4.+pos.x);
        pos.x+=(.048*sin(phase)+.138*gust)*(.24+.93*uv.y);
        pos.y+=.031*cos(phase*1.18)+tip*(.035+.045*gust)*flutter;
        pos.z+=tip*.056*sin(phase*2.1+uv.x*1.34);
      #endif
      #ifdef CEDAR
        float push=sin(time*1.34+pos.x*.53+pos.z*.31)+gust*1.9;
        pos.x+=.029*uv.x*uv.x*push;
        pos.y+=.016*uv.y*push;
      #endif
      #ifdef HERB
        pos.x+=.013*sin(2.*time+pos.z*5.)+.036*gust;
      #endif
      #ifdef WIND
        pos.x+=.12*sin(pos.x*.77+pos.z*.43+time*1.6)*min(1.,pos.y*.45);
        pos.y+=.063*cos(pos.z*1.2+pos.x+time*2.2);
      #endif
      gl_Position=projectionMatrix*viewMatrix*vec4(pos,1.);
    }`;
  const pixel=`
    varying vec3 pos,N,dye;
    varying vec2 st;
    uniform float time,alert,cover;
    uniform sampler2D art;
    #if defined(MASK) || defined(PINNA) || defined(PELT) || defined(PLUME)
      uniform sampler2D grain;
    #endif
    uniform sampler2D lightMap;
    uniform mat4 lightSpace;
    uniform vec3 contact[4];
    uniform vec4 chinContact;
    uniform vec4 lightBoat[2];
    #ifdef PAPER
      uniform float fill;
    #endif
    #ifdef RIDGE
      float rockSeed(vec2 p){
        vec3 q=fract(p.xyx*vec3(.1031,.1030,.0973));
        q+=dot(q,q.yzx+33.33);
        return fract((q.x+q.y)*q.z);
      }
      float rockNoise(vec2 p){
        vec2 cell=floor(p),f=fract(p);
        f=f*f*(3.-2.*f);
        return mix(mix(rockSeed(cell),rockSeed(cell+vec2(1.,0.)),f.x),
                   mix(rockSeed(cell+vec2(0.,1.)),rockSeed(cell+1.),f.x),f.y);
      }
    #endif
    float occlusion(vec3 n){
      vec3 p=(lightSpace*vec4(pos+n*.019,1.)).xyz*.5+.5;
      if(max(abs(p.x-.5),abs(p.y-.5))>.494)return 1.;
      #ifdef PELT
        // Scatter the canopy and chest shadows through the undercoat.
        // A broad penumbra keeps the shadow edge off the wrist seam.
        float light=0.;
        vec2 tap=vec2(1.,0.);
        for(int i=0;i<16;i++){
          vec2 dx=.009*sqrt((float(i)+.5)/16.)*tap;
          float z=texture2D(lightMap,p.xy+dx).r-p.z;
          light+=smoothstep(-.005,.002,z);
          tap=mat2(-.73737,.67549,-.67549,-.73737)*tap;
        }
        return .24+.76*light/16.;
      #else
      float a=0.;
      for(int i=-1;i<=1;i++)for(int j=-1;j<=1;j++){
        float dz=texture2D(lightMap,p.xy+vec2(float(i),float(j))*.00179).r-p.z;
          a+=smoothstep(-.0032,.0003,dz);
      }
      return a/9.;
      #endif
    }
    void main(){
      #ifndef CRANE
        if(pos.y<-.025) discard;
      #endif
      vec3 n=normalize(N);
      vec3 v=normalize(cameraPosition-pos);
      vec3 key=normalize(vec3(-.68,.98,.23));
      vec3 halfLight=normalize(key+v);
      float l=dot(n,key);
      float edge=pow(1.-clamp(dot(v,n),0.,1.),3.);
      float high=pow(max(0.,dot(n,halfLight)),18.);
      float bounce=clamp(.45-.8*n.y,0.,1.);
      vec3 c=dye;
      #if defined(FUR) || defined(PLUME) || defined(MASK) || defined(PINNA) || defined(PELT)
        #ifdef MASK
          float meridian=dye.y*3.141593;
          vec3 pigment=texture2D(art,st).rgb;
          float face=1.-smoothstep(1.11,1.56,meridian);
          float fibres=texture2D(grain,dye.xy).r-.5;
          float sweep=smoothstep(.26,1.15,meridian);
          c=mix(vec3(1.,.985,.967),pigment,face);
          float a=abs(dye.x-.5)*6.283185;
          float root=meridian+.233*fibres+.067*sin(a*23.+meridian*3.2);
          float russet=smoothstep(1.09,1.81,root)*(1.-smoothstep(.13,.53,abs(a-1.975)));
          c*=mix(vec3(1.),vec3(.985,.452,.362),russet);
        #endif
        float wash=smoothstep(-.48,.64,l);
        float sun=occlusion(n);
        vec3 ramp=mix(vec3(.375,.376,.58),vec3(.99,.887,.808),wash);
        ramp+=.105*max(0.,dot(n,normalize(vec3(.4,.7,1.))))*vec3(.85,.95,1.);
        // The pool fills downward-facing fur with cool reflected light.
        // Stretch the reflections along the current in world space.
        vec2 shore=pos.xz*vec2(2.1,4.6);
        float swell=sin(shore.y+time*.78+.46*sin(shore.x-time*.66));
        float rippled=.5+.5*sin(shore.x+1.9*swell-time*.93);
        float shimmer=smoothstep(.42,.98,rippled);
        float water=exp(-.45*max(0.,pos.y-.36))*smoothstep(-1.25,1.5,pos.z);
        float washUp=water*bounce*(.62+.38*shimmer);
        ramp+=vec3(.037,.157,.267)*washUp;
        ramp*=mix(vec3(.713,.73,.855),vec3(1.),sun);
        #if defined(MASK) || defined(PINNA) || defined(PELT)
          // Preserve readable markings with an open, cool fill on the face.
          // The chest and paws have less fill so their profiles retain depth.
          #ifdef MASK
            ramp=mix(ramp,vec3(.79,.801,.866),.22);
          #else
            ramp=mix(ramp,vec3(.724,.762,.864),.13);
          #endif
        #endif
        c*=ramp;
        #if defined(MASK) || defined(PINNA) || defined(PELT)
          c+=vec3(.19,.153,.109)*max(0.,l)*(.07+edge)*sun;
          edge*=.31;
        #else
          c+=dye*vec3(.45,.31,.18)*max(0.,l)*(.13+edge)*sun;
        #endif
        c+=edge*vec3(.26,.355,.496)*(.34+.66*sun)+vec3(.045,.03,.02)*high;
        vec3 fromGate=normalize(vec3(-.72,.55,-.43));
        float rim=smoothstep(.29,.87,dot(n,fromGate))*(.26+.74*edge);
        #if defined(PINNA) || defined(PLUME)
          // Warm light through thin edges and the tips of the tails.
          c+=vec3(.26,.134,.051)*rim*(.56+.44*sun)*(1.-cover*.68);
        #else
          c+=vec3(.086,.038,.017)*rim*(1.-cover*.65);
        #endif
        c*=.79+.092*smoothstep(.32,1.14,pos.y);
        c=mix(c,vec3(.9,.905,.99),.18*smoothstep(.4,1.,c.b));
        #ifdef MASK
          c=min(c,vec3(.995,.949,.967))*(dye.z+fibres*(.103+.39*sweep));
        #endif
        #ifdef PINNA
          vec2 brush=st*vec2(.43,.415)+vec2(.082,.218);
          c=min(c,vec3(.995,.95,.972))*(.998+.43*(texture2D(grain,brush).r-.5));
        #endif
        #ifdef PELT
          float hairs=texture2D(grain,st).r-.5;
          c=min(c,vec3(.997,.943,.936))*(1.+.42*hairs);
        #endif
        c*=mix(vec3(.41,.48,.62),vec3(1.),smoothstep(.298,.464,pos.y));
        #if defined(MASK) || defined(PELT)
          // Contact is attached to the resting paw and follows its release.
          vec3 crease=(pos-chinContact.xyz)*vec3(2.7,6.2,3.4);
          float close=chinContact.w*exp(-dot(crease,crease));
          c*=mix(vec3(1.),vec3(.58,.61,.71),close*.79);
        #endif
        c+=vec3(.19,.085,.019)*alert*(bounce+.32)*smoothstep(.0,1.4,pos.z);
        #ifdef PLUME
          float tuft=st.x*6.283185+.15*cos(st.y*5.+st.x*18.84956);
          vec2 lock=vec2(.5+.414*cos(tuft+.07*sin(st.y*12.)),.16+.63*st.y);
          float fibres=texture2D(grain,lock).r-.5;
          c*=1.+.52*fibres;
          float busy=cos(tuft*31.)+.5*cos(51.*tuft+st.y*4.);
          float fine=cos(97.*tuft+st.y*3.7)+cos(156.*tuft);
          c*=1.+.034*busy+.021*fine*(1.-smoothstep(.004,.011,fwidth(st.x)));
          float a=st.x*6.283185;
          float w=st.y+.037*cos(a*4.+2.3)+.028*fibres;
          float swirl=sin(14.*a+8.*st.y+1.1*cos(st.y*8.));
          c+=vec3(.022,.017,.016)*swirl*(.56+.44*sin(87.*a+st.y*13.));
          float band=min(abs(w-.745),abs(w-.768));
          float goldLine=1.-smoothstep(.0025,.008,band);
          float diamond=abs(w-.704)+.047*abs(sin(a*4.+2.3));
          c=mix(c,vec3(1.,.8,.42),max(goldLine,1.-smoothstep(.021,.028,diamond))*.67);
          float silk=smoothstep(.75,.99,w);
          c+=vec3(.31,.16,.058)*silk;
          c+=vec3(.13,.08,.022)*goldLine*smoothstep(.27,.94,edge);
          c*=1.-.16*(1.-smoothstep(.04,.67,st.y));
          c+=vec3(.132,.083,.038)*smoothstep(.53,.97,edge)*sun;
        #endif
      #elif defined(VIBRISSA)
        c*=.73+.268*abs(l);
      #elif defined(BRASS)
        vec3 ray=reflect(-v,n);
        float pool=smoothstep(-.51,-.28,ray.y);
        float canopy=smoothstep(.29,.61,ray.y);
        c=mix(vec3(.54,.239,.18),vec3(.996,.647,.168),pool);
        c=mix(c,vec3(.68,.284,.144),canopy);
        c+=vec3(.28,.205,.27)*smoothstep(.36,.89,-ray.y);
        c*=.91+.059*sin(8.*ray.x+2.*ray.z);
        c+=vec3(1.,.85,.56)*(.38*edge+.51*high+.69*pow(high,5.));
        c+=vec3(.39,.357,.23)*exp(-9.*abs(ray.y-.3));
      #elif defined(BELL)
        float angle=atan(n.x,n.z);
        float glint=pow(max(0.,cos(angle+.82)),24.);
        float etch=sin(st.y*900.+.21*sin(55.*angle));
        float patina=sin(71.*angle+etch)*sin(st.y*120.);
        c=c*(.61+.21*l+.18*sin(angle*4.)+.05*etch+.05*patina);
        c+=vec3(.66,.416,.16)*glint*(.39+.57*high);
        c+=vec3(.59,.36,.12)*pow(edge,.68);
        c+=vec3(.06,.106,.13)*max(0.,sin(3.*angle-.43));
      #elif defined(METAL)
        float band=sin(reflect(-v,n).y*9.);
        c*=.58+.4*band+.36*n.y;
        c+=vec3(1.,.73,.31)*(.45*edge+.9*high+.72*smoothstep(.95,1.,band));
      #elif defined(SILK)
        c*=.76+.54*l+.13*bounce;
        c+=edge*vec3(.4,.16,.1)+.23*high;
      #elif defined(WINDOW)
        float panel=.74+.31*sin(3.14159*st.y);
        float bars=smoothstep(.12,.32,abs(sin(st.y*9.42)));
        c=dye*panel*(.81+.19*bars)*(.98+.027*sin(2.6*time+pos.x*7.));
      #elif defined(SHRINE_LAMP)
        float hot=pow(1.-abs(2.*st.y-1.),.58)*(.4+.65*max(0.,dot(n,v)));
        c=mix(vec3(.78,.205,.131),vec3(1.18,.884,.389),hot);
        c*=.99+.026*cos(time*4.+pos.x)+.052*sin(st.y*91.);
      #elif defined(PAPER)
        float falloff=.57+.55*max(0.,dot(v,n));
        float wick=3.5*time+pos.x*2.67+pos.z*3.03;
        float dart=.71*sin(1.31*wick+sin(wick))+.23*cos(wick*3.1);
        vec2 centre=(st-vec2(.5-.031*dart,.41+.071*sin(wick)))*vec2(10.,2.3);
        float flame=exp(-dot(centre,centre));
        float light=.97+.033*sin(wick)+.021*cos(wick*2.71)+flame*(.13+.064*dart);
        c=texture2D(art,st,-.65).rgb*falloff*light;
        c+=vec3(.09,.025,.013)*edge;
        // The light stands as high in the paper as the creature's health.
        // Full lanterns are untouched.
        float hurt=1.-step(.995,fill);
        float level=fill+.012*sin(time*2.3+pos.x*9.);
        c*=mix(vec3(1.),vec3(.43,.36,.58),hurt*smoothstep(level-.035,level+.03,st.y));
        c+=hurt*vec3(1.,.66,.26)*.5*exp(-pow((st.y-level)*34.,2.));
      #elif defined(WASHI)
        // Handmade paper: dusk on the shaded side, the low sun showing through it.
        vec3 sheet=texture2D(art,st,-.6).rgb*dye;
        float facing=gl_FrontFacing?l:-l;
        float shade=occlusion(n);
        c=sheet*mix(vec3(.5,.49,.71),vec3(.98,.87,.77),smoothstep(-.5,.75,facing))*(.66+.34*shade);
        c+=sheet*sheet*vec3(.3,.13,.05)*smoothstep(.2,1.,dot(v,normalize(vec3(-.1,.12,1.))));
        for(int i=0;i<2;i++){
          vec3 toLamp=lightBoat[i].xyz-pos;
          c+=sheet*lightBoat[i].w*vec3(.5,.28,.1)/(1.+1.1*dot(toLamp,toLamp));
        }
      #elif defined(RIDGE)
        float depth=length(pos.xz-vec2(0.,4.));
        // Project across the curved horizon so the stone stays fixed
        // on each ridge when the camera turns. Erode the faces at
        // different scales, with finer broken highlights near the summit.
        vec2 rock=vec2(st.x*depth*3.84,pos.y)*vec2(.52,.39);
        float ledge=rockNoise(rock*.51);
        rock+=vec2(1.24*ledge,.56*rockNoise(rock+4.1));
        float cleft=rockNoise(rock);
        float grain=rockNoise(mat2(2.2,1.7,-1.7,2.2)*rock);
        float grit=rockNoise(rock*8.3+grain);
        float ribs=(cleft-.5)+.46*(grain-.5)+.21*(grit-.5);
        float face=.77+.23*dot(n,vec3(-.76,.56,.32))+.22*ribs+.11*(ledge-.5);
        float over=smoothstep(21.,56.,depth);
        float veil=.34+.46*over;
        float glow=exp(-.018*pow(abs(pos.x+.18*depth),2.));
        vec3 cloud=mix(vec3(.26,.31,.56),vec3(.81,.42,.46),glow*.78);
        c=mix(dye*face,cloud,veil*(1.-smoothstep(1.,10.,pos.y)*.65));
        float crest=smoothstep(.76,1.,st.y+.19*ribs);
        float sideLight=max(0.,-n.x)*smoothstep(1.,5.,pos.y);
        c+=vec3(.20,.088,.043)*glow*sideLight;
        c+=vec3(.21,.15,.19)*crest*(.18+.82*sideLight)*(.35+.65*ledge);
      #elif defined(CEDAR)
        float reflected=smoothstep(.0,.89,st.x);
        c*=.61+.4*reflected;
        c+=vec3(.18,.092,.041)*st.y*smoothstep(.27,.93,st.x)*max(0.,-n.x);
      #elif defined(CASCADE)
        // v follows flight time down a ballistic sheet, so the streaks
        // get longer as they accelerate over the drop.
        float a=pos.x*38.+.78*sin(st.x*21.+pos.z);
        float phase=st.y*9.8+time*10.6;
        float thread=sin(a+.29*sin(a*4.+phase))*.54+.46*sin(2.61*a+phase*.27);
        float spray=sin(2.24*phase+thread*1.4+pos.x*72.);
        float foam=1.-smoothstep(.03,.27+.074*thread+.06*spray,st.y);
        float jet=pow(.5+.5*sin(phase+2.5*thread+2.*pos.x),4.);
        c=mix(vec3(.105,.341,.547),dye,.43+.32*thread+.17*jet);
        c+=vec3(.27,.36,.38)*(.72*foam+.4*jet+.78*smoothstep(.75,.98,st.y));
        c+=vec3(.085,.128,.153)*spray;
      #elif defined(MAPLE)
        vec4 paint=texture2D(art,st);
        if(paint.a<.49)discard;
        float backlight=exp(-.32*length(pos-vec3(-3.2,3.33,1.5)));
        float glow=exp(-1.12*length(pos-vec3(-5.38,3.38,1.59)));
        backlight+=1.8*glow+.12*smoothstep(2.5,4.8,pos.y);
        float light=.59+.26*abs(l)+.16*st.y+.63*backlight;
        c=dye*paint.rgb*light+vec3(.34,.12,.028)*backlight*st.y;
        c+=vec3(.24,.092,.026)*smoothstep(.89,1.,st.y);
      #elif defined(LACQUER)
        float longAxis=step(.74,abs(n.y));
        vec2 grain=mix(vec2(pos.x+.3*pos.z,pos.y),vec2(pos.y+pos.z,pos.x),longAxis);
        float knots=sin(8.7*grain.y+sin(6.*grain.x));
        float streak=sin(118.*grain.x+.8*sin(6.4*grain.y)+1.7*knots);
        float flecks=sin(161.*pos.x+pos.y*126.)*sin(84.*pos.z+98.*pos.y);
        float worn=smoothstep(1.62,1.91,streak+.76*flecks+.21*knots);
        float patina=1.-smoothstep(.06,1.46,pos.y);
        c=mix(dye,vec3(.97,.56,.24),worn*.73)*(.87+.39*l+.045*streak-.23*patina);
        c+=vec3(.55,.19,.08)*edge+.26*high+vec3(.21,.104,.06)*pow(max(0.,n.z),12.);
      #elif defined(BARK)
        float knot=length((st-vec2(.63,.276))*vec2(3.63,1.73));
        float split=sin(st.x*14.+pos.y*.96)+sin(9.*st.y+st.x*41.)*.44;
        float groove=sin(96.*st.y+split+2.36*sin(29.*st.y+st.x*7.));
        float fibre=sin(220.*st.y+groove*1.42+st.x*12.);
        float whorl=1.-smoothstep(.028,.17,knot);
        float fissure=smoothstep(.57,.96,groove+.22*fibre);
        c*=.84+.45*l+.12*groove+.09*fibre-.41*fissure+.23*whorl*cos(157.*knot);
        c+=vec3(.291,.119,.071)*edge*(.43+.27*fibre+.23*groove);
        c=mix(c,vec3(.114,.217,.146),smoothstep(.93,1.39,n.y+.25*split+.24*fibre)*.6);
        vec3 lit=pos-vec3(-5.83,3.28,1.42);
        c+=vec3(1.,.37,.06)*(.27+.71*max(0.,dot(n,-normalize(lit))))/(1.+dot(lit,lit)*2.);
      #elif defined(MOSS)
        float small=fract(sin(dot(floor(pos.xz*217.),vec2(41.53,57.19)))*2848.27);
        float mossCover=.47+.21*sin(pos.x*19.+sin(pos.z*22.))+.22*cos(23.*pos.z)+.27*small;
        c=mix(c,vec3(.34,.553,.226),.75*mossCover);
        c*=.69+.37*l+.35*n.y+.22*small;
        c*=.49+.28*occlusion(n);
        c*=vec3(.88,.88,1.08);
        c+=vec3(.026,.054,.067)*edge;
        c*=.62+.38*smoothstep(.02,.25,pos.y);
        for(int i=0;i<4;i++){
          vec2 q=(pos.xz-contact[i].xy)*vec2(2.46,2.01);
          c*=1.-.82*contact[i].z*exp(-pow(dot(q,q),2.));
        }
      #elif defined(HERB)
        c*=.65+.39*abs(l);
      #elif defined(PAD)
        float rib=abs(sin(st.x*31.416));
        c*=.83+.17*n.y+.13*(1.-smoothstep(.02,.18,rib));
        c+=vec3(.32,.29,.12)*smoothstep(.94,1.,st.y)+.079*high;
      #elif defined(PETAL)
        c*=.89+.18*abs(l);
        c+=vec3(.21,.125,.052)*pow(abs(st.x*2.-1.),5.);
      #elif defined(STONE) || defined(RIVERSTONE)
        c*=.62+.36*l+.16*n.y;
        c+=vec3(.16,.22,.3)*max(0.,l)*edge+vec3(.015,.029,.042)*exp(-pos.y*2.);
        c*=.39+.61*occlusion(n);
        #ifdef RIVERSTONE
          float bedding=pos.y*14.+pos.x*3.4-pos.z*2.6+sin(4.*pos.x+pos.y)*.9;
          float grit=sin(147.*pos.z+pos.x*58.)*sin(pos.y*156.+pos.z*87.);
          float bands=sin(bedding+sin(2.*bedding)*.67+grit*.18);
          float quartz=1.-smoothstep(.0,.094,abs(bands-.27));
          float tide=1.-smoothstep(.034,.314,pos.y+.035*bands);
          float speck=fract(sin(dot(floor(pos.xz*182.+pos.y*47.),vec2(42.57,57.121)))*2848.27);
          float fissure=sin(9.*pos.x+5.*pos.z+pos.y*19.+bands+.22*grit);
          c*=.805+.14*bands+.14*grit+.21*speck-.27*smoothstep(.77,.98,fissure);
          c*=.48+.52*smoothstep(.01,.29,pos.y);
          c+=vec3(.124,.134,.159)*quartz*(.42+.42*grit);
          c+=tide*(vec3(.054,.077,.113)*edge+.19*high);
          c=mix(c,vec3(.12,.205,.115),.72*smoothstep(.68,1.32,n.y+.35*bands+.16*grit)*(1.-tide));
        #endif
        if(pos.y<.5){
          for(int i=0;i<4;i++){
            vec2 q=(pos.xz-contact[i].xy)*vec2(2.46,2.01);
            c*=1.-.79*contact[i].z*exp(-pow(dot(q,q),2.));
          }
        }
      #elif defined(WIND)
        c*=.82+.27*l+.17*sin(pos.x*5.1+pos.y*8.);
      #endif
      #if defined(PELT) || defined(FUR) || defined(STONE) || defined(RIVERSTONE) || defined(MOSS) || defined(PAD) || defined(HERB) || defined(PETAL)
        // The nearest acting and target lanterns cast warm light onto the
        // actual contours of the bank, foliage and the guardian's coat.
        if (pos.y<2.4 && pos.z>-5.) for(int i=0;i<2;i++){
          vec3 delta=lightBoat[i].xyz-pos;
          float d2=dot(delta,delta);
          float light=lightBoat[i].w*(.28+.72*max(0.,dot(n,delta*inversesqrt(.001+d2))));
          light*=1.-smoothstep(.65,2.4,pos.y);
          c+=light*(i==0?vec3(.74,.397,.135):vec3(.68,.122,.068))/(1.+1.54*d2);
        }
      #endif
      #if !defined(PAPER) && !defined(SHRINE_LAMP) && !defined(PAINT)
        c*=mix(vec3(1.),vec3(.728,.807,.953),cover*(.66+.34*max(0.,l)));
      #endif
      float dist=length(pos-cameraPosition);
      float haze=smoothstep(21.,66.,dist);
      #ifdef RIDGE
        haze*=.36;
      #endif
      vec3 air=mix(vec3(.29,.44,.67),vec3(.18,.15,.45),smoothstep(0.,11.,pos.y));
      #ifdef CRANE
        c=mix(c,vec3(.45,.58,.81),haze*.3);
      #else
        c=mix(c,air,haze*.66);
      #endif
      float fog=(.58+.26*sin(pos.x*.62+pos.z*.17+time*.38)+.16*cos(pos.x*.89-time*.51));
      #ifndef CRANE
      c=mix(c,vec3(.52,.45,.76),smoothstep(24.,43.,dist)*.49*exp(-.48*max(0.,pos.y))*fog);
      #endif
      #if defined(CEDAR) || defined(RIDGE) || defined(PAINT) || defined(RIVERSTONE)
        // Rolling bands of mist sit in the low places between the hills.
        float drift=pos.x*.41+pos.z*.25+time*.095;
        float low=pos.y-.4*sin(drift)-.23*sin(pos.z*.71+time*.13+drift);
        float vapor=exp(-.86*abs(low-.89-.037*(dist-20.)));
        float silver=exp(-.054*abs(pos.x+.18*dist));
        c=mix(c,mix(vec3(.25,.42,.62),vec3(.89,.52,.47),silver*silver),(.36+.26*cover)*vapor*smoothstep(18.,39.,dist));
      #endif
      gl_FragColor=vec4(c,1.);
    }`;
  const materials={};
  function material(kind,art) {
    if(!art && materials[kind])return materials[kind];
    const m=new T.ShaderMaterial({vertexShader,fragmentShader:pixel,side:T.DoubleSide,
      uniforms:{time:clock,gust,alert,cover,fill:{value:1},art:{value:art||null},contact:{value:contacts},chinContact:{value:chinContact},lightBoat:{value:lamps},...lightUniforms},defines:{[kind]:1}});
    if(!art)materials[kind]=m;
    return m;
  }
  function group(parent,x=0,y=0,z=0) {
    const obj=new T.Group();
    obj.position.set(x,y,z);
    parent.add(obj);
    return obj;
  }
  function mesh(parent,geo,mat,x=0,y=0,z=0){
    const obj=new T.Mesh(geo,typeof mat==="string"?material(mat):mat);
    parent.add(obj);
    obj.position.set(x,y,z);
    return obj;
  }
  function tint(geo,color) {
    const pos=geo.attributes.position;
    const data=new Float32Array(pos.count*3);
    for(let i=0;i<pos.count;i++){
      data.set(rgb(typeof color==="function"?color(pos.getX(i),pos.getY(i),pos.getZ(i),i):color),i*3);
    }
    geo.setAttribute("tint",new T.BufferAttribute(data,3));
    return geo;
  }
  function solid(parent,geo,color,kind,x,y,z){
    return mesh(parent,tint(geo,color),kind,x,y,z);
  }
  function ball(p,x,y,z,w,h,d,c,k="FUR",s=20){
    const m=solid(p,new T.SphereGeometry(1,s,Math.ceil(s*.7)),c,k,x,y,z);
    m.scale.set(w,h,d); return m;
  }
  function box(p,x,y,z,w,h,d,c,k="STONE"){
    return solid(p,new T.BoxGeometry(w,h,d),c,k,x,y,z);
  }
  function post(p,x,y,z,ra,rb,h,c,k="STONE",s=12){
    return solid(p,new T.CylinderGeometry(ra,rb,h,s),c,k,x,y,z);
  }
  function ring(p,x,y,z,r,s,c,k="METAL",n=44){
    return solid(p,new T.TorusGeometry(r,s,7,n),c,k,x,y,z);
  }
  // The same smooth normals as computeVertexNormals, straight on the arrays. The
  // fox's coat needs them again every frame, where the library's way costs 4 ms.
  function shadeNormals(geo){
    const p=geo.attributes.position.array,index=geo.index.array;
    if(!geo.attributes.normal)geo.setAttribute("normal",new T.BufferAttribute(new Float32Array(p.length),3));
    const n=geo.attributes.normal.array;
    n.fill(0);
    for(let i=0;i<index.length;i+=3){
      const a=3*index[i],b=3*index[i+1],c=3*index[i+2];
      const x=p[b],y=p[b+1],z=p[b+2];
      const ux=p[c]-x,uy=p[c+1]-y,uz=p[c+2]-z,vx=p[a]-x,vy=p[a+1]-y,vz=p[a+2]-z;
      const nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx;
      n[a]+=nx;n[a+1]+=ny;n[a+2]+=nz;
      n[b]+=nx;n[b+1]+=ny;n[b+2]+=nz;
      n[c]+=nx;n[c+1]+=ny;n[c+2]+=nz;
    }
    for(let i=0;i<n.length;i+=3){
      const x=n[i],y=n[i+1],z=n[i+2],k=1/(sqrt(x*x+y*y+z*z)||1);
      n[i]=x*k;n[i+1]=y*k;n[i+2]=z*k;
    }
    geo.attributes.normal.needsUpdate=true;
  }
  // Grids run around the circumference, then along the spine.
  function grid(w,h,fn,color,flip=false){
    const pos=[],uv=[],idx=[],colors=[];
    for(let j=0;j<=h;j++)for(let i=0;i<=w;i++){
      const u=i/w,v=j/h,pt=fn(u,v),k=j*(w+1)+i;
      pos.push(...pt); uv.push(u,v);
      colors.push(...rgb(typeof color==="function"?color(u,v,...pt):color));
      if(!i||!j)continue;
      const a=k-w-2,b=k-w-1,d=k-1;
      if(flip)idx.push(a,d,b,d,k,b);
      else idx.push(a,b,d,d,b,k);
    }
    const geo=new T.BufferGeometry();
    for(const [key,data,n] of [["position",pos,3],["uv",uv,2],["tint",colors,3]])geo.setAttribute(key,new T.Float32BufferAttribute(data,n));
    geo.setIndex(idx); shadeNormals(geo);
    return geo;
  }
  function line(p,pts,width,c,k="SILK",s=16,around=7){
    const curve=new T.CatmullRomCurve3(pts.map(a=>V(...a)));
    const geo=new T.TubeGeometry(curve,s,1,around,false);
    const pos=geo.attributes.position;
    for(let j=0;j<=s;j++){
      const mid=curve.getPointAt(j/s),r=typeof width==="function"?width(j/s):width;
      for(let i=0;i<=around;i++){
        const index=j*(around+1)+i;
        const v=V().fromBufferAttribute(pos,index).sub(mid).multiplyScalar(r).add(mid);
        pos.setXYZ(index,v.x,v.y,v.z);
      }
    }
    geo.computeVertexNormals();
    return solid(p,geo,c,k);
  }
  // Combine stationary detail by material. Movable joints stay independent.
  function bake(p) {
    p.updateWorldMatrix(true,true);
    const inv=p.matrixWorld.clone().invert();
    const byMat=new Map();
    p.traverse(m=>{
      if(!m.isMesh)return;
      const geo=m.geometry;
      const t=inv.clone().multiply(m.matrixWorld),n=new T.Matrix3().getNormalMatrix(t);
      if(!byMat.has(m.material))byMat.set(m.material,{pos:[],normal:[],tint:[],uv:[],idx:[]});
      const a=byMat.get(m.material),offset=a.pos.length/3,pt=V();
      const attrs=geo.attributes;
      for(let i=0;i<attrs.position.count;i++){
        pt.fromBufferAttribute(attrs.position,i).applyMatrix4(t);a.pos.push(pt.x,pt.y,pt.z);
        pt.fromBufferAttribute(attrs.normal,i).applyNormalMatrix(n);a.normal.push(pt.x,pt.y,pt.z);
        pt.fromBufferAttribute(attrs.tint,i);a.tint.push(pt.x,pt.y,pt.z);
        a.uv.push(attrs.uv.getX(i),attrs.uv.getY(i));
      }
      if(geo.index)for(const i of geo.index.array)a.idx.push(offset+i);
      else for(let i=0;i<attrs.position.count;i++)a.idx.push(offset+i);
    });
    p.clear();
    for(const [mat,a] of byMat){
      const g=new T.BufferGeometry();
      for(const k of ["pos","normal","tint","uv"]) g.setAttribute(k==="pos"?"position":k,new T.Float32BufferAttribute(a[k],k==="uv"?2:3));
      g.setIndex(a.idx);
      mesh(p,g,mat);
    }
  }
  function texture(w,h,draw){
    const c=view.document.createElement("canvas"); c.width=w;c.height=h;
    draw(c.getContext("2d"),w,h);
    return new T.CanvasTexture(c);
  }
  const lightMap=texture(128,128,ctx=>{
    const r=ctx.createRadialGradient(64,64,0,64,64,64);
    for(const [t,a] of [[0,1],[.09,.75],[.24,.36],[.52,.11],[1,0]])r.addColorStop(t,"rgba(255,255,255,"+a+")");
    ctx.fillStyle=r;ctx.fillRect(0,0,128,128);
  });
  function glow(p,x,y,z,w,h,c,opacity=.44){
    const mat=new T.SpriteMaterial({map:lightMap,transparent:true,depthWrite:false,blending:T.AdditiveBlending,opacity});
    mat.color.setRGB(...rgb(c));
    const sprite=new T.Sprite(mat);sprite.layers.set(1);
    sprite.scale.set(w,h,1);sprite.position.set(x,y,z);p.add(sprite);return sprite;
  }
  return {T,scene,camera,reflection,renderer,view,clock,gust,alert,cover,dawn,meteor,lamps,contacts,chinContact,shadows,V,rand,random,mix,ease,clamp,rgb,blend,
    material,mesh,group,ball,box,post,ring,solid,grid,line,bake,texture,glow,lightMap,shadeNormals};
}

// Retain detail on the distant shore. Only objects crossing close to the
// camera use the broader defocus kernel.
// Blurred light is accumulated from the same frame, including its reflection.
function moonLens(s){
  const {T,scene,camera,renderer}=s;
  const target=new T.WebGLRenderTarget(1,1,{samples:Math.min(4,renderer.capabilities.maxSamples)});
  target.depthTexture=new T.DepthTexture(1,1);
  target.texture.generateMipmaps=true;
  target.texture.minFilter=T.LinearMipmapLinearFilter;
  const screen=new T.Scene(),lens=new T.OrthographicCamera(-1,1,1,-1,0,1);
  const uniforms={frame:{value:target.texture},depth:{value:target.depthTexture},focus:{value:14},dawn:s.dawn,pixel:{value:new T.Vector2()}};
  const material=new T.ShaderMaterial({uniforms,depthTest:false,depthWrite:false,
    vertexShader:`varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}`,
    fragmentShader:`
    varying vec2 v;
    uniform float focus,dawn;
    uniform sampler2D frame,depth;
    uniform vec2 pixel;
    void main(){
      float z=texture2D(depth,v).r;
      float distance=17./(170.-169.9*z);
      vec2 p=pixel*.52;
      vec3 sharp=texture2D(frame,v).rgb;
      vec3 soft=.25*(texture2D(frame,v+p).rgb+texture2D(frame,v-p).rgb+
        texture2D(frame,v+vec2(p.x,-p.y)).rgb+texture2D(frame,v+vec2(-p.x,p.y)).rgb);
      float outOfFocus=1.-smoothstep(focus-7.5,focus-4.5,distance);
      // Hold fine foreground ink and the narrow metal rims in focus.
      float foreground=smoothstep(1.8,2.9,focus-distance)*(1.-outOfFocus);
      vec3 color=mix(sharp,soft,mix(.54,-.26,foreground));
      color=mix(color,textureLod(frame,v,1.4).rgb,outOfFocus*.48);
      vec3 spread=textureLod(frame,v,3.1).rgb*.44+textureLod(frame,v,4.67).rgb*.35+textureLod(frame,v,6.1).rgb*.21;
      vec3 haze=smoothstep(vec3(.4),vec3(.96),spread);
      color=mix(color,spread,.042);
      color*=vec3(1.,.995,1.);
      color=pow(color,vec3(1.17,1.12,1.09));
      color+=spread*(.054+.179*haze)*(1.-color*.81)+haze*.025;
      color+=vec3(.033,.034,.058)*(1.-color);
      // First light comes over the pass and spreads down to the water.
      vec3 morning=color*vec3(1.3,1.12,.92)+vec3(.27,.145,.045)*exp(-3.1*length((v-vec2(.5,.66))*vec2(.8,1.25)))+vec3(.05,.035,.02);
      color=mix(color,morning,dawn);
      float rim=smoothstep(.32,.716,length(v-.5));
      color*=1.-.32*rim;
      color+=.016*(fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5);
      gl_FragColor=vec4(color,1.);
    }`});
  screen.add(new T.Mesh(new T.PlaneGeometry(2,2),material));
  // Chrome stops the picture to prepare a shader the first time it draws with it.
  // So the opening frame draws everything once, hidden things too, and then the
  // frame proper paints over it. A hit or a victory has nothing left to prepare.
  let rehearsed=false;
  function rehearse(){
    const held=[];
    scene.traverse(o=>{
      held.push([o,o.visible,o.frustumCulled,o.count]);
      o.visible=true;o.frustumCulled=false;
      if(o.isInstancedMesh&&!o.count)o.count=1;
    });
    renderer.setRenderTarget(target);renderer.render(scene,camera);
    for(const [o,visible,culled,count] of held){
      o.visible=visible;o.frustumCulled=culled;
      if(o.isInstancedMesh)o.count=count;
    }
  }
  return (focus,quality)=>{
    const {width,height}=renderer.domElement;
    const samples=quality>=.99?Math.min(4,renderer.capabilities.maxSamples):0;
    if(samples!==target.samples){
      target.dispose();
      target.samples=samples;
    }
    target.setSize(width,height);
    uniforms.focus.value=focus;
    uniforms.pixel.value.set(1/width,1/height);
    if(!rehearsed){rehearsed=true;rehearse()}
    renderer.setRenderTarget(target);renderer.render(scene,camera);
    renderer.setRenderTarget(null);renderer.render(screen,lens);
  };
}
