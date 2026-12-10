'use client'

import { useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { VENUES, findWarnings, type Booking } from '@/lib/conflicts'

type Row = Booking & { id: string; event_name?: string; event_type: string; sales_in_charge?: string; contact?: string; table_no?: string; staff?: string; special_requests?: string; setup?: string; remarks?: string; created_at?: string; updated_at?: string }
type Profile = { id: string; name: string | null; role: 'admin'|'sales'|'banquet'|'restaurant'|'viewer' }
type Activity = { id: number; booking_id: string|null; user_id:string|null; action:string; details:any; at:string }

const NAV = ['Dashboard','Calendar','Venues','Operations','Bookings','New Booking','Reports','Activity','Settings'] as const
type Nav = typeof NAV[number]
const MENU: { label: string; view: Nav }[] = [
  { label: 'Dashboard', view: 'Dashboard' },
  { label: 'Sales Event Calendar', view: 'Calendar' },
  { label: 'New Booking', view: 'New Booking' },
  { label: 'Venue Availability', view: 'Venues' },
  { label: 'Daily Operations', view: 'Operations' },
  { label: 'Booking Management', view: 'Bookings' },
  { label: 'Reports & Analytics', view: 'Reports' },
  { label: 'Activity Log', view: 'Activity' },
  { label: 'Settings', view: 'Settings' },
]
const statuses = ['tentative','confirmed','seated','completed','cancelled','noshow']
const fmtTime = (t:string) => t?.slice(0,5) || ''
const today = () => new Date().toISOString().slice(0,10)

export default function Home() {
  const [session,setSession] = useState<any>(null), [email,setEmail] = useState(''), [password,setPassword] = useState('')
  const [date,setDate] = useState(today()), [rows,setRows] = useState<Row[]>([]), [activity,setActivity] = useState<Activity[]>([])
  const [msg,setMsg] = useState(''), [nav,setNav] = useState<Nav>('Dashboard'), [calendarView,setCalendarView] = useState<'Day'|'Week'|'Month'|'Year'>('Month')
  const [profile,setProfile] = useState<Profile|null>(null), [profiles,setProfiles] = useState<Profile[]>([])
  const [search,setSearch] = useState(''), [statusFilter,setStatusFilter] = useState('all')
  const [editing,setEditing] = useState<Row|null>(null)
  const blank = { company:'', event_name:'', event_type:'Meeting', sales_in_charge:'', pax:1, start_time:'09:00', end_time:'12:00', venues:[] as string[], kind:'banquet' as 'banquet'|'resto', contact:'', table_no:'', staff:'', special_requests:'', setup:'', remarks:'' }
  const [f,setF] = useState(blank)

  useEffect(() => {
    supabase.auth.getSession().then(({data}) => setSession(data.session))
    const {data:s} = supabase.auth.onAuthStateChange((_e,ses) => setSession(ses))
    return () => s.subscription.unsubscribe()
  }, [])

  const load = async () => {
    const {data} = await supabase.from('bookings').select('*').order('event_date').order('start_time')
    setRows((data ?? []) as Row[])
  }
  const loadProfile = async () => {
    if (!session) return
    const {data:p} = await supabase.from('profiles').select('*').eq('id',session.user.id).maybeSingle()
    setProfile(p as Profile|null)
    if (p?.role === 'admin') { const {data:ps} = await supabase.from('profiles').select('*').order('name'); setProfiles((ps ?? []) as Profile[]) }
  }
  const loadActivity = async () => { const {data} = await supabase.from('activity_log').select('*').order('at',{ascending:false}).limit(100); setActivity((data ?? []) as Activity[]) }

  useEffect(() => {
    if (!session) return
    load(); loadProfile(); loadActivity()
    const ch = supabase.channel('live-bookings').on('postgres_changes',{event:'*',schema:'public',table:'bookings'},() => {load();loadActivity()}).subscribe()
    return () => {supabase.removeChannel(ch)}
  }, [session])

  const candidate:Booking = {...f,event_date:date,status:editing?.status ?? 'tentative'}
  const check = f.venues.length && f.end_time>f.start_time ? findWarnings(candidate,rows) : {blocked:[],warnings:[]}
  const canEdit = (kind:'banquet'|'resto') => profile?.role==='admin' || (profile?.role==='sales' && kind==='banquet') || (profile?.role==='banquet' && kind==='banquet') || (profile?.role==='restaurant' && kind==='resto')

  const save = async () => {
    if (!f.company.trim()) return setMsg('Company or guest name is required.')
    if (!f.venues.length) return setMsg('Select at least one venue or table area.')
    if (check.blocked.length) return setMsg(check.blocked[0]+' Please select another time or venue.')
    const payload = {...f,event_date:date,status:editing?.status ?? 'tentative', ...(f.kind==='resto' ? {kind:'resto'} : {kind:'banquet'})}
    const {error} = editing
      ? await supabase.from('bookings').update(payload).eq('id',editing.id)
      : await supabase.from('bookings').insert(payload)
    if (error) setMsg(error.message)
    else { setMsg(editing?'Booking updated':'Saved as TENTATIVE'); setEditing(null); setF(blank); load() }
  }
  const changeStatus = async (id:string,status:string) => {
    const {error} = await supabase.from('bookings').update({status}).eq('id',id)
    setMsg(error?error.message:`Status changed to ${status.toUpperCase()}`); if(!error) load()
  }
  const remove = async (id:string) => { if(!confirm('Cancel this booking?')) return; changeStatus(id,'cancelled') }
  const edit = (r:Row) => { setEditing(r); setDate(r.event_date); setF({company:r.company,event_name:r.event_name||'',event_type:r.event_type,sales_in_charge:r.sales_in_charge||'',pax:r.pax,start_time:fmtTime(r.start_time),end_time:fmtTime(r.end_time),venues:r.venues,kind:r.kind,contact:r.contact||'',table_no:r.table_no||'',staff:r.staff||'',special_requests:r.special_requests||'',setup:r.setup||'',remarks:r.remarks||''}); setNav('Bookings') }
  const login = async () => {const {error}=await supabase.auth.signInWithPassword({email,password}); if(error)setMsg(error.message)}

  const dayRows = useMemo(()=>rows.filter(r=>r.event_date===date && r.status!=='cancelled'),[rows,date])
  const filteredRows = useMemo(()=>rows.filter(r=>(statusFilter==='all'||r.status===statusFilter)&&(search===''||[r.company,r.event_name,r.sales_in_charge,r.venues.join(' ')].join(' ').toLowerCase().includes(search.toLowerCase()))),[rows,statusFilter,search])
  const monthCells = useMemo(()=>{
    const d=new Date(date+'T12:00:00'), start=new Date(d.getFullYear(),d.getMonth(),1), offset=(start.getDay()+6)%7
    const count=new Date(d.getFullYear(),d.getMonth()+1,0).getDate()
    return Array.from({length:42},(_,i)=>i-offset>=0&&i-offset<count?i-offset+1:null)
  },[date])

  if (!session) return (
    <main className="grid min-h-screen place-items-center bg-slate-100 p-4">
      <section className="w-full max-w-sm space-y-4 rounded-2xl bg-white p-7 shadow-xl">
        <div className="h-10 w-10 rounded-xl bg-teal-700 text-center text-2xl leading-10 text-white">S</div>
        <div><p className="text-xs font-bold uppercase tracking-[.2em] text-teal-700">Operations</p><h1 className="mt-1 text-2xl font-bold">Sales Event Calendar</h1></div>
        <input className="w-full rounded-lg border border-slate-300 p-3" placeholder="Email" value={email} onChange={e=>setEmail(e.target.value)} />
        <input className="w-full rounded-lg border border-slate-300 p-3" type="password" placeholder="Password" value={password} onChange={e=>setPassword(e.target.value)} />
        <button className="w-full rounded-lg bg-teal-700 p-3 font-semibold text-white" onClick={login}>Sign in</button>
        {msg&&<p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{msg}</p>}
      </section>
    </main>)

  const exportExcel = async () => {
    // @ts-ignore -- supplied by the xlsx package after npm install
    const XLSX = await import('xlsx')
    const data=filteredRows.map(r=>({Date:r.event_date,Time:`${fmtTime(r.start_time)}-${fmtTime(r.end_time)}`,Kind:r.kind,Company:r.company||r.event_name||'',Type:r.event_type,Sales:r.sales_in_charge||'',Pax:r.pax,Venues:r.venues.join(', '),Status:r.status}))
    const ws=XLSX.utils.json_to_sheet(data), wb=XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb,ws,'Bookings'); XLSX.writeFile(wb,`sevc-bookings-${today()}.xlsx`)
  }

  const bookingForm = (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="mb-4 flex items-center justify-between"><div><p className="text-xs font-bold uppercase tracking-wider text-teal-700">{editing?'Edit record':'Create record'}</p><h2 className="text-lg font-bold">{f.kind==='resto'?'Restaurant reservation':'New banquet booking'}</h2></div>
        <div className="flex rounded-lg bg-slate-100 p-1 text-sm"><button onClick={()=>setF({...f,kind:'banquet',venues:[],event_type:'Meeting'})} className={`rounded-md px-3 py-1.5 ${f.kind==='banquet'?'bg-white shadow':''}`}>Banquet</button><button onClick={()=>setF({...f,kind:'resto',venues:['Amarillo Dining'],event_type:'Restaurant'})} className={`rounded-md px-3 py-1.5 ${f.kind==='resto'?'bg-white shadow':''}`}>Restaurant</button></div>
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        <Field label={f.kind==='resto'?'Guest name':'Company'}><input value={f.company} onChange={e=>setF({...f,company:e.target.value})} placeholder={f.kind==='resto'?'Guest name':'Company name'} /></Field>
        <Field label="Event name"><input value={f.event_name} onChange={e=>setF({...f,event_name:e.target.value})} placeholder="Optional" /></Field>
        <Field label="Booking date"><input type="date" value={date} onChange={e=>setDate(e.target.value)} /></Field>
        {f.kind==='banquet' ? <Field label="Event type"><select value={f.event_type} onChange={e=>setF({...f,event_type:e.target.value})}>{['Meeting','Social','Wedding','Corporate Event','Orientation','Conference','Other'].map(t=><option key={t}>{t}</option>)}</select></Field> : <Field label="Table"><input value={f.table_no} onChange={e=>setF({...f,table_no:e.target.value})} placeholder="Table number" /></Field>}
        {f.kind==='banquet'&&<Field label="Sales in-charge"><input value={f.sales_in_charge} onChange={e=>setF({...f,sales_in_charge:e.target.value})} /></Field>}
        <Field label="Pax"><input type="number" min={1} value={f.pax} onChange={e=>setF({...f,pax:+e.target.value})} /></Field>
        <Field label="Start"><input type="time" value={f.start_time} onChange={e=>setF({...f,start_time:e.target.value})} /></Field>
        <Field label="End"><input type="time" value={f.end_time} onChange={e=>setF({...f,end_time:e.target.value})} /></Field>
        {f.kind==='resto'&&<><Field label="Contact"><input value={f.contact} onChange={e=>setF({...f,contact:e.target.value})} /></Field><Field label="Staff"><input value={f.staff} onChange={e=>setF({...f,staff:e.target.value})} /></Field><Field label="Special requests"><input value={f.special_requests} onChange={e=>setF({...f,special_requests:e.target.value})} /></Field></>}
      </div>
      {f.kind==='banquet'&&<div className="mt-4"><p className="mb-2 text-sm font-semibold text-slate-700">Venues</p><div className="flex flex-wrap gap-2">{VENUES.filter(v=>v!=='Amarillo Dining').map(v=><label key={v} className={`cursor-pointer rounded-lg border px-3 py-2 text-sm ${f.venues.includes(v)?'border-teal-700 bg-teal-50 text-teal-800':'border-slate-200'}`}><input className="mr-2" type="checkbox" checked={f.venues.includes(v)} onChange={e=>setF({...f,venues:e.target.checked?[...f.venues,v]:f.venues.filter(x=>x!==v)})}/>{v}</label>)}</div></div>}
      {f.kind==='resto'&&<div className="mt-4 rounded-lg border border-teal-100 bg-teal-50 p-3 text-sm text-teal-900">Restaurant area: Amarillo Dining</div>}
      {check.blocked.map(w=><p key={w} className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">⛔ {w}</p>)}
      {check.warnings.map(w=><p key={w} className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">⚠ {w}</p>)}
      <div className="mt-4 flex gap-2"><button className="rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-40" disabled={!canEdit(f.kind)} onClick={save}>{editing?'Update booking':'Save tentative'}</button>{editing&&<button className="rounded-lg border px-4 py-2 text-sm" onClick={()=>{setEditing(null);setF(blank)}}>Cancel edit</button>}</div>
      {msg&&<p className="mt-3 text-sm text-slate-600">{msg}</p>}
    </section>)

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <div className="brand-mark" aria-label="Sales Event Calendar logo"><span>Yello!</span><span className="brand-spark">✦</span></div>
        <p className="sidebar-caption">Events &amp; Venues</p>
        <nav className="sidebar-nav" aria-label="Main navigation">
          {MENU.map(item=><button key={item.label} onClick={()=>setNav(item.view)} className={`side-nav-item ${nav===item.view?'active':''}`}>{item.label}</button>)}
        </nav>
        <div className="sidebar-footer">
          <span>{profile?.name || profile?.role || 'Staff'}{profile?.role ? `, ${profile.role}` : ''}</span>
          <button onClick={()=>supabase.auth.signOut()}>Log out</button>
        </div>
      </aside>
      <section className="app-main">
        <header className="page-toolbar">
          <h1>{nav==='Dashboard'?'Dashboard':MENU.find(item=>item.view===nav)?.label || nav}</h1>
          <div className="toolbar-actions">
            <label className="sr-only" htmlFor="dashboard-date">Selected date</label>
            <input id="dashboard-date" type="date" value={date} onChange={e=>setDate(e.target.value)} className="top-date"/>
            <button className="export-button" onClick={exportExcel}>↓ <span>Export</span></button>
          </div>
        </header>
        <div className="page-content">
        {nav==='Dashboard'&&<AnalyticsDashboard rows={rows} date={date}/>}
        {nav==='Calendar'&&<section className="card"><div className="mb-4 flex items-center justify-between"><h2 className="section-title">Sales calendar</h2><div className="flex rounded-lg bg-slate-100 p-1">{(['Day','Week','Month','Year'] as const).map(v=><button key={v} onClick={()=>setCalendarView(v)} className={`rounded-md px-3 py-1.5 text-sm ${calendarView===v?'bg-white shadow':''}`}>{v}</button>)}</div></div>
          {calendarView==='Month'&&<MonthGrid date={date} cells={monthCells} rows={rows} onDate={setDate}/>} 
          {calendarView==='Day'&&<div className="space-y-2"><h3 className="font-semibold">{date}</h3><BookingList rows={dayRows} onEdit={edit} onStatus={changeStatus}/></div>}
          {calendarView==='Week'&&<WeekView date={date} rows={rows} onDate={setDate}/>} 
          {calendarView==='Year'&&<YearView date={date} rows={rows}/>} 
        </section>}
        {nav==='Venues'&&<section className="card"><h2 className="section-title">Venue availability timelines</h2><VenueTimelines date={date} rows={rows}/></section>}
        {nav==='Operations'&&<div className="grid gap-4 lg:grid-cols-[1fr_320px]"><section className="card"><h2 className="section-title">Daily operations — {date}</h2><BookingList rows={dayRows} onEdit={edit} onStatus={changeStatus}/></section><aside>{bookingForm}</aside></div>}
        {(nav==='Bookings'||nav==='New Booking')&&<div className="grid gap-4 xl:grid-cols-[280px_1fr]"><aside>{bookingForm}</aside><section className="card"><div className="mb-4 flex flex-wrap gap-2"><h2 className="mr-auto section-title">Booking management</h2><input className="rounded-lg border px-3 py-2 text-sm" placeholder="Search" value={search} onChange={e=>setSearch(e.target.value)}/><select className="rounded-lg border px-3 py-2 text-sm" value={statusFilter} onChange={e=>setStatusFilter(e.target.value)}><option value="all">All statuses</option>{statuses.map(s=><option key={s}>{s}</option>)}</select></div><BookingTable rows={filteredRows} onEdit={edit} onStatus={changeStatus}/></section></div>}
        {nav==='Reports'&&<section className="card"><div className="mb-5 flex items-center"><div><h2 className="section-title">Reports</h2><p className="text-sm text-slate-500">Export the current filtered booking set.</p></div><button onClick={exportExcel} className="ml-auto rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white">Export Excel (.xlsx)</button></div><div className="grid gap-3 sm:grid-cols-3"><ReportCard title="Revenue pipeline" value={`${rows.filter(r=>r.status==='confirmed').reduce((n,r)=>n+r.pax,0)} pax`} note="Confirmed guest count"/><ReportCard title="Tentative" value={rows.filter(r=>r.status==='tentative').length} note="Awaiting confirmation"/><ReportCard title="This month" value={rows.filter(r=>r.event_date.startsWith(today().slice(0,7))).length} note="All booking records"/></div><div className="mt-5"><BookingTable rows={filteredRows} onEdit={edit} onStatus={changeStatus}/></div></section>}
        {nav==='Activity'&&<section className="card"><h2 className="section-title">Activity log</h2><div className="divide-y">{activity.map(a=><div key={a.id} className="py-3 text-sm"><span className="mr-2 rounded bg-slate-100 px-2 py-1 font-bold uppercase text-slate-600">{a.action}</span><span>Booking {a.booking_id?.slice(0,8)}</span><span className="float-right text-slate-500">{new Date(a.at).toLocaleString()}</span></div>)}</div></section>}
        {nav==='Settings'&&<Settings profile={profile} profiles={profiles} onRefresh={loadProfile}/>} 
        </div>
      </section>
    </main>)
}

function AnalyticsDashboard({rows,date}:{rows:Row[];date:string}) {
  const month=date.slice(0,7), year=date.slice(0,4)
  const monthRows=rows.filter(r=>r.event_date.startsWith(month))
  const activeMonth=monthRows.filter(r=>['tentative','confirmed','seated'].includes(r.status))
  const monthEvents=monthRows.filter(r=>r.status!=='cancelled')
  const bookedHours=activeMonth.reduce((sum,r)=>{
    const duration=(toMins(r.end_time)-toMins(r.start_time))/60
    return sum+duration*r.venues.length
  },0)
  const daysInMonth=new Date(+year,+date.slice(5,7),0).getDate()
  const utilization=Math.round(bookedHours/(VENUES.length*14*daysInMonth)*100)
  const monthly=Array.from({length:12},(_,i)=>({
    label:new Date(+year,i,1).toLocaleDateString('en',{month:'short'}),
    count:rows.filter(r=>r.event_date.startsWith(`${year}-${String(i+1).padStart(2,'0')}`)&&r.status!=='cancelled').length,
  }))
  const venues=VENUES.map(venue=>({label:venue,count:activeMonth.filter(r=>r.venues.includes(venue)).length}))
  const eventTypes=Array.from(new Set(monthEvents.filter(r=>r.kind!=='resto').map(r=>r.event_type)))
    .map(label=>({label,count:monthEvents.filter(r=>r.kind!=='resto'&&r.event_type===label).length}))
  return <div className="dashboard-content">
    <div className="metric-grid">
      <Metric title="Events this month" value={monthEvents.length}/>
      <Metric title="Confirmed" value={monthRows.filter(r=>r.status==='confirmed').length}/>
      <Metric title="Tentative" value={monthRows.filter(r=>r.status==='tentative').length}/>
      <Metric title="Cancelled" value={monthRows.filter(r=>r.status==='cancelled').length}/>
      <Metric title="Expected pax" value={activeMonth.reduce((sum,r)=>sum+r.pax,0)}/>
      <Metric title="Venue utilization" value={`${utilization}%`}/>
      <Metric title="Restaurant reservations" value={monthRows.filter(r=>r.kind==='resto'&&r.status!=='cancelled').length}/>
    </div>
    <p className="chart-note">Utilization = booked venue-hours ÷ (4 venues × 14 hours × days in month).</p>
    <div className="analytics-grid">
      <ChartCard title="Events per month"><BarList rows={monthly} max={Math.max(...monthly.map(x=>x.count),1)}/></ChartCard>
      <ChartCard title="Bookings per venue"><BarList rows={venues} max={Math.max(...venues.map(x=>x.count),1)}/></ChartCard>
      <ChartCard title="Tentative vs. confirmed"><BarList rows={[
        {label:'Tentative',count:monthRows.filter(r=>r.status==='tentative').length,color:'green'},
        {label:'Confirmed',count:monthRows.filter(r=>r.status==='confirmed').length,color:'green'},
      ]} max={Math.max(monthRows.filter(r=>['tentative','confirmed'].includes(r.status)).length,1)}/></ChartCard>
      <ChartCard title="Events by type"><BarList rows={eventTypes} max={Math.max(...eventTypes.map(x=>x.count),1)}/></ChartCard>
    </div>
  </div>
}

function Metric({title,value}:{title:string;value:number|string}) {
  return <div className="metric-card"><strong>{value}</strong><span>{title}</span></div>
}

function ChartCard({title,children}:{title:string;children:React.ReactNode}) {
  return <section className="analytics-card"><h2>{title}</h2>{children}</section>
}

function BarList({rows,max}:{rows:{label:string;count:number;color?:string}[];max:number}) {
  if(!rows.length)return <p className="chart-empty">No data for this month.</p>
  return <div className="bar-list">{rows.map(row=><div className="bar-row" key={row.label}>
    <span className="bar-label" title={row.label}>{row.label}</span>
    <span className="bar-track"><span className={`bar-fill ${row.color==='green'?'green':''}`} style={{width:`${row.count?Math.max(3,row.count/max*100):0}%`}}/></span>
    <span className="bar-value">{row.count}</span>
  </div>)}</div>
}

function Field({label,children}:{label:string;children:React.ReactNode}){return <label className="text-sm font-semibold text-slate-700"><span className="mb-1 block">{label}</span><div className="field">{children}</div></label>}
function Stats({rows}:{rows:Row[]}){const live=rows.filter(r=>!['cancelled','completed','noshow'].includes(r.status));return <div className="grid grid-cols-2 gap-3 lg:grid-cols-4"><Stat title="Active bookings" value={live.length} color="text-teal-700"/><Stat title="Confirmed" value={rows.filter(r=>r.status==='confirmed').length} color="text-emerald-700"/><Stat title="Tentative" value={rows.filter(r=>r.status==='tentative').length} color="text-amber-700"/><Stat title="Total pax" value={rows.reduce((n,r)=>n+r.pax,0)} color="text-violet-700"/></div>}
function Stat({title,value,color}:{title:string;value:number;color:string}){return <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-sm text-slate-500">{title}</p><p className={`mt-1 text-3xl font-bold ${color}`}>{value}</p></div>}
function ReportCard({title,value,note}:{title:string;value:string|number;note:string}){return <div className="rounded-xl border border-slate-200 p-4"><p className="text-sm text-slate-500">{title}</p><p className="mt-2 text-2xl font-bold">{value}</p><p className="mt-1 text-xs text-slate-400">{note}</p></div>}

function MonthGrid({date,cells,rows,onDate}:{date:string,cells:(number|null)[],rows:Row[],onDate:(d:string)=>void}){const d=new Date(date+'T12:00:00');return <div><div className="mb-2 grid grid-cols-7 text-center text-xs font-bold uppercase text-slate-400">{['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(x=><span key={x}>{x}</span>)}</div><div className="grid grid-cols-7 overflow-hidden rounded-lg border border-slate-200">{cells.map((day,i)=>{const ds=day?`${date.slice(0,7)}-${String(day).padStart(2,'0')}`:'';const rs=rows.filter(r=>r.event_date===ds&&!['cancelled'].includes(r.status));return <button key={i} onClick={()=>day&&onDate(ds)} className="min-h-24 border-b border-r border-slate-100 p-1.5 text-left align-top hover:bg-slate-50"><span className="text-xs font-semibold text-slate-500">{day||''}</span>{rs.slice(0,3).map(r=><div key={r.id} className={`mt-1 truncate rounded px-1 py-0.5 text-[10px] ${r.status==='confirmed'?'bg-emerald-100 text-emerald-800':r.status==='tentative'?'bg-amber-100 text-amber-800':'bg-slate-100'}`}>{fmtTime(r.start_time)} {r.company}</div>)}</button>})}</div></div>}
function WeekView({date,rows,onDate}:{date:string,rows:Row[],onDate:(d:string)=>void}){const d=new Date(date+'T12:00:00'), monday=new Date(d);monday.setDate(d.getDate()-((d.getDay()+6)%7));return <div className="grid grid-cols-7 gap-2">{Array.from({length:7},(_,i)=>{const x=new Date(monday);x.setDate(monday.getDate()+i);const ds=x.toISOString().slice(0,10),rs=rows.filter(r=>r.event_date===ds&&!['cancelled'].includes(r.status));return <button key={ds} onClick={()=>onDate(ds)} className="min-h-64 rounded-lg border p-2 text-left"><p className="mb-2 text-xs font-bold text-slate-500">{x.toLocaleDateString(undefined,{weekday:'short'})} {x.getDate()}</p>{rs.map(r=><div key={r.id} className="mb-2 rounded bg-teal-50 p-2 text-xs"><b>{fmtTime(r.start_time)}</b><br/> {r.company}</div>)}</button>})}</div>}
function YearView({date,rows}:{date:string,rows:Row[]}){const y=+date.slice(0,4);return <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{Array.from({length:12},(_,m)=>{const n=rows.filter(r=>r.event_date.startsWith(`${y}-${String(m+1).padStart(2,'0')}`)&&r.status!=='cancelled').length;return <div key={m} className="rounded-xl border p-4"><p className="font-semibold">{new Date(y,m).toLocaleDateString(undefined,{month:'long'})}</p><p className="mt-2 text-2xl font-bold text-teal-700">{n}</p><p className="text-xs text-slate-500">active bookings</p></div>})}</div>}

function VenueTimelines({date,rows}:{date:string,rows:Row[]}){return <div className="space-y-4">{VENUES.map(v=>{const rs=rows.filter(r=>r.event_date===date&&r.status!=='cancelled'&&r.venues.includes(v)).sort((a,b)=>a.start_time.localeCompare(b.start_time));return <div key={v} className="grid gap-2 md:grid-cols-[150px_1fr]"><b className="text-sm">{v}</b><div className="relative h-12 overflow-hidden rounded-lg bg-slate-100"><div className="absolute inset-y-0 left-0 w-px bg-slate-300"/><div className="absolute inset-y-0 right-0 w-px bg-slate-300"/><div className="absolute inset-x-0 top-1/2 border-t border-dashed border-slate-300"/> {rs.map(r=>{const sm=toMins(r.start_time),em=toMins(r.end_time),l=((sm-480)/720)*100,w=((em-sm)/720)*100;return <div key={r.id} title={`${r.company} ${fmtTime(r.start_time)}-${fmtTime(r.end_time)}`} className="absolute top-2 h-8 rounded-md bg-teal-600 px-1 text-[10px] leading-8 text-white" style={{left:`${Math.max(0,l)}%`,width:`${Math.min(100-l,Math.max(w,3))}%`}}>{r.company}</div>})}</div></div>})}</div>}
const toMins=(t:string)=>+t.slice(0,2)*60+ +t.slice(3,5)

function StatusChart({rows}:{rows:Row[]}){const vals=statuses.map(s=>({s,n:rows.filter(r=>r.status===s).length})).filter(x=>x.n);const max=Math.max(...vals.map(x=>x.n),1);return <div className="space-y-3">{vals.map(v=><div key={v.s}><div className="mb-1 flex justify-between text-sm"><span className="capitalize">{v.s}</span><b>{v.n}</b></div><div className="h-2 rounded-full bg-slate-100"><div className="h-2 rounded-full bg-teal-600" style={{width:`${v.n/max*100}%`}}/></div></div>)}</div>}

function BookingList({rows,onEdit,onStatus}:{rows:Row[],onEdit:(r:Row)=>void,onStatus:(id:string,s:string)=>void}){if(!rows.length)return <p className="py-8 text-center text-sm text-slate-500">No bookings found.</p>;return <div className="divide-y">{rows.map(r=><div key={r.id} className="flex items-center gap-3 py-3"><div className="w-16 text-sm font-bold text-slate-700">{fmtTime(r.start_time)}</div><div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold">{r.company||r.event_name}</p><p className="truncate text-xs text-slate-500">{r.venues.join(', ')} · {r.pax} pax</p></div><StatusBadge status={r.status}/><button onClick={()=>onEdit(r)} className="text-sm underline">Edit</button>{r.status==='tentative'&&<button onClick={()=>onStatus(r.id,'confirmed')} className="rounded bg-emerald-600 px-2 py-1 text-xs font-bold text-white">Confirm</button>}</div>)}</div>}
function BookingTable({rows,onEdit,onStatus}:{rows:Row[],onEdit:(r:Row)=>void,onStatus:(id:string,s:string)=>void}){if(!rows.length)return <p className="py-10 text-center text-sm text-slate-500">No matching records.</p>;return <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="border-b text-xs uppercase text-slate-400"><tr><th className="p-2">Date / time</th><th>Company</th><th>Venue</th><th>Pax</th><th>Status</th><th></th></tr></thead><tbody>{rows.map(r=><tr key={r.id} className="border-b last:border-0"><td className="p-2"><b>{r.event_date}</b><br/>{fmtTime(r.start_time)}-{fmtTime(r.end_time)}</td><td><b>{r.company||r.event_name}</b><br/><span className="text-xs text-slate-500">{r.event_type}</span></td><td>{r.venues.join(', ')}</td><td>{r.pax}</td><td><StatusBadge status={r.status}/></td><td className="space-x-2 text-right"><button onClick={()=>onEdit(r)} className="underline">Edit</button>{r.status==='tentative'&&<button onClick={()=>onStatus(r.id,'confirmed')} className="underline text-emerald-700">Confirm</button>}{r.status!=='cancelled'&&<button onClick={()=>onStatus(r.id,'cancelled')} className="underline text-red-600">Cancel</button>}</td></tr>)}</tbody></table></div>}
function StatusBadge({status}:{status:string}){const c=status==='confirmed'||status==='completed'||status==='seated'?'bg-emerald-100 text-emerald-800':status==='tentative'?'bg-amber-100 text-amber-800':status==='cancelled'||status==='noshow'?'bg-red-100 text-red-700':'bg-slate-100 text-slate-700';return <span className={`rounded-full px-2 py-1 text-xs font-bold ${c}`}>{status}</span>}

function Settings({profile,profiles,onRefresh}:{profile:Profile|null,profiles:Profile[],onRefresh:()=>void}){
  const [capacity,setCapacity]=useState(150), [saved,setSaved]=useState('')
  useEffect(()=>{
    void (async()=>{
      const {data}=await supabase.from('app_settings').select('*').eq('id','default').maybeSingle()
      if(data)setCapacity(data.kitchen_capacity_pax??150)
    })()
  },[])
  const change=async(id:string,role:string)=>{await supabase.from('profiles').update({role}).eq('id',id);onRefresh()}
  const saveCapacity=async()=>{const {error}=await supabase.from('app_settings').update({kitchen_capacity_pax:capacity,updated_at:new Date().toISOString()}).eq('id','default');setSaved(error?error.message:'Shared-resource settings saved')}
  return <div className="grid gap-4 lg:grid-cols-2">
    <section className="card"><h2 className="section-title">Shared-resource rules</h2><p className="text-sm text-slate-600">Amarillo Dining is shared between banquet functions and restaurant reservations. Confirmed overlaps are blocked by the database trigger. Tentative entries remain visible for planning and must be confirmed only after review.</p>
      <div className="mt-4 rounded-lg bg-slate-50 p-4"><label className="text-sm font-semibold">Kitchen capacity (pax)</label><div className="mt-2 flex gap-2"><input className="w-28 rounded border p-2" type="number" min={1} value={capacity} disabled={profile?.role!=='admin'} onChange={e=>setCapacity(+e.target.value)}/>{profile?.role==='admin'&&<button className="rounded bg-teal-700 px-3 py-2 text-sm font-semibold text-white" onClick={saveCapacity}>Save</button>}</div>{saved&&<p className="mt-2 text-xs text-slate-500">{saved}</p>}</div>
    </section>
    <section className="card"><h2 className="section-title">Roles & staff</h2>{profile?.role==='admin'?<div className="divide-y">{profiles.map(p=><div key={p.id} className="flex items-center py-3"><div className="flex-1"><b className="text-sm">{p.name||p.id.slice(0,8)}</b></div><select className="rounded border p-2 text-sm" value={p.role} onChange={e=>change(p.id,e.target.value)}>{['admin','sales','banquet','restaurant','viewer'].map(r=><option key={r}>{r}</option>)}</select></div>)}</div>:<p className="text-sm text-slate-500">Only administrators can manage staff roles.</p>}</section>
  </div>
}
