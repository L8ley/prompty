'use strict'
const $=s=>document.querySelector(s)
const face=$('#face'), ctx=face.getContext('2d')
const companions=[
 {name:'Pip',draw:pip,accent:'#76f7df',tempo:1},
 {name:'Tuck',draw:tuck,accent:'#ffbf68',tempo:1.2}
]
const states=['Idle','Listening','Thinking','Working','Waiting','Completed','Error','Disconnected','Sleeping']
const tau=Math.PI*2, {cos,sin}=Math
function paint(c,shape,fill,stroke,width=1){
 if(fill){c.fillStyle=fill;c.fill(shape)}
 if(stroke){c.strokeStyle=stroke;c.lineWidth=width;c.stroke(shape)}
}
function path(c,d,...style){paint(c,new Path2D(d),...style)}
function oval(c,x,y,w,h,fill,angle=0,stroke,width){
 const p=new Path2D()
 p.ellipse(x,y,w,h,angle,0,tau)
 paint(c,p,fill,stroke,width)
}
function pair(c,draw){
 for(const side of [-1,1]){c.save();c.scale(side,1);draw(side);c.restore()}
}
function star(c,x,y,r,color){
 c.save();c.translate(x,y);c.scale(r,r)
 path(c,'M0 -1Q.12 -.12 .82 0Q.12 .12 0 1Q-.12 .12 -.82 0Q-.12 -.12 0 -1',color)
 c.restore()
}
const poses=[
 // Gaze x/y, eye opening, tilt, height, scale, limb swing, smile.
 [0,0,1,-.035,0,1,.05,.62],
 [0,-3,1.16,.085,-6,.95,-.28,-.09],
 [18,-16,.97,-.13,8,.91,.1,.32],
 [0,10,.83,0,0,1,-.07,.19],
 [0,-2,1.14,-.12,-3,1.035,-.16,-.08],
 [0,0,.01,.04,-5,.96,-.32,1],
 [-3,3,.85,.18,6,.96,.54,-.8],
 [0,8,.47,-.09,10,.94,.79,-.15],
 [0,1,.01,.08,12,.90,.95,.14]
]
const contentPose=[0,2,.64,-.055,2,1,.09,.77]
function easeInOut(t){
 const x=Math.max(0,Math.min(1,t))
 return x*x*(3-2*x)
}
const typingCycleSeconds=1.6,keysPerBurst=3,keyX=58,clackImpact=.4
const beatsPerBurst=keysPerBurst+1,typingPause=keysPerBurst/(2*beatsPerBurst)
function typing(m,a,cycle){
 const beat=cycle*2*beatsPerBurst
 const stroke=beat%beatsPerBurst,second=beat>=beatsPerBurst
 const keys=Math.min(keysPerBurst,stroke)
 const reset=second?easeInOut(stroke-keysPerBurst):0
 // Both paws and the head settle at the same pose for the whole blink window.
 const gaze=keys+(second?0:-keysPerBurst)-2*keysPerBurst*reset
 const swing=sin((keys+(second?keysPerBurst:0)+reset*2)*Math.PI/beatsPerBurst)
 m.tap=stroke<keysPerBurst?sin(stroke*Math.PI)*(second?-1:1):0
 m.lean=swing*m.work
 m.clack=stroke<keysPerBurst?stroke%1:0
 a[0]+=3*gaze
 a[1]+=Math.abs(m.tap)*2
 a[2]=.94-.05*Math.abs(m.tap)
 a[7]=.5+.09*swing
}
function pawPosition(m,side,x,y,offset=0){
 const reach=side*m.tap
 const lift=reach>0?reach*14:reach*12
 const targetX=keyX+5*sin(m.lean+side)
 const arc=4*m.work*(1-m.work)
 return [x+(targetX-x)*m.work+9*arc,y+(34+offset+lift-y)*m.work-12*arc]
}
function raiseLaptop(c,m){
 if(m.work<1){
  const crop=new Path2D()
  crop.rect(-130,0,260,130)
  c.clip(crop)
 }
 c.translate(0,129+81*(1-m.work))
 const scale=.82+.18*m.work
 c.scale(scale,scale)
}
function keyboard(c,m,accent){
 if(m.work<.01)return
 c.save()
 raiseLaptop(c,m)
 c.translate(0,-15)
 path(c,'M-113 0L-101 -66Q-100 -74-92 -74H92Q100 -74 101 -66L113 0Z','#8196a9','#c3d3da',3)
 path(c,'M-99 -22L-92 -62Q-91 -66-86 -66H86Q91 -66 92 -62L99 -22Z','#233444')
 for(let row=0;row<2;row++){
  pair(c,side=>{
   const press=easeInOut((side*m.tap-.7)/.3)
   for(let col=0;col<4;col++){
    const key=new Path2D()
    const down=row===1&&col===2?press:0
    key.roundRect(3+col*(22+row),-62+row*12+down*3,18+row,8,2.5)
    paint(c,key,down>.1?accent:(col===3&&row===0?'#f99b65':'#8fa4b9'))
   }
  })
 }
 if(m.clack>clackImpact){
  const progress=(m.clack-clackImpact)/(1-clackImpact)
  const travel=1-(1-progress)**2
  c.globalAlpha*=easeInOut(progress*6)*(1-easeInOut((progress-.45)/.55))
  c.scale(Math.sign(m.tap),1)
  c.translate(83+10*travel,-58-4*travel)
  const rays='M1 -6l8 -11M8 3l13 -3'
  path(c,rays,null,'#142330',8)
  path(c,rays,null,accent,4.7)
 }
 c.restore()
}
function laptop(c,m,accent,isTuck){
 if(m.work<.01)return
 c.save()
 raiseLaptop(c,m)
 const shine=c.createLinearGradient(0,-56,0,0)
 shine.addColorStop(0,isTuck?'#5a607c':'#3d6576')
 shine.addColorStop(1,isTuck?'#363b52':'#263d55')
 path(c,'M-114 -15H114Q113 1 100 1H-100Q-113 1-114 -15','#627789')
 const lid='M-112 -6L-119 -42Q-122 -57 -105 -57H105Q122 -57 119 -42L112 -6Z'
 path(c,lid,shine,'#a6bcd0',3.6)
 path(c,'M-116 -47Q-116 -55 -104 -55H104Q116 -55 116 -47',null,'#d5eaf3',2)
 pair(c,()=>path(c,'M68 -5H92',null,'#223446',6))
 path(c,'M-12 -20C-14 -33 0 -40 14 -40Q9 -16-12 -20',accent)
 path(c,'M-13 -17L2 -29',null,'#283e55',2.5)
 c.save()
 c.translate(-79,-32)
 c.rotate(-.22)
 c.scale(1.8,1.8)
 c.translate(-12,-12)
 if(!isTuck){
  path(c,'M2 14 4 3Q5 1 9 7H15Q19 1 20 3L22 14Q23 21 12 21T2 14','#ff883d','#fffbea',2.4)
  path(c,'M2 14Q5 12 12 16Q19 12 22 14Q22 21 12 21T2 14','#fff2d9')
  path(c,'M8 11v1m8-1v1m-4 4h.5',null,'#332024',2)
 }else{
  path(c,'M11 6Q12 1 17 1Q16 5 11 6M1 11h22v6H1z','#ff873d','#fffbea',2)
  const shell=new Path2D();shell.roundRect(3,6,18,14,6)
  paint(c,shell,'#fff8e9','#fffbea',1.5)
  const face=new Path2D();face.roundRect(4.5,8.5,15,10,4.5)
  paint(c,face,'#132023')
  path(c,'M9 13v2m6-2v2',null,'#70efda',2)
 }
 c.restore()
 c.save();c.translate(85,-30);c.rotate(.23)
 const heart='M0 -8C9 -23 25 -8 12 4L0 14L-12 4C-25 -8 -9 -23 0 -8'
 path(c,heart,'#ff7971','#fffbea',3)
 path(c,'M-11 -6Q-10 -9 -7 -9',null,'#ffe1c1',2)
 c.restore()
 star(c,55,-40,7,'#ffdb82')
 c.restore()
}
function screenLight(c,shape,m,strength){
 if(m.work<.01)return
 const light=c.createLinearGradient(0,16,0,67)
 light.addColorStop(0,'rgba(110,255,219,0)')
 light.addColorStop(1,`rgba(110,255,219,${strength*m.work})`)
 path(c,shape,light)
}
function thought(c,m,accent){
 c.save()
 c.translate(130,-103)
 const pop=.95*m.ponder*(1+1.9*(1-m.ponder))
 c.scale(pop,pop)
 oval(c,-55,32,4,4,accent)
 oval(c,-39,28,7,7,accent)
 path(c,'M-31 19C-56 15-52-14-34-15C-31-28-18-31-8-25C1-37 21-34 26-21C44-21 52-6 44 6C49 21 31 31 19 25C10 35-6 34-14 27Q-29 31-31 19',accent)
 for(let i=0;i<3;i++){
  const beat=Math.max(0,sin((m.dotPhase-i*.25)*tau))
  oval(c,(i-1)*19,2-9*beat,5.5,5.5,'#131c23')
 }
 c.restore()
}
function eyes(c,a,blink,color,m){
 const [gx,gy,open,,,,,smile]=a
 c.save()
 c.translate(gx,gy*.7)
 pair(c,side=>{
  c.translate(44,0)
  const h=open*(1-blink)
  if(h<.16){
   const arch=smile>.7?-27:13
   path(c,'M-16 0 Q0 '+arch+' 16 0',null,color,8)
   return
  }
  if(smile<-.35){
   path(c,side>0?'M-15-27Q-4-18 12-17':'M-14-32Q-1-24 12-21',null,color,5)
   c.rotate(.20);c.translate(0,5)
  }
  c.rotate(.18*m.work)
  const height=(smile<-.35?31:46)*h
  const shape=new Path2D()
  const width=13+2*m.listen
  shape.roundRect(-width,-height/2,width*2,height,width)
  paint(c,shape,color)
  if(m.work>.5&&h>.56)oval(c,-width*.23,-height*.22,3.4,4,'#c9ffed')
 })
 if(smile>.82)path(c,'M-15 13Q0 16 15 13C13 35-13 35-15 13',color)
 else if(smile<-.35)path(c,'M-10 24Q0 12 10 24',null,color,5)
 else if(smile<0)oval(c,0,20,5,6,color)
 else path(c,'M-11 18 Q0 '+(18+smile*19)+' 11 18',null,color,5)
 c.restore()
}
function pip(c,a,blink,t,level,m,mint){
 const [,,,tilt,,,swing]=a
 const shell='#fff8e9',shade='#bcc7c7',orange='#ff8543'
 c.save()
 c.rotate(-tilt*.75)
 pair(c,()=>oval(c,29,98,18,12,'#a5b5ba',-.18))
 path(c,'M-42 34Q-54 62-46 83Q-39 103 0 103Q39 103 46 83Q54 62 42 34Z',shade)
 path(c,'M-44 47Q-55 94 0 94Q55 94 44 47Z',shell)
 path(c,'M-8 74H8',null,'#191e23',8)
 oval(c,5,74,3,3,orange)
 c.restore()
 c.save()
 c.translate(m.headX*.5,-20+m.headY*.5-18*m.work)
 c.rotate(m.lean*.075)
 c.save()
 c.translate(-4,-69)
 c.rotate(m.tip-tilt-.34*m.ponder+sin(t*2)*.06*(1-m.work)+m.lean*.13-m.work*m.tap*.08)
 c.scale(.84,.8)
 path(c,'M0 0Q-5-26 11-39',null,shell,7)
 path(c,'M3-29C1-53 21-59 39-57C39-39 27-24 3-29','#ec5f25')
 path(c,'M3-29C1-53 21-59 39-57Q24-38 3-29',orange)
 c.restore()
 pair(c,()=>{
  c.translate(121,2+swing*14-level*9-6*m.listen)
  c.rotate(-.07+swing*.4)
  path(c,'M-8-24H4Q20-24 20-9V9Q20 25 4 25H-8Z','#e95a22')
  path(c,'M-8-24H4Q20-24 20-9V4Q20 19 4 19H-8Z',orange)
 })
 const shellShape='M-121 0C-121-67-72-78 0-78S121-67 121 0S72 78 0 78S-121 67-121 0'
 path(c,shellShape,shade)
 c.save();c.translate(0,-7)
 path(c,shellShape,shell)
 screenLight(c,shellShape,m,.22)
 c.restore()
 c.translate(m.headX*.42,m.headY*.42)
 const screen='M-104 0Q-104-56-48-56H48Q104-56 104 0Q104 55 48 55H-48Q-104 55-104 0'
 path(c,screen,'#131c23')
 screenLight(c,screen,m,.37)
 path(c,'M-101-20Q-94-56-48-56H48Q94-56 101-20Q89-49 48-49H-48Q-89-49-101-20','#081015')
 pair(c,()=>{
  path(c,'M70 16h9',null,orange,5)
 })
 eyes(c,a,blink,mint,m)
 c.restore()
 c.rotate(-tilt*.75)
 keyboard(c,m,mint)
 pair(c,side=>{
  const raised=side<0?m.wait:0
  const x=68+92*raised+49*m.joy-12*m.listen
  const y=73+sin(t*2+side)*3-136*raised-34*m.joy-11*m.listen
  c.translate(...pawPosition(m,side,x,y))
  c.rotate(swing*.76-.4-level*.6+raised*(.7+m.wave)+m.work*(.81-side*m.tap*.22)+1.35*m.joy)
  const pressure=m.work*Math.max(0,side*m.tap)
  c.scale(1+.3*raised+.24*m.work+.16*pressure,1+.15*raised-.04*m.work-.06*pressure)
  const mitt='M0-22C10-22 15-12 15 1Q15 20 0 21Q-15 20-15 1C-15-12-10-22 0-22'
  path(c,mitt,shade,m.work>.5?'#374553':shade,2+m.work*1.5)
  c.translate(0,-2)
  path(c,mitt,shell,shade,.8+m.work)
  if(raised>.01)oval(c,-13,6,8*raised,11*raised,shell,-.48)
 })
 laptop(c,m,mint,false)
}
function tuck(c,a,blink,t,level,m){
 const [gx,gy,open,tilt,,,swing,smile]=a
 const coat='#ff8b43',shade='#e3612e',cream='#fff2d6',ink='#32202a',scarf='#58d9cb',fold='#21acaa'
 c.save()
 c.translate(-12,0)
 c.rotate(-tilt*.72)
 c.save()
 c.translate(40,85)
 c.rotate(.02+(sin(t*2.1)*.055+sin(t*1.1)*.045)*(1-m.work)+m.lean*.16+swing*.17-level*.31+m.wag-.04*m.work*m.tap)
 const tail='M-16-3C-9-61 58-22 106-98Q122-116 123-92C136-4 79 45-16-3'
 path(c,tail,coat)
 c.clip(new Path2D(tail))
 path(c,'M-20-10Q64 37 123-46V45H-20Z','#eb632f')
 path(c,'M64-100L72-46L87-51L82-30L101-37L103-13L145-8V-118Z',cream)
 c.restore()
 pair(c,()=>oval(c,27,102,20,11,'#563039',-.08))
 path(c,'M-37 24C-59 62-67 100 0 102C67 100 59 62 37 24Z',shade)
 path(c,'M-24 46Q0 37 24 46Q36 92 0 98Q-36 92-24 46',cream)
 c.save()
 c.translate(-32,49-16*m.work);c.rotate((sin(t*2)*(1-m.work)+m.lean)*.07-level*.2+.16*m.joy)
 path(c,'M0 2Q-43-8-68 24L-47 23L-49 38Q-13 36 0 2',fold)
 path(c,'M0 2Q-43-8-68 24L-47 23Q-15 12 0 2',scarf)
 c.restore()
 c.save()
 c.translate(0,-23*m.work)
 path(c,'M-60 31Q0 43 60 31L47 56Q16 60-7 74Q-50 60-60 31',fold)
 path(c,'M-60 31Q0 43 60 31L50 51Q16 54-7 67Q-50 57-60 31',scarf)
 c.restore()
 function frontPaw(side){
  const raised=side<0?m.wait:0
  const reach=45+(98+7*m.wave)*raised+37*m.joy-27*m.listen
  const height=78+swing*6-level*7-68*raised-32*m.joy-12*m.listen
  const [x,y]=pawPosition(m,side,reach,height,5)
  return {x,y,raised}
 }
 keyboard(c,m,scarf)
 pair(c,side=>{
  const {x,y,raised}=frontPaw(side)
  const arm=new Path2D()
  arm.moveTo(37+22*raised,54-36*raised-20*m.work)
  arm.quadraticCurveTo(44+77*raised+23*m.work+19*m.joy,66-35*m.work,x,y)
  paint(c,arm,null,shade,29)
  paint(c,arm,null,coat,26)
 })
 c.restore()
 c.save()
 c.translate(-13+m.headX*.62,-15+m.headY*.55-21*m.work)
 c.rotate(m.lean*.063)
 pair(c,side=>{
  c.translate(63,-29)
  c.scale(.98,.91)
  const twitch=side<0?m.leftEar:m.rightEar
  const perk=level*(.15+side*.09)+side*.24*m.listen
  c.rotate(.03+swing*.85-perk-side*m.headX*.012+twitch+side*.16*m.wait-.07*side*m.work*m.tap)
  path(c,'M-46-13Q-35-49 13-89C23-97 32-91 34-82Q44-41 25 16Z',coat)
  path(c,'M-23-21Q-8-48 14-68Q26-73 24-34L18-5Z',ink)
  path(c,'M-16-16L8-42L9-30L21-35L17-11Z','#fcaa7f')
 })
 const head='M-100-6C-98-49-55-67 0-67C55-67 98-49 100-6Q106 12 119 19L103 23L110 32C66 75-66 75-110 32L-103 23L-119 19Q-106 12-100-6'
 path(c,'M70 53Q96 44 110 32L103 23L119 19',null,'#000',7)
 path(c,head,coat)
 c.save()
 c.clip(new Path2D(head))
 path(c,'M-122 25Q-68-3-23 23Q0 6 23 23Q68-3 122 25V71H-122Z',cream)
 screenLight(c,head,m,.25)
 c.restore()
 c.translate(gx*.67,gy*(.61-.3*m.ponder))
 pair(c,side=>{
  const h=open*(1-blink)
  if(h<.16){
   path(c,smile>.8?'M28-3Q42-26 56-3':'M28-8Q42 4 56-8',null,ink,7)
  }else{
   const eyeY=-7-7*m.ponder-4*m.work-3*m.listen
   oval(c,43,eyeY,10.5+.75*m.work+2*m.listen,(18+.5*m.work)*h,ink,m.work*.22)
   if(h>.5)oval(c,43+side*(7*m.ponder-3),eyeY-7*h,3.2,3.2,cream)
   if(smile<-.35)path(c,side>0?'M32-33L52-26':'M32-36L52-31',null,ink,5)
  }
  oval(c,71,29,10,4.5,'#ffab83',-.1)
 })
 path(c,'M-8 17Q0 15 8 17Q13 19 3 26Q0 28-3 26Q-13 19-8 17',ink)
 if(smile>.8){
  path(c,'M-13 32H13Q11 49 0 49Q-11 49-13 32',ink)
  path(c,'M-8 45Q0 39 8 45Q0 53-8 45','#fc9285')
 }
 else if(smile<-.35)path(c,'M-9 40Q0 32 9 40',null,ink,4)
 else if(smile<0)oval(c,0,35,4,5,ink)
 else path(c,'M-8 32Q0 '+(33+smile*11)+' 8 32',null,ink,3.5)
 c.restore()
 c.translate(-12,0)
 c.rotate(-tilt*.72)
 pair(c,side=>{
  const {x,y,raised}=frontPaw(side)
  c.translate(x,y)
  c.scale(1+.08*m.work*Math.max(0,side*m.tap),1)
  c.rotate(raised*(.46+m.wave)+m.work*(.22-side*m.tap*.2))
  oval(c,0,0,14+raised*8+4*m.work,13+raised*9+2*m.work,ink,0,m.work>.01?coat:null,2*m.work)
  if(raised>.01){
   oval(c,0,5,10*raised,8*raised,'#fcaa7f')
   for(let i=-1;i<=1;i++)oval(c,i*10,-10+4*i*i,3*raised,4*raised,'#fcaa7f',i*.4)
  }
 })
 laptop(c,m,scarf,true)
}
function label(c,text,y,size,color='#f7f8fa',weight=500,x=233){
 c.font=weight+' '+size+'px -apple-system,BlinkMacSystemFont,"Helvetica Neue",Arial,sans-serif'
 c.fillStyle=color
 c.fillText(text,x,y)
}
function tipAngle(a,level){
 const [gx,,,tilt,,,swing]=a
 return tilt+gx*.015+swing*.36-level*.43
}
function settled(state,level,a=poses[state]){
 return {
  headX:a[0],headY:a[1],tip:tipAngle(a,level),tipSpeed:0,
  listen:Number(state===1),ponder:Number(state===2),work:Number(state===3),wait:Number(state===4),
  shadow:Number(state!==1&&state!==8),drift:state===8?.16:state===7?.4:1,
  opacity:state===8?.38:state===7?.54:1,
  dotPhase:0,tap:0,lean:0,clack:0,wave:0,wag:0,leftEar:0,rightEar:0,squash:0,joy:Number(state===5)
 }
}
// The firmware samples the same gestures without the browser's head spring.
const gestureSeconds=.8,focusSeconds=.48,thoughtCycleSeconds=1.28
function gesture(m,a,state,elapsed,direction){
 const t=Math.max(0,Math.min(1,elapsed/gestureSeconds))
 const arch=sin(Math.PI*t)
 if(state===0){
  const focus=direction*10
  const gaze=easeInOut(t*6)-easeInOut((t-.65)*5)
  const turn=easeInOut((t-.08)*4)-easeInOut((t-.72)*3.6)
  a[0]+=focus*gaze
  a[1]-=Math.abs(focus)*gaze*.28
  a[3]+=focus*.007*turn
  const flick=.24*sin(t*2*tau)*arch
  m.leftEar=direction<0?flick:0
  m.rightEar=direction>0?flick:0
  m.wag=-focus*.014*arch
  return poses[state][0]+focus*turn
 }else if(state===2){
  m.dotPhase=t
  a[0]+=4*arch
  a[1]-=2*arch
  a[3]-=.04*arch
  m.leftEar=.15*sin(t*tau)*arch
  m.wag=-.08*arch
 }else if(state===4){
  m.wave=.48*sin(2*tau*t)*arch
  m.wag=-.13*arch
  a[4]-=4*arch
 }else if(state===5){
  const spring=sin(2*tau*t)*(1-t)**2
  m.squash=.07*spring
  m.joy=easeInOut((t-.08)*4)-easeInOut((t-.56)*2.4)
  m.wag=-.23*sin(tau*t)*arch
  a[4]+=10*spring-7*m.joy
 }
 return a[0]
}
function initialFrame(state,base,level=0,elapsed=0){
 const a=base.slice(),m=settled(state,level,a)
 if(state===3)typing(m,a,0)
 m.headX=gesture(m,a,state,elapsed,1)
 m.headY=a[1]
 m.tip=tipAngle(a,level)
 return {pose:a,movement:m}
}
function transitionFrame(state,progress,from,base=poses[state]){
 const {pose:a,movement:m}=initialFrame(state,base)
 const body=easeInOut((progress-.08)/.92)
 const gaze=easeInOut(progress*(state===8?1.25:state===5?1.45:1.85))
 const reveal=easeInOut(progress)
 const reach=easeInOut((progress-.18)/.82)
 const release=easeInOut(progress*1.35)
 const pulse=4*body*(1-body)
 const mix=(start,end,t)=>start*(1-t)+end*t
 for(let i=0;i<a.length;i++){
  const leads=i<3||i===7&&state===5
  a[i]=mix(from.pose[i],a[i],leads?gaze:body)
 }
 for(const key of Object.keys(m)){
  let timing=body
  if(key==='work'||key==='ponder')timing=m[key]?reveal:release
  if(key==='wait')timing=m[key]?reach:release
  m[key]=mix(from.movement[key],m[key],timing)
 }
 // Finish a visible clack without triggering the next one on the way down.
 if(from.movement.clack>clackImpact){
  const clack=from.movement.clack+progress*2
  m.clack=clack<1?clack:0
 }
 if(state===2){
  m.leftEar-=.16*pulse
 }else if(state===3){
  a[4]-=4*pulse
  m.tip+=.2*pulse
  m.wag-=.11*pulse
 }else if(state===4){
  m.wave-=.3*pulse
  m.wag+=.12*pulse
 }else if(state===8){
  a[4]+=3*pulse
  m.tip+=.12*pulse
 }else if(state===1){
  m.tip-=.18*pulse
  m.leftEar-=.12*pulse
  m.rightEar-=.12*pulse
 }
 return {pose:a,movement:m}
}
function drawTransition(context,who,state,progress){
 const {pose,movement}=transitionFrame(state,progress,{pose:poses[0],movement:settled(0,0)})
 draw(context,who,state,'home',null,pose,0,0,0,1,movement)
}
function drawButtonGuides(c,mode){
 const mic=new Path2D('M-3.05 -5 A3.05 3.05 0 0 1 3.05 -5 V-.45 A3.05 3.05 0 0 1 -3.05 -.45 Z M-5.85 -.55 A5.85 5.85 0 0 0 5.85 -.55 M0 5.45V8.3 M-2.35 8.3 H2.35')
 for(const upper of [true,false]){
  const angle=(upper?-34:34)*Math.PI/180
  const color=upper?'#ffb674':'#79f2db'
  const active=mode===(upper?'power':'recording')
  const ink=active?color:'#c2cacf'
  c.save()
  c.translate(233,233)
  c.rotate(angle)
  c.globalAlpha=mode===(upper?'recording':'power')?.43:1
  c.lineCap=c.lineJoin='round'
  const span=58
  const fade=c.createLinearGradient(0,-span,0,span)
  const shoulder=active?'ec':'a6',edge=active?'80':'41'
  for(const [stop,alpha] of [[0,'00'],[.15,edge],[.35,shoulder],[.5,active?'ff':'bd'],[.65,shoulder],[.85,edge],[1,'00']]){
   fade.addColorStop(stop,ink+alpha)
  }
  c.strokeStyle=fade
  c.lineWidth=active?1.6:1.2
  c.beginPath()
  for(let i=-160;i<=160;i++){
   const t=i/160,y=t*span
   const x=Math.sqrt(233*233-y*y)-28*Math.pow(1-t*t,3)
   c.lineTo(x,y)
  }
  c.stroke()
  c.translate(219,0)
  c.rotate(-angle)
  c.strokeStyle=active?color:'#d2d8db'
  c.lineWidth=upper?1.7:1.6
  if(upper){
   c.beginPath()
   c.arc(0,1,6.4,-.3*Math.PI,1.3*Math.PI)
   c.moveTo(0,-7.5)
   c.lineTo(0,0)
   c.stroke()
  }else c.stroke(mic)
  c.restore()
 }
}
function draw(c,who,state,view,session,a,t,blink,level,alpha,m){
 c.save()
 c.fillStyle='#000';c.fillRect(0,0,466,466)
 c.lineCap='round';c.lineJoin='round';c.textAlign='center'
 const {accent,draw:drawCompanion}=companions[who]
 const waiting=state===4,down=state===7,sleep=state===8
 const hasTallEars=drawCompanion===tuck
 const sample=session&&!session.live
 const offset=sample?drawSampleMenu(c,session,accent):0
 if(offset){
  if(Math.abs(offset)===face.height){c.restore();return}
  c.translate(0,offset)
 }
 c.save()
 c.translate(233,218)
 const breath=sin(t*1.86),drift=m.drift*(1-m.work)
 const height=a[4]+breath*drift*3
 if(m.ponder>.01)thought(c,m,accent)
 c.translate((hasTallEars?-22:-41)*m.ponder,0)
 if(m.shadow>0){
  const radius=(63+height*.6)*m.shadow
  oval(c,hasTallEars?-13:0,120,radius,6*m.shadow,'#111519')
  oval(c,hasTallEars?-13:0,120,radius*.72,3*m.shadow,'#202428')
 }
 c.translate(0,height)
 c.rotate(a[3]+sin(t*.98)*.022*drift)
 c.scale(a[5]+level*.025+m.squash,a[5]+breath*drift*.011+level*.052-m.squash)
 drawCompanion(c,a,blink,t,level,m,accent)
 if(m.joy>.01){
  const xs=hasTallEars?[-152,-142,-25,13,118,145]:[-151,-115,-67,76,119,154]
  for(let i=0;i<6;i++)star(c,xs[i],[-58,-90,-108,-116,-87,-49][i]-10*m.joy,(i%2?7:12)*m.joy,i%2?'#ffdd91':'#ebffff')
 }
 c.restore()
 if(alpha<1){
  c.fillStyle='rgba(0,0,0,'+(1-alpha)+')'
  c.fillRect(0,0,466,466)
 }
 const showGuides=sample?!offset&&!panelOffset(view):session?.guides
 if(showGuides){
  if(sample&&(view==='blank'||powerPressedAt!==undefined))drawButtonGuides(c,'power')
  else if(!sleep)drawButtonGuides(c,state===1?'recording':'rest')
 }
 if(sleep||!session){c.restore();return}
 if(!session.live)drawSampleStatus(c,session,down)
 if(state===1){
  const meter=paused&&!session.live?sampleAmplitude():level
  for(let i=-12;i<=12;i++){
   const amp=2+meter*(15+11*cos(i*2+t*13))*(1-Math.abs(i)/14)
   path(c,'M'+(233+i*8)+' '+(366-amp)+'v'+amp*2,null,accent,4)
  }
  if(session.transcript){
   oval(c,97,404,6,6,'#ff7256')
   drawTranscript(c,session.transcript,false)
  }else{
   oval(c,167,408,6,6,'#ff7256')
   label(c,'Listening',415,21,'#fff',550)
  }
 }else{
  const color=state===6?'#ff9e8a':waiting?'#ffd092':down?'#bac1c7':state===0?'#f5f6f6':accent
  const question=waiting&&!session.approval&&session.agent==='Codex'
  if(question||state===6){
   const y=(hasTallEars?101:127)+sin(t*2)*3
   c.save()
   if(!hasTallEars)c.translate(-113,0)
   label(c,question?'?':'!',y,29,color,600)
   c.restore()
  }
  if(session.live){
   label(c,session.caption,378,27,color,560)
   label(c,session.subtitle,410,19,'#aeb9c2')
  }else drawSampleCaption(c,session,view,down,color)
 }
 c.restore()
}
const entrySeconds=[.2,.1,.2,.25,.2,.3,.2,.2,.6]
let who=0, state=0, current=0,view='home',frameId,last
let paused=matchMedia('(prefers-reduced-motion: reduce)').matches, faceInViewport=true, clock=0
let pose=poses[0].slice(),nextBlink=2.7,glanceAt=1,voice=0,transition,loopStart=0,blink=0
let movement=settled(state,0),lastGlance=-2,ear=1,phase=0
let tappedAt=-1
function reactToTap(clientX){
 if(paused)return
 tappedAt=clock
 if(state!==0)return
 const bounds=face.getBoundingClientRect()
 ear=clientX===undefined?-ear:clientX<bounds.left+bounds.width/2?-1:1
 const pipBlink=who===0
 if(pipBlink)nextBlink=clock+.09
 else nextBlink=Math.max(nextBlink,clock+gestureSeconds)
 lastGlance=clock+(pipBlink?.18:0)
 glanceAt=lastGlance+glanceDelay(state)
}
function browserPose(i){
 return i===0&&sessions[current]?.content?contentPose:poses[i]
}
function change(i,panel='home'){
 if(i!==state){
  transition=paused?null:{pose:displayPose(),movement,blink}
  tappedAt=-1
  const {tempo}=companions[who]
  const hold=i===5?gestureSeconds/2:0
  loopStart=clock+(paused?-hold/tempo:entrySeconds[i])
  lastGlance=loopStart+(i===0?focusSeconds/tempo:0)
  glanceAt=loopStart+glanceDelay(i)
  nextBlink=Math.max(nextBlink,loopStart+gestureSeconds)
  if(paused){
   blink=0
   voice=i===1?.52:0
   const frame=initialFrame(i,browserPose(i),voice,hold)
   pose=frame.pose
   movement=frame.movement
  }
 }
 state=i;view=panel
 ui()
}
function displayPose(){
 const age=clock-tappedAt
 if(age>=.4)return pose
 const frame=pose.slice()
 frame[4]+=(state===0?12:6)*sin(27*age)*Math.exp(-9*age)
 return frame
}
function render(){
 const volume=voice*movement.listen
 draw(ctx,who,state,view,sessions[current],displayPose(),phase,blink,volume,movement.opacity,movement)
}
function glanceDelay(i){
 const {tempo}=companions[who]
 if(i===4)return (5+Math.random()*4)/tempo
 return (1.8+Math.random()*3)/tempo
}
function glance(){
 lastGlance=clock
 ear=Math.random()<.5?-1:1
 glanceAt=clock+glanceDelay(state)
}
function animate(dt){
 if(transition){
  const progress=1+(clock-loopStart)/entrySeconds[state]
  const frame=transitionFrame(state,progress,transition,browserPose(state))
  pose=frame.pose
  movement=frame.movement
  blink=transition.blink*(1-easeInOut(progress*2))
  if(progress<1)return
  transition=null
 }
 const m=movement,rate=companions[who].tempo,age=(clock-loopStart)*rate
 if(clock>nextBlink+.11)nextBlink=clock+(Math.random()<.1?.24:(2.4+Math.random()*3.9)/rate)
 blink=Math.max(0,1-Math.abs(clock-nextBlink)/.092)
 if(clock>glanceAt&&(state===0||state===4))glance()
 const since=state===2?age%thoughtCycleSeconds:(clock-lastGlance)*rate
 const target=browserPose(state).slice()
 if(state===3)typing(m,target,age/typingCycleSeconds%1)
 m.squash=state<7?sin(age*14)*Math.exp(-age*4)*.04:0
 m.wave=m.wag=m.leftEar=m.rightEar=0
 const headX=gesture(m,target,state,since,ear)
 if(state===5&&sessions[current]?.step==='done'){
  const relax=easeInOut((age-gestureSeconds)/gestureSeconds)
  for(let i=0;i<target.length;i++)target[i]+=(contentPose[i]-target[i])*relax
  if(who===0)target[3]-=.13*m.joy
  else{
   m.leftEar=-.11*m.joy
   m.rightEar=-.20*m.joy
   m.wag-=.14*m.joy
  }
 }
 if(state===6)target[3]+=sin(age*18)*.18*Math.exp(-age*3)
 const ease=1-Math.exp(-dt*rate*13),eyeEase=1-Math.exp(-dt*31)
 for(let i=0;i<pose.length;i++)pose[i]+=(target[i]-pose[i])*(i<3?eyeEase:ease)
 m.headX+=(headX-m.headX)*ease
 m.headY+=(pose[1]-m.headY)*ease
 const goal=tipAngle(pose,state===1?voice:0)
 m.tipSpeed+=((goal-m.tip)*460-19*m.tipSpeed)*dt
 m.tip+=m.tipSpeed*dt
}
function tick(now){
 const dt=last===undefined?0:Math.min(.05,(now-last)*.001)
 last=now;clock+=dt
 phase+=dt*companions[who].tempo*(state===8?.15:state===7?.45:1)
 const amplitude=sampleAmplitude()
 voice+=(amplitude-voice)*(1-Math.exp(-dt*(amplitude>voice?35:12)))
 animate(dt)
 render()
 frameId=requestAnimationFrame(tick)
}
function motion(){
 cancelAnimationFrame(frameId)
 last=undefined
 if(!paused&&faceInViewport&&!$('#simulator').hidden&&!document.hidden)frameId=requestAnimationFrame(tick)
}
$('#pause').onclick=()=>{paused=!paused;ui();motion()}
document.addEventListener('visibilitychange',motion)
function choose(id,i=state,panel=view){
 who=(id+companions.length)%companions.length
 change(i,panel)
}
