import React, {useEffect,useMemo,useRef,useState} from "react";
import {computeHierarchy,type ComputeRequest,type Result} from "./hierarchyEngine";
import {RuleExpr,condition,emptyRule,updateRule,deleteRule,matches,missingAttributes} from "./rules";
import {eightAttributeSample} from "./sampleData";
import {Activity,ArrowDownToLine,ArrowUpRight,Check,ChevronDown,ChevronRight,Copy,Database,FolderTree,GitBranch,GripVertical,Layers3,LayoutGrid,Plus,RotateCcw,Search,Settings2,Trash2,Undo2,Redo2,Upload, X} from "lucide-react";

type Kind="Portfolio"|"Benchmark";
type Mode="Manual"|"Automatic"|"Hybrid";
type RecordRow={date:string;assetId:string;assetName:string;assetClass:string;strategy?:string;region:string;style:string;sector?:string;fund?:string;manager:string;desk?:string;weight:number;source?:string};
type BenchmarkRule={method:"equal"|"source"|"custom";region:string;style:string;selectedAssetIds:string[];weights:Record<string,number>};
type Node={id:string;parent:string|null;name:string;origin:"manual"|"generated";independent?:boolean;scope?:string;assignedAssetIds?:string[];filters?:Record<string,string>;rule?:BenchmarkRule;selectionRule?:RuleExpr;excludedAssetIds?:string[];groupBy?:string};
type Config={nodes:Node[];selected:string;dimensions:string[];rows:RecordRow[]};
const dims=["assetClass","strategy","region","style","sector","fund","manager","desk"] as const;
const labels:Record<string,string>={assetClass:"Asset class",strategy:"Investment strategy",region:"Region",style:"Investment style",sector:"Sector",fund:"Fund",manager:"Manager",desk:"Trading desk"};
const defaultRule=():BenchmarkRule=>({method:"equal",region:"All",style:"All",selectedAssetIds:[],weights:{}});
function dimensionValue(r:RecordRow,k:string){return String((r as unknown as Record<string,unknown>)[k]||({strategy:r.region==="India"?"Regional Growth":"Global Growth",sector:r.assetId.endsWith("1")||r.assetId.endsWith("3")?"Technology":"Diversified",fund:"Fund "+r.manager.replace("Manager ",""),desk:"Desk North"} as Record<string,string>)[k]||"Unclassified")}
function enriched(rows:RecordRow[]):RecordRow[]{return rows.map(r=>({...r,strategy:dimensionValue(r,"strategy"),sector:dimensionValue(r,"sector"),fund:dimensionValue(r,"fund"),desk:dimensionValue(r,"desk")}))}

const mkid=()=>crypto.randomUUID?.()||Math.random().toString(36).slice(2);
const DATA:RecordRow[]=[
["2026-01-01","SEC001","Apple Inc.","Equity","US","Large Cap","Manager A",.16],
["2026-01-01","SEC002","Microsoft","Equity","US","Large Cap","Manager A",.12],
["2026-01-01","SEC003","Nvidia","Equity","US","Large Cap","Manager B",.12],
["2026-01-01","SEC004","Amazon","Equity","US","Mid Cap","Manager C",.09],
["2026-01-01","SEC005","Infosys","Equity","India","Large Cap","Manager D",.15],
["2026-01-01","SEC006","HDFC Bank","Equity","India","Large Cap","Manager D",.12],
["2026-01-01","SEC007","TSMC","Equity","Non-US","Large Cap","Manager E",.14],
["2026-01-01","SEC008","ASML","Equity","Non-US","Mid Cap","Manager F",.10],
["2026-02-01","SEC001","Apple Inc.","Equity","US","Large Cap","Manager B",.14],
["2026-02-01","SEC002","Microsoft","Equity","US","Large Cap","Manager A",.16],
["2026-02-01","SEC003","Nvidia","Equity","US","Large Cap","Manager B",.13],
["2026-02-01","SEC009","Alphabet","Equity","US","Mid Cap","Manager C",.08],
["2026-02-01","SEC005","Infosys","Equity","India","Large Cap","Manager D",.15],
["2026-02-01","SEC006","HDFC Bank","Equity","India","Mid Cap","Manager E",.11],
["2026-02-01","SEC007","TSMC","Equity","Non-US","Large Cap","Manager E",.13],
["2026-02-01","SEC008","ASML","Equity","Non-US","Mid Cap","Manager F",.10]
].map(([date,assetId,assetName,assetClass,region,style,manager,weight])=>({date:String(date),assetId:String(assetId),assetName:String(assetName),assetClass:String(assetClass),region:String(region),style:String(style),manager:String(manager),weight:Number(weight)}));
const BENCH:RecordRow[]=[
["2026-01-01","IDX001","S&P Basket 1","Equity","US","Large Cap","Index",.40],
["2026-01-01","IDX002","S&P Basket 2","Equity","US","Large Cap","Index",.35],
["2026-01-01","IDX003","S&P Basket 3","Equity","India","Large Cap","Index",.25],
["2026-02-01","IDX001","S&P Basket 1","Equity","US","Large Cap","Index",.45],
["2026-02-01","IDX002","S&P Basket 2","Equity","US","Large Cap","Index",.30],
["2026-02-01","IDX003","S&P Basket 3","Equity","India","Large Cap","Index",.25]
].map(([date,assetId,assetName,assetClass,region,style,manager,weight])=>({date:String(date),assetId:String(assetId),assetName:String(assetName),assetClass:String(assetClass),region:String(region),style:String(style),manager:String(manager),weight:Number(weight)}));
function initial(kind:Kind,mode:Mode,sampleRows?:RecordRow[]):Config{
 const rows=enriched(sampleRows??(kind==="Portfolio"?DATA:BENCH));
 const root:Node={id:"root",parent:null,name:kind,origin:mode==="Automatic"?"generated":"manual",independent:kind==="Benchmark"&&mode!=="Automatic",rule:kind==="Benchmark"?defaultRule():undefined};
 if(mode==="Automatic")return {nodes:[root],selected:"root",rows,dimensions:[...dims]};
 const nodes:Node[]=[root],known=new Set(["root"]);
 // Root is a separate display node, followed by eight data-derived classification levels.
 const count=mode==="Hybrid"?4:8;
 for(const r of rows){let parent="root",filters:Record<string,string>={};for(let i=0;i<count;i++){const d=dims[i],value=dimensionValue(r,d);filters={...filters,[d]:value};const id=parent+"/"+d+":"+value;if(!known.has(id)){nodes.push({id,parent,name:value,origin:"manual",filters:{...filters}});known.add(id)}parent=id}}
 if(kind==="Benchmark")nodes.push({id:"custom",parent:"root",name:"Custom US benchmark",origin:"manual",independent:true,rule:{...defaultRule(),region:"US"}});
 return {nodes,selected:"root",rows,dimensions:[...dims]};
}
function generate(rows:RecordRow[],date:string,keys:string[],rootParent:string,scope?:string):Node[]{
 const allEligible=rows.filter(r=>!scope||r.region===scope);
 if(missingAttributes(allEligible as unknown as Array<{assetId:string;date:string;[key:string]:unknown}>,keys).length)return [];
 const subset=allEligible.filter(r=>r.date===date);
 const result:Node[]=[];const ids=new Set<string>();
 subset.forEach(r=>{let parent=rootParent;keys.forEach((key,i)=>{const val=dimensionValue(r,key);const id=parent+"/"+key+":"+val;if(!ids.has(id)){result.push({id,parent,name:val,origin:"generated",scope:i===0&&key==="region"?val:undefined});ids.add(id)}parent=id})});
 return result;
}
function descendants(nodes:Node[],id:string):string[]{const children=nodes.filter(n=>n.parent===id);return [id,...children.flatMap(n=>descendants(nodes,n.id))]}
function previewRows(node:Node,nodes:Node[],rows:RecordRow[],date:string,kind:Kind):RecordRow[]{
 const subset=rows.filter(r=>r.date===date);
 const directChildren=nodes.filter(n=>n.parent===node.id);
 if(directChildren.length&&!(kind==="Benchmark"&&node.independent)){
  const union=directChildren.flatMap(child=>previewRows(child,nodes,rows,date,kind));
  const seen=new Set<string>();return union.filter(r=>{const k=r.date+"|"+r.assetId+"|"+r.manager+"|"+r.region+"|"+r.style;if(seen.has(k))return false;seen.add(k);return true});
 }
 if(kind==="Benchmark"&&node.independent){
 const rule=node.rule||defaultRule();
 const positions=subset.filter(r=>(rule.region==="All"||r.region===rule.region)&&(rule.style==="All"||r.style===rule.style)&&(rule.selectedAssetIds.length===0||rule.selectedAssetIds.includes(r.assetId)));
 const totalWeight=positions.reduce((sum,r)=>sum+r.weight,0);
 return positions.map(r=>({...r,weight:rule.method==="custom"?(rule.weights[r.assetId]||0)/100:rule.method==="equal"?(positions.length?1/positions.length:0):(totalWeight?r.weight/totalWeight:0)}));
}
 if(node.selectionRule)return subset.filter(r=>matches(r as unknown as {assetId:string;date:string;[key:string]:unknown},node.selectionRule,node.excludedAssetIds||[]));
 const chain:Node[]=[];let current:Node|undefined=node;
 while(current){chain.unshift(current);current=nodes.find(n=>n.id===current?.parent)}
 let filtered=subset;
 for(const c of chain){
  if(c.scope)filtered=filtered.filter(r=>r.region===c.scope);
  if(c.id.includes("/")){const seg=c.id.slice(c.id.lastIndexOf("/")+1);const idx=seg.indexOf(":");if(idx>0){const k=seg.slice(0,idx),v=seg.slice(idx+1);filtered=filtered.filter(r=>String((r as unknown as Record<string,unknown>)[k])===v)}}
 }
 // Manual manager leaves represent their assigned managers, but ancestor nodes include all managers.
 if(node.filters)filtered=filtered.filter(r=>Object.entries(node.filters!).every(([key,value])=>dimensionValue(r,key)===value));
 if(node.origin==="manual"&&node.assignedAssetIds)filtered=filtered.filter(r=>node.assignedAssetIds!.includes(r.assetId));
 else if(node.origin==="manual"&&node.name.startsWith("Manager "))filtered=filtered.filter(r=>r.manager===node.name);
 else if(node.origin==="manual"&&node.id!=="root"&&!node.filters&&node.scope===undefined)filtered=[];
 return filtered.filter(r=>!(node.excludedAssetIds||[]).includes(r.assetId));
}
function csv(rows:RecordRow[]){const cols=["date","assetId","assetName","assetClass","strategy","region","style","sector","fund","manager","desk","weight"];return [cols.join(","),...rows.map(r=>cols.map(c=>JSON.stringify((r as unknown as Record<string,unknown>)[c]??"")).join(","))].join("\n")}
function saveFile(name:string,text:string,type="application/json"){const a=document.createElement("a");const url=URL.createObjectURL(new Blob([text],{type}));a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
function parseCsv(text:string):RecordRow[]{const lines=text.trim().split(/\r?\n/);if(lines.length<2)throw Error("CSV must contain a header and records");const h=lines.shift()!.split(",").map(v=>v.trim().replace(/^"|"$/g,""));const required=["date","assetId","assetName","assetClass","strategy","region","style","sector","fund","manager","desk","weight"];if(required.some(k=>!h.includes(k)))throw Error("Missing required columns: "+required.filter(k=>!h.includes(k)).join(", "));return lines.map((line,i)=>{const fields=line.match(/("(?:[^"]|"")*"|[^,]*)(,|$)/g)?.map(s=>s.replace(/,$/,"").replace(/^"|"$/g,"").replace(/""/g,'"'))??[];const raw=Object.fromEntries(h.map((k,j)=>[k,fields[j]??""]));if(!raw.date||!raw.assetId||!Number.isFinite(Number(raw.weight)))throw Error("Invalid row "+(i+2));return {...raw,weight:Number(raw.weight)} as RecordRow})}
function fmt(n:number){return (n*100).toFixed(1)+"%"}
export default function App(){
 const [kind,setKind]=useState<Kind>("Portfolio"),[mode,setMode]=useState<Mode>("Manual"),[date,setDate]=useState("2026-01-01");
 const key=kind+":"+mode;
 const STORAGE_KEY="hierarchy-studio:v2",DAY=24*60*60*1000;
 const [configs,setConfigs]=useState<Record<string,Config>>(()=>{try{const raw=localStorage.getItem(STORAGE_KEY);if(!raw)return {};const saved=JSON.parse(raw);if(!saved.savedAt||Date.now()-saved.savedAt>=DAY){localStorage.removeItem(STORAGE_KEY);return {}}return saved.configs||{}}catch{return {}}});
 const [selection,setSelection]=useState<string>("root");
 const [expanded,setExpanded]=useState<Set<string>>(new Set(["root"]));
 const [tab,setTab]=useState<"Holdings"|"Source data"|"Validation">("Holdings");
 const [side,setSide]=useState<"Data"|"Configure">("Data");
 const [leftOpen,setLeftOpen]=useState(false);
 const [rightOpen,setRightOpen]=useState(false);
 const [bottomOpen,setBottomOpen]=useState(false);
 const [maximized,setMaximized]=useState(false);
 const [search,setSearch]=useState("");
 const [toast,setToast]=useState("");
 const [history,setHistory]=useState<Record<string,{past:Config[];future:Config[]}>>({});
 const initialConfig=useMemo(()=>initial(kind,mode),[kind,mode]);
 const config=configs[key]||initialConfig;
 const {nodes:manual,rows,dimensions}=config;
 const dates=[...new Set(rows.map(r=>r.date))].sort();
 const effectiveDate=dates.includes(date)?date:dates[0]||date;
 const workerRef=useRef<Worker|null>(null);
 const lastSentRows=useRef<ComputeRequest["rows"]|null>(null);
 const requestId=useRef(0);
 const latestInput=useRef<ComputeRequest|null>(null);
 const [workerResult,setWorkerResult]=useState<Result|null>(null);
 const [computeError,setComputeError]=useState("");
 useEffect(()=>{
  try{
   const worker=new Worker(new URL("./hierarchy.worker.ts",import.meta.url),{type:"module"});
   workerRef.current=worker;
   lastSentRows.current=null;
   worker.onmessage=(event:MessageEvent<{id:number;result:Result}>)=>{
    if(event.data.id!==requestId.current)return;
    setWorkerResult(event.data.result);
    setComputeError(event.data.result.error||"");
   };
   worker.onerror=()=>{
    workerRef.current?.terminate();workerRef.current=null;
    if(latestInput.current)setWorkerResult(computeHierarchy(latestInput.current));
    setComputeError("Web Worker failed. Using synchronous JavaScript fallback.");
   };
   return ()=>{worker.terminate();if(workerRef.current===worker)workerRef.current=null};
  }catch{setComputeError("Web Worker unavailable. Using JavaScript fallback.")}
 },[]);
 useEffect(()=>{
  const id=++requestId.current;
  setWorkerResult(null);
  const input:ComputeRequest={rows:rows as unknown as ComputeRequest["rows"],date:effectiveDate,dimensions,manual:manual as ComputeRequest["manual"],mode,kind};
  latestInput.current=input;
  const worker=workerRef.current;
  if(worker){
   const sendRows=lastSentRows.current!==input.rows;
   worker.postMessage({id,data:sendRows?input:{...input,rows:undefined},preferWasm:true});
   if(sendRows)lastSentRows.current=input.rows;
  }else{
   // Older browsers or worker failures: functionality remains available.
   const result=computeHierarchy(input);
   setWorkerResult(result);setComputeError(result.error||"");
  }
 },[manual,rows,effectiveDate,dimensions,mode,kind]);
 const generated=(workerResult?.generated||[]) as Node[];
 const nodes=mode==="Automatic"?[...manual.filter(n=>n.id==="root"),...generated]:[...manual.filter(n=>n.origin==="manual"),...generated];
 const active=nodes.find(n=>n.id===selection)||nodes.find(n=>n.id===config.selected)||nodes[0];
 const holdings=active?previewRows(active,nodes,rows,effectiveDate,kind):[];
 const total=rows.filter(r=>r.date===effectiveDate);
 const issues:string[]=[];
 if(total.length===0)issues.push("No holdings are available for this effective date.");
 const dup=new Set<string>();total.forEach(r=>{const k=r.assetId;if(dup.has(k))issues.push("Duplicate security at selected date: "+k);dup.add(k)});
 const missing=total.filter(r=>dimensions.some(k=>!String((r as unknown as Record<string,unknown>)[k]??"").trim()));
 const allMissing=rows.filter(r=>dimensions.some(k=>!String((r as unknown as Record<string,unknown>)[k]??"").trim()));
 if(allMissing.length)issues.push(allMissing.length+" records across the dataset contain missing hierarchy labels. Automatic generation is blocked until required attributes are populated.");
 const invalidGroup=manual.filter(n=>n.groupBy).flatMap(n=>missingAttributes(total as unknown as Array<{assetId:string;date:string;[key:string]:unknown}>,[n.groupBy!]));
 if(invalidGroup.length)issues.push("Group-by generation blocked: "+invalidGroup.length+" missing group-by attributes.");
 if(kind==="Portfolio"&&mode==="Manual"){const leaves=nodes.filter(n=>!nodes.some(c=>c.parent===n.id));const unassigned=total.filter(r=>!leaves.some(l=>previewRows(l,nodes,rows,effectiveDate,kind).some(s=>s.assetId===r.assetId)));if(unassigned.length)issues.push(unassigned.length+" positions are not assigned to a terminal manager node.")}
 if(kind==="Benchmark"){
 nodes.filter(n=>n.independent).forEach(n=>{
  const rule=n.rule||defaultRule();
  const eligible=rows.filter(r=>r.date===effectiveDate&&(rule.region==="All"||r.region===rule.region)&&(rule.style==="All"||r.style===rule.style)&&(rule.selectedAssetIds.length===0||rule.selectedAssetIds.includes(r.assetId)));
  if(eligible.length===0)issues.push("Benchmark '"+n.name+"' has no eligible constituents.");
  if(rule.method==="custom"&&eligible.length){const sum=eligible.reduce((v,r)=>v+(rule.weights[r.assetId]||0),0);if(Math.abs(sum-100)>0.01)issues.push("Benchmark '"+n.name+"' custom weights total "+sum.toFixed(2)+"%, not 100%.")}
 });
}
 useEffect(()=>{try{const raw=localStorage.getItem(STORAGE_KEY);const stored=raw?JSON.parse(raw):null;const savedAt=stored?.savedAt&&Date.now()-stored.savedAt<DAY?stored.savedAt:Date.now();localStorage.setItem(STORAGE_KEY,JSON.stringify({savedAt,configs}))}catch{setToast("Browser storage unavailable. Export a copy.")}},[configs]);
 function notify(message:string){setToast(message);window.setTimeout(()=>setToast(""),3500)}
 function commit(fn:(c:Config)=>Config){const next=fn(config);setHistory(h=>({...h,[key]:{past:[...(h[key]?.past||[]),config].slice(-30),future:[]}}));setConfigs(c=>({...c,[key]:next}))}
 function undo(){const h=history[key];if(!h?.past.length)return;const prev=h.past[h.past.length-1];setConfigs(c=>({...c,[key]:prev}));setHistory(s=>({...s,[key]:{past:h.past.slice(0,-1),future:[config,...h.future]}}))}
 function redo(){const h=history[key];if(!h?.future.length)return;const next=h.future[0];setConfigs(c=>({...c,[key]:next}));setHistory(s=>({...s,[key]:{past:[...h.past,config],future:h.future.slice(1)}}))}
 function add(parent:string|null){if(mode==="Automatic"){notify("Switch to Manual or Hybrid to add nodes.");return}
 if(mode==="Hybrid"&&parent&&Object.keys(nodes.find(n=>n.id===parent)?.filters||{}).length>=4){notify("Levels 5–8 are generated from source data.");return}const name=window.prompt("Name the new node","New category");if(!name?.trim())return;const id=mkid();commit(c=>({...c,nodes:[...c.nodes,{id,parent,name:name.trim(),origin:"manual"}],selected:id}));setSelection(id);setExpanded(s=>new Set([...s,parent||"root",id]))}
 function rename(n:Node){if(n.origin==="generated"){notify("Generated labels come from the dataset. Edit the source data or dimension mapping.");return}const name=window.prompt("Rename node",n.name);if(!name?.trim())return;commit(c=>({...c,nodes:c.nodes.map(x=>x.id===n.id?{...x,name:name.trim()}:x)}))}
 function remove(n:Node){if(n.id==="root")return;const all=descendants(nodes,n.id);const promote=window.confirm("Delete "+n.name+"?\nOK: promote direct children to this node's parent.\nCancel: abort deletion.");if(!promote)return;commit(c=>({...c,nodes:c.nodes.filter(x=>x.id!==n.id).map(x=>x.parent===n.id?{...x,parent:n.parent}:x),selected:n.parent||"root"}));setSelection(n.parent||"root")}
 function move(id:string,target:string){if(id===target||id==="root")return;const n=nodes.find(x=>x.id===id),to=nodes.find(x=>x.id===target);if(!n||!to)return;if(n.origin==="generated"||to.origin==="generated"){notify("Generated nodes are rebuilt from source data. They cannot be moved manually.");return}
 const lockedSource=descendants(nodes,id).some(childId=>!!nodes.find(x=>x.id===childId)?.groupBy);
 const lockedParent=(startId:string)=>{let at=nodes.find(x=>x.id===startId);const seen=new Set<string>();while(at&&!seen.has(at.id)){if(at.groupBy)return true;seen.add(at.id);at=nodes.find(x=>x.id===at!.parent)}return false};
 if(lockedSource||lockedParent(id)||lockedParent(target)){notify("Group-by levels are locked. Change or remove the group-by rule before restructuring that branch.");return}if(descendants(nodes,id).includes(target)){notify("A node cannot be moved inside its own descendant.");return}commit(c=>({...c,nodes:c.nodes.map(x=>x.id===id?{...x,parent:target}:x)}));setExpanded(s=>new Set([...s,target]));notify("Moved "+n.name+" under "+to.name)}
 function duplicate(n:Node){if(n.origin!=="manual"){notify("Generated nodes cannot be duplicated.");return}const id=mkid();commit(c=>({...c,nodes:[...c.nodes,{...n,id,name:n.name+" copy"}],selected:id}));setSelection(id)}
 function toggle(id:string){setExpanded(s=>{const t=new Set(s);t.has(id)?t.delete(id):t.add(id);return t})}
 function loadSample(name:string){const picked=name==="benchmark"?BENCH:name==="eight"?eightAttributeSample:DATA;const next=initial(kind,mode,picked);commit(()=>next);setSelection(next.selected);setDate(next.rows[0]?.date||"2026-01-01");setExpanded(new Set(next.nodes.filter(n=>n.id==="root"||(n.filters&&Object.keys(n.filters).length<=2)).map(n=>n.id)));notify("Loaded "+name+" sample dataset")}
 function exportConfig(){saveFile("report-chart-"+kind.toLowerCase()+"-"+mode.toLowerCase()+".json",JSON.stringify({kind,mode,date:effectiveDate,config},null,2))}
 async function databaseRequest(method:string,path:string,body?:unknown){
  let key=sessionStorage.getItem("report-chart-editor-key");
  if(!key){key=window.prompt("Enter your Report Chart editor key (configured as REPORT_CHART_EDITOR_KEY on Render)")||"";if(!key)throw Error("An editor key is required");sessionStorage.setItem("report-chart-editor-key",key)}
  const response=await fetch("/api/report-charts"+path,{method,headers:{"content-type":"application/json","x-report-chart-key":key},body:body?JSON.stringify(body):undefined});
  if(!response.ok){if(response.status===401)sessionStorage.removeItem("report-chart-editor-key");const error=await response.json().catch(()=>({}));throw Error(error.error||"Database request failed")}
  return response.status===204?null:response.json();
 }
 async function saveToDatabase(){
  const name=window.prompt("Report Chart name",kind+" - "+mode+" - "+effectiveDate);
  if(!name?.trim())return;
  try{const saved=await databaseRequest("POST","",{name:name.trim(),kind,mode,config});notify("Saved Report Chart to MongoDB: "+saved.name)}catch(e){notify(e instanceof Error?e.message:"Could not save Report Chart")}
 }
 async function loadFromDatabase(){
  try{const list=await databaseRequest("GET","") as Array<{id:string;name:string}>;
   if(!list.length){notify("No saved Report Charts yet");return}
   const options=list.map((item,i)=>(i+1)+". "+item.name).join("\\n");
   const raw=window.prompt("Enter the number of the Report Chart to load:\\n"+options,"1");
   if(!raw)return;const n=Number(raw);if(!Number.isInteger(n)||n<1||n>list.length){notify("Choose a valid number");return}
   const stored=await databaseRequest("GET","/"+list[n-1].id) as {config:Config;kind:Kind;mode:Mode};
   if(!stored.config?.nodes||!stored.config?.rows){notify("Saved report is invalid");return}
   setConfigs(c=>({...c,[stored.kind+":"+stored.mode]:stored.config}));
   setKind(stored.kind);setMode(stored.mode);setSelection(stored.config.selected||"root");
   notify("Loaded Report Chart: "+list[n-1].name);
  }catch(e){notify(e instanceof Error?e.message:"Could not load Report Chart")}
 }
 function fileUpload(file:File|null){if(!file)return;file.text().then(t=>{try{if(file.name.endsWith(".json")){const data=JSON.parse(t);if(data.config?.nodes&&data.config?.rows){commit(()=>data.config);setSelection(data.config.selected||"root");notify("Imported hierarchy configuration");return}if(Array.isArray(data)){commit(c=>({...c,rows:data}));notify("Imported JSON dataset");return}throw Error("Unsupported JSON format")}const parsed=parseCsv(t);commit(c=>({...c,rows:parsed}));setDate(parsed[0].date);notify("Loaded "+parsed.length+" source rows")}catch(e){notify(e instanceof Error?e.message:"Could not read file")}})}
 function renderRule(expr:RuleExpr,leaf:Node,root=true):React.ReactNode{
  const change=(id:string,fn:(r:RuleExpr)=>RuleExpr)=>commit(c=>({...c,nodes:c.nodes.map(n=>n.id===leaf.id?{...n,selectionRule:updateRule(n.selectionRule||{id:"rule:"+n.id,type:"group",join:"AND",negate:false,children:[]},id,fn)}:n)}));
  const remove=(id:string)=>commit(c=>({...c,nodes:c.nodes.map(n=>n.id===leaf.id?{...n,selectionRule:deleteRule(n.selectionRule||{id:"rule:"+n.id,type:"group",join:"AND",negate:false,children:[]},id)}:n)}));
  if(expr.type==="condition")return <div className="condition-row" key={expr.id}>
    <select aria-label="Rule attribute" value={expr.field} onChange={e=>change(expr.id,r=>r.type==="condition"?{...r,field:e.target.value}:r)}>{[...new Set([...Object.keys(rows[0]||{}),...dimensions])].filter(k=>k!=="weight").map(k=><option key={k} value={k}>{labels[k]||k}</option>)}</select>
    <select aria-label="Rule operator" value={expr.op} onChange={e=>change(expr.id,r=>r.type==="condition"?{...r,op:e.target.value as typeof r.op}:r)}><option value="eq">Equals</option><option value="neq">Not equals</option><option value="contains">Contains</option><option value="in">In list</option></select>
    <input aria-label="Rule value" value={expr.value} onChange={e=>change(expr.id,r=>r.type==="condition"?{...r,value:e.target.value}:r)} placeholder="Value (comma list for In)"/>
    <button title="Remove condition" onClick={()=>remove(expr.id)}><X size={14}/></button>
  </div>;
  return <div className="rule-group" key={expr.id}><div className="rule-group-head">
   <select aria-label="Match conditions" value={expr.join} onChange={e=>change(expr.id,r=>r.type==="group"?{...r,join:e.target.value as "AND"|"OR"}:r)}><option value="AND">Match ALL (AND)</option><option value="OR">Match ANY (OR)</option></select>
   <label><input type="checkbox" checked={expr.negate} onChange={e=>change(expr.id,r=>r.type==="group"?{...r,negate:e.target.checked}:r)}/> Exclude matching (NOT)</label>
   {!root&&<button title="Remove group" onClick={()=>remove(expr.id)}><Trash2 size={14}/></button>}
  </div>
   {expr.children.map(child=>renderRule(child,leaf,false))}
   <div className="rule-controls"><button onClick={()=>change(expr.id,r=>r.type==="group"?{...r,children:[...r.children,condition()]}:r)}><Plus size={14}/> Condition</button><button onClick={()=>change(expr.id,r=>r.type==="group"?{...r,children:[...r.children,emptyRule()]}:r)}><Plus size={14}/> Nested group</button></div>
  </div>;
 }
 function row(n:Node):React.ReactNode{
  const children=nodes.filter(c=>c.parent===n.id);
  const isOpen=expanded.has(n.id);
  const count=workerResult?.counts[n.id];
  const draggable=n.origin==="manual"&&n.id!=="root";
  return <li className="diagram-branch" key={n.id}>
    <div className={"diagram-card "+(active?.id===n.id?"selected ":"")+(n.origin==="generated"?"generated ":"")+(n.independent?"independent":"")}
      draggable={draggable}
      onDragStart={e=>{e.stopPropagation();e.dataTransfer.setData("text/node-id",n.id);e.dataTransfer.effectAllowed="move"}}
      onDragOver={e=>{if(n.origin==="manual"){e.preventDefault();e.stopPropagation();e.dataTransfer.dropEffect="move"}}}
      onDrop={e=>{e.preventDefault();e.stopPropagation();const id=e.dataTransfer.getData("text/node-id");if(id)move(id,n.id)}}>
      <button className="diagram-main" onClick={()=>{setSelection(n.id);setRightOpen(true);setMaximized(false)}} title={"Inspect "+n.name}>
        <span className="diagram-icon"><Layers3 size={15}/></span>
        <span className="diagram-text"><strong>{n.name}</strong><small>{n.independent?"Independent benchmark":n.origin==="generated"?"Data generated":"Manual definition"}</small></span>
      </button>
      <span className="diagram-stat" title={count+" distinct securities"}>{count??"…"} <small>assets</small></span>
      <div className="diagram-actions">
        {draggable&&<span className="drag-hint" title="Drag card onto another parent"><GripVertical size={14}/></span>}
        {mode!=="Automatic"&&n.origin==="manual"&&<button title="Add child" onClick={()=>add(n.id)}><Plus size={14}/></button>}
        {children.length>0&&<button title={isOpen?"Collapse descendants":"Expand descendants"} onClick={()=>toggle(n.id)}>{isOpen?<ChevronDown size={14}/>:<ChevronRight size={14}/>}</button>}
      </div>
    </div>
    {children.length>0&&isOpen&&<ul className="diagram-children">{children.map(c=>row(c))}</ul>}
    {children.length>0&&!isOpen&&<button className="collapsed-count" onClick={()=>toggle(n.id)}>{children.length} hidden branches <ChevronDown size={13}/></button>}
  </li>
}
 return <div className="app">
  <aside className="rail"><div className="mark"><GitBranch size={21}/></div><button className="rail-active" title="Hierarchy builder"><FolderTree size={20}/></button><button title="Dataset workspace" onClick={()=>setSide("Data")}><Database size={20}/></button><button title="Configuration" onClick={()=>setSide("Configure")}><Settings2 size={20}/></button><div className="rail-bottom"><div className="avatar">H</div></div></aside>
  <div className="main"><header className="top"><div className="crumb">WORKSPACE <ChevronRight size={13}/> HIERARCHY STUDIO</div><div className="top-right"><button className="secondary" onClick={loadFromDatabase}><Database size={15}/> Open saved</button><button className="primary" onClick={saveToDatabase}><Database size={15}/> Save Report Chart</button><span className="saved"><span/> Browser cache · 24 hours</span><button className="secondary" onClick={()=>document.getElementById("config-import")?.click()}><Upload size={15}/> Import</button><button className="primary" onClick={exportConfig}><ArrowDownToLine size={15}/> Export configuration</button><input id="config-import" type="file" accept=".csv,.json" hidden onChange={e=>fileUpload(e.target.files?.[0]||null)}/></div></header>
  <main className="content"><div className="heading"><div><div className="eyebrow">PORTFOLIO CONSTRUCTION / STRUCTURE</div><h1>Hierarchy builder <span className="beta">BETA</span></h1><p>Design, organize and explore multi-level investment structures.</p></div><div className="top-actions"><button className="icon-button" title="Undo" onClick={undo} disabled={!history[key]?.past.length}><Undo2 size={17}/></button><button className="icon-button" title="Redo" onClick={redo} disabled={!history[key]?.future.length}><Redo2 size={17}/></button><button className="secondary" onClick={()=>{if(window.confirm("Reset this configuration?")){commit(()=>initial(kind,mode));setSelection("root")}}}><RotateCcw size={15}/> Reset</button></div></div>
   <section className="options"><div className="field"><label>STRUCTURE TYPE</label><div className="segmented">{(["Portfolio","Benchmark"] as Kind[]).map(k=><button key={k} className={kind===k?"on":""} onClick={()=>{setKind(k);setSelection("root")}}>{k}</button>)}</div></div><div className="field approach"><label>CONSTRUCTION APPROACH</label><div className="segmented">{(["Manual","Automatic","Hybrid"] as Mode[]).map(m=><button key={m} className={mode===m?"on":""} onClick={()=>{setMode(m);setSelection("root")}}>{m}</button>)}</div></div><div className="field date-field"><label>EFFECTIVE DATE</label><select value={effectiveDate} onChange={e=>setDate(e.target.value)}>{dates.map(d=><option key={d}>{d}</option>)}</select></div></section>
   <div className="retention-note"><span><Database size={17}/> Temporary browser storage: your imported data and edits expire 24 hours after they were first saved. Export to your device to keep a permanent copy. Browser cleanup may remove them sooner.</span><button onClick={exportConfig}><ArrowDownToLine size={15}/> Export to my device</button></div>
   <div className="level-strip"><b>Eight data attributes + root</b><span>{mode==="Hybrid"?"Attributes 1–4 manual · Attributes 5–8 data-generated (root separate)":mode==="Manual"?"All eight classification levels manually editable (root separate)":"All eight classification levels generated from source data (root separate)"}</span></div>
   <div className="mode-note"><div className="note-icon"><Layers3 size={18}/></div><div><b>{mode==="Manual"?"Build freely, organize visually.":mode==="Automatic"?"Your data defines the structure.":"Blend curated strategy with data-driven detail."}</b><p>{mode==="Manual"?"Create, rename, duplicate or move nodes across levels by dragging them onto another parent.":mode==="Automatic"?"Choose ordered dimensions. Nodes are generated from source records for the selected date.":"Manual upper levels remain editable while source data generates lower branches automatically."} {kind==="Benchmark"?"Independent benchmark nodes can contain holdings beyond their children.":"Portfolio holdings roll up from source records through their classification paths."}</p></div></div>
   <div className={"workspace graph-first "+(!leftOpen?"left-collapsed ":"")+(!rightOpen?"right-collapsed ":"")+(maximized?"graph-maximized":"")}>
   <div className="panel left">
    <button className="panel-drawer-tab" title={leftOpen?"Collapse data panel":"Open data panel"} aria-label={leftOpen?"Collapse data panel":"Open data panel"} aria-expanded={leftOpen} onClick={()=>setLeftOpen(v=>!v)}><Database size={19}/><span>Data & settings</span>{leftOpen?<ChevronRight size={15}/>:<ChevronDown size={15}/>}</button>
    <div className="drawer-body"><section className="panel-content"><div className="panel-title"><div><Database size={17}/> Data sources</div><button onClick={()=>setSide(side==="Data"?"Configure":"Data")} title="Switch panel"><Settings2 size={16}/></button></div>{side==="Data"?<><div className="subhead">SAMPLE DATASETS <span>03</span></div><label className="dataset"><input type="checkbox" checked={rows.length===1000&&rows.some(r=>r.assetId==="SEC101")} onChange={()=>loadSample("eight")}/><span className="dataset-icon"><Layers3 size={16}/></span><span><b>Eight-attribute dated sample</b><small>1,000 rows · 200 securities · 5 dates · dynamic desk</small></span></label><label className="dataset"><input type="checkbox" checked={rows.some(r=>r.assetId==="SEC001")&&rows.length===DATA.length} onChange={()=>loadSample("portfolio")}/><span className="dataset-icon"><LayoutGrid size={16}/></span><span><b>Multi-region portfolio</b><small>2 dates · 9 securities · 6 managers</small></span></label><label className="dataset"><input type="checkbox" checked={rows.some(r=>r.assetId==="IDX001")&&rows.length===BENCH.length} onChange={()=>loadSample("benchmark")}/><span className="dataset-icon purple"><Activity size={16}/></span><span><b>Custom benchmark</b><small>2 dates · independently composed</small></span></label><label className="upload"><Upload size={18}/><b>Upload your dataset</b><span>CSV or JSON · mapped columns</span><input type="file" accept=".csv,.json" hidden onChange={e=>fileUpload(e.target.files?.[0]||null)}/></label><div className="subhead">AVAILABLE DIMENSIONS</div><div className="dimensions">{dims.map(d=><div key={d} className="dimension"><Layers3 size={14}/>{labels[d]}<span>{new Set(rows.map(r=>(r as unknown as Record<string,unknown>)[d])).size}</span></div>)}</div><button className="text-button" onClick={()=>saveFile("sample-data.csv",csv(rows),"text/csv")}><ArrowDownToLine size={14}/> Download source data</button></>:<><div className="subhead">HIERARCHY DIMENSIONS</div><p className="hint">Use arrows to change the generation order. Changes apply to Automatic and Hybrid views.</p>{dimensions.map((d,i)=><div className="dimension order" key={d}><span className="order-num">{i+1}</span>{labels[d]}<div><button disabled={i===0} onClick={()=>commit(c=>{const a=[...c.dimensions];[a[i],a[i-1]]=[a[i-1],a[i]];return {...c,dimensions:a}})}>↑</button><button disabled={i===dimensions.length-1} onClick={()=>commit(c=>{const a=[...c.dimensions];[a[i],a[i+1]]=[a[i+1],a[i]];return {...c,dimensions:a}})}>↓</button></div></div>)}<p className="hint">Hybrid uses four manual classification attributes (Asset class through Style), then generates Sector, Fund, Manager and Desk from data. Root is separate.</p></>}</section>
   </div></div>
   <section className="panel canvas"><div className="panel-title"><div><GitBranch size={17}/> Structure explorer <span className="live">LIVE</span></div><div className="canvas-tools"><span className="compute-status" title="Generated hierarchies and counts run off the main thread; WASM is optional">{workerResult?workerResult.engine==="wasm"?"Worker + WASM":"Web Worker · JS":"Computing…"}{workerResult&&!workerResult.error?" · "+workerResult.timeMs.toFixed(0)+"ms":""}</span><button title={maximized?"Restore workspace panels":"Focus graph canvas"} aria-label={maximized?"Restore panels":"Focus graph"} onClick={()=>{setMaximized(v=>!v);setLeftOpen(false);setRightOpen(false)}}><Layers3 size={16}/></button><button title="Open source data" onClick={()=>{setSide("Data");setLeftOpen(true);setMaximized(false)}}><Database size={16}/></button><button title="Open node inspector" onClick={()=>{setRightOpen(true);setMaximized(false)}}><Settings2 size={16}/></button><span>{nodes.length} nodes</span><button title="Expand all" onClick={()=>setExpanded(new Set(nodes.map(n=>n.id)))}><Plus size={16}/></button><button title="Collapse all" onClick={()=>setExpanded(new Set(["root"]))}><X size={16}/></button></div></div>{computeError&&<div className="worker-error" role="alert">{computeError}</div>}<div className="tree-head"><span>HIERARCHY / {kind.toUpperCase()}</span><span>DRAG A CARD ONTO ANOTHER CARD TO MOVE IT</span></div><div className="tree-scroll diagram-scroll"><div className="diagram-stage"><ul className="diagram-root">{nodes.filter(n=>n.parent===null).map(n=>row(n))}</ul>{mode!=="Automatic"&&<button className="add-root" onClick={()=>add("root")}><Plus size={15}/> Add top-level node</button>}</div></div><div className="legend"><span><i className="dot manual"/> Manually defined</span><span><i className="dot automatic"/> Data generated</span>{kind==="Benchmark"&&<span><i className="dot independent"/> Independent</span>}</div></section>
   <div className="panel inspector">
    <button className="panel-drawer-tab" title={rightOpen?"Collapse inspector":"Open inspector"} aria-label={rightOpen?"Collapse inspector":"Open inspector"} aria-expanded={rightOpen} onClick={()=>setRightOpen(v=>!v)}><Settings2 size={19}/><span>Node inspector</span>{rightOpen?<ChevronRight size={15}/>:<ChevronDown size={15}/>}</button>
    <div className="drawer-body"><section className="panel-content"><div className="panel-title"><div><Settings2 size={17}/> Node inspector</div><span className="muted">DETAILS</span></div>{active&&<><div className="inspector-main"><div className="inspector-icon"><FolderTree size={23}/></div><div className="inspector-title">{active.name}</div><span className={"tag "+(active.origin==="generated"?"generated":"")}>{active.independent?"Independent definition":active.origin==="generated"?"Auto-generated node":"Manual node"}</span><div className="metrics"><div><small>SECURITIES</small><b>{new Set(holdings.map(r=>r.assetId)).size}</b></div><div><small>POSITIONS</small><b>{holdings.length}</b></div><div><small>WEIGHT TOTAL</small><b>{fmt(holdings.reduce((s,r)=>s+r.weight,0))}</b></div></div><div className="detail"><span>Node ID</span><code title={active.id}>{active.id.slice(0,17)}</code></div><div className="detail"><span>Parent</span><b>{nodes.find(n=>n.id===active.parent)?.name||"None (root)"}</b></div><div className="detail"><span>Children</span><b>{nodes.filter(n=>n.parent===active.id).length}</b></div><div className="detail"><span>Source</span><b>{active.independent?"Independent benchmark":active.origin==="manual"?"Visual editor":"Data labels"}</b></div></div>{active.origin==="manual"&&nodes.every(n=>n.parent!==active.id)&&kind==="Portfolio"&&<div className="assignments"><div className="assign-title">ASSIGN SECURITIES <span>{active.assignedAssetIds?.length??"Auto"}</span></div><p>Pick source securities for this leaf. Assignments are used for every effective date where the security exists.</p><div className="assign-list">{total.map(r=><label key={r.assetId}><input type="checkbox" checked={active.assignedAssetIds?active.assignedAssetIds.includes(r.assetId):active.name===r.manager} onChange={e=>{const existing=active.assignedAssetIds??total.filter(x=>x.manager===active.name).map(x=>x.assetId);const next=e.target.checked?[...new Set([...existing,r.assetId])]:existing.filter(x=>x!==r.assetId);commit(c=>({...c,nodes:c.nodes.map(n=>n.id===active.id?{...n,assignedAssetIds:next}:n)}))}}/>{r.assetName}<code>{r.assetId}</code></label>)}</div></div>}{kind==="Benchmark"&&active.origin==="manual"&&active.independent&&<div className="benchmark-rules">
 <div className="assign-title">INDEPENDENT BENCHMARK RULES</div>
 <p>Define constituents and weights for this node. Its composition does not have to match its descendants.</p>
 <label>Region
 <select value={(active.rule||defaultRule()).region} onChange={e=>commit(c=>({...c,nodes:c.nodes.map(n=>n.id===active.id?{...n,rule:{...(n.rule||defaultRule()),region:e.target.value}}:n)}))}>
 {["All",...new Set(rows.map(r=>r.region))].map(v=><option key={v}>{v}</option>)}</select></label>
 <label>Investment style
 <select value={(active.rule||defaultRule()).style} onChange={e=>commit(c=>({...c,nodes:c.nodes.map(n=>n.id===active.id?{...n,rule:{...(n.rule||defaultRule()),style:e.target.value}}:n)}))}>
 {["All",...new Set(rows.map(r=>r.style))].map(v=><option key={v}>{v}</option>)}</select></label>
 <label>Weighting rule
 <select value={(active.rule||defaultRule()).method} onChange={e=>commit(c=>({...c,nodes:c.nodes.map(n=>n.id===active.id?{...n,rule:{...(n.rule||defaultRule()),method:e.target.value as BenchmarkRule["method"]}}:n)}))}>
 <option value="equal">Equal weight</option><option value="source">Normalize source weights</option><option value="custom">Custom weights</option></select></label>
 <div className="rule-hint">Select eligible securities (none selected means all matching the filters).</div>
 <div className="benchmark-security-list">{rows.filter(r=>r.date===effectiveDate&&((active.rule||defaultRule()).region==="All"||r.region===(active.rule||defaultRule()).region)&&((active.rule||defaultRule()).style==="All"||r.style===(active.rule||defaultRule()).style)).map(r=><div className="benchmark-security" key={r.assetId}>
 <label><input type="checkbox" checked={!(active.rule||defaultRule()).selectedAssetIds.length||(active.rule||defaultRule()).selectedAssetIds.includes(r.assetId)} onChange={e=>{
 const rule=active.rule||defaultRule();
 const eligible=rows.filter(x=>x.date===effectiveDate&&(rule.region==="All"||x.region===rule.region)&&(rule.style==="All"||x.style===rule.style)).map(x=>x.assetId);
 const existing=rule.selectedAssetIds.length?rule.selectedAssetIds:eligible;
 const selected=e.target.checked?[...new Set([...existing,r.assetId])]:existing.filter(x=>x!==r.assetId);
 commit(c=>({...c,nodes:c.nodes.map(n=>n.id===active.id?{...n,rule:{...rule,selectedAssetIds:selected}}:n)}));
 }} /> <span>{r.assetName}<small>{r.assetId}</small></span></label>
 {(active.rule||defaultRule()).method==="custom"&&<input type="number" min="0" max="100" step="0.1" title="Weight in percentage points" value={(active.rule||defaultRule()).weights[r.assetId]??0} onChange={e=>{const weight=Number(e.target.value);commit(c=>({...c,nodes:c.nodes.map(n=>n.id===active.id?{...n,rule:{...(n.rule||defaultRule()),weights:{...(n.rule||defaultRule()).weights,[r.assetId]:Number.isFinite(weight)?weight:0}}}:n)}))}}/>}
 </div>)}</div>
 <div className="rule-hint">Custom weights must sum to 100% for the effective date. Weights and filters are exported with the configuration.</div>
 </div>}
 {active.origin==="manual"&&active.id!=="root"&&<div className="rule-editor">
 <div className="assign-title">RULE-BASED LEAF SELECTION</div>
 <p>Build AND/OR groups, negate a group to exclude matching assets, or explicitly exclude asset IDs. Parent nodes roll up all matching leaf positions.</p>
 {nodes.every(n=>n.parent!==active.id)&&<>
 {renderRule(active.selectionRule||{id:"rule:"+active.id,type:"group",join:"AND",negate:false,children:[]},active)}
 <label className="rule-exclusions">Exclude asset IDs (comma-separated)<input value={(active.excludedAssetIds||[]).join(", ")} placeholder="SEC001, SEC004" onChange={e=>commit(c=>({...c,nodes:c.nodes.map(n=>n.id===active.id?{...n,excludedAssetIds:e.target.value.split(",").map(x=>x.trim()).filter(Boolean)}:n)}))}/></label>
 </>}
 <div className="assign-title">GROUP BY LEVEL</div>
 <p>Generate children from an attribute's distinct values. The generated branch is locked against drag-and-drop restructuring.</p>
 <select aria-label="Group by attribute" value={active.groupBy||""} onChange={e=>{const value=e.target.value;if(value&&manual.some(n=>n.parent===active.id)){notify("Group-by can only be added to a manual leaf. Move or delete its existing child nodes first.");return}commit(c=>({...c,nodes:c.nodes.map(n=>n.id===active.id?{...n,groupBy:value||undefined}:n)}));setExpanded(x=>new Set([...x,active.id]))}}>
 <option value="">No group-by level</option>{Object.keys(rows[0]||{}).filter(k=>!["date","weight","assetId","assetName"].includes(k)).map(k=><option key={k} value={k}>{labels[k]||k}</option>)}
 </select>
 </div>}
 <div className="inspector-buttons"><button onClick={()=>add(active.id)} disabled={mode==="Automatic"||active.origin==="generated"||(mode==="Hybrid"&&Object.keys(active.filters||{}).length>=4)}><Plus size={15}/> Child</button><button onClick={()=>rename(active)} disabled={active.origin==="generated"}>Rename</button><button title="Duplicate" onClick={()=>duplicate(active)} disabled={active.origin==="generated"}><Copy size={15}/></button><button title="Delete" onClick={()=>remove(active)} disabled={active.id==="root"||active.origin==="generated"}><Trash2 size={15}/></button></div>{kind==="Benchmark"&&active.origin==="manual"&&<label className="benchmark-option"><input type="checkbox" checked={!!active.independent} onChange={e=>commit(c=>({...c,nodes:c.nodes.map(n=>n.id===active.id?{...n,independent:e.target.checked,rule:n.rule||defaultRule()}:n)}))}/> Independent benchmark definition</label>}<div className="inspector-foot"><b>About this node</b><p>{active.independent?"This benchmark's constituents are independently defined and need not match its children.":active.origin==="generated"?"Created from distinct combinations of labeled source records.":"This node is editable. Drag it onto another manual node to change its parent."}</p></div></>}</section></div></div></div>
   <section className={"table-panel bottom-drawer "+(bottomOpen?"open":"collapsed")}><div className="table-tabs"><button className="drawer-toggle" aria-expanded={bottomOpen} title={bottomOpen?"Close details drawer":"Open details drawer"} onClick={()=>setBottomOpen(v=>!v)}>{bottomOpen?<ChevronDown size={17}/>:<ChevronRight size={17}/>} <span>{bottomOpen?"Hide details":"Show details"}</span></button>{(["Holdings","Source data","Validation"] as const).map(t=><button key={t} className={tab===t?"active":""} onClick={()=>{setTab(t);setBottomOpen(true)}}>{t}{t==="Validation"&&<span className="issue-count">{issues.length}</span>}</button>)}</div><div className="bottom-content"><div className="table-info"><div><b>{tab==="Holdings"?"Underlying positions":tab==="Source data"?"Source data records":"Data quality & validation"}</b><span>{tab==="Holdings"?active?.name:tab==="Source data"?"All effective dates":"Current configuration"}</span></div><div className="table-actions"><Search size={16}/><input placeholder="Filter securities..." value={search} onChange={e=>setSearch(e.target.value)}/><button onClick={()=>saveFile(tab==="Source data"?"source.csv":"holdings.csv",csv(tab==="Source data"?rows:holdings),"text/csv")}><ArrowDownToLine size={15}/></button></div></div>{tab==="Validation"?<div className="validation">{issues.length?issues.map((s,i)=><div className="warning" key={i}><Activity size={16}/>{s}</div>):<div className="clean"><Check size={18}/> No validation issues found for this view.</div>}</div>:<div className="table-overflow"><table><thead><tr><th>EFFECTIVE DATE</th><th>SECURITY ID</th><th>SECURITY NAME</th><th>ASSET CLASS</th><th>STRATEGY</th><th>REGION</th><th>STYLE</th><th>SECTOR</th><th>FUND</th><th>MANAGER</th><th>DESK (LEVEL 8)</th><th className="right">WEIGHT</th></tr></thead><tbody>{(tab==="Source data"?rows:holdings).filter(r=>JSON.stringify(r).toLowerCase().includes(search.toLowerCase())).map((r,i)=><tr key={r.date+r.assetId+i}><td>{r.date}</td><td><code>{r.assetId}</code></td><td><b>{r.assetName}</b></td><td>{r.assetClass}</td><td>{r.strategy??"—"}</td><td>{r.region}</td><td>{r.style}</td><td>{r.sector??"—"}</td><td>{r.fund??"—"}</td><td>{r.manager}</td><td>{r.desk??"—"}</td><td className="right">{fmt(r.weight)}</td></tr>)}</tbody></table></div>}</div></section>
   <footer><span>HIERARCHY STUDIO · DEMONSTRATION ENVIRONMENT</span><span>Local-only prototype · No server required <ArrowUpRight size={13}/></span></footer>
  </main></div>{toast&&<div className="toast">{toast}</div>}</div>
}
