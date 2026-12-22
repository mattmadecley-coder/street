/** Browser-safe CSV planning. Server actions independently revalidate every batch. */
export const REVIEW_CSV_COLUMNS = ["display_name","rating","review_text","review_date","source","consent","consent_evidence","items","photo_links","order_evidence"] as const;
export type ReviewFields = Record<(typeof REVIEW_CSV_COLUMNS)[number], string>;
export const MAX_UPLOAD_ROWS=20_000;
export const MAX_UPLOAD_BYTES=20_000_000;
export const BATCH_ROWS=100;
const BATCH_PAYLOAD_BYTES=400_000;
const byteLength=(value:string)=>new TextEncoder().encode(value).length;
type CsvRow={line:number;values:string[]};
export function parseReviewCsvRows(input:string,maxRows:number,maxBytes:number):{header:string[];rows:CsvRow[]}{
 if(byteLength(input)>maxBytes)throw Error("CSV must be at most "+(maxBytes/1000)+" KB.");
 const text=input.replace(/^\uFEFF/,"");
 const rows:CsvRow[]=[];let row:string[]=[],field="",quoted=false,closed=false,line=1,rowLine=1;
 function pushField(){row.push(field);field="";closed=false}
 function pushRow(){pushField();if(row.some(x=>x.trim()))rows.push({line:rowLine,values:row});row=[];if(rows.length>maxRows+1)throw Error("At most "+maxRows+" reviews per upload.")}
 for(let i=0;i<text.length;i++){
  const c=text[i];
  if(quoted){if(c==='"'){if(text[i+1]==='"'){field+='"';i++}else{quoted=false;closed=true}}else{field+=c;if(c==="\n"||(c==="\r"&&text[i+1]!=="\n"))line++}continue}
  if(c==='"'){if(field||closed)throw Error("Unexpected CSV quote at line "+line);quoted=true}
  else if(c===",")pushField();
  else if(c==="\r"||c==="\n"){if(c==="\r"&&text[i+1]==="\n")i++;pushRow();line++;rowLine=line}
  else{if(closed)throw Error("Unexpected characters after quoted CSV value at line "+line);field+=c}
 }
 if(quoted)throw Error("Unclosed quoted CSV field.");
 if(field||row.length||closed)pushRow();
 const header=rows.shift()?.values.map(s=>s.trim());
 if(!header||header.length!==REVIEW_CSV_COLUMNS.length||new Set(header).size!==header.length||REVIEW_CSV_COLUMNS.some(c=>!header.includes(c)))throw Error("CSV header must contain the exact template columns.");
 return {header,rows};
}
const encode=(values:string[])=>values.map(v=>'"'+v.replace(/"/g,'""')+'"').join(",");
export type CsvBatch={csv:string;lineMap:Record<number,number>};
export function planReviewCsvUpload(input:string):CsvBatch[]{
 const {header,rows}=parseReviewCsvRows(input,MAX_UPLOAD_ROWS,MAX_UPLOAD_BYTES);
 const first=encode(header)+"\r\n";const batches:CsvBatch[]=[];
 let csv=first,lineMap:Record<number,number>={},nextLine=2,count=0,payloadBytes=byteLength(JSON.stringify(first));
 function finish(){if(count)batches.push({csv,lineMap});csv=first;lineMap={};nextLine=2;count=0;payloadBytes=byteLength(JSON.stringify(first))}
 for(const r of rows){
  const serialized=encode(r.values)+"\r\n";
  const rowBytes=byteLength(JSON.stringify(serialized))-2;
  if(byteLength(JSON.stringify(first))+rowBytes>BATCH_PAYLOAD_BYTES)throw Error("CSV row "+r.line+" is too large to transfer safely.");
  if(count===BATCH_ROWS||payloadBytes+rowBytes>BATCH_PAYLOAD_BYTES)finish();
  lineMap[nextLine]=r.line;nextLine+=(serialized.match(/\r\n|\r|\n/g)||[]).length;csv+=serialized;payloadBytes+=rowBytes;count++;
 }
 finish();return batches;
}
export type CsvPreviewRow={line:number;name:string;valid:boolean;message:string;duplicateKey?:string;outcome?:"ready"|"invalid"|"duplicate"};
export type CsvImportRow={line:number;name:string;outcome:"imported"|"invalid"|"duplicate"|"failed"|"unknown"|"unprocessed";message:string};
export type CsvPreviewResult={ok:boolean;message:string;rows:CsvPreviewRow[]};
export type CsvImportResult={ok:boolean;message:string;rows:CsvImportRow[]};
type Progress=(done:number,total:number)=>void;
function remap<T extends {line:number}>(batch:CsvBatch,rows:T[]):T[]{
 const lines=new Set<number>();
 const mapped=rows.map(r=>{const line=batch.lineMap[r.line];if(line===undefined||lines.has(line))throw Error("Unexpected CSV batch result.");lines.add(line);return {...r,line}});
 if(lines.size!==Object.keys(batch.lineMap).length)throw Error("Incomplete CSV batch result.");
 return mapped;
}
export async function previewReviewUpload(batches:CsvBatch[],preview:(csv:string)=>Promise<CsvPreviewResult>,progress:Progress=()=>{}):Promise<CsvPreviewResult>{
 const rows:CsvPreviewRow[]=[];const seen=new Set<string>();
 for(let i=0;i<batches.length;i++){
  const batch=batches[i];const result=await preview(batch.csv);
  if(!result.ok)throw Error("Batch "+(i+1)+": "+result.message);
  for(const row of remap(batch,result.rows)){
   if(row.valid&&row.duplicateKey&&seen.has(row.duplicateKey))rows.push({...row,valid:false,outcome:"duplicate",message:"Duplicate in this upload."});
   else{if(row.valid&&row.duplicateKey)seen.add(row.duplicateKey);rows.push(row)}
  }
  progress(i+1,batches.length);
 }
 return {ok:true,rows,message:rows.filter(r=>r.valid).length+" ready, "+rows.filter(r=>!r.valid).length+" invalid or duplicate."};
}
export async function importReviewUpload(batches:CsvBatch[],submit:(csv:string)=>Promise<CsvImportResult>,progress:Progress=()=>{},shouldStop:()=>boolean=()=>false):Promise<CsvImportResult>{
 const rows:CsvImportRow[]=[];
 for(let i=0;i<batches.length;i++){
  const batch=batches[i];
  if(shouldStop()){
   for(const remaining of batches.slice(i))rows.push(...Object.values(remaining.lineMap).map(line=>({line,name:"",outcome:"unprocessed" as const,message:"Stopped before this batch; safe to retry the CSV."})));
   break;
  }
  try{
   const result=await submit(batch.csv);
   rows.push(...remap(batch,result.rows));progress(i+1,batches.length);
  }catch{
   // A lost response may have committed some rows; never claim they failed or retry silently.
   rows.push(...Object.values(batch.lineMap).map(line=>({line,name:"",outcome:"unknown" as const,message:"Batch response lost; may have been saved. Retry the same CSV to check duplicates."})));
   for(const remaining of batches.slice(i+1))rows.push(...Object.values(remaining.lineMap).map(line=>({line,name:"",outcome:"unprocessed" as const,message:"Not attempted after interrupted batch."})));
   break;
  }
 }
 const count=(outcome:CsvImportRow["outcome"])=>rows.filter(r=>r.outcome===outcome).length;
 return {ok:count("imported")>0,rows,message:`Imported ${count("imported")} drafts; ${count("duplicate")} duplicates, ${count("invalid")} invalid, ${count("failed")} failed, ${count("unknown")} unknown, ${count("unprocessed")} not attempted. No reviews were published.`};
}
