import {matches, missingAttributes, type RuleExpr} from "./rules";
export type SourceRow={date:string;assetId:string;assetName:string;region:string;style:string;manager:string;weight:number;[key:string]:unknown};
export type TreeNode={
 id:string;parent:string|null;name:string;origin:"manual"|"generated";scope?:string;
 filters?:Record<string,string>;groupBy?:string;independent?:boolean;
 selectionRule?:RuleExpr;excludedAssetIds?:string[];assignedAssetIds?:string[];
 rule?:{method:"equal"|"source"|"custom";region:string;style:string;selectedAssetIds:string[];weights:Record<string,number>};
};
export type Mode="Manual"|"Automatic"|"Hybrid";
export type Kind="Portfolio"|"Benchmark";
export type ComputeRequest={rows:SourceRow[];date:string;dimensions:string[];manual:TreeNode[];mode:Mode;kind:Kind};
export type Result={generated:TreeNode[];counts:Record<string,number>;timeMs:number;engine:"javascript"|"wasm";error?:string};

const text=(row:SourceRow,key:string)=>String(row[key]??"");
const eligible=(row:SourceRow,filters?:Record<string,string>)=>!filters||Object.entries(filters).every(([key,value])=>text(row,key)===value);
export function generatePaths(rows:SourceRow[],dimensions:string[],parent:string):TreeNode[]{
 const result:TreeNode[]=[];const seen=new Set<string>();
 for(const row of rows){
  let id=parent;
  for(const key of dimensions){
   const value=text(row,key);
   id+="/"+key+":"+value;
   if(seen.has(id))continue;
   const slash=id.lastIndexOf("/");
   const prev=id.slice(0,slash);
   result.push({id,parent:prev,name:value,origin:"generated",scope:undefined});
   seen.add(id);
  }
 }
 return result;
}
function filterForGenerated(node:TreeNode,nodes:Map<string,TreeNode>){
 const filters:Record<string,string>={};
 let current:TreeNode|undefined=node;
 const seen=new Set<string>();
 while(current&&!seen.has(current.id)){
  seen.add(current.id);
  if(current.filters)Object.assign(filters,current.filters);
  if(current.origin==="generated"){
   const seg=current.id.slice(current.id.lastIndexOf("/")+1),sep=seg.indexOf(":");
   if(sep>0)filters[seg.slice(0,sep)]=seg.slice(sep+1);
  }
  current=current.parent?nodes.get(current.parent):undefined;
 }
 return filters;
}
function manualMatches(node:TreeNode,row:SourceRow,nodes:Map<string,TreeNode>){
 if(node.selectionRule)return matches(row,node.selectionRule,node.excludedAssetIds||[]);
 if(node.assignedAssetIds&&!node.assignedAssetIds.includes(row.assetId))return false;
 if(node.excludedAssetIds?.includes(row.assetId))return false;
 const filters=filterForGenerated(node,nodes);
 if(Object.keys(filters).length)return eligible(row,filters);
 if(node.name.startsWith("Manager "))return row.manager===node.name;
 return node.id==="root";
}
function computeCounts(nodes:TreeNode[],rows:SourceRow[],kind:Kind):Record<string,number>{
 const byId=new Map(nodes.map(n=>[n.id,n]));
 const children=new Map<string,TreeNode[]>();
 for(const n of nodes){if(n.parent)children.set(n.parent,[...(children.get(n.parent)||[]),n])}
 const result:Record<string,number>={};
 const cache=new Map<string,Set<string>>();
 const visiting=new Set<string>();
 const visit=(node:TreeNode):Set<string>=>{
  const known=cache.get(node.id);if(known)return known;
  if(visiting.has(node.id))return new Set<string>();
  visiting.add(node.id);
  const kids=children.get(node.id)||[];
  let ids:Set<string>;
  if(kind==="Benchmark"&&node.independent){
   const rule=node.rule;
   ids=new Set(rows.filter(r=>(!rule||((rule.region==="All"||r.region===rule.region)&&(rule.style==="All"||r.style===rule.style)&&(rule.selectedAssetIds.length===0||rule.selectedAssetIds.includes(r.assetId))))).map(r=>r.assetId));
  }else if(kids.length){
   ids=new Set<string>();
   for(const kid of kids)for(const id of visit(kid))ids.add(id);
  }else{
   const filter=filterForGenerated(node,byId);
   ids=new Set(rows.filter(r=>node.origin==="generated"?eligible(r,filter):manualMatches(node,r,byId)).map(r=>r.assetId));
  }
  cache.set(node.id,ids);result[node.id]=ids.size;visiting.delete(node.id);return ids;
 };
 for(const node of nodes)visit(node);
 return result;
}
// Automatic mode is a deterministic path partition. Aggregate once per record,
// not once per leaf: O(records * hierarchy depth), not O(records * leaf nodes).
function countAutomatic(rows:SourceRow[],dimensions:string[],nodes:TreeNode[]):Record<string,number>{
 const validIds=new Set(nodes.map(n=>n.id));
 const memberSets=new Map<string,Set<string>>();
 const rootMembers=new Set<string>();
 for(const row of rows){
  rootMembers.add(row.assetId);
  let path="root";
  for(const dimension of dimensions){
   path+="/"+dimension+":"+text(row,dimension);
   if(!validIds.has(path))break;
   let members=memberSets.get(path);
   if(!members){members=new Set<string>();memberSets.set(path,members)}
   members.add(row.assetId);
  }
 }
 const result:Record<string,number>={root:rootMembers.size};
 for(const node of nodes)if(node.origin==="generated")result[node.id]=memberSets.get(node.id)?.size||0;
 return result;
}
export function computeHierarchy(input:ComputeRequest,generate=generatePaths):Result{
 const started=performance.now();
 const {rows,date,dimensions,manual,mode,kind}=input;
 const keys=mode==="Automatic"?dimensions:mode==="Hybrid"?dimensions.slice(4,8):[];
 const errors=missingAttributes(rows as Array<{date:string;assetId:string;[key:string]:unknown}>,keys);
 if(errors.length&&mode==="Automatic")return {generated:[],counts:{},timeMs:performance.now()-started,engine:"javascript",error:"Automatic build blocked: "+errors.length+" missing classification attributes"};
 const current=rows.filter(r=>r.date===date);
 const generated:TreeNode[]=[];
 if(mode==="Automatic")generated.push(...generate(current,dimensions,"root"));
 if(mode==="Hybrid")for(const node of manual){
  if(Object.keys(node.filters||{}).length!==4)continue;
  const subset=current.filter(r=>eligible(r,node.filters));
  if(missingAttributes(rows.filter(r=>eligible(r,node.filters)) as Array<{date:string;assetId:string;[key:string]:unknown}>,keys).length)continue;
  generated.push(...generate(subset,keys,node.id));
 }
 for(const node of manual){
  if(!node.groupBy)continue;
  const subset=current.filter(r=>eligible(r,node.filters));
  if(missingAttributes(rows.filter(r=>eligible(r,node.filters)) as Array<{date:string;assetId:string;[key:string]:unknown}>,[node.groupBy]).length)continue;
  generated.push(...generate(subset,[node.groupBy],node.id));
 }
 const nodes=mode==="Automatic"?[...manual.filter(n=>n.id==="root"),...generated]:[...manual,...generated];
 return {generated,counts:mode==="Automatic"?countAutomatic(current,dimensions,nodes):computeCounts(nodes,current,kind),timeMs:performance.now()-started,engine:"javascript"};
}
