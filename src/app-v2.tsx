import React, { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Session } from "@supabase/supabase-js";
import "./app-v2.css";
import { supabase, supabaseConfigured } from "./platform/supabase";
import * as data from "./platform/data";
import type { ProposedProcess } from "./domain/types";
import { VoiceInputController } from "./voice-input";

type Page = "home" | "conversations" | "briefs" | "processes" | "workspace" | "artifacts" | "automations" | "resources";
type Notice = { kind: "success" | "warning" | "error" | "info"; message: string };
type ChatLine = { id: string; role: "user" | "assistant"; content: string };

const navigation: Array<{ id: Page; label: string; icon: string; group: string }> = [
  { id: "home", label: "Home", icon: "home", group: "OVERVIEW" },
  { id: "conversations", label: "Conversations", icon: "message", group: "WORK" },
  { id: "briefs", label: "Briefs", icon: "brief", group: "WORK" },
  { id: "processes", label: "Processes", icon: "layers", group: "WORK" },
  { id: "workspace", label: "Workspace", icon: "window", group: "WORK" },
  { id: "artifacts", label: "Artifacts", icon: "archive", group: "OUTPUTS" },
  { id: "automations", label: "Automations", icon: "calendar", group: "SYSTEM" },
  { id: "resources", label: "Resources & connections", icon: "plug", group: "SYSTEM" }
];

const paths: Record<string, string> = {
  home: "M3 10.5 12 3l9 7.5M5.5 9.5V21h13V9.5M9 21v-7h6v7",
  message: "M4 4.5h16v12H9l-5 4v-16ZM8 9h8M8 13h5",
  brief: "M6 3h8l5 5v13H6zM14 3v5h5M9 14l2 2 4-4",
  layers: "m12 3 9 5-9 5-9-5 9-5ZM3 12l9 5 9-5M3 16l9 5 9-5",
  window: "M3 4h18v16H3zM3 9h18M9 9v11",
  archive: "M4 4h16v4H4zM6 8v12h12V8M10 12h4",
  calendar: "M4 5h16v16H4zM8 3v4M16 3v4M4 10h16",
  plug: "M8 3v6M16 3v6M5 9h14v3a7 7 0 0 1-14 0V9ZM12 19v2",
  plus: "M12 5v14M5 12h14",
  send: "m3 11 18-8-8 18-2.5-7.5L3 11ZM10.5 13.5 21 3",
  mic: "M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3ZM6 10v1a6 6 0 0 0 12 0v-1M12 17v4M9 21h6",
  check: "m5 12 4 4L19 6",
  search: "M20 20l-4.5-4.5M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0Z",
  arrow: "M5 12h14M13 6l6 6-6 6",
  close: "m6 6 12 12M18 6 6 18",
  clock: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 7v5l3 2",
  play: "m8 5 11 7-11 7z",
  refresh: "M20 7v5h-5M4 17v-5h5M5.5 9A7 7 0 0 1 18 6l2 6M4 12l2 6a7 7 0 0 0 12.5-3",
  alert: "M12 3 2.5 20h19L12 3ZM12 9v5M12 17v.1",
  eye: "M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6ZM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z",
  minimize: "M5 12h14",
  logout: "M10 4H4v16h6M14 8l4 4-4 4M8 12h10",
  edit: "m4 16-.8 4.8L8 20l11-11-4-4L4 16ZM13.5 6.5l4 4",
  filter: "M4 5h16M7 12h10M10 19h4",
  spark: "M12 2l1.8 6.2L20 10l-6.2 1.8L12 18l-1.8-6.2L4 10l6.2-1.8L12 2Z",
  external: "M14 4h6v6M20 4l-9 9M18 13v6H4V5h6"
};

function Icon({ name, size = 18 }: { name: string; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name] || paths.spark}/></svg>;
}

function Pill({ status }: { status: string }) {
  const name = status.toLowerCase().replace(/[^a-z0-9_-]/g, "-");
  return <span className={"pill pill-" + name}><i/>{status.replace(/_/g," ")}</span>;
}

function dateLabel(value?: string | number | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-ZA", { day:"numeric",month:"short",hour:"2-digit",minute:"2-digit" }).format(date);
}

function Header({ kicker,title,description,action }: { kicker:string;title:string;description:string;action?:React.ReactNode }) {
  return <div className="page-head"><div><div className="eyebrow">{kicker}</div><h1>{title}</h1><p>{description}</p></div>{action?<div>{action}</div>:null}</div>;
}

function Empty({ icon = "spark",title,description,action }: { icon?:string;title:string;description:string;action?:React.ReactNode }) {
  return <div className="empty-state"><div className="empty-symbol"><Icon name={icon} size={22}/></div><h3>{title}</h3><p>{description}</p>{action||null}</div>;
}

function Toast({ notice,onDismiss }: { notice:Notice|null;onDismiss:()=>void }) {
  if(!notice)return null;
  return <div className={"toast toast-"+notice.kind} role="status"><span>{notice.message}</span><button onClick={onDismiss} aria-label="Dismiss"><Icon name="close" size={14}/></button></div>;
}

function SetupScreen({ config,onRetry }: { config:any;onRetry:()=>void }) {
  const checks=[
    {label:"Browser workspace configuration",ok:supabaseConfigured,note:supabaseConfigured?"Supabase browser URL and publishable key found.":"Add VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY."},
    {label:"Server workspace verification",ok:config?.databaseConfigured,note:config?.databaseConfigured?"Server-side Supabase verification is configured.":"Add SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY on the server."},
    {label:"AI conversation and planning",ok:config?.llmConfigured,note:config?.llmConfigured?"OpenRouter is configured.":"Add OPENROUTER_API_KEY on the server."}
  ];
  return <div className="setup-page"><header className="brand-header"><div className="brand-symbol">e</div><strong>eSirVibe</strong><span>VIBE COMPUTING</span></header>
    <main className="setup-main"><div className="setup-orb"><Icon name="spark" size={25}/></div><div className="eyebrow">A NEW WAY TO WORK WITH YOUR COMPUTER</div><h1>Give your computer<br/><em>an objective.</em></h1><p className="setup-lead">Conversation becomes a brief. Approved briefs become processes. Processes use real resources to produce work you can inspect.</p>
      <div className="setup-card"><div className="setup-card-head"><strong>Workspace setup</strong><span>PREVIEW CONFIGURATION</span></div>{checks.map((item)=><div className="setup-line" key={item.label}><span className={item.ok?"setup-check":"setup-alert"}><Icon name={item.ok?"check":"alert"} size={15}/></span><div><strong>{item.label}</strong><small>{item.note}</small></div><Pill status={item.ok?"configured":"not_configured"}/></div>)}
        <div className="setup-variables"><span>Configure these variables in Vercel</span><code>VITE_SUPABASE_URL</code><code>VITE_SUPABASE_PUBLISHABLE_KEY</code><code>SUPABASE_URL</code><code>SUPABASE_PUBLISHABLE_KEY</code><code>OPENROUTER_API_KEY</code><p>Apply <b>supabase/migrations/202612130001_core_lifecycle.sql</b> to the Supabase project before enabling sign-in. Never put a service-role key in a VITE_ variable.</p></div>
      </div><button className="btn btn-secondary" onClick={onRetry}><Icon name="refresh" size={15}/> Recheck configuration</button>
    </main><footer className="setup-footer"><span>eSirVibe · Process computing environment</span><span>Human approval stays in control.</span></footer>
  </div>;
}

function AuthScreen({ onNotice }: { onNotice:(notice:Notice)=>void }) {
  const [mode,setMode]=useState<"signin"|"signup">("signin");
  const [email,setEmail]=useState("");const [password,setPassword]=useState("");const [busy,setBusy]=useState(false);
  async function submit(event:React.FormEvent){
    event.preventDefault();if(!supabase)return;setBusy(true);
    try{
      if(mode==="signin"){const result=await supabase.auth.signInWithPassword({email:email.trim(),password});if(result.error)throw result.error;}
      else{const result=await supabase.auth.signUp({email:email.trim(),password});if(result.error)throw result.error;if(!result.data.session)onNotice({kind:"info",message:"Check your email to confirm your account, then sign in."});}
    }catch(error){onNotice({kind:"error",message:error instanceof Error?error.message:"Sign-in failed."});}
    finally{setBusy(false);}
  }
  return <div className="auth-page"><section className="auth-intro"><div className="brand-header"><div className="brand-symbol">e</div><strong>eSirVibe</strong><span>VIBE COMPUTING</span></div><div className="auth-intro-copy"><div className="eyebrow">COMPUTING, ORGANISED AROUND INTENT</div><h1>Tell it what<br/>needs to happen.</h1><p>eSirVibe helps you understand the work, approve a plan and supervise the computer while it gets things done.</p><div className="auth-steps"><span>Conversation</span><b>→</b><span>Brief</span><b>→</b><span>Processes</span><b>→</b><span>Results</span></div></div><div className="auth-foot">A human-led process computing environment.</div></section>
    <section className="auth-form-wrap"><form className="auth-form" onSubmit={(event)=>void submit(event)}><div className="eyebrow">{mode==="signin"?"WELCOME BACK":"GET STARTED"}</div><h2>{mode==="signin"?"Sign in":"Create an account"}</h2><p>{mode==="signin"?"Continue to your conversations, briefs and work.":"Your briefs and execution history will be tied to your workspace."}</p><label>Email address<input type="email" value={email} onChange={(e)=>setEmail(e.target.value)} autoComplete="email" required/></label><label>Password<input type="password" value={password} onChange={(e)=>setPassword(e.target.value)} autoComplete={mode==="signin"?"current-password":"new-password"} minLength={8} required/></label><button className="btn btn-primary btn-wide" disabled={busy}>{busy?"Please wait…":mode==="signin"?"Sign in":"Create account"}<Icon name="arrow" size={16}/></button><div className="auth-switch">{mode==="signin"?"New to eSirVibe?":"Already have an account?"}<button type="button" onClick={()=>setMode(mode==="signin"?"signup":"signin")}>{mode==="signin"?"Create account":"Sign in"}</button></div><small className="auth-policy"><Icon name="check" size={13}/> Workspace records are protected by signed-in database access policies.</small></form></section>
  </div>;
}

function Sidebar({ page,setPage,email,onSignOut }: { page:Page;setPage:(page:Page)=>void;email:string;onSignOut:()=>void }) {
  const groups=["OVERVIEW","WORK","OUTPUTS","SYSTEM"];
  return <aside className="sidebar"><div className="side-brand"><div className="brand-symbol">e</div><div><strong>eSirVibe</strong><small>VIBE COMPUTING</small></div></div><div className="workspace-selector"><div className="workspace-monogram">W</div><div><strong>My workspace</strong><small>Personal workspace</small></div><span>⌄</span></div><nav>{groups.map((group)=><div className="nav-group" key={group}><div className="nav-caption">{group}</div>{navigation.filter((item)=>item.group===group).map((item)=><button className={"nav-link "+(page===item.id?"selected":"")} key={item.id} onClick={()=>setPage(item.id)}><Icon name={item.icon} size={17}/><span>{item.label}</span></button>)}</div>)}</nav><div className="side-bottom"><div className="account-line"><div className="account-avatar">{(email||"U").slice(0,1).toUpperCase()}</div><div className="account-copy"><strong>{email}</strong><small>Workspace member</small></div><button className="icon-btn" title="Sign out" onClick={onSignOut}><Icon name="logout" size={16}/></button></div><div className="workspace-secure"><i/> Private workspace</div></div></aside>;
}

function Topbar({title,onRefresh,busy}:{title:string;onRefresh:()=>void;busy:boolean}) {
  return <header className="topbar"><div className="crumb"><span>Workspace</span><b>/</b><strong>{title}</strong></div><div className="top-actions"><span><i/> Workspace connected</span><button className="icon-btn" onClick={onRefresh} disabled={busy} title="Refresh"><Icon name="refresh" size={16}/></button><div className="top-avatar">e</div></div></header>;
}

function HomePage({conversations,briefs,runs,processes,artifacts,onConversation,onBrief,onOpenBrief,onProcesses}:{conversations:data.ConversationRecord[];briefs:data.BriefRecord[];runs:data.ExecutionRunRecord[];processes:data.ProcessRecord[];artifacts:data.ArtifactRecord[];onConversation:()=>void;onBrief:()=>void;onOpenBrief:(id:string)=>void;onProcesses:()=>void}) {
  const active=processes.filter((p)=>["queued","initializing","running","waiting","blocked"].includes(p.status));
  return <div className="page-body"><Header kicker="YOUR WORKSPACE" title="Good work starts with intent." description="Describe what you want done. eSirVibe will help shape it into an approved plan."/>
    <section className="hero-panel"><div className="hero-text"><span className="hero-tag"><Icon name="spark" size={13}/> PROCESS COMPUTING</span><h2>Your objectives,<br/><em>turned into work.</em></h2><p>Start with a conversation or create a brief directly. You stay in control of what gets approved and executed.</p><div className="hero-buttons"><button className="btn btn-primary" onClick={onConversation}><Icon name="message" size={16}/> Start a conversation</button><button className="btn btn-secondary" onClick={onBrief}><Icon name="plus" size={16}/> Create a brief</button></div></div>
      <div className="hero-flow"><div className="flow-heading">THE WORK LIFECYCLE</div>{[["01","Conversation","Express the objective"],["02","Brief","Define the work"],["03","Approval","Authorise the plan"],["04","Processes","Computer work"],["05","Review","Inspect the results"]].map((item)=><div className="flow-step" key={item[0]}><span>{item[0]}</span><div><strong>{item[1]}</strong><small>{item[2]}</small></div><i>{item[0]==="05"?"✓":"→"}</i></div>)}</div>
    </section>
    <div className="metric-grid">{[{label:"Conversations",value:conversations.length,sub:"Saved discussions",icon:"message"},{label:"Briefs",value:briefs.length,sub:"Work specifications",icon:"brief"},{label:"Execution runs",value:runs.length,sub:"Recorded attempts",icon:"layers"},{label:"Artifacts",value:artifacts.length,sub:"Produced deliverables",icon:"archive"}].map((item)=><div className="metric-card" key={item.label}><span>{item.label}</span><strong>{item.value}</strong><small>{item.sub}</small><Icon name={item.icon} size={18}/></div>)}</div>
    <div className="home-grid"><section className="surface"><div className="surface-head"><div><div className="eyebrow">LIVE WORKSPACE</div><h3>Processes requiring attention</h3></div><button className="text-link" onClick={onProcesses}>View all <Icon name="arrow" size={13}/></button></div>{active.length?<div className="compact-list">{active.slice(0,5).map((p)=><div className="compact-row" key={p.id}><div className="compact-icon"><Icon name="layers" size={16}/></div><div className="compact-info"><strong>{p.name}</strong><small>{p.progress?.currentActivity||"No current activity reported"}</small></div><Pill status={p.status}/></div>)}</div>:<div className="inline-empty"><Icon name="check" size={17}/><div><strong>No active processes</strong><small>Processes will appear after an execution run is created and dispatched.</small></div></div>}</section>
      <section className="surface"><div className="surface-head"><div><div className="eyebrow">RECENT SPECIFICATIONS</div><h3>Your briefs</h3></div></div>{briefs.length?<div className="compact-list">{briefs.slice(0,5).map((b)=><button className="compact-row compact-button" key={b.id} onClick={()=>onOpenBrief(b.id)}><div className="compact-icon"><Icon name="brief" size={16}/></div><div className="compact-info"><strong>{b.title}</strong><small>Updated {dateLabel(b.updated_at)}</small></div><Pill status={b.status}/></button>)}</div>:<div className="inline-empty"><Icon name="brief" size={17}/><div><strong>No briefs saved</strong><small>Start a conversation or create your first brief.</small></div></div>}</section></div>
  </div>;
}

function ProcessPlanEditor({items,onChange,disabled=false}:{items:ProposedProcess[];onChange:(items:ProposedProcess[])=>void;disabled?:boolean}) {
  function update(index:number,patch:Partial<ProposedProcess>){onChange(items.map((p,i)=>i===index?{...p,...patch}:p));}
  function add(){const next=items.length+1;onChange([...items,{key:"process-"+next,name:"",description:"",inputs:[],expectedOutputs:[],requiredResources:["model"],dependsOnKeys:[]}]);}
  function remove(index:number){const key=items[index]?.key;onChange(items.filter((_,i)=>i!==index).map((p)=>({...p,dependsOnKeys:p.dependsOnKeys.filter((d)=>d!==key)})));}
  return <div className="plan-editor"><div className="plan-editor-head"><div><strong>Process plan</strong><small>List the work units and what each one needs to wait for.</small></div>{!disabled?<button className="btn btn-quiet btn-small" type="button" onClick={add}><Icon name="plus" size={13}/> Add process</button>:null}</div>
    {items.length?items.map((p,index)=><div className="plan-item" key={p.key}><div className="plan-item-top"><span>PROCESS {String(index+1).padStart(2,"0")}</span>{!disabled?<button className="icon-btn" type="button" onClick={()=>remove(index)} title="Remove process"><Icon name="close" size={14}/></button>:null}</div>
      <label>Process name<input disabled={disabled} value={p.name} onChange={(e)=>update(index,{name:e.target.value})} placeholder="e.g. Research the target market"/></label><label>What must it accomplish?<textarea rows={2} disabled={disabled} value={p.description} onChange={(e)=>update(index,{description:e.target.value})} placeholder="Describe the expected work"/></label>
      <div className="plan-item-grid"><label>Outputs<input disabled={disabled} value={p.expectedOutputs.join(", ")} onChange={(e)=>update(index,{expectedOutputs:e.target.value.split(",").map((v)=>v.trim()).filter(Boolean)})} placeholder="Research report, findings"/></label><label>Resources<input disabled={disabled} value={p.requiredResources.join(", ")} onChange={(e)=>update(index,{requiredResources:e.target.value.split(",").map((v)=>v.trim()).filter(Boolean)})} placeholder="model, browser, terminal"/></label></div>
      <label>Wait for<select disabled={disabled} multiple value={p.dependsOnKeys} onChange={(e)=>update(index,{dependsOnKeys:Array.from(e.target.selectedOptions).map((o)=>o.value)})}>{items.filter((candidate)=>candidate.key!==p.key).map((candidate)=><option key={candidate.key} value={candidate.key}>{candidate.name||candidate.key}</option>)}</select><small className="field-note">Select prerequisites. No visual dependency graph is displayed.</small></label>
    </div>):<div className="plan-empty">No processes have been proposed. Add process steps before requesting approval.</div>}
  </div>;
}

function BriefsPage({briefs,workspaceId,onReload,onNotice,onRunCreated,initialId,onClearInitial}:{briefs:data.BriefRecord[];workspaceId:string;onReload:()=>Promise<void>;onNotice:(n:Notice)=>void;onRunCreated:()=>void;initialId:string|null;onClearInitial:()=>void}) {
  const [selectedId,setSelectedId]=useState<string|null>(initialId||briefs[0]?.id||null);
  const [selectedVersion,setSelectedVersion]=useState<data.BriefVersionRecord|null>(null);
  const [versions,setVersions]=useState<data.BriefVersionRecord[]>([]);
  const [createMode,setCreateMode]=useState(false);
  const [loading,setLoading]=useState(false);
  const [saving,setSaving]=useState(false);
  const [search,setSearch]=useState("");
  const [title,setTitle]=useState("");const [objective,setObjective]=useState("");const [background,setBackground]=useState("");
  const [requirements,setRequirements]=useState("");const [constraints,setConstraints]=useState("");const [deliverables,setDeliverables]=useState("");const [successCriteria,setSuccessCriteria]=useState("");const [approvalRequirements,setApprovalRequirements]=useState("");
  const [processes,setProcesses]=useState<ProposedProcess[]>([]);

  const selected=briefs.find((b)=>b.id===selectedId)||null;
  const current=selectedVersion?.id===selected?.current_version_id;
  const lines=(v:string)=>v.split("\n").map((item)=>item.trim()).filter(Boolean);
  function applyVersion(v:data.BriefVersionRecord){setSelectedVersion(v);setTitle(v.title);setObjective(v.objective);setBackground(v.background);setRequirements(v.requirements.join("\n"));setConstraints(v.constraints.join("\n"));setDeliverables(v.deliverables.join("\n"));setSuccessCriteria(v.success_criteria.join("\n"));setApprovalRequirements(v.approval_requirements.join("\n"));setProcesses(v.proposed_processes||[]);}

  const loadBrief=useCallback(async(id:string)=>{
    setLoading(true);
    try{const brief=briefs.find((b)=>b.id===id);if(!brief)return;const [version,history]=await Promise.all([data.getBriefVersion(workspaceId,id,brief.current_version_id),data.listBriefVersions(workspaceId,id)]);applyVersion(version);setVersions(history);}
    catch(error){onNotice({kind:"error",message:error instanceof Error?error.message:"Could not open brief."});}
    finally{setLoading(false);}
  },[briefs,workspaceId,onNotice]);

  useEffect(()=>{if(initialId){setSelectedId(initialId);onClearInitial();}},[initialId,onClearInitial]);
  useEffect(()=>{if(!selectedId&&briefs[0])setSelectedId(briefs[0].id);},[selectedId,briefs]);
  useEffect(()=>{if(selectedId)void loadBrief(selectedId);},[selectedId,loadBrief]);

  async function createBrief(event:React.FormEvent<HTMLFormElement>){
    event.preventDefault();setSaving(true);
    const form=new FormData(event.currentTarget);
    const processNames=String(form.get("manualProcesses")||"").split("\n").map((v)=>v.trim()).filter(Boolean);
    const plan:ProposedProcess[]=processNames.map((name,index)=>({key:"process-"+(index+1),name,description:name,inputs:[],expectedOutputs:[],requiredResources:["model"],dependsOnKeys:[]}));
    try{
      const result=await data.createBrief(workspaceId,{
        title:String(form.get("title")||""),objective:String(form.get("objective")||""),background:String(form.get("background")||""),
        requirements:lines(String(form.get("requirements")||"")),constraints:lines(String(form.get("constraints")||"")),deliverables:lines(String(form.get("deliverables")||"")),
        proposedProcesses:plan,requiredResources:["model"],successCriteria:lines(String(form.get("success")||"")),approvalRequirements:["User approval before execution."],creationMethod:"manual"
      });
      await onReload();setSelectedId(result.briefId);setCreateMode(false);onNotice({kind:"success",message:"Draft brief saved. Review the proposed work before approval."});
    }catch(error){onNotice({kind:"error",message:error instanceof Error?error.message:"Could not save the brief."});}
    finally{setSaving(false);}
  }

  async function saveVersion(){
    if(!selected||!selectedVersion||!current)return;setSaving(true);
    try{
      const result=await data.editBriefVersion(workspaceId,selected.id,selectedVersion.id,{
        title,objective,background,requirements:lines(requirements),constraints:lines(constraints),deliverables:lines(deliverables),
        proposedProcesses:processes,requiredResources:[...new Set(processes.flatMap((p)=>p.requiredResources))],
        successCriteria:lines(successCriteria),approvalRequirements:lines(approvalRequirements)
      },"Edited from Briefs");
      await onReload();const updated=await data.getBriefVersion(workspaceId,selected.id,result.briefVersionId);applyVersion(updated);onNotice({kind:"success",message:"A new brief version was saved. Previous versions are preserved."});
    }catch(error){onNotice({kind:"error",message:error instanceof Error?error.message:"Could not save this version."});}
    finally{setSaving(false);}
  }

  async function approve(){
    if(!selected||!selectedVersion||!current)return;setSaving(true);
    try{await data.approveBriefVersion(workspaceId,selected.id,selectedVersion.id,["execute_approved_processes"],"Approved in eSirVibe");await onReload();onNotice({kind:"success",message:"This version is approved. Approval does not start processes by itself."});}
    catch(error){onNotice({kind:"error",message:error instanceof Error?error.message:"Approval failed. A workspace administrator may be required."});}
    finally{setSaving(false);}
  }

  async function createRun(){
    if(!selected||!selectedVersion||!current)return;setSaving(true);
    try{
      const approval=await data.getLatestApproval(workspaceId,selected.id,selectedVersion.id);
      if(!approval)throw new Error("Approve this exact brief version before creating a run.");
      const result=await data.createExecutionRun(workspaceId,selected.id,selectedVersion.id,approval.id);
      await onReload();onNotice({kind:"success",message:"Run "+result.executionRunId.slice(0,8)+" recorded with "+result.processCount+" processes. Status: queued. No provider worker is active yet."});onRunCreated();
    }catch(error){onNotice({kind:"error",message:error instanceof Error?error.message:"Could not create an execution run."});}
    finally{setSaving(false);}
  }

  const filtered=briefs.filter((b)=>b.title.toLowerCase().includes(search.toLowerCase()));
  return <div className="page-body"><Header kicker="SPECIFICATION LIBRARY" title="Briefs" description="A brief defines the work, its deliverables and what successful completion means." action={<button className="btn btn-primary" onClick={()=>{setCreateMode(true);setSelectedId(null);}}><Icon name="plus" size={15}/> New brief</button>}/>
    {createMode?<form className="create-brief surface" onSubmit={(e)=>void createBrief(e)}><div className="section-title"><div><div className="eyebrow">MANUAL BRIEF</div><h3>Create a new specification</h3></div><button type="button" className="icon-btn" onClick={()=>setCreateMode(false)}><Icon name="close" size={16}/></button></div>
      <div className="form-grid"><label>Title<input name="title" required placeholder="e.g. JoyJoyZin distributor research"/></label><label>Objective<textarea name="objective" rows={2} required placeholder="What should be accomplished?"/></label><label>Background and context<textarea name="background" rows={2}/></label><label>Requirements<textarea name="requirements" rows={3} placeholder="One per line"/></label><label>Constraints<textarea name="constraints" rows={3} placeholder="One per line"/></label><label>Deliverables<textarea name="deliverables" rows={3} placeholder="One per line"/></label><label>Success criteria<textarea name="success" rows={3} placeholder="One per line"/></label><label>Proposed processes<textarea name="manualProcesses" rows={4} required placeholder="Describe each process, one per line"/></label></div>
      <div className="form-actions"><button type="button" className="btn btn-secondary" onClick={()=>setCreateMode(false)}>Cancel</button><button className="btn btn-primary" disabled={saving}>{saving?"Saving…":"Save draft brief"}</button></div>
    </form>:null}
    <div className="briefs-layout"><aside className="brief-list surface"><div className="search-field"><Icon name="search" size={15}/><input value={search} onChange={(e)=>setSearch(e.target.value)} placeholder="Find a brief"/></div><div className="list-caption">ALL BRIEFS <span>{filtered.length}</span></div>{filtered.length?filtered.map((brief)=><button key={brief.id} className={"brief-select "+(brief.id===selectedId?"active":"")} onClick={()=>setSelectedId(brief.id)}><div className="brief-select-icon"><Icon name="brief" size={16}/></div><div className="brief-select-copy"><strong>{brief.title}</strong><small>{dateLabel(brief.updated_at)}</small><Pill status={brief.status}/></div></button>):<div className="list-empty">No briefs saved.</div>}</aside>
      <section className="brief-view surface">{selected&&selectedVersion?<><div className="brief-view-head"><div><div className="eyebrow">BRIEF SPECIFICATION · VERSION {selectedVersion.version_number}</div><h2>{selected.title}</h2><div className="brief-meta"><Pill status={selected.status}/><span>Created {dateLabel(selected.created_at)}</span></div></div><button className="btn btn-secondary btn-small" onClick={()=>void loadBrief(selected.id)}><Icon name="refresh" size={13}/> Refresh</button></div>
        {!current?<div className="warning-panel"><Icon name="alert" size={14}/> Older version selected. Switch to the latest version to edit.</div>:null}
        <div className="brief-form"><label>Title<input disabled={!current} value={title} onChange={(e)=>setTitle(e.target.value)}/></label><label>Objective<textarea disabled={!current} rows={3} value={objective} onChange={(e)=>setObjective(e.target.value)}/></label><label>Background and context<textarea disabled={!current} rows={3} value={background} onChange={(e)=>setBackground(e.target.value)}/></label>
          <div className="two-fields"><label>Requirements<textarea disabled={!current} rows={4} value={requirements} onChange={(e)=>setRequirements(e.target.value)} placeholder="One requirement per line"/></label><label>Constraints<textarea disabled={!current} rows={4} value={constraints} onChange={(e)=>setConstraints(e.target.value)} placeholder="One constraint per line"/></label></div>
          <div className="two-fields"><label>Deliverables<textarea disabled={!current} rows={4} value={deliverables} onChange={(e)=>setDeliverables(e.target.value)}/></label><label>Success criteria<textarea disabled={!current} rows={4} value={successCriteria} onChange={(e)=>setSuccessCriteria(e.target.value)}/></label></div>
          <label>Approval requirements<textarea disabled={!current} rows={2} value={approvalRequirements} onChange={(e)=>setApprovalRequirements(e.target.value)}/></label>
          <div className="section-divider"><span>PROCESS PLAN</span><small>Dependencies are stored internally and not drawn as a graph.</small></div><ProcessPlanEditor items={processes} onChange={setProcesses} disabled={!current}/>
        </div>
        <div className="brief-actions">{current?<button className="btn btn-secondary" disabled={saving} onClick={()=>void saveVersion()}><Icon name="edit" size={14}/>{saving?"Saving…":"Save new version"}</button>:null}{current&&selected.status==="draft"?<button className="btn btn-primary" disabled={saving||processes.length===0} onClick={()=>void approve()}><Icon name="check" size={14}/> Approve version</button>:null}{current&&(selected.status==="approved"||selected.status==="scheduled")?<button className="btn btn-primary" disabled={saving} onClick={()=>void createRun()}><Icon name="play" size={14}/> Create execution run</button>:null}</div>
        <div className="version-history"><div className="eyebrow">VERSION HISTORY</div>{versions.map((version)=><button key={version.id} className={"version-row "+(selectedVersion.id===version.id?"active":"")} onClick={()=>applyVersion(version)}><strong>v{version.version_number}</strong><span>{version.change_summary||"Brief version"}</span><small>{dateLabel(version.created_at)}</small>{version.id===selected.current_version_id?<Pill status="current"/>:null}</button>)}</div>
        {(selected.status==="approved"||selected.status==="scheduled")?<div className="worker-note"><Icon name="alert" size={14}/><span>Creating a run records a queued execution and its process plan. Live resource dispatch is not configured on this deployment.</span></div>:null}
      </>:loading?<div className="loading-inline">Loading brief…</div>:<Empty icon="brief" title="Choose a brief" description="Select a saved brief or create a new one. Brief versions remain available for review."/>}</section>
    </div>
  </div>;
}

function ConversationPage({conversations,activeId,setActiveId,messages,setMessages,session,workspaceId,onBuildBrief,onNotice,onCreateConversation}:{conversations:data.ConversationRecord[];activeId:string|null;setActiveId:(id:string|null)=>void;messages:ChatLine[];setMessages:React.Dispatch<React.SetStateAction<ChatLine[]>>;session:Session;workspaceId:string;onBuildBrief:()=>Promise<void>;onNotice:(n:Notice)=>void;onCreateConversation:()=>void}) {
  const [draft,setDraft]=useState("");const [busy,setBusy]=useState(false);const [stream,setStream]=useState("");const [mic,setMic]=useState(false);const [micLabel,setMicLabel]=useState("Voice input off");
  const sendRef=useRef<(text:string)=>Promise<void>>(async()=>undefined);const endRef=useRef<HTMLDivElement|null>(null);const voice=useRef<VoiceInputController|null>(null);
  const send=useCallback(async(raw:string)=>{
    const content=raw.trim();if(!content||busy)return;setBusy(true);setDraft("");
    try{
      let id=activeId;
      if(!id){const created=await data.createConversation(workspaceId,session.user.id,content.slice(0,60));id=created.id;setActiveId(id);}
      const user=await data.appendMessage(workspaceId,id,"user",content);
      const lines=[...messages,{id:user.id,role:"user" as const,content}];setMessages(lines);
      const response=await fetch("/api/assistant/turn",{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+session.access_token},body:JSON.stringify({messages:lines.map((m)=>({role:m.role,content:m.content}))})});
      if(!response.ok){const result=await response.json().catch(()=>({}));throw new Error(result.error||"The assistant could not respond.");}
      if(!response.body)throw new Error("No assistant stream was returned.");
      const reader=response.body.getReader();const decoder=new TextDecoder();let buffer="";let answer="";
      const consume=(block:string)=>{for(const line of block.split("\n")){if(!line.startsWith("data:"))continue;let event:any;try{event=JSON.parse(line.slice(5).trim());}catch{continue;}if(event.type==="delta"){answer+=event.text;setStream(answer);}if(event.type==="error")throw new Error(event.message||"Assistant request failed.");}};
      while(true){const part=await reader.read();buffer+=decoder.decode(part.value||new Uint8Array(),{stream:!part.done});const blocks=buffer.split("\n\n");buffer=blocks.pop()||"";blocks.forEach(consume);if(part.done)break;}
      if(buffer.trim())consume(buffer);
      if(!answer.trim())throw new Error("The assistant returned an empty response.");
      const assistant=await data.appendMessage(workspaceId,id,"assistant",answer.trim());
      setMessages((old)=>[...old,{id:assistant.id,role:"assistant",content:answer.trim()}]);setStream("");
    }catch(error){setStream("");onNotice({kind:"error",message:error instanceof Error?error.message:"The message could not be sent."});}
    finally{setBusy(false);}
  },[activeId,busy,messages,onNotice,session.access_token,session.user.id,setActiveId,setMessages,workspaceId]);
  sendRef.current=send;
  useEffect(()=>{
    const controller=new VoiceInputController({onTranscript:(transcript)=>void sendRef.current(transcript),onInterim:(value)=>setMicLabel(value?"Hearing: "+value:"Listening…"),onActivity:(active)=>{if(active)setMicLabel("Speech detected");},onStatus:setMicLabel,onError:(message)=>onNotice({kind:"warning",message})});
    voice.current=controller;return()=>{void controller.stop();voice.current=null;};
  },[onNotice]);
  useEffect(()=>{endRef.current?.scrollIntoView({behavior:"smooth",block:"end"});},[messages,stream]);
  async function toggleMic(){if(!voice.current)return;if(mic){await voice.current.stop();setMic(false);setMicLabel("Voice input off");}else{try{await voice.current.start("browser",false);setMic(true);}catch(error){onNotice({kind:"warning",message:error instanceof Error?error.message:"Microphone could not start."});}}}
  function speak(text:string){if(!("speechSynthesis" in window)){onNotice({kind:"warning",message:"Speech output is not supported by this browser."});return;}window.speechSynthesis.cancel();window.speechSynthesis.speak(new SpeechSynthesisUtterance(text));}
  return <div className="conversation-layout"><aside className="conversation-history"><div className="history-head"><div><div className="eyebrow">YOUR HISTORY</div><h3>Conversations</h3></div><button className="icon-btn accent-icon" onClick={onCreateConversation} title="New conversation"><Icon name="plus" size={16}/></button></div>{conversations.length?conversations.map((item)=><button key={item.id} className={"history-item "+(item.id===activeId?"active":"")} onClick={()=>setActiveId(item.id)}><Icon name="message" size={15}/><span><strong>{item.title}</strong><small>{dateLabel(item.updated_at)}</small></span></button>):<div className="history-empty">Saved conversations will appear here.</div>}</aside>
    <section className="chat-area"><header className="chat-head"><div><div className="eyebrow">CONVERSATION ENGINE</div><h2>{conversations.find((c)=>c.id===activeId)?.title||"New conversation"}</h2></div><div className="chat-head-right">{messages.length?<button className="btn btn-secondary btn-small" disabled={busy} onClick={()=>void onBuildBrief()}><Icon name="brief" size={14}/> Prepare brief</button>:null}<span className="mode-label"><i/> Intent discovery</span></div></header>
      <div className="chat-scroll">{messages.length||stream?<div className="chat-thread">{messages.map((item)=><article className={"chat-message "+item.role} key={item.id}><div className="chat-avatar">{item.role==="assistant"?"e":"Y"}</div><div className="chat-message-body"><div className="chat-meta"><strong>{item.role==="assistant"?"eSirVibe":"You"}</strong><span>{item.role==="assistant"?"Assistant":"Message"}</span></div><p>{item.content}</p>{item.role==="assistant"?<button className="read-aloud" onClick={()=>speak(item.content)}><Icon name="play" size={11}/> Read aloud</button>:null}</div></article>)}{stream?<article className="chat-message assistant"><div className="chat-avatar">e</div><div className="chat-message-body"><div className="chat-meta"><strong>eSirVibe</strong><span>Responding…</span></div><p>{stream}</p></div></article>:null}{busy&&!stream?<div className="typing-line"><i/><i/><i/> Understanding the objective</div>:null}<div ref={endRef}/></div>:<div className="chat-welcome"><div className="welcome-symbol"><Icon name="spark" size={24}/></div><h2>What would you like to accomplish?</h2><p>Tell eSirVibe the outcome you want. It will ask questions when more information is needed, then prepare a brief for your approval.</p><div className="suggestion-list"><button onClick={()=>void send("I want to investigate the current state of my project. Help me establish what should be reviewed.")}>Investigate a project <Icon name="arrow" size={13}/></button><button onClick={()=>void send("I want to launch a marketing campaign. Help me establish the objective and requirements.")}>Plan a marketing campaign <Icon name="arrow" size={13}/></button><button onClick={()=>void send("I want to build a website. Ask me what you need to know before preparing a brief.")}>Build a website <Icon name="arrow" size={13}/></button></div></div>}</div>
      <div className="composer-wrap"><div className="composer"><textarea rows={1} value={draft} onChange={(e)=>setDraft(e.target.value)} onKeyDown={(e)=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();void send(draft);}}} placeholder="Describe what you want to accomplish…"/><button className={"composer-mic "+(mic?"active":"")} onClick={()=>void toggleMic()} title={mic?"Stop voice input":"Start voice input"}><Icon name="mic" size={17}/></button><button className="composer-send" disabled={busy||!draft.trim()} onClick={()=>void send(draft)} title="Send"><Icon name="send" size={16}/></button></div><div className="composer-caption"><span>{micLabel}</span><span>Enter to send · Shift + Enter for a new line</span></div></div>
    </section></div>;
}

function ProcessCard({process,onOpen}:{process:data.ProcessRecord;onOpen:()=>void}) {
  return <button className="process-card" onClick={onOpen}><div className="process-card-icon"><Icon name="layers" size={17}/></div><div className="process-card-body"><strong>{process.name}</strong><p>{process.description}</p><small>{process.progress?.currentActivity||"No activity reported"}</small></div><div className="process-card-side"><Pill status={process.status}/><small>{dateLabel(process.created_at)}</small></div><Icon name="arrow" size={14}/></button>;
}

function ProcessesPage({runs,processes,onRefresh,onWorkspace}:{runs:data.ExecutionRunRecord[];processes:data.ProcessRecord[];onRefresh:()=>void;onWorkspace:()=>void}) {
  const [filter,setFilter]=useState("all");const filtered=processes.filter((p)=>filter==="all"||p.status===filter);
  const count=(status:string)=>processes.filter((p)=>p.status===status).length;
  return <div className="page-body"><Header kicker="EXECUTION MANAGEMENT" title="Processes" description="Every process is an independently identifiable unit of work linked to an execution run." action={<button className="btn btn-secondary" onClick={onRefresh}><Icon name="refresh" size={14}/> Refresh</button>}/>
    <div className="metric-grid process-metrics">{[{label:"Running",value:count("running")},{label:"Queued / blocked",value:count("queued")+count("blocked")},{label:"Completed",value:count("completed")},{label:"Failed",value:count("failed")}].map((item)=><div className="metric-card" key={item.label}><span>{item.label}</span><strong>{item.value}</strong></div>)}</div>
    <div className="list-toolbar"><div className="eyebrow">PROCESS HISTORY · {filtered.length}</div><div className="select-wrap"><Icon name="filter" size={14}/><select value={filter} onChange={(e)=>setFilter(e.target.value)}><option value="all">All statuses</option>{["queued","initializing","running","waiting","blocked","completed","failed","cancelled"].map((s)=><option key={s}>{s}</option>)}</select></div></div>
    {filtered.length?<div className="process-list">{filtered.map((item)=><ProcessCard key={item.id} process={item} onOpen={onWorkspace}/>)}</div>:<Empty icon="layers" title="No processes in this view" description={processes.length?"Change the status filter to see other processes.":"Processes are materialised when a user creates a run from an approved brief."}/>}
    <section className="surface run-history"><div className="surface-heading"><div><div className="eyebrow">EXECUTION HISTORY</div><h3>Execution runs</h3></div></div>{runs.length?runs.map((run)=><div className="run-row" key={run.id}><div className="run-icon"><Icon name="play" size={14}/></div><div><strong>Run {run.id.slice(0,8)}</strong><small>Brief {run.brief_id.slice(0,8)} · Version {run.brief_version_id.slice(0,8)}</small></div><Pill status={run.status}/><small>{dateLabel(run.created_at)}</small></div>):<div className="inline-empty"><Icon name="clock" size={17}/><div><strong>No execution runs yet</strong><small>Each run will retain its approved brief version and its own process history.</small></div></div>}</section>
  </div>;
}

function WorkspacePage({processes,onRefresh}:{processes:data.ProcessRecord[];onRefresh:()=>void}) {
  const [hidden,setHidden]=useState<string[]>([]);const [minimized,setMinimized]=useState<string[]>([]);const [selected,setSelected]=useState<string|null>(null);const [filter,setFilter]=useState("all");
  const visible=processes.filter((p)=>!hidden.includes(p.id)&&(filter==="all"||p.status===filter));
  const hiddenRows=processes.filter((p)=>hidden.includes(p.id));const inspect=processes.find((p)=>p.id===selected);
  return <div className="page-body"><Header kicker="LIVE EXECUTION SPACE" title="Workspace" description="Process windows are views into work. Closing a view never cancels the underlying process." action={<button className="btn btn-secondary" onClick={onRefresh}><Icon name="refresh" size={14}/> Refresh activity</button>}/>
    <div className="workspace-toolbar"><span><i/> STORED PROCESS STATE</span><select value={filter} onChange={(e)=>setFilter(e.target.value)}><option value="all">All statuses</option>{["queued","running","waiting","blocked","completed","failed"].map((v)=><option key={v}>{v}</option>)}</select></div>
    {visible.length?<div className="window-grid">{visible.map((p)=><article className={"process-window "+(minimized.includes(p.id)?"minimized":"")} key={p.id}><div className="window-bar"><span><Icon name="layers" size={14}/></span><strong>{p.name}</strong><div><button title="Minimise" onClick={()=>setMinimized((old)=>minimized.includes(p.id)?old.filter((id)=>id!==p.id):[...old,p.id])}><Icon name="minimize" size={13}/></button><button title="Close view, do not stop process" onClick={()=>setHidden((old)=>[...old,p.id])}><Icon name="close" size={13}/></button></div></div>
      {minimized.includes(p.id)?<div className="window-minimized-content"><Pill status={p.status}/><span>{p.progress?.currentActivity||"View minimised"}</span><button onClick={()=>setMinimized((old)=>old.filter((id)=>id!==p.id))}>Restore</button></div>:<div className="window-content"><div className="window-meta"><Pill status={p.status}/><small>Updated {dateLabel(p.updated_at)}</small></div><p className="window-desc">{p.description}</p><div className="window-info"><span>Current activity</span><strong>{p.progress?.currentActivity||"No activity reported by an executor."}</strong></div><div className="window-info"><span>Resources</span><div className="resource-chips">{p.required_resources.length?p.required_resources.map((r)=><i key={r}>{r}</i>):<small>Not specified</small>}</div></div><div className="window-info"><span>Latest output</span><p>{p.error|| (p.output?JSON.stringify(p.output).slice(0,240):"No output recorded yet.")}</p></div><button className="window-open" onClick={()=>setSelected(p.id)}>Inspect process <Icon name="arrow" size={13}/></button></div>}</article>)}</div>:<Empty icon="window" title="No process windows" description={processes.length?"No process matches this filter.":"When an execution run creates processes, their windows will appear here. No simulated activity is shown."}/>}
    {hiddenRows.length?<div className="hidden-views"><div className="eyebrow">CLOSED VIEWS · PROCESSES STILL EXIST</div>{hiddenRows.map((p)=><button key={p.id} onClick={()=>setHidden((old)=>old.filter((id)=>id!==p.id))}><Icon name="window" size={14}/><span>{p.name}</span><Pill status={p.status}/><small>Reopen</small></button>)}</div>:null}
    {inspect?<div className="inspect-overlay" onClick={()=>setSelected(null)}><aside className="inspect-drawer" onClick={(e)=>e.stopPropagation()}><div className="inspect-head"><div><div className="eyebrow">PROCESS INSPECTOR</div><h2>{inspect.name}</h2></div><button className="icon-btn" onClick={()=>setSelected(null)}><Icon name="close" size={17}/></button></div><Pill status={inspect.status}/><p>{inspect.description}</p>{[["Process ID",inspect.id],["Execution run",inspect.execution_run_id],["Brief version",inspect.brief_version_id],["Expected outputs",inspect.expected_outputs.join(", ")],["Resources",inspect.required_resources.join(", ")],["Error",inspect.error||"None recorded"]].map((f)=><div className="inspect-field" key={f[0]}><span>{f[0]}</span><code>{f[1]||"—"}</code></div>)}<div className="inspect-field"><span>Output</span><pre>{inspect.output?JSON.stringify(inspect.output,null,2):"No output recorded."}</pre></div><div className="worker-warning"><Icon name="alert" size={14}/> Pause, resume, retry and cancel controls will activate when the durable execution worker is connected.</div></aside></div>:null}
  </div>;
}

function ArtifactsPage({artifacts}:{artifacts:data.ArtifactRecord[]}) {
  return <div className="page-body"><Header kicker="DELIVERABLE LIBRARY" title="Artifacts" description="Work products remain accessible independently of the conversation that initiated them."/>
    {artifacts.length?<div className="artifact-grid">{artifacts.map((a)=><article className="artifact-card" key={a.id}><div className="artifact-card-top"><Icon name="archive" size={18}/><Pill status={a.review_status}/></div><h3>{a.name}</h3><p>{a.description||"No description provided."}</p><div className="artifact-meta"><span>{a.kind}</span><span>Version {a.current_version}</span><span>{dateLabel(a.created_at)}</span></div><small>Process {a.process_id.slice(0,8)} · Run {a.execution_run_id.slice(0,8)}</small></article>)}</div>:<Empty icon="archive" title="No artifacts yet" description="Documents, reports, code, websites and other deliverables will appear when a connected process produces and stores them. Nothing is seeded for this preview."/>}
  </div>;
}

function AutomationsPage({items,briefs,workspaceId,onRefresh,onNotice}:{items:data.AutomationRecord[];briefs:data.BriefRecord[];workspaceId:string;onRefresh:()=>void;onNotice:(n:Notice)=>void}) {
  const [briefId,setBriefId]=useState("");const [trigger,setTrigger]=useState<"manual"|"one_time"|"recurring">("manual");const [date,setDate]=useState("");const [busy,setBusy]=useState(false);
  async function save(){const brief=briefs.find((b)=>b.id===briefId);if(!brief)return;setBusy(true);try{const approval=await data.getLatestApproval(workspaceId,brief.id,brief.current_version_id);if(!approval)throw new Error("The selected brief version is not approved.");await data.createAutomationDraft({workspaceId,briefId:brief.id,versionId:brief.current_version_id,approvalId:approval.id,trigger,timeZone:"Africa/Johannesburg",schedule:{type:trigger},nextRunAt:date?new Date(date).toISOString():null});onNotice({kind:"success",message:"Automation draft saved. No scheduler worker is active."});onRefresh();}catch(error){onNotice({kind:"error",message:error instanceof Error?error.message:"Could not save the automation."});}finally{setBusy(false);}}
  return <div className="page-body"><Header kicker="REUSABLE EXECUTION" title="Automations" description="Save approved briefs as reusable activations. Each activation will create a separate run."/>
    <div className="worker-warning wide-warning"><Icon name="alert" size={15}/><div><strong>Scheduler is not connected</strong><p>Automation drafts can be stored, but scheduled dispatch is not running on this deployment. Saving a schedule will not silently execute it.</p></div></div>
    <section className="surface automation-form"><div className="eyebrow">NEW AUTOMATION DRAFT</div><h3>Choose an approved brief</h3><div className="automation-fields"><label>Brief<select value={briefId} onChange={(e)=>setBriefId(e.target.value)}><option value="">Select a brief</option>{briefs.filter((b)=>b.status==="approved"||b.status==="scheduled").map((b)=><option key={b.id} value={b.id}>{b.title}</option>)}</select></label><label>Trigger<select value={trigger} onChange={(e)=>setTrigger(e.target.value as typeof trigger)}><option value="manual">Manual activation</option><option value="one_time">One-time</option><option value="recurring">Recurring</option></select></label>{trigger==="one_time"?<label>Run date and time<input type="datetime-local" value={date} onChange={(e)=>setDate(e.target.value)}/></label>:null}<button className="btn btn-primary" disabled={busy||!briefId||(trigger==="one_time"&&!date)} onClick={()=>void save()}>{busy?"Saving…":"Save draft"}</button></div></section>
    <section className="surface"><div className="surface-heading"><div><div className="eyebrow">SAVED ACTIVATIONS</div><h3>Automation history</h3></div></div>{items.length?items.map((item)=><div className="run-row" key={item.id}><div className="run-icon"><Icon name="calendar" size={14}/></div><div><strong>{item.trigger_type.replace("_"," ")} activation</strong><small>Brief {item.brief_id.slice(0,8)} · Version {item.approved_brief_version_id.slice(0,8)}</small></div><Pill status={item.status}/><small>{dateLabel(item.next_run_at||item.created_at)}</small></div>):<Empty icon="calendar" title="No automation drafts" description="Create one from an approved brief. Scheduled execution is a later service milestone."/>}</section>
  </div>;
}

function ResourcesPage({config,capabilities}:{config:any;capabilities:any}) {
  const providers=[
    {name:"OpenRouter",kind:"AI MODEL",description:"Conversation and brief reasoning model.",ok:config?.llmConfigured,available:true,detail:config?.model||"Model is not configured."},
    {name:"E2B terminal",kind:"COMPUTE",description:"Isolated Linux environment for shell and development work.",ok:capabilities?.providers?.terminal?.configured,available:true,detail:"Remote Linux shell"},
    {name:"Browserbase",kind:"COMPUTE",description:"Remote Chromium browser sessions.",ok:capabilities?.providers?.browser?.configured,available:true,detail:"Browser navigation, inspection and screenshots"},
    {name:"GitHub",kind:"APPLICATION",description:"Read-only repository, issue and workflow data.",ok:capabilities?.providers?.apps?.github?.configured,available:true,detail:"Repository, issue and workflow reads"},
    ...(["Gmail","WhatsApp","YouTube","Google Drive","Canva"].map((name)=>({name,kind:"APPLICATION",description:"The application resource is registered for future integration but is not implemented.",ok:false,available:false,detail:"Not implemented"})))
  ];
  return <div className="page-body"><Header kicker="RESOURCE MANAGEMENT" title="Resources & connections" description="Resources are the computer environments, models and applications processes can use."/>
    <div className="resource-summary"><div><div className="eyebrow">SERVER CONFIGURATION</div><strong>{providers.filter((p)=>p.available&&p.ok).length} configured resources</strong><p>Credentials remain server-side. Secret values are never displayed in this workspace.</p></div><Pill status="configuration check"/></div>
    <div className="resource-grid">{providers.map((item)=><article className="resource-card" key={item.name}><div className="resource-card-head"><span>{item.kind}</span><Pill status={!item.available?"unavailable":item.ok?"available":"not_configured"}/></div><div className="resource-symbol"><Icon name={item.kind==="AI MODEL"?"spark":item.name==="E2B terminal"?"layers":item.name==="Browserbase"?"eye":item.name==="GitHub"?"brief":"plug"} size={19}/></div><h3>{item.name}</h3><p>{item.description}</p><div className="resource-detail">{item.detail}</div><div className="resource-foot">{item.available?(item.ok?"Provider configuration detected.":"Required server credentials are missing."):"Integration not implemented."}</div></article>)}</div>
    <div className="security-note"><Icon name="check" size={15}/> Application credentials are not exposed to frontend code. Per-user OAuth connections and resource ownership are still required before commercial multi-user execution.</div>
  </div>;
}

function App() {
  const [session,setSession]=useState<Session|null>(null);const [authLoading,setAuthLoading]=useState(true);
  const [workspace,setWorkspace]=useState<data.WorkspaceRecord|null>(null);
  const [page,setPage]=useState<Page>("home");const [notice,setNotice]=useState<Notice|null>(null);
  const [config,setConfig]=useState<any>(null);const [capabilities,setCapabilities]=useState<any>(null);
  const [loading,setLoading]=useState(false);const [loadError,setLoadError]=useState("");
  const [conversations,setConversations]=useState<data.ConversationRecord[]>([]);const [briefs,setBriefs]=useState<data.BriefRecord[]>([]);
  const [runs,setRuns]=useState<data.ExecutionRunRecord[]>([]);const [processes,setProcesses]=useState<data.ProcessRecord[]>([]);
  const [artifacts,setArtifacts]=useState<data.ArtifactRecord[]>([]);const [automations,setAutomations]=useState<data.AutomationRecord[]>([]);
  const [conversationId,setConversationId]=useState<string|null>(null);const [messages,setMessages]=useState<ChatLine[]>([]);const [briefId,setBriefId]=useState<string|null>(null);
  const notify=useCallback((value:Notice)=>setNotice(value),[]);
  const loadConfig=useCallback(async()=>{const results=await Promise.all([fetch("/api/config").then((r)=>r.ok?r.json():null).catch(()=>null),fetch("/api/nodes/capabilities").then((r)=>r.ok?r.json():null).catch(()=>null)]);setConfig(results[0]);setCapabilities(results[1]);},[]);

  useEffect(()=>{
    void loadConfig();if(!supabase){setAuthLoading(false);return;}
    let active=true;supabase.auth.getSession().then(({data:result})=>{if(active){setSession(result.session);setAuthLoading(false);}});
    const listener=supabase.auth.onAuthStateChange((_event,next)=>{setSession(next);setAuthLoading(false);});
    return()=>{active=false;listener.data.subscription.unsubscribe();};
  },[loadConfig]);

  const reload=useCallback(async(workspaceId:string)=>{
    setLoading(true);setLoadError("");
    try{
      const result=await Promise.all([data.listConversations(workspaceId),data.listBriefs(workspaceId),data.listExecutionRuns(workspaceId),data.listProcesses(workspaceId),data.listArtifacts(workspaceId),data.listAutomations(workspaceId)]);
      setConversations(result[0]);setBriefs(result[1]);setRuns(result[2]);setProcesses(result[3]);setArtifacts(result[4]);setAutomations(result[5]);
    }catch(error){const message=error instanceof Error?error.message:"Workspace data could not be loaded.";setLoadError(message);notify({kind:"error",message});}
    finally{setLoading(false);}
  },[notify]);

  useEffect(()=>{
    if(!session?.user||!supabaseConfigured)return;let active=true;
    (async()=>{try{const current=await data.getOrCreateWorkspace(session.user.id);if(!active)return;setWorkspace(current);await reload(current.id);}catch(error){if(active)notify({kind:"error",message:error instanceof Error?error.message:"Workspace could not be opened."});}})();
    return()=>{active=false;};
  },[session?.user.id,reload,notify]);

  useEffect(()=>{
    if(!workspace||!conversationId)return;let active=true;
    data.listMessages(workspace.id,conversationId).then((items)=>{if(active)setMessages(items.map((m)=>({id:m.id,role:m.role==="assistant"?"assistant":"user",content:m.content})));}).catch((error)=>notify({kind:"error",message:error instanceof Error?error.message:"Could not load conversation."}));
    return()=>{active=false;};
  },[conversationId,workspace?.id,notify]);

  async function signOut(){await supabase?.auth.signOut();setWorkspace(null);setSession(null);setConversationId(null);setMessages([]);setPage("home");}
  async function newConversation(){if(!workspace||!session)return;try{const item=await data.createConversation(workspace.id,session.user.id);setConversations((old)=>[item,...old]);setConversationId(item.id);setMessages([]);setPage("conversations");}catch(error){notify({kind:"error",message:error instanceof Error?error.message:"Could not create conversation."});}}

  const buildBrief=useCallback(async()=>{
    if(!workspace||!session||!conversationId||!messages.length){notify({kind:"warning",message:"Choose a conversation containing messages before preparing a brief."});return;}
    try{
      const response=await fetch("/api/assistant/propose-brief",{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+session.access_token},body:JSON.stringify({messages:messages.map((m)=>({role:m.role,content:m.content}))})});
      const result=await response.json();if(!response.ok)throw new Error(result.error||"Could not prepare brief.");
      if(!result.ready){notify({kind:"warning",message:"More information is needed: "+(result.clarificationQuestions||[]).join(" · ")});return;}
      const created=await data.createBrief(workspace.id,{...result.brief,creationMethod:"conversation",sourceConversationId:conversationId});
      await reload(workspace.id);setBriefId(created.briefId);setPage("briefs");notify({kind:"success",message:"A draft brief was created from this conversation. Review it before approval."});
    }catch(error){notify({kind:"error",message:error instanceof Error?error.message:"Could not convert the conversation to a brief."});}
  },[workspace,session,conversationId,messages,notify,reload]);

  async function updatedBrief(){if(workspace)await reload(workspace.id);}
  const title=navigation.find((item)=>item.id===page)?.label||"Workspace";

  if(authLoading)return <div className="loading-screen"><div className="brand-symbol">e</div><span>Opening eSirVibe…</span></div>;
  if(!supabaseConfigured)return <SetupScreen config={config} onRetry={()=>void loadConfig()}/>;
  if(!session)return <><AuthScreen onNotice={notify}/><Toast notice={notice} onDismiss={()=>setNotice(null)}/></>;
  if(!workspace)return <div className="loading-screen"><div className="brand-symbol">e</div><span>Preparing your workspace…</span></div>;

  return <div className="app-shell"><Sidebar page={page} setPage={setPage} email={session.user.email||"User"} onSignOut={()=>void signOut()}/>
    <main className="main-area"><Topbar title={title} onRefresh={()=>void reload(workspace.id)} busy={loading}/>{loadError?<div className="data-error"><Icon name="alert" size={14}/>{loadError}<button onClick={()=>void reload(workspace.id)}>Retry</button></div>:null}<Toast notice={notice} onDismiss={()=>setNotice(null)}/>
      {page==="home"?<HomePage conversations={conversations} briefs={briefs} runs={runs} processes={processes} artifacts={artifacts} onConversation={()=>void newConversation()} onBrief={()=>{setBriefId(null);setPage("briefs");}} onOpenBrief={(id)=>{setBriefId(id);setPage("briefs");}} onProcesses={()=>setPage("processes")}/>:
       page==="conversations"?<ConversationPage conversations={conversations} activeId={conversationId} setActiveId={setConversationId} messages={messages} setMessages={setMessages} session={session} workspaceId={workspace.id} onBuildBrief={buildBrief} onNotice={notify} onCreateConversation={()=>void newConversation()}/>:
       page==="briefs"?<BriefsPage briefs={briefs} workspaceId={workspace.id} onReload={updatedBrief} onNotice={notify} onRunCreated={()=>{setPage("processes");if(workspace)void reload(workspace.id);}} initialId={briefId} onClearInitial={()=>setBriefId(null)}/>:
       page==="processes"?<ProcessesPage runs={runs} processes={processes} onRefresh={()=>void reload(workspace.id)} onWorkspace={()=>setPage("workspace")}/>:
       page==="workspace"?<WorkspacePage processes={processes} onRefresh={()=>void reload(workspace.id)}/>:
       page==="artifacts"?<ArtifactsPage artifacts={artifacts}/>:
       page==="automations"?<AutomationsPage items={automations} briefs={briefs} workspaceId={workspace.id} onRefresh={()=>void reload(workspace.id)} onNotice={notify}/>:
       <ResourcesPage config={config} capabilities={capabilities}/>}
    </main>
  </div>;
}

const root=document.getElementById("root");
if(!root)throw new Error("The eSirVibe app root is missing.");
createRoot(root).render(<React.StrictMode><App/></React.StrictMode>);
