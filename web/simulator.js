'use strict'
const glyphs=[
 'M2 12Q12 -1 22 12Q12 25 2 12M15 12a3 3 0 1 1-6 0a3 3 0 1 1 6 0',
 'M3 10v4m4-8v12m5-16v20m5-15v10m4-7v4',
 'M6 12a1 1 0 1 1-2 0a1 1 0 1 1 2 0m7 0a1 1 0 1 1-2 0a1 1 0 1 1 2 0m7 0a1 1 0 1 1-2 0a1 1 0 1 1 2 0',
 'M12 2v5m0 10v5M2 12h5m10 0h5M5 5l3 3m8 8 3 3m0-14-3 3M8 16l-3 3',
 'M5 4h14q2 0 2 2v9q0 2-2 2h-6l-6 4v-4H5q-2 0-2-2V6q0-2 2-2M12 8v2m0 3v.2',
 'M3 12l6 6L21 6',
 'M12 8v5m0 3v.2M12 2a10 10 0 1 0 0 20a10 10 0 1 0 0-20',
 'M3 3l18 18M2 8q1-1 3-2m5-1q7-1 12 3M5 12q2-2 5-2m5 0 4 2M8 16q4-3 8 0M12 20v.1',
 'M20 15A9 9 0 0 1 9 3a9 9 0 1 0 11 12'
]
function drawConnection(c,offline){
 c.save();c.translate(198,42)
 const ink=offline?'#faac88':'#b5c0c6'
 path(c,'M-7-6L7 6L0 12V-12L7-6L-7 6',null,ink,2.7)
 if(offline)path(c,'M-14-10L12 13',null,ink,3.7)
 const p=new Path2D();p.roundRect(44,-6,32,16,4);paint(c,p,null,ink,2)
 c.fillStyle=ink;c.fillRect(48,-2,19,8);c.fillRect(79,-2,2,8)
 c.restore()
}

const [idle,listening,thinking,working,waiting,completed,failed,offline,sleeping]=states.keys()
const demoTask={
 project:'Beacon',name:'Fix sign-in',agent:'Codex',
 get content(){return this.step==='done'&&this.state===idle}
}
const voiceTask={id:'voice',project:'Beacon',name:'Voice capture',agent:'Codex',state:idle}
const audioTask={id:'audio',project:'Beacon',name:'Audio tests',agent:'Codex',state:waiting}
const searchTask={id:'search',project:'Orchard',name:'Search index',agent:'Claude Code',state:working}
const playground=[voiceTask,audioTask,searchTask]
let sessions=[demoTask],playgroundIndex=0
const inDemo=()=>sessions[current]===demoTask
const samplePrompt='Run the full test suite and show me which tests failed.'
const fixMs=3200,testingMs=2400,celebrationMs=1600
const transcribeMs=850,sendingMs=900,receiptMs=3500
const story={
 fix:['Fixing','sign-in.', 'Codex is fixing a bug in Beacon. Hold to steer it now or wait for the fix.'],
 question:['Run the','tests?', 'Codex has a fix. Hold the button below to answer, then release to send your reply.'],
 listen:['','Listening…',''],
 transcribe:['','Transcribing…','Your Mac turns speech into text locally. Only the final text goes to Codex.'],
 send:['Sending','reply.', '"'+samplePrompt+'"'],
 sent:['Reply','sent.', 'Codex accepted your reply in the same conversation.'],
 test:['Running','tests.', 'Codex is checking the fix. You can hold to steer it while it works.'],
 done:['Tests','passed.', 'The sign-in fix passed the full suite. Try it at your desk with a Mac and a Waveshare display.']
}
function showStory(){
 const step=state===listening?'listen':story[view]?view:demoTask.step
 const [title,emphasis,description]=story[step]
 const heading=$('#story h1')
 $('#description').textContent=step==='listen'?demoTask.transcript:description
 if(heading.dataset.step===step)return
 heading.dataset.step=step
 const em=document.createElement('em')
 em.textContent=emphasis
 const line=document.createElement('span')
 line.append(title?title+' ':'',em)
 heading.replaceChildren(line)
}
function replay(){
 clearGesture()
 clearTimeout(demoTask.progress)
 demoTask.step='fix'
 demoTask.state=working
 demoTask.transcript=''
 change(working)
 demoTask.progress=setTimeout(()=>{
  demoTask.step='question'
  demoTask.state=idle
  if(inDemo()&&!recording&&view!=='blank')change(idle,view)
 },fixMs)
}
function setMode(demo){
 clearGesture()
 slide=null
 if(demo)playgroundIndex=current
 sessions=demo?[demoTask]:playground
 current=demo?0:playgroundIndex
 $('#story').hidden=!demo
 $('#playground').hidden=demo
 for(const button of document.querySelectorAll('[data-mode]')){
  button.setAttribute('aria-pressed',(button.dataset.mode==='demo')===demo)
 }
}
$('#replay').onclick=replay
for(const button of document.querySelectorAll('[data-mode]')){
 button.onclick=()=>{
  const demo=button.dataset.mode==='demo'
  if(inDemo()===demo||recording)return
  setMode(demo)
  if(demo&&!demoTask.step)replay()
  else change(sessions[current].state)
 }
}
const portraits=document.querySelectorAll('.picker button')
const screenButtons=document.querySelectorAll('[data-panel]')
const screenNames=new Set(Array.from(screenButtons,button=>button.dataset.panel))
const sceneNames=states.map(name=>name.toLowerCase())
portraits.forEach((button,i)=>{
 button.onclick=()=>choose(i)
 button.querySelector('img').onload=()=>{if(view==='settings')render()}
})
// Keep Space available for dictation after a pointer click. Keyboard focus stays on the control.
$('main').addEventListener('click',event=>{
 if(event.detail)event.target.closest('button')?.blur()
})
const talk=$('#talk'),side=$('#side'),power=$('#power'),input=$('#audio')
const sampleWordMs=310,recordingLimitMs=120_000,holdMs=700,holdSlop=20,powerHoldMs=800
const meterRefreshMs=100
const previewWidth=242,fadeWidth=36,slideSeconds=.18,maxSlide=96
const topEdge=face.height*.21,swipe=face.height*.14
const openMs=260,closeMs=230,cancelMs=200
const rowTop=125,rowHeight=89
const slider={x:70,y:180,width:326,height:65}
const sliderLead=Math.floor(slider.width*.18),sliderSpan=slider.width-sliderLead
const minBrightness=10,maxBrightness=100,defaultBrightness=55,brightnessStep=5,battery=78
const choices=[slider.x,238].map(x=>({x,y:263,width:158,height:66}))
let recording,gestureStart,slide,powerPressedAt,previewAt=0,brightness=defaultBrightness

function drawSampleStatus(c,session,down){
 drawConnection(c,down)
 if(!down&&sessions.some(item=>item!==session&&item.state===waiting)){
  oval(c,439,233,5,5,'#ffbf69')
 }
}
function drawSessionList(c,session,accent){
 label(c,'Sessions',105,28,'#f4f7f7',560)
 c.textAlign='left'
 sessions.forEach((item,i)=>{
  const y=rowTop+rowHeight*(i+.5),on=session===item
  const color=item.state===waiting?'#ffbf69':item.state===failed?'#ff7256':'#657078'
  oval(c,75,y,5,5,color)
  label(c,item.name,y-5,24,on?accent:'#f4f7f7',560,94)
  label(c,item.project+' · '+item.agent,y+24,19.5,'#9faeb5',400,94)
  if(on)path(c,'M371 '+(y+1)+'l5 5 11-11',null,accent,2.6)
 })
 path(c,'M221 411l12 12 12-12',null,'#95a5ad',3)
}
function drawSettings(c,accent){
 path(c,'M221 53l12-12 12 12',null,'#95a5ad',3)
 const down=state===offline,ink='#c8d5d9'
 const iconX=down?91:123
 c.save();c.translate(iconX,147)
 path(c,'M-8-7L7 7L0 13V-13L7-7L-8 7',null,down?'#faac88':accent,2.4)
 if(down)path(c,'M-14-10L12 13',null,'#faac88',3)
 c.restore()
 c.textAlign='left'
 label(c,down?'Disconnected':'Connected',155,22,ink,400,iconX+22)
 const gauge=new Path2D()
 gauge.roundRect(268,138,34,18,4)
 paint(c,gauge,null,ink,1.2)
 c.save();c.clip(gauge)
 c.fillRect(268,138,34*battery/100,18)
 c.restore()
 label(c,battery+'%',155,22,ink,400,313)

 const bar=new Path2D()
 bar.roundRect(slider.x,slider.y,slider.width,slider.height,slider.height/2)
 paint(c,bar,'#161f23')
 c.save();c.clip(bar)
 c.fillStyle=accent
 c.fillRect(slider.x,slider.y,sliderLead+sliderSpan*brightness/maxBrightness,slider.height)
 c.translate(slider.x+37,slider.y+slider.height/2)
 oval(c,0,0,6.8,6.8,null,0,'#0b1517',2.4)
 path(c,'M0-15v2.8M0 15v-2.8M-15 0h2.8M15 0h-2.8M-11-11l1.8 1.8M11 11l-1.8-1.8M-11 11l1.8-1.8M11-11l-1.8 1.8',null,'#0b1517',2.4)
 c.restore()

 choices.forEach(({x,y,width,height},i)=>{
  const selected=who===i,button=new Path2D()
  button.roundRect(x,y,width,height,height/2)
  paint(c,button,selected?'#142324':'#151b20',selected?accent:null,2)
  const image=portraits[i].querySelector('img')
  const start=x+(i===0?40:31)
  if(image.naturalWidth)c.drawImage(image,start,y+14,38,38)
  label(c,companions[i].name,y+41,24,'#f4f7f7',400,start+46)
 })
}
function panelOffset(panel){
 return panel==='settings'?face.height:panel==='list'?-face.height:0
}
function menuOffset(){
 if(gestureStart?.axis==='vertical')return gestureStart.offset
 const target=panelOffset(view)
 if(paused||slide?.target!==target)return target
 const remaining=Math.max(0,1-(performance.now()-slide.start)/slide.durationMs)
 return slide.from+Math.trunc((target-slide.from)*(1-remaining**2))
}
function drawSampleMenu(c,session,accent){
 const offset=Math.round(menuOffset())
 if(!offset)return 0
 c.save()
 c.translate(0,offset-Math.sign(offset)*face.height)
 if(offset>0)drawSettings(c,accent)
 else drawSessionList(c,session,accent)
 c.restore()
 return offset
}
function drawSampleCaption(c,session,panel,down,color){
 const operation={transcribe:'Transcribing',send:'Sending',sent:'Sent'}[panel]
 label(c,operation||(down?'Reconnecting':session.name),376,26,color,560)
 if(operation&&session.transcript){
  drawTranscript(c,session.transcript,panel==='send'||panel==='sent')
  return
 }
 const subtitle=session.approval?'Review on your Mac':session.project+'  /  '+session.agent
 label(c,down?'Waiting for your Mac':subtitle,410,19,'#aeb9c2')
}
function drawTranscript(c,text,final){
 c.font='18px -apple-system,BlinkMacSystemFont,"Helvetica Neue",Arial,sans-serif'
 const width=line=>c.measureText(line).width
 if(final){
  const lines=['']
  for(const word of text.split(' ')){
   const line=(lines.at(-1)+' '+word).trim()
   if(width(line)>previewWidth)lines.push(word)
   else lines[lines.length-1]=line
  }
  lines.slice(-2).forEach((line,i)=>label(c,line,lines.length===1?411:399+i*23,18))
  return
 }
 const gap=previewWidth-width(text)
 if(gap>=0){label(c,text,411,18);return}
 const left=(face.width-previewWidth)/2
 const remaining=paused?0:Math.max(0,1-(clock-previewAt)/slideSeconds)
 const added=width(text.slice(text.lastIndexOf(' ')))
 const offset=gap+Math.min(-gap,added,maxSlide)*remaining**3
 const fill=c.createLinearGradient(left,0,left+fadeWidth,0)
 fill.addColorStop(0,'transparent');fill.addColorStop(1,'#f7f8fa')
 c.save()
 c.beginPath();c.rect(left,383,previewWidth,46);c.clip()
 c.fillStyle=fill;c.textAlign='left';c.fillText(text,left+offset,411)
 c.restore()
}

function show(message){$('#notice').textContent=message}
function visibleScreen(session){
 if(view!=='home')return view
 if(session.approval)return 'approval'
 if(session===searchTask&&state===working)return 'readonly'
 return state===waiting&&session.agent==='Codex'?'question':'home'
}

// Keep a timed preview's entry point shareable after its animation finishes.
function sceneLink(session,screen){
 if(session.approval)return panelOffset(view)?'approval/audio/'+view:'approval'
 if(screen==='question'&&session===audioTask)return 'question'
 if(screen==='readonly')return 'readonly'
 if(panelOffset(view))return sceneNames[state]+'/'+session.id+'/'+view
 const scene=session.preview||sceneNames[state]
 return session===voiceTask?scene:scene+'/'+session.id
}
function updateLink(session,screen){
 if(view==='blank'||recording&&!session.preview)return
 const companion=companions[who].name.toLowerCase()
 const hash=inDemo()?'#demo/'+companion:'#playground/'+companion+'/'+sceneLink(session,screen)
 if(hash!==location.hash)history.replaceState(null,'',hash)
}

function restoreLink(){
 const [mode,companion,scene,id,panel]=location.hash.slice(1).split('/')
 const index=companions.findIndex(item=>item.name.toLowerCase()===companion)
 if(recording?.source!=null)stopInput()
 clearTimeout(recording?.reply)
 recording=null
 for(const session of [demoTask,...playground]){
  clearTimeout(session.progress)
  session.preview=null
  session.transcript=''
 }
 who=index<0?0:index
 demoTask.step=null
 if(mode!=='playground'){
  setMode(true)
  replay()
  return
 }
 const selected=playground.findIndex(item=>item.id===id)
 playgroundIndex=selected<0?0:selected
 setMode(false)
 if(scene==='approval'&&panelOffset(panel)){
  current=playground.indexOf(audioTask)
  expression(waiting,panel,true)
 }else if(screenNames.has(scene))previewScreen(scene)
 else{
  const pose=sceneNames.indexOf(scene)
  const canBrowse=pose!==sleeping&&(panel==='settings'||panel==='list'&&pose!==offline)
  expression(pose<0?idle:pose,canBrowse?panel:'home')
 }
}
function instructions(){
 if(view==='blank')return 'Press PWR or tap the display to wake it.'
 if(state===sleeping)return 'Tap or press PWR to wake the display. Hold BOOT to wake it and talk.'
 if(view==='settings')return 'Use Left and Right for brightness or 1 or 2 for Pip or Tuck. Swipe up to go back.'
 if(inDemo())return ''
 if(view==='list')return 'Tap a session or press 1, 2 or 3. Swipe down to go back.'
 if(state===offline)return 'Choose another expression to reconnect.'
 if(sessions[current].approval)return 'Review this request on your Mac. Voice cannot grant permission.'
 if(sessions[current].agent!=='Codex')return 'This Claude session is view only. Switch to Codex to try voice.'
 if(state===waiting)return 'Answer the question in Codex on your Mac. A voice message leaves it open.'
 if(state===working)return 'Hold BOOT to steer Codex. If work finishes, your reply starts a follow-up in the same conversation.'
 if(state===completed)return 'The sample task is complete. Hold BOOT to follow up.'
 if(state===listening)return 'Listening preview. Hold to try a sample reply.'
 return 'Tap to say hello. Hold to switch companions. Swipe up for sessions or down from the top for settings.'
}
function describeDisplay(){
 const session=sessions[current]
 let panel=visibleScreen(session)
 if(view==='list')panel='Sessions, '+sessions.map(item=>item.name).join(', ')
 if(view==='settings')panel='Quick settings, Bluetooth '+(state===offline?'disconnected':'connected')+', battery '+battery+'%, brightness '+brightness+'%'
 if(view==='blank')panel='Display asleep'
 face.setAttribute('aria-label',[companions[who].name,session.name,session.agent,states[state],panel,session.transcript].filter(Boolean).join(', '))
}
function ui(){
 const session=sessions[current]
 const isHolding=recording?.source!=null
 const finished=inDemo()&&demoTask.step==='done'&&!recording
 const menuOpen=panelOffset(view)!==0
 const locked=finished||session.agent!=='Codex'||state===offline||menuOpen||view==='blank'
 if(inDemo())showStory()
 $('#build').hidden=!finished
 talk.hidden=$('#sample').hidden=finished
 side.classList.toggle('prompt',inDemo()&&demoTask.step==='question'&&!locked)
 $('.device').classList.toggle('still',paused)
 $('.device').classList.toggle('asleep',view==='blank')
 power.setAttribute('aria-pressed',view==='blank')
 portraits.forEach((button,i)=>button.setAttribute('aria-pressed',i===who))
 talk.disabled=side.disabled=locked||!!recording&&!isHolding
 $('#talk span').textContent=isHolding?'Release to send':recording?'Sending sample':locked?'Voice unavailable':'Hold to talk'
 for(const button of [talk,side])button.classList.toggle('held',isHolding)
 for(const item of document.querySelectorAll('[data-mode],.picker button,#audio,#replay,.states button,.screens button'))item.disabled=!!recording||view==='blank'
 $('#switch').disabled=!!recording||state===offline&&!menuOpen||state===sleeping||view==='blank'
 $('#switch').textContent=menuOpen?'Back to face':'Switch session'
 document.querySelectorAll('.states button').forEach((item,i)=>item.setAttribute('aria-pressed',i===state))
 const screen=visibleScreen(session)
 for(const button of screenButtons)button.setAttribute('aria-pressed',button.dataset.panel===screen)
 updateLink(session,screen)
 $('#pause').setAttribute('aria-label',paused?'Play motion':'Pause motion')
 describeDisplay()
 if(!recording)show(instructions())
 render()
}
input.onchange=()=>{
 $('#sample').textContent=input.checked?'Mic level only. Your words are never sent.':'Sample reply only. Your mic stays off.'
}
function expression(i,panel='home',approval=false){
 clearGesture()
 const session=sessions[current]
 clearTimeout(session.progress)
 session.state=i
 session.approval=approval
 session.preview=null
 session.transcript=''
 change(i,panel)
}
states.forEach((s,i)=>{
 const button=document.createElement('button')
 button.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+glyphs[i]+'"/></svg>'+s
 button.onclick=()=>expression(i)
 $('.states').append(button)
})
function navigate(panel,index=current){
 const origin=panelOffset(view),target=panelOffset(panel)
 const durationMs=origin===target?cancelMs:origin===0?openMs:closeMs
 slide=paused?null:{from:Math.round(menuOffset()),target,start:performance.now(),durationMs}
 clearGesture()
 current=index
 change(sessions[current].state,panel)
}
$('#switch').onclick=()=>{
 navigate(panelOffset(view)?'home':'list')
 face.focus({preventScroll:true})
}
function setBrightness(value){
 const next=Math.max(minBrightness,Math.min(maxBrightness,Math.round(value)))
 if(brightness===next)return
 brightness=next
 face.style.setProperty('--brightness',1+(brightness-defaultBrightness)/maxBrightness)
 describeDisplay()
 render()
}
function adjustSlider(x){
 setBrightness((x-slider.x-sliderLead)*maxBrightness/sliderSpan)
}
function tapTarget(x,y){
 if(!panelOffset(view))return 'face'
 const inside=box=>x>=box.x&&x<box.x+box.width&&y>=box.y&&y<box.y+box.height
 if(inside({x:144,y:view==='settings'?23:387,width:178,height:51}))return 'home'
 if(view==='list'){
  const row=Math.floor((y-rowTop)/rowHeight)
  if(x>=54&&x<412&&sessions[row])return row
  return
 }
 if(inside(slider))return 'brightness'
 const companion=choices.findIndex(inside)
 if(companion>=0)return companion
}
function tap(target='home',clientX){
 if(view==='blank'){change(sessions[current].state);return}
 if(state===sleeping){expression(idle);return}
 if(!panelOffset(view)){reactToTap(clientX);return}
 if(target==='home'){navigate('home');return}
 if(view==='list')navigate('home',target)
 else choose(target)
}
power.onpointerdown=e=>{
 if(!e.isPrimary||e.button!==0)return
 // Keep a Space release from activating PWR after a keyboard recording.
 e.preventDefault()
 powerPressedAt=recording?undefined:e.timeStamp
 render()
}
power.onpointercancel=()=>{
 powerPressedAt=undefined
 render()
}
power.onpointerleave=e=>{if(e.buttons)power.onpointercancel()}
power.onkeydown=e=>{
 if(e.key==='Enter'&&e.repeat)e.preventDefault()
}
power.onclick=e=>{
 const shortPress=powerPressedAt!==undefined&&e.timeStamp-powerPressedAt<powerHoldMs
 powerPressedAt=undefined
 if(recording||e.detail&&!shortPress){render();return}
 clearGesture()
 slide=null
 if(view==='blank'||state===sleeping)tap()
 else change(sleeping,'blank')
}
function destination(dy,startY){
 if(state===sleeping||view==='blank')return view
 if(view==='settings')return dy<0?'home':view
 if(view==='list')return dy>0?'home':view
 if(dy<0)return inDemo()||state===offline?view:'list'
 return startY<topEdge?'settings':view
}
function swipeTo(dy,startY){
 const triedSessions=dy<0&&inDemo()&&view==='home'
 navigate(destination(dy,startY))
 if(triedSessions)show('Try switching sessions in Playground.')
}
function clearGesture(){
 clearTimeout(gestureStart?.timer)
 gestureStart=null
}
function point(e){
 const bounds=face.getBoundingClientRect()
 const scale=face.width/bounds.width
 return {x:(e.clientX-bounds.left)*scale,y:(e.clientY-bounds.top)*scale}
}
face.onpointerdown=e=>{
 if(recording?.source!=null){cancel();return}
 if(recording||!e.isPrimary||e.button!==0||gestureStart)return
 if(view==='blank'){tap();return}
 if(Math.round(menuOffset())!==panelOffset(view))return
 face.setPointerCapture(e.pointerId)
 const {x,y}=point(e)
 gestureStart={x,y,id:e.pointerId,target:tapTarget(x,y)}
 if(view==='home'&&state!==sleeping){
  gestureStart.timer=setTimeout(()=>{
   clearGesture()
   choose(who+1)
  },holdMs)
 }
}
function trackGesture(x,y){
 const g=gestureStart,dx=x-g.x,dy=y-g.y
 if(!g.axis){
  if(Math.max(Math.abs(dx),Math.abs(dy))<holdSlop)return
  g.axis=Math.abs(dx)>Math.abs(dy)?'horizontal':'vertical'
  clearTimeout(g.timer)
 }
 if(g.axis==='horizontal'){
  if(g.target==='brightness')adjustSlider(x)
  return
 }
 const distance=Math.abs(dx)>Math.abs(dy)?0:dy
 const origin=panelOffset(view),target=panelOffset(destination(distance,g.y))
 g.offset=origin+Math.sign(target-origin)*Math.min(Math.abs(distance),Math.abs(target-origin))
 if(paused)render()
 return distance
}
face.onpointermove=e=>{
 if(gestureStart?.id!==e.pointerId)return
 const {x,y}=point(e)
 trackGesture(x,y)
}
face.onpointercancel=face.onlostpointercapture=e=>{
 if(gestureStart?.id!==e.pointerId)return
 if(gestureStart.axis==='vertical')navigate(view)
 else clearGesture()
}
face.oncontextmenu=e=>e.preventDefault()
face.onclick=e=>{if(!e.detail&&!recording)tap()}
face.onpointerup=e=>{
 const g=gestureStart
 if(g?.id!==e.pointerId)return
 const {x,y}=point(e)
 const distance=trackGesture(x,y)
 if(g.axis==='vertical'){
  if(Math.abs(distance)>swipe)swipeTo(distance,g.y)
  else navigate(view)
  return
 }
 clearGesture()
 if(g.axis||g.target===undefined||g.target!==tapTarget(x,y))return
 if(g.target==='brightness')adjustSlider(x)
 else tap(g.target,e.clientX)
}
face.onkeydown=e=>{
 if(recording||gestureStart)return
 const key=e.key
 if(key.startsWith('Arrow'))e.preventDefault()
 if(view==='blank'){
  if(key==='Enter'&&!e.repeat)tap()
  return
 }
 if(view==='settings'&&(key==='ArrowLeft'||key==='ArrowRight')){
  setBrightness(brightness+(key==='ArrowRight'?brightnessStep:-brightnessStep))
  return
 }
 if(e.repeat)return
 if(key==='Enter'||key==='Escape'&&panelOffset(view)){tap();return}
 const index=Number(key)-1
 if(view==='list'&&sessions[index]||view==='settings'&&choices[index]){tap(index);return}
 if(key==='ArrowUp'||key==='ArrowDown')swipeTo(key==='ArrowUp'?-1:1,0)
}

function sampleAmplitude(){
 if(!recording||!input.checked)return .47+.22*sin(clock*7)+.15*cos(clock*19)+.12*sin(clock*11)
 if(!recording.stream)return 0
 const {analyser,samples}=recording
 analyser.getFloatTimeDomainData(samples)
 let sum=0
 for(const v of samples)sum+=v*v
 return Math.min(1,Math.sqrt(sum/samples.length)*9)
}
function stopInput(){
 clearTimeout(recording.limit)
 clearInterval(recording.preview)
 clearInterval(recording.meter)
 recording.stream?.getTracks().forEach(track=>track.stop())
 recording.stream=null
 recording.audioContext?.close()
 recording.source=null
}
function cancel(message='Canceled. Nothing sent.'){
 if(recording?.source==null)return
 const {target,panel,transcript}=recording
 stopInput()
 recording=null
 target.transcript=transcript
 change(target.state,panel)
 show(message)
}
async function listen(source){
 if(recording||talk.disabled)return
 powerPressedAt=undefined
 clearGesture()
 const target=sessions[current]
 if(state===sleeping)target.state=idle
 target.preview=null
 const job=recording={source,target,panel:view==='sent'?'home':view,transcript:target.transcript}
 job.limit=setTimeout(()=>cancel('Two-minute limit reached. Nothing sent.'),recordingLimitMs)
 target.transcript=''
 voice=0
 change(listening)
 if(input.checked){
  show('Waiting for microphone access…')
  try{
   job.audioContext=new AudioContext()
   await job.audioContext.resume()
   if(recording!==job)return
   const mic=await navigator.mediaDevices.getUserMedia({audio:true})
   if(recording!==job){mic.getTracks().forEach(track=>track.stop());return}
   job.stream=mic
   job.analyser=job.audioContext.createAnalyser()
   job.samples=new Float32Array(job.analyser.fftSize)
   job.audioContext.createMediaStreamSource(mic).connect(job.analyser)
   // Pausing companion motion stops the frame loop, but the mic meter stays live.
   job.meter=setInterval(()=>{if(paused)render()},meterRefreshMs)
   mic.getTracks()[0].onended=()=>{if(job===recording)cancel('Mic stopped. Nothing sent.')}
  }catch(error){
   if(job===recording)cancel('Mic unavailable. Turn off the mic option to try the sample.')
   return
  }
 }
 show('Tap the display or press Escape to cancel.')
 const words=samplePrompt.split(' ')
 job.preview=setInterval(()=>{
  target.transcript=(target.transcript+' '+words.shift()).trim()
  previewAt=clock
  if(!words.length)clearInterval(job.preview)
  ui()
 },sampleWordMs)
}
function release(source){
 if(!recording||recording.source!==source)return
 if(input.checked&&!recording.stream){cancel('Mic not ready. Hold to try again.');return}
 stopInput()
 playReply('transcribe')
}
function playReply(panel){
 const {target}=recording
 if(panel==='transcribe'){
  change(thinking,panel)
  show(inDemo()?'':'Transcribing a sample reply…')
  recording.reply=setTimeout(()=>playReply('send'),transcribeMs)
  return
 }
 if(panel==='send'){
  clearTimeout(target.progress)
  target.transcript=samplePrompt
  const action=target.state===working?'Steering Codex in ':'Sending a follow-up to '
  change(thinking,panel)
  show(inDemo()?'':action+target.name+'…')
  recording.reply=setTimeout(()=>playReply('sent'),sendingMs)
  return
 }
 recording=null
 if(target.state===waiting){
  target.transcript=''
  change(waiting)
  show(target.approval?'Message sent. The approval is still open on your Mac.':'Message sent. The question is still open in Codex.')
  return
 }
 target.state=working
 if(inDemo())demoTask.step='test'
 change(working,'sent')
 if(!inDemo())show('Sample accepted in '+target.name+'.')
 target.progress=setTimeout(()=>{
  if(recording?.target!==target){
   target.transcript=''
   if(sessions[current]===target&&view==='sent')change(working)
  }
  target.progress=setTimeout(()=>finishTask(target),testingMs)
 },receiptMs)
}
function finishTask(target){
 target.state=completed
 if(target===demoTask)demoTask.step='done'
 if(!recording&&view!=='blank'&&sessions[current]===target)change(completed,view)
 target.progress=setTimeout(()=>{
  target.state=idle
  if(!recording&&view!=='blank'&&sessions[current]===target)change(idle,view)
 },celebrationMs)
}
for(const button of [talk,side]){
 button.onpointerdown=e=>{
  if(e.button!==0||!e.isPrimary||recording)return
  button.setPointerCapture(e.pointerId)
  listen(e.pointerId)
 }
 button.onpointerup=e=>release(e.pointerId)
 button.onclick=e=>{
  if(e.detail||recording)return
  listen('click')
  release('click')
 }
 button.onlostpointercapture=button.onpointercancel=e=>{
  if(recording?.source===e.pointerId)cancel()
 }
 button.oncontextmenu=e=>e.preventDefault()
}
window.addEventListener('keydown',e=>{
 if(e.key==='Escape')cancel()
 const onVoice=e.target===talk||e.target===side
 if(!onVoice&&(e.code!=='Space'||e.target.closest('a,button,input')))return
 if(e.code==='Space'||e.key==='Enter'){
  e.preventDefault()
  if(!e.repeat)listen(e.code)
 }
})
window.addEventListener('keyup',e=>{if(e.code==='Space'||e.key==='Enter')release(e.code)})
window.addEventListener('blur',()=>cancel())
window.addEventListener('pagehide',()=>cancel())

function previewScreen(panel){
 clearGesture()
 if(panel==='readonly'){
  current=playground.indexOf(searchTask)
  expression(working)
  return
 }
 if(panel==='question'||panel==='approval'){
  current=playground.indexOf(audioTask)
  expression(waiting,'home',panel==='approval')
  return
 }
 if(sessions[current].agent!=='Codex')current=playground.indexOf(voiceTask)
 const target=sessions[current]
 clearTimeout(target.progress)
 target.preview=panel
 target.transcript=samplePrompt
 recording={target}
 playReply(panel)
}
for(const button of screenButtons){
 button.onclick=()=>previewScreen(button.dataset.panel)
}
window.addEventListener('hashchange',restoreLink)
restoreLink()
motion()
