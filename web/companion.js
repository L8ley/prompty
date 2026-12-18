'use strict'
const $=s=>document.querySelector(s)
const face=$('#face'), ctx=face.getContext('2d')
const companions=[
 {
  name:'Pip',draw:pip,accent:'#76f7df',tempo:1,
  description:'A curious desk bot. His eyes move first. The little orange sprout catches up a beat later.'
 },
 {
  name:'Tuck',draw:tuck,accent:'#ffbf68',tempo:1.2,
  description:'A fox with a sea-green scarf. His tail gives him away when he gets excited.'
 }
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
function easeInOut(t){
 const x=Math.max(0,Math.min(1,t))
 return x*x*(3-2*x)
}
const typingCycleSeconds=1.6,keysPerBurst=3,keyX=92
function typing(m,a,cycle){
 const beat=cycle*2*(keysPerBurst+1)
 const stroke=beat%(keysPerBurst+1)
 const keys=Math.min(keysPerBurst,stroke)
 m.tap=stroke<keysPerBurst?sin(stroke*Math.PI)*(cycle<.5?1:-1):0
 m.keys=(cycle<.5?0:keysPerBurst)+Math.round(keys)
 // Hold the centered gaze through the firmware's blink between bursts.
 const gaze=keys+(cycle<.5?-keysPerBurst:0)
 const rewind=cycle>.5?2*keysPerBurst*easeInOut(stroke-keysPerBurst):0
 a[0]+=3*(gaze-rewind)
 a[1]+=Math.abs(m.tap)*2
}
function pawPosition(m,side,x,y,offset=0){
 const reach=side*m.tap
 const lift=reach>0?reach*13:reach*10
 return [x+(keyX-3*Math.abs(reach)-x)*m.work,y+(65+offset+lift-y)*m.work]
}
function laptop(c,m,accent){
 if(m.work<.01)return
 c.save()
 c.translate(0,114)
 c.scale(m.work,m.work)
 pair(c,side=>{
  const press=Math.max(0,side*m.tap)
  c.translate(keyX,press*4)
  path(c,'M-22 -9V-17Q-22 -21-18 -21H16Q20 -21 20 -17V-9Z','#4a5968')
  path(c,'M-18 -21H16',null,press>.8?accent:'#96a7b6',5)
  if(press>.7){
   const rays='M31 -27l6 -6M35 -18h9'
   path(c,rays,null,'#101820',7)
   path(c,rays,null,accent,4)
  }
 })
 path(c,'M-65 -5L-72 -58Q-73 -69-62 -69H62Q73 -69 72 -58L65 -5Z','#1d2a37','#8398aa',3.5)
 path(c,'M-50 -50l10 9-10 9',null,accent,5)
 path(c,'M-26 -49H-4M26 -49H42',null,'#a4b8c9',5)
 path(c,'M6 -49H16',null,'#ff9d60',5)
 const x=-26+m.keys*10
 if(m.keys)path(c,'M-26 -30H'+x,null,accent,5)
 path(c,'M'+(x+9)+' -36v12',null,'#fff8e9',4)
 path(c,'M-121 -10H121Q118 1 106 1H-106Q-118 1-121 -10','#adc0cf')
 path(c,'M-25 -10H25L21 -5H-21Z','#536779')
 c.restore()
}
function thought(c,m,accent){
 c.save()
 c.translate(130,-103)
 c.scale(.95*m.ponder,.95*m.ponder)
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
 c.translate(m.headX*.5,-20+m.headY*.5)
 c.save()
 c.translate(-4,-69)
 c.rotate(m.tip-tilt-.34*m.ponder+sin(t*2)*.06-m.work*m.tap*.08)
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
 c.restore()
 c.translate(m.headX*.42,m.headY*.42)
 path(c,'M-104 0Q-104-56-48-56H48Q104-56 104 0Q104 55 48 55H-48Q-104 55-104 0','#131c23')
 path(c,'M-101-20Q-94-56-48-56H48Q94-56 101-20Q89-49 48-49H-48Q-89-49-101-20','#081015')
 pair(c,()=>{
  path(c,'M70 16h9',null,orange,5)
 })
 eyes(c,a,blink,mint,m)
 c.restore()
 c.rotate(-tilt*.75)
 pair(c,side=>{
  const raised=side<0?m.wait:0
  const x=68+92*raised+49*m.joy-12*m.listen
  const y=73+sin(t*2+side)*3-136*raised-34*m.joy-11*m.listen
  c.translate(...pawPosition(m,side,x,y))
  c.rotate(swing*.76-.4-level*.6+raised*(.7+m.wave)+m.work*(.7-side*m.tap*.2)+1.35*m.joy)
  c.scale(1+.3*raised+.15*m.work,1+.15*raised)
  const mitt='M0-22C10-22 15-12 15 1Q15 20 0 21Q-15 20-15 1C-15-12-10-22 0-22'
  path(c,mitt,shade,shade,2)
  c.translate(0,-2)
  path(c,mitt,shell,shade,.8+m.work)
  if(raised>.01)oval(c,-13,6,8*raised,11*raised,shell,-.48)
 })
 laptop(c,m,mint)
}
function tuck(c,a,blink,t,level,m){
 const [gx,gy,open,tilt,,,swing,smile]=a
 const coat='#ff8b43',shade='#e3612e',cream='#fff2d6',ink='#32202a',scarf='#58d9cb',fold='#21acaa'
 c.save()
 c.translate(-12,0)
 c.rotate(-tilt*.72)
 c.save()
 c.translate(40,85)
 c.rotate(.02+sin(t*2.1)*.055+sin(t*1.1)*.045+swing*.17-level*.31+m.wag-.04*m.work*m.tap)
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
 c.translate(-32,49);c.rotate(sin(t*2)*.07-level*.2+.16*m.joy)
 path(c,'M0 2Q-43-8-68 24L-47 23L-49 38Q-13 36 0 2',fold)
 path(c,'M0 2Q-43-8-68 24L-47 23Q-15 12 0 2',scarf)
 c.restore()
 path(c,'M-60 31Q0 43 60 31L47 56Q16 60-7 74Q-50 60-60 31',fold)
 path(c,'M-60 31Q0 43 60 31L50 51Q16 54-7 67Q-50 57-60 31',scarf)
 function frontPaw(side){
  const raised=side<0?m.wait:0
  const reach=45+(98+7*m.wave)*raised+37*m.joy-27*m.listen
  const height=78+swing*6-level*7-68*raised-32*m.joy-12*m.listen
  const [x,y]=pawPosition(m,side,reach,height,10)
  return {x,y,raised}
 }
 pair(c,side=>{
  const {x,y,raised}=frontPaw(side)
  const arm=new Path2D()
  arm.moveTo(37+22*raised,54-36*raised)
  arm.quadraticCurveTo(44+77*raised+29*m.work+19*m.joy,66-11*m.work,x,y)
  paint(c,arm,null,shade,29)
  paint(c,arm,null,coat,26)
 })
 c.restore()
 c.save()
 c.translate(-13+m.headX*.62,-15+m.headY*.55)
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
 c.restore()
 c.translate(gx*.67,gy*(.61-.3*m.ponder))
 pair(c,side=>{
  const h=open*(1-blink)
  if(h<.16){
   path(c,smile>.8?'M28-3Q42-26 56-3':'M28-8Q42 4 56-8',null,ink,7)
  }else{
   const eyeY=-7-7*m.ponder-4*m.work-3*m.listen
   oval(c,43,eyeY,10.5+2*m.listen,18*h,ink,m.work*.22)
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
  c.rotate(raised*(.46+m.wave)+m.work*(.22-side*m.tap*.2))
  oval(c,0,0,14+raised*8+2*m.work,13+raised*9+2*m.work,ink)
  if(raised>.01){
   oval(c,0,5,10*raised,8*raised,'#fcaa7f')
   for(let i=-1;i<=1;i++)oval(c,i*10,-10+4*i*i,3*raised,4*raised,'#fcaa7f',i*.4)
  }
 })
 laptop(c,m,scarf)
}
function label(c,text,y,size,color='#f7f8fa',weight=500){
 c.font=weight+' '+size+'px -apple-system,BlinkMacSystemFont,"Helvetica Neue",Arial,sans-serif'
 c.fillStyle=color
 c.fillText(text,233,y)
}
function status(c,offline){
 c.save();c.translate(198,42)
 const ink=offline?'#faac88':'#b5c0c6'
 path(c,'M-7-6L7 6L0 12V-12L7-6L-7 6',null,ink,2.7)
 if(offline)path(c,'M-14-10L12 13',null,ink,3.7)
 const p=new Path2D();p.roundRect(44,-6,32,16,4);paint(c,p,null,ink,2)
 c.fillStyle=ink;c.fillRect(48,-2,19,8);c.fillRect(79,-2,2,8)
 c.restore()
}
function tipAngle(a,level){
 const [gx,,,tilt,,,swing]=a
 return tilt+gx*.015+swing*.36-level*.43
}
function settled(state,level){
 const a=poses[state]
 return {
  headX:a[0],headY:a[1],tip:tipAngle(a,level),tipSpeed:0,
  listen:Number(state===1),ponder:Number(state===2),work:Number(state===3),wait:Number(state===4),
  dotPhase:0,tap:0,keys:keysPerBurst,wave:0,wag:0,leftEar:0,rightEar:0,squash:0,joy:Number(state===5)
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
function draw(c,who,state,view,session,a,t,blink,level,alpha=1,m=settled(state,level)){
 c.save()
 c.fillStyle='#000';c.fillRect(0,0,466,466)
 c.lineCap='round';c.lineJoin='round';c.textAlign='center'
 const {accent,draw:drawCompanion}=companions[who]
 const waiting=state===4,down=state===7,sleep=state===8
 const hasTallEars=drawCompanion===tuck
 if(view==='list'){
  status(c,down)
  label(c,'Sessions',92,28)
  sessions.forEach((item,i)=>{
   const y=150+i*84,on=session===item
   if(on){const p=new Path2D();p.roundRect(62,y-41,342,80,40);paint(c,p,'#182324')}
   oval(c,102,y,6,6,[accent,'#ffbf69','#b6a0fd'][i])
   label(c,item.name,y-2,23,on?'#fff':'#dce0e0',550)
   label(c,item.project+'  /  '+item.agent,y+23,18,'#a9b4bc')
  })
  path(c,'M223 395l10 10 10-10',null,'#9eaab3',3)
  c.restore();return
 }
 const detail=['question','approval','detail'].includes(view)
 c.save()
 c.translate(233,detail?148:218)
 if(detail)c.scale(.53,.53)
 const breath=sin(t*1.86),drift=(sleep?.16:down?.4:1)*(1-m.work)
 const height=a[4]+breath*drift*3
 if(m.ponder>.01)thought(c,m,accent)
 c.translate((hasTallEars?-22:-41)*m.ponder,0)
 if(!sleep&&!detail&&state!==1){
  const radius=63+height*.6
  oval(c,hasTallEars?-13:0,120,radius,6,'#111519')
  oval(c,hasTallEars?-13:0,120,radius*.72,3,'#202428')
 }
 c.translate(0,height)
 c.rotate(a[3]+sin(t*.98)*.022*drift)
 c.scale(a[5]+level*.025+m.squash,a[5]+breath*drift*.011+level*.052-m.squash)
 drawCompanion(c,a,blink,t,level,m,accent)
 if(state===5&&m.joy>.01){
  const xs=hasTallEars?[-152,-142,-25,13,118,145]:[-151,-115,-67,76,119,154]
  for(let i=0;i<6;i++)star(c,xs[i],[-58,-90,-108,-116,-87,-49][i]-10*m.joy,(i%2?7:12)*m.joy,i%2?'#ffdd91':'#ebffff')
 }
 c.restore()
 if(alpha<1){
  c.fillStyle='rgba(0,0,0,'+(1-alpha)+')'
  c.fillRect(0,0,466,466)
 }
 if(sleep||!session){c.restore();return}
 if(!session.live)status(c,down)
 if(detail){
  label(c,session.project+'  /  '+session.agent,243,20,'#b4bdc5')
  label(c,session.name,279,29,'#fff',580)
  if(session.live){
   label(c,session.caption,328,25,accent)
  }else if(view==='question'){
   label(c,'Run the full test suite?',326,25)
   label(c,'Hold to reply',377,22,accent)
  }else if(view==='approval'){
   label(c,'Allow file changes?',324,25,'#ffca8a')
   label(c,'Review on computer',375,21,'#f0f1f2')
  }else{
   label(c,[ 'Ready','Listening','Thinking','Running tests','Input needed','Turn finished','Tests failed','Reconnecting','Sleeping'][state],326,24,state===6?'#ff9480':accent)
   label(c,down?'Host offline':'Bluetooth   ·   76%',374,18,'#a8b0ba')
  }
 }else if(state===1){
  for(let i=-12;i<=12;i++){
   const amp=2+level*(15+11*cos(i*2+t*13))*(1-Math.abs(i)/14)
   path(c,'M'+(233+i*8)+' '+(366-amp)+'v'+amp*2,null,accent,4)
  }
  oval(c,167,408,6,6,'#ff7256')
  label(c,'Listening',415,21,'#fff',550)
 }else{
  const operation={transcribe:'Transcribing',send:'Sending',sent:'Sent',queued:'Queued for next turn'}[view]
  const title=operation||(view==='permission'?'Review needed':null)||[session.name,'','Thinking','Running tests','Question ready','Turn finished','Tests failed','Reconnecting',''][state]
  const color=state===6?'#ff9e8a':waiting?'#ffd092':down?'#bac1c7':state===0?'#f5f6f6':accent
  if(waiting||state===6){
   const y=(hasTallEars?101:127)+sin(t*2)*3
   c.save()
   if(!hasTallEars)c.translate(-113,0)
   label(c,waiting?'?':'!',y,29,color,600)
   c.restore()
  }
  label(c,session.live?session.caption:title,378,27,color,560)
  const subtitle=view==='send'||view==='sent'?'Run the full suite.':session.project+'  /  '+session.agent
  label(c,session.live?session.subtitle:subtitle,410,19,'#aeb9c2')
 }
 c.restore()
}
let who=0, state=0, current=0,view='home',frameId
let paused=matchMedia('(prefers-reduced-motion: reduce)').matches, clock=0, last=0, switched=0
let pose=poses[0].slice(),nextBlink=2.7,glanceAt=1,voice=0,opacity=1
let movement=settled(state,0),lastGlance=-2,ear=1,phase=0
function change(i,panel='home'){
 if(i!==state){
  switched=clock
  lastGlance=clock+(i===0?focusSeconds/companions[who].tempo:0)
  glanceAt=clock+glanceDelay(i)
  nextBlink=Math.max(nextBlink,clock+gestureSeconds)
 }
 state=i;view=panel
 if(paused){
  pose=poses[i].slice()
  movement=settled(i,i===1?.52:0)
  opacity=state===8?.38:state===7?.54:1
 }
 ui()
}
function render(){
 const blink=paused?0:Math.max(0,1-Math.abs(clock-nextBlink)/.092)
 const volume=state===1?paused?.52:voice:0
 draw(ctx,who,state,view,sessions[current],pose,paused?1.45:phase,blink,volume,opacity,movement)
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
 const m=movement,rate=companions[who].tempo,age=(clock-switched)*rate
 if(clock>nextBlink+.11)nextBlink=clock+(Math.random()<.1?.24:(2.4+Math.random()*3.9)/rate)
 if(clock>glanceAt&&(state===0||state===4))glance()
 const since=state===2?age%thoughtCycleSeconds:(clock-lastGlance)*rate
 const target=poses[state].slice()
 if(state===3)typing(m,target,age/typingCycleSeconds%1)
 m.squash=sin(age*14)*Math.exp(-age*4)*.04
 m.wave=m.wag=m.leftEar=m.rightEar=0
 const headX=gesture(m,target,state,since,ear)
 if(state===6)target[3]+=sin(age*18)*.18*Math.exp(-age*3)
 const ease=1-Math.exp(-dt*rate*13),eyeEase=1-Math.exp(-dt*31)
 for(let i=0;i<pose.length;i++)pose[i]+=(target[i]-pose[i])*(i<3?eyeEase:ease)
 if(state!==5)m.joy*=1-ease
 m.headX+=(headX-m.headX)*ease
 m.headY+=(pose[1]-m.headY)*ease
 m.listen+=(Number(state===1)-m.listen)*ease
 m.ponder+=(Number(state===2)-m.ponder)*ease
 m.work+=(Number(state===3)-m.work)*ease
 m.wait+=(Number(state===4)-m.wait)*ease
 const goal=tipAngle(pose,state===1?voice:0)
 m.tipSpeed+=((goal-m.tip)*460-19*m.tipSpeed)*dt
 m.tip+=m.tipSpeed*dt
 opacity+=((state===8?.38:state===7?.54:1)-opacity)*(1-Math.exp(-dt*5))
}
function tick(now){
 const dt=Math.min(.05,(now-last)*.001)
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
 if(!paused&&!$('#simulator').hidden&&!document.hidden)frameId=requestAnimationFrame(tick)
}
$('#pause').onclick=()=>{paused=!paused;change(state,view);motion()}
document.addEventListener('visibilitychange',motion)
function choose(id,i=state,panel=view){
 who=(id+companions.length)%companions.length
 movement=settled(i,i===1?voice:0)
 change(i,panel)
}
