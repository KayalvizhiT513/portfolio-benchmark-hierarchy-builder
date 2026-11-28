/// <reference lib="webworker" />
import {computeHierarchy,generatePaths,type ComputeRequest} from "./hierarchyEngine";
type InputMessage={id:number;data:Omit<ComputeRequest,"rows"> & {rows?:ComputeRequest["rows"]};preferWasm?:boolean};
type OutputMessage={id:number;result:ReturnType<typeof computeHierarchy>};
type WasmModule={generate_paths_json:(json:string)=>string};
let cachedRows:ComputeRequest["rows"]|null=null;
let engine:WasmModule|null=null;
let loadAttempted=false;
async function wasmEngine():Promise<WasmModule|null>{
 if(loadAttempted)return engine;
 loadAttempted=true;
 try{
  // Optional wasm-pack output. Build it locally with npm run build:wasm.
  // Deploying without this file uses the JS engine within this worker.
  const url="/wasm/report_chart_wasm.js";
  const mod=await import(/* @vite-ignore */ url) as {default:(input?:unknown)=>Promise<unknown>;generate_paths_json:(json:string)=>string};
  await mod.default();
  engine={generate_paths_json:mod.generate_paths_json};
 }catch{engine=null}
 return engine;
}
self.addEventListener("message",async(event:MessageEvent<InputMessage>)=>{
 const {id,data,preferWasm}=event.data;
 try{
  if(data.rows)cachedRows=data.rows;
  if(!cachedRows)throw Error("Worker dataset has not been initialized");
  const input:ComputeRequest={...data,rows:cachedRows};
  let generate=generatePaths;
  const wasm=preferWasm?await wasmEngine():null;
  if(wasm){
   generate=(rows,keys,parent)=>{
    const json=wasm.generate_paths_json(JSON.stringify({rows,dimensions:keys,parent}));
    return JSON.parse(json) as ReturnType<typeof generatePaths>;
   };
  }
  const result=computeHierarchy(input,generate);
  result.engine=wasm?"wasm":"javascript";
  (self as DedicatedWorkerGlobalScope).postMessage({id,result} satisfies OutputMessage);
 }catch(error){
  (self as DedicatedWorkerGlobalScope).postMessage({id,result:{generated:[],counts:{},timeMs:0,engine:"javascript",error:error instanceof Error?error.message:"Worker compute failed"}} satisfies OutputMessage);
 }
});
export {};
