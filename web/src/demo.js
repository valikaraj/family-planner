// The public demo: a sample family kept in this browser only.
export const DEMO = location.pathname.replace(/\/$/, "") === "/demo";

function demoSeed(){
  const inTz=(tz,add)=>{const d=new Date(Date.now()+add*864e5);return new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'}).format(d)};
  return {people:[
    {id:'me',name:'Asha',email:'asha@example.com',relation:'me',tz:'America/Chicago',summaryHour:7},
    {id:'amma',name:'Amma',email:'amma@example.com',relation:'parent',tz:'Asia/Kolkata',summaryHour:7},
    {id:'nanna',name:'Nanna',email:'nanna@example.com',relation:'parent',tz:'Asia/Kolkata',summaryHour:7}],
   tasks:[
    {id:'bp',title:'Amma: BP tablet',notes:'1 tablet after breakfast',forPerson:'amma',time:'08:00',repeat:{type:'daily'},remindBefore:0,notify:['amma','me'],category:'medicine',active:true},
    {id:'walk',title:'Nanna: morning walk',notes:'20 minutes',forPerson:'nanna',time:'06:30',repeat:{type:'daily'},remindBefore:0,notify:['nanna'],category:'health',active:true},
    {id:'call',title:'Video call with Amma & Nanna',notes:'',forPerson:'me',time:'19:30',repeat:{type:'weekly',days:[0,3]},remindBefore:10,notify:['me','amma','nanna'],category:'call',active:true},
    {id:'eye',title:'Nanna: eye doctor',notes:'Bring old glasses and reports',appt:{with:'Dr. Rao',place:'City Eye Hospital, Hyderabad',phone:'',after:''},remindAlso:1440,forPerson:'nanna',time:'11:00',repeat:{type:'once',date:inTz('Asia/Kolkata',2)},remindBefore:60,notify:['nanna','me'],category:'doctor',active:true},
    {id:'bill',title:'Pay electricity bill',notes:'Online, before due date',forPerson:'me',time:'09:00',repeat:{type:'once',date:inTz('America/Chicago',4)},remindBefore:1440,notify:['me'],category:'bills',active:true},
    {id:'veg',title:'Order groceries for Amma',notes:'Vegetables, milk, rice',forPerson:'me',time:'20:00',repeat:{type:'weekly',days:[5]},remindBefore:15,notify:['me'],category:'errand',active:true}],
   done:{},lists:demoLists()};
}
const demoLists=()=>[
  {id:'groceries',name:'Groceries',kind:'grocery',items:[{id:'g1',text:'Milk',done:false},{id:'g2',text:'Tomatoes',done:false},{id:'g3',text:'Rice, 5 kg',done:false},{id:'g4',text:'Coriander',done:true}]},
  {id:'todo',name:'To do',kind:'todo',items:[{id:'t1',text:'Renew passport',done:false},{id:'t2',text:'Book flight tickets for Amma',done:false}]}];
let DD=null;
const demoLoad=()=>{try{DD=JSON.parse(localStorage.getItem('pp-demo'))}catch(e){} if(!DD||!DD.people)DD=demoSeed();if(!DD.lists)DD.lists=demoLists();if(!DD.learned)DD.learned=[]};
const demoSave=()=>localStorage.setItem('pp-demo',JSON.stringify(DD));
const nid=()=>Math.random().toString(36).slice(2,10);
export async function demoApi(path,body){
  if(!DD) demoLoad();
  const recompute=async()=>{const r=await fetch('/api/demo/agenda',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(DD)});const j=await r.json();if(!r.ok)throw new Error(j.error||'Demo error');DD={people:j.people,tasks:j.tasks,done:j.done,lists:DD.lists,learned:DD.learned};demoSave();return{...j,lists:DD.lists,learned:DD.learned}};
  if(path==='/api/state') return recompute();
  if(path==='/api/people'){const old=JSON.stringify(DD);DD.people=body.people.map(p=>({...p,id:p.id||nid()}));const ids=new Set(DD.people.map(p=>p.id));DD.tasks=DD.tasks.filter(t=>ids.has(t.forPerson)).map(t=>({...t,notify:t.notify.filter(i=>ids.has(i))}));try{await recompute()}catch(e){DD=JSON.parse(old);throw e}return{ok:true}}
  if(path==='/api/tasks'){const old=JSON.stringify(DD);for(const t of (body.tasks||[body.task])){const x={...t,id:t.id||nid()};const i=DD.tasks.findIndex(y=>y.id===x.id);if(i>=0)DD.tasks[i]=x;else DD.tasks.push(x)}try{await recompute()}catch(e){DD=JSON.parse(old);throw e}return{ok:true}}
  if(path==='/api/tasks/delete'){DD.tasks=DD.tasks.filter(t=>t.id!==body.id);demoSave();return{ok:true}}
  if(path==='/api/done'){const k=body.taskId+'|'+body.ymd;if(body.done)DD.done[k]=true;else delete DD.done[k];demoSave();return{ok:true}}
  if(path==='/api/learn'){const r=await fetch('/api/demo/learn',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({people:DD.people,lists:DD.lists,learned:DD.learned,op:body.op})});const j=await r.json();if(!r.ok)throw new Error(j.error||'Demo error');DD.learned=j.learned;demoSave();return j}
  if(path==='/api/lists'){const r=await fetch('/api/demo/lists',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({lists:DD.lists,op:body.op})});const j=await r.json();if(!r.ok)throw new Error(j.error||'Demo error');DD.lists=j.lists;demoSave();return j}
  if(path==='/api/parse'){const r=await fetch('/api/demo/parse',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({text:body.text,people:DD.people,lists:DD.lists,learned:DD.learned})});const j=await r.json();if(!r.ok)throw new Error(j.error||'Demo error');return j}
  throw new Error('Not available in the demo.');
}

export function demoReset() { localStorage.removeItem("pp-demo"); DD = null; }
