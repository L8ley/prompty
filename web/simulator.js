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
const sessions=[
 {project:'Beacon',name:'Voice capture',agent:'Codex',state:idle},
 {project:'Beacon',name:'Audio tests',agent:'Codex',state:waiting},
 {project:'Orchard',name:'Search index',agent:'Claude Code',state:working}
]
const samplePrompt='Run the full test suite and show me which tests failed.'
const screens=[
 ['At rest',idle,'home','The display shows the selected conversation.'],
 ['Switch sessions',idle,'list','Two of these conversations share a project.'],
 ['Question',waiting,'detail','Hold BOOT to answer a short question.'],
 ['Listening',listening,'home','The newest words slide into view as you speak.'],
 ['Transcribing',thinking,'transcribe','Your Mac transcribes the full recording locally.'],
 ['Sending',thinking,'send','The display shows the end of the final transcript.'],
 ['Working',working,'home','The laptop stays open while Codex works.'],
 ['Approval',waiting,'detail','Review permission requests on your Mac.'],
 ['Complete',completed,'home','A hop, a smile and a quiet return to rest.'],
 ['Error',failed,'home','A tilted gaze calls attention to a failed turn.'],
 ['Offline',offline,'home','Session controls lock while the host reconnects.'],
 ['Sleeping',sleeping,'home','Tap the dimmed display to wake it.']
]
const talk=$('#talk'),side=$('#side'),input=$('#audio')
const rowTop=108,rowHeight=84
const sampleWordMs=310,recordingLimitMs=120_000,holdMs=700,holdSlop=20,swipe=44
const meterRefreshMs=100
const previewWidth=242,fadeWidth=36,slideSeconds=.18
let recording,gestureStart,previewAt=0

function drawSampleStatus(c,session,down){
 drawConnection(c,down)
 if(!down&&sessions.some(item=>item.name!==session.name&&item.state===waiting)){
  oval(c,439,233,5,5,'#ffbf69')
 }
}
function detailText(session){
 if(session.approval)return 'Allow file changes?'
 if(session.state===waiting)return 'Run the full test suite?'
 if(session.state===working)return session.agent==='Codex'?'Running tests':'Updating the search index'
 return states[session.state]
}
function drawSamplePanel(c,session,panel,accent){
 drawConnection(c,false)
 if(panel==='list'){
  label(c,'Sessions',92,28)
  sessions.forEach((item,i)=>{
   const y=rowTop+rowHeight*(i+.5),on=session.name===item.name
   const color=item.state===waiting?'#ffbf69':item.state===failed?'#ff7256':'#a9b4bc'
   oval(c,82,y,5,5,on?accent:color)
   label(c,item.name,y-6,23,on?accent:'#fff',550)
   label(c,item.project+'  /  '+item.agent,y+23,18,'#a9b4bc')
  })
  path(c,'M223 395l10 10 10-10',null,'#9eaab3',3)
  return
 }
 label(c,session.name,110,28,'#fff',580)
 label(c,session.project+'  /  '+session.agent,144,20,'#b4bdc5')
 label(c,detailText(session),202,23,session.approval?'#ffca8a':'#fff')
 const hint=session.approval?'Review on computer':session.agent==='Codex'?'Hold BOOT to reply':'View only'
 label(c,hint,372,21,accent)
}
function drawSampleCaption(c,session,panel,down,color){
 const operation={transcribe:'Transcribing',send:'Sending',sent:'Sent'}[panel]
 label(c,operation||(down?'Reconnecting':session.name),378,27,color,560)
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
 const offset=gap+Math.min(-gap,added)*remaining**3
 const fill=c.createLinearGradient(left,0,left+fadeWidth,0)
 fill.addColorStop(0,'transparent');fill.addColorStop(1,'#f7f8fa')
 c.save()
 c.beginPath();c.rect(left,383,previewWidth,46);c.clip()
 c.fillStyle=fill;c.textAlign='left';c.fillText(text,left+offset,411)
 c.restore()
}

function show(message){$('#notice').textContent=message}
function instructions(){
 if(view==='list')return 'Tap a session or use the arrow keys. Swipe down to go back.'
 if(state===sleeping)return 'Tap the display to wake it.'
 if(state===offline)return 'Choose another expression to reconnect.'
 if(sessions[current].approval)return 'Review this request on your Mac. Voice cannot grant permission.'
 if(sessions[current].agent!=='Codex')return 'This Claude session is view only. Switch to Codex to try voice.'
 if(view==='detail')return state===waiting?'Hold to reply or tap the display to go back.':'Tap the display to go back.'
 if(state===waiting)return 'Tap the display to read the question or hold BOOT to reply.'
 if(state===working)return 'Hold BOOT to steer Codex. If work finishes, your reply starts a follow-up in the same conversation.'
 if(state===completed)return 'The sample task is complete. Hold BOOT to follow up.'
 return 'Tap for details. Hold to switch companions. Swipe to change sessions.'
}
function ui(){
 const session=sessions[current]
 const isHolding=recording?.source!=null
 const locked=session.agent!=='Codex'||session.approval||state===offline||state===sleeping||view==='list'
 $('#name').textContent=companions[who].name
 $('#description').textContent=companions[who].description
 talk.disabled=side.disabled=locked||!!recording&&!isHolding
 $('#talk span').textContent=isHolding?'Release to send':view==='sent'?'Sample sent':recording?'Sending sample':locked?'Voice unavailable':'Hold to talk'
 for(const button of [talk,side])button.classList.toggle('held',isHolding)
 for(const item of document.querySelectorAll('main nav button,.switcher button,#audio,.states button'))item.disabled=!!recording
 $('#switch').disabled=!!recording||state===offline||state===sleeping
 $('#switch').textContent=view==='list'?'Back to face':'Switch session'
 document.querySelectorAll('.states button').forEach((item,i)=>item.setAttribute('aria-pressed',i===state))
 $('#pause').innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+(paused?'M6 4L19 12L6 20Z':'M8 5v14M16 5v14')+'"/></svg>'+(paused?'Play motion':'Pause motion')
 const panel=view==='list'?'Sessions, '+sessions.map(item=>item.name).join(', '):view==='detail'?detailText(session):view
 face.setAttribute('aria-label',[session.name,session.agent,states[state],panel,session.transcript].filter(Boolean).join(', '))
 if(!recording)show(instructions())
 render()
}
function expression(i){
 const session=sessions[current]
 clearTimeout(session.progress)
 session.state=i
 session.approval=false
 session.transcript=''
 change(i)
}
states.forEach((s,i)=>{
 const button=document.createElement('button')
 button.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+glyphs[i]+'"/></svg>'+s
 button.onclick=e=>{if(e.detail)button.blur();expression(i)}
 $('.states').append(button)
})
function select(i){
 current=(i+sessions.length)%sessions.length
 change(sessions[current].state)
}
$('#prev').onclick=()=>choose(who-1)
$('#next').onclick=()=>choose(who+1)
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
 if(recording||talk.disabled||$('#simulator').hidden)return
 clearGesture()
 const target=sessions[current]
 const job=recording={source,target,panel:view,transcript:target.transcript}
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
 if(recording?.source!==source)return
 if(input.checked&&!recording.stream){cancel('Mic not ready. Hold to try again.');return}
 stopInput()
 const {target}=recording
 const transcribeMs=850,sendingMs=900,receiptMs=1800
 change(thinking,'transcribe')
 show('Transcribing a sample reply…')
 setTimeout(sendSample,transcribeMs)
 function sendSample(){
  clearTimeout(target.progress)
  target.transcript=samplePrompt
  const action=target.state===working?'Steering Codex in ':'Sending a follow-up to '
  change(thinking,'send')
  show(action+target.name+'…')
  setTimeout(receipt,sendingMs)
 }
 function receipt(){
  change(working,'sent')
  show('Sample accepted in '+target.name+'.')
  setTimeout(()=>{
   recording=null
   target.transcript=''
   runSampleTask(target)
  },receiptMs)
 }
}
function runSampleTask(target){
 const runningMs=1800,celebrationMs=1600
 function update(pose){
  target.state=pose
  if(!recording&&sessions[current]===target)change(pose,view)
 }
 target.state=working
 change(working)
 target.progress=setTimeout(()=>{
  update(completed)
  target.progress=setTimeout(()=>update(idle),celebrationMs)
 },runningMs)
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
 if((e.code==='Space'||e.key==='Enter')&&!$('#simulator').hidden){
  e.preventDefault()
  if(!e.repeat)listen(e.code)
 }
})
window.addEventListener('keyup',e=>{if(e.code==='Space'||e.key==='Enter')release(e.code)})
window.addEventListener('blur',()=>cancel())
window.addEventListener('pagehide',()=>cancel())

function gallery(tab){
 const cards=$('#'+tab+' .cards')
 cards.replaceChildren()
 const concepts=tab==='concepts'
 const list=concepts?companions.map(({name,description})=>[name,idle,'home',description]):screens
 list.forEach(([name,s,panel,description],i)=>{
  const entry=document.createElement('button'),canvas=document.createElement('canvas')
  canvas.width=canvas.height=face.width
  const id=concepts?i:who
  const index=s===waiting?1:0
  const transcript=s===listening||panel==='transcribe'||panel==='send'?samplePrompt:''
  const {project,name:sessionName,agent}=sessions[index]
  const session={project,name:sessionName,agent,state:s,approval:name==='Approval',transcript}
  draw(canvas.getContext('2d'),id,s,panel,session,poses[s],1.45,0,s===listening?.72:0,s===sleeping?.38:s===offline?.54:1)
  const h=document.createElement('h3'),p=document.createElement('p')
  h.textContent=name;p.textContent=description
  entry.append(canvas,h,p)
  entry.onclick=()=>{
   current=index
   clearTimeout(sessions[index].progress)
   sessions[index]=session
   choose(id,s,panel)
   openTab('simulator')
   face.focus()
   scrollTo(0,0)
  }
  cards.append(entry)
 })
}
function openTab(tab){
 for(const button of document.querySelectorAll('main nav button')){
  const active=button.dataset.tab===tab
  button.setAttribute('aria-pressed',active)
  $('#'+button.dataset.tab).hidden=!active
 }
 if(tab==='simulator')ui()
 else gallery(tab)
 motion()
}
for(const button of document.querySelectorAll('main nav button'))button.onclick=()=>openTab(button.dataset.tab)
ui()
motion()
