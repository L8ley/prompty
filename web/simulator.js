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
 fix:['Fixing','sign-in.', 'Codex is fixing a bug in Beacon. Hold to steer it now or wait for a raised hand.'],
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
 clearTimeout(demoTask.progress)
 demoTask.step='fix'
 demoTask.state=working
 demoTask.transcript=''
 change(working)
 demoTask.progress=setTimeout(()=>{
  demoTask.step='question'
  demoTask.state=waiting
  if(inDemo()&&!recording)change(waiting,view)
 },fixMs)
}
function setMode(demo){
 clearGesture()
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
portraits.forEach((button,i)=>button.onclick=()=>choose(i))
// Keep Space available for dictation after a pointer click. Keyboard focus stays on the control.
$('main').addEventListener('click',event=>{
 if(event.detail)event.target.closest('button')?.blur()
})
const talk=$('#talk'),side=$('#side'),input=$('#audio')
const rowTop=108,rowHeight=84
const sampleWordMs=310,recordingLimitMs=120_000,holdMs=700,holdSlop=20,swipe=44
const meterRefreshMs=100
const previewWidth=242,fadeWidth=36,slideSeconds=.18,maxSlide=96
let recording,gestureStart,previewAt=0

function drawSampleStatus(c,session,down){
 drawConnection(c,down)
 if(!down&&sessions.some(item=>item!==session&&item.state===waiting)){
  oval(c,439,233,5,5,'#ffbf69')
 }
}
function detailText(session){
 if(session.approval)return 'Allow file changes?'
 if(session===demoTask&&session.step==='fix')return 'Fixing sign-in'
 if(session===demoTask&&session.step==='done')return 'All tests passed'
 if(session.state===waiting)return 'Run the full test suite?'
 if(session.state===working)return session.agent==='Codex'?'Running tests':'Updating the search index'
 return states[session.state]
}
function drawSamplePanel(c,session,panel,accent){
 drawConnection(c,false)
 if(panel==='list'){
  label(c,'Sessions',92,28)
  sessions.forEach((item,i)=>{
   const y=rowTop+rowHeight*(i+.5),on=session===item
   const color=item.state===waiting?'#ffbf69':item.state===failed?'#ff7256':'#a9b4bc'
   oval(c,82,y,5,5,on?accent:color)
   label(c,item.name,y-8,22,on?accent:'#fff',550)
   label(c,item.project+'  /  '+item.agent,y+23,18,'#a9b4bc')
  })
  path(c,'M223 395l10 10 10-10',null,'#9eaab3',3)
  return
 }
 label(c,session.name,110,26,'#fff',580)
 label(c,session.project+'  /  '+session.agent,144,20,'#b4bdc5')
 label(c,detailText(session),188,23,session.approval?'#ffca8a':'#fff')
 const hint=session.approval?'Review on computer':session.agent==='Codex'?'Hold BOOT to reply':'View only'
 label(c,hint,372,21,accent)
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
 if(view!=='detail')return view
 if(session.approval)return 'approval'
 if(session===searchTask)return 'readonly'
 return state===waiting?'question':'detail'
}

// Keep a timed preview's entry point shareable after its animation finishes.
function sceneLink(session,screen){
 if(session.approval)return view==='detail'?'approval':'approval/audio/'+view
 if(screen==='question'&&session===audioTask)return 'question'
 if(screen==='readonly'&&state===working)return 'readonly'
 if(view==='detail'||view==='list')return sceneNames[state]+'/'+session.id+'/'+view
 const scene=session.preview||sceneNames[state]
 return session===voiceTask?scene:scene+'/'+session.id
}
function updateLink(session,screen){
 if(recording&&!session.preview)return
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
 if(scene==='approval'&&(panel==='home'||panel==='list')){
  current=playground.indexOf(audioTask)
  expression(waiting,panel,true)
 }else if(screenNames.has(scene))previewScreen(scene)
 else{
  const pose=sceneNames.indexOf(scene)
  const canBrowse=pose!==sleeping&&pose!==offline
  expression(pose<0?idle:pose,canBrowse&&(panel==='detail'||panel==='list')?panel:'home')
 }
}
function instructions(){
 if(inDemo())return view==='detail'?'Tap the display to go back.':''
 if(view==='list')return 'Tap a session or use the arrow keys. Swipe down to go back.'
 if(state===sleeping)return 'Tap the display to wake it.'
 if(state===offline)return 'Choose another expression to reconnect.'
 if(sessions[current].approval)return 'Review this request on your Mac. Voice cannot grant permission.'
 if(sessions[current].agent!=='Codex')return 'This Claude session is view only. Switch to Codex to try voice.'
 if(view==='detail')return state===waiting?'Hold to reply or tap the display to go back.':'Tap the display to go back.'
 if(state===waiting)return 'Tap the display to read the question or hold BOOT to reply.'
 if(state===working)return 'Hold BOOT to steer Codex. If work finishes, your reply starts a follow-up in the same conversation.'
 if(state===completed)return 'The sample task is complete. Hold BOOT to follow up.'
 if(state===listening)return 'Listening preview. Hold to try a sample reply.'
 return 'Tap for details. Hold to switch companions. Swipe to change sessions.'
}
function ui(){
 const session=sessions[current]
 const isHolding=recording?.source!=null
 const finished=inDemo()&&demoTask.step==='done'&&!recording
 const locked=finished||session.agent!=='Codex'||session.approval||state===offline||state===sleeping||view==='list'
 if(inDemo())showStory()
 $('#build').hidden=!finished
 talk.hidden=$('#sample').hidden=finished
 side.classList.toggle('prompt',state===waiting&&!locked)
 $('.device').classList.toggle('still',paused)
 portraits.forEach((button,i)=>button.setAttribute('aria-pressed',i===who))
 talk.disabled=side.disabled=locked||!!recording&&!isHolding
 $('#talk span').textContent=isHolding?'Release to send':recording?'Sending sample':locked?'Voice unavailable':'Hold to talk'
 for(const button of [talk,side])button.classList.toggle('held',isHolding)
 for(const item of document.querySelectorAll('[data-mode],.picker button,#audio,#replay,.states button,.screens button'))item.disabled=!!recording
 $('#switch').disabled=!!recording||state===offline||state===sleeping
 $('#switch').textContent=view==='list'?'Back to face':'Switch session'
 document.querySelectorAll('.states button').forEach((item,i)=>item.setAttribute('aria-pressed',i===state))
 const screen=visibleScreen(session)
 for(const button of screenButtons)button.setAttribute('aria-pressed',button.dataset.panel===screen)
 updateLink(session,screen)
 $('#pause').setAttribute('aria-label',paused?'Play motion':'Pause motion')
 const panel=view==='list'?'Sessions, '+sessions.map(item=>item.name).join(', '):view==='detail'?detailText(session):view
 face.setAttribute('aria-label',[companions[who].name,session.name,session.agent,states[state],panel,session.transcript].filter(Boolean).join(', '))
 if(!recording)show(instructions())
 render()
}
input.onchange=()=>{
 $('#sample').textContent=input.checked?'Mic level only. Your words are never sent.':'Sample reply only. Your mic stays off.'
}
function expression(i,panel='home',approval=false){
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
function select(i){
 current=(i+sessions.length)%sessions.length
 change(sessions[current].state)
}
$('#switch').onclick=()=>{
 change(state,view==='list'?'home':'list')
 face.focus({preventScroll:true})
}
function tap(){
 if(state===sleeping){expression(idle);return}
 if(state!==offline)change(state,view==='home'?'detail':'home')
}
function clearGesture(){
 clearTimeout(gestureStart?.timer)
 gestureStart=null
}
face.onpointerdown=e=>{
 if(recording?.source!=null){cancel();return}
 if(recording||!e.isPrimary||e.button!==0)return
 face.setPointerCapture(e.pointerId)
 const scale=face.width/face.getBoundingClientRect().width
 gestureStart={x:e.clientX,y:e.clientY,scale}
 if(view==='home'&&state!==sleeping){
  gestureStart.timer=setTimeout(()=>{
   clearGesture()
   choose(who+1)
  },holdMs)
 }
}
face.onpointermove=e=>{
 if(!gestureStart||!e.isPrimary)return
 const {x,y,scale,timer}=gestureStart
 if(Math.max(Math.abs(e.clientX-x),Math.abs(e.clientY-y))*scale>=holdSlop)clearTimeout(timer)
}
face.onpointercancel=face.onlostpointercapture=clearGesture
face.oncontextmenu=e=>e.preventDefault()
face.onclick=e=>{if(!e.detail&&!recording)tap()}
face.onpointerup=e=>{
 if(!gestureStart||!e.isPrimary)return
 const {x,y,scale}=gestureStart
 clearGesture()
 const dx=(e.clientX-x)*scale,dy=(e.clientY-y)*scale
 if(state===sleeping||state===offline||view==='detail'){tap();return}
 if(inDemo()&&(dy<=-swipe||Math.abs(dx)>=swipe)){
  show('Try switching sessions in Playground.')
  return
 }
 if(view==='list'){
  const row=Math.floor(((e.clientY-face.getBoundingClientRect().top)*scale-rowTop)/rowHeight)
  if(dy>=swipe||row>=sessions.length)change(state)
  else if(dy>-swipe&&Math.abs(dx)<swipe&&row>=0)select(row)
 }else if(dy<=-swipe)change(state,'list')
 else if(Math.abs(dx)>=swipe)select(current+(dx<0?1:-1))
 else if(dy<swipe)tap()
}
face.onkeydown=e=>{
 if(recording||e.repeat)return
 if(e.key==='Enter'){tap();return}
 if(state===sleeping||state===offline||!e.key.startsWith('Arrow'))return
 e.preventDefault()
 if(inDemo()){show('Try switching sessions in Playground.');return}
 if(e.key==='ArrowRight')select(current+1)
 if(e.key==='ArrowLeft')select(current-1)
 if(e.key==='ArrowUp')change(state,'list')
 if(e.key==='ArrowDown')change(state)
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
 clearGesture()
 const target=sessions[current]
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
 if(!recording&&sessions[current]===target)change(completed,view)
 target.progress=setTimeout(()=>{
  target.state=idle
  if(!recording&&sessions[current]===target)change(idle,view)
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
  expression(working,'detail')
  return
 }
 if(panel==='question'||panel==='approval'){
  current=playground.indexOf(audioTask)
  expression(waiting,'detail',panel==='approval')
  return
 }
 if(sessions[current].agent!=='Codex'||sessions[current].approval)current=playground.indexOf(voiceTask)
 const target=sessions[current]
 clearTimeout(target.progress)
 target.approval=false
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
