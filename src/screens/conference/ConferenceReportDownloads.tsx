import { useState } from "react";
import { Download, FileSpreadsheet } from "lucide-react";
import { useData } from "@/data/provider";
import { csvCell } from "@/data/spreadsheet";

function download(blob:Blob,name:string){const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=name;document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
const reports=[{kind:'registrations',title:'Registration list',description:'Names, emails, registration status and all original registration answers.'},{kind:'sessions',title:'Session sign-ups',description:'Who selected each session, including its time, speaker and room.'},{kind:'checkins',title:'Event check-ins',description:'Registered people checked in to the event. This does not measure presence in individual sessions.'}] as const;
export default function ConferenceReportDownloads({eventId}:{eventId:string}){
  const adapter=useData(),[busy,setBusy]=useState(''),[notice,setNotice]=useState(''),[error,setError]=useState('');
  async function exportReport(kind:typeof reports[number]['kind'],format:'csv'|'xlsx'){
    setBusy(`${kind}-${format}`);setError('');setNotice('');
    try{
      const report=await adapter.conferenceWorkflow.admin.report(eventId,kind),table=[report.headers,...report.rows];
      const filename=report.title.normalize('NFKD').replace(/[^a-z0-9]+/gi,'-').replace(/^-|-$/g,'').toLowerCase().slice(0,120)||'conference-report';
      if(format==='csv')download(new Blob(['\uFEFF'+table.map(row=>row.map(csvCell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}),`${filename}.csv`);
      else{const {default:writeExcelFile}=await import('write-excel-file/browser');const blob=await writeExcelFile(table,{sheet:'Conference',stickyRowsCount:1,columns:report.headers.map(()=>({width:26}))}).toBlob();download(blob,`${filename}.xlsx`);}
      setNotice(`Downloaded ${report.rows.length} rows. Generated ${new Date(report.generatedAt).toLocaleString()}.`);
    }catch(error){setError(error instanceof Error?error.message:'The report could not download.');}finally{setBusy('');}
  }
  return <section aria-label="Download conference reports"><h2 className="cm-section-title">Reports you can use</h2><p className="cm-intro">Downloads include the full event, not just the page currently on screen. Times are labelled in UTC and the event time zone is included where relevant.</p><div className="cm-card-grid">{reports.map(report=><article className="cm-card" key={report.kind}><h3>{report.title}</h3><p>{report.description}</p><div className="cm-actions"><button className="cm-secondary" disabled={Boolean(busy)} onClick={()=>void exportReport(report.kind,'csv')}><Download size={16}/>{busy===`${report.kind}-csv`?'Preparing…':'Download CSV'}</button><button className="cm-secondary" disabled={Boolean(busy)} onClick={()=>void exportReport(report.kind,'xlsx')}><FileSpreadsheet size={16}/>{busy===`${report.kind}-xlsx`?'Preparing…':'Download Excel'}</button></div></article>)}</div>{notice?<p className="cm-notice" role="status">{notice}</p>:null}{error?<p className="cm-alert" role="alert">{error}</p>:null}</section>;
}
