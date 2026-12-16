import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, FileSpreadsheet } from "lucide-react";
import { useData } from "@/data/provider";
import type { ConferenceDashboard } from "@/data/conferenceAdministration";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { csvCell } from "@/data/spreadsheet";

function download(blob:Blob,name:string){const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=name;document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
const reports=[{kind:'registrations',title:'Registration list',description:'Names, emails, registration status and all original registration answers.'},{kind:'sessions',title:'Session sign-ups',description:'Who selected each session, including its time, speaker and room.'},{kind:'checkins',title:'Event check-ins',description:'Registered people checked in to the event. This does not measure presence in individual sessions.'}] as const;
interface Props {
  eventId: string;
  eventTitle: string;
  summary: ConferenceDashboard;
}

export default function ConferenceReportDownloads({eventId, eventTitle, summary}: Props){
  const sessions = summary.sessions.filter(session => session.status === 'published')
    .sort((left, right) => right.reserved - left.reserved || left.startsAt.localeCompare(right.startsAt));
  const metrics = [
    { label: 'Registered attendees', value: summary.registeredPeople },
    { label: 'People checked in', value: summary.checkedInPeople },
    { label: 'Published sessions', value: sessions.length },
    { label: 'Session sign-ups', value: summary.sessionSignups },
  ];
  const sessionTime = new Intl.DateTimeFormat('en-US', {
    timeZone: summary.timeZone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  });
  const sessionRows = sessions.map(session => [
    session.title, sessionTime.format(new Date(session.startsAt)), String(session.reserved),
    session.capacity === null ? 'Unlimited' : String(session.capacity),
  ]);
  const columns = ['Session', 'Start time (' + summary.timeZone + ')', 'Sign-ups', 'Capacity'];
  const adapter=useData(),[busy,setBusy]=useState(''),[notice,setNotice]=useState(''),[error,setError]=useState('');
  const [openKind, setOpenKind] = useState<typeof reports[number]['kind'] | null>(null);
  const [page, setPage] = useState(0);
  const detail = useQuery({
    queryKey: ['conference-report', adapter.cacheScope, eventId, openKind],
    queryFn: () => adapter.conferenceWorkflow.admin.report(eventId, openKind!),
    enabled: openKind !== null,
  });
  const pageSize = 25;
  const lastPage = Math.max(0, Math.ceil((detail.data?.rows.length ?? 0) / pageSize) - 1);
  const currentPage = Math.min(page, lastPage);
  async function exportReport(kind:typeof reports[number]['kind']|'summary',format:'csv'|'xlsx'){
    setBusy(`${kind}-${format}`);setError('');setNotice('');
    try{
      const report = kind === 'summary' ? {
        title: eventTitle + ' - Attendance and sessions',
        generatedAt: summary.updatedAt,
        headers: ['Metric', 'Total'],
        rows: [...metrics.map(metric => [metric.label, String(metric.value)]), [], columns, ...sessionRows],
      } : await adapter.conferenceWorkflow.admin.report(eventId,kind);
      const table = [report.headers, ...report.rows];
      const filename=report.title.normalize('NFKD').replace(/[^a-z0-9]+/gi,'-').replace(/^-|-$/g,'').toLowerCase().slice(0,120)||'conference-report';
      if(format==='csv')download(new Blob(['\uFEFF'+table.map(row=>row.map(csvCell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}),`${filename}.csv`);
      else{const {default:writeExcelFile}=await import('write-excel-file/browser');const blob=await writeExcelFile(table,{sheet:'Conference',stickyRowsCount:1,columns:(kind === "summary" ? columns : report.headers).map(()=>({width:26}))}).toBlob();download(blob,`${filename}.xlsx`);}
      if (kind === "summary") setNotice("Event summary downloaded.");
      else setNotice(`Downloaded ${report.rows.length} rows. Generated ${new Date(report.generatedAt).toLocaleString()}.`);
    }catch(error){setError(error instanceof Error?error.message:'The report could not download.');}finally{setBusy('');}
  }
  return <section aria-label="Download conference reports"><h2 className="cm-section-title">Attendance and sessions</h2>
    <div className="cm-metrics">{metrics.map(metric => (
      <article key={metric.label} className="cm-metric">
        <h3>{metric.label}</h3><strong>{metric.value.toLocaleString()}</strong>
      </article>
    ))}</div>
    <h3 className="cm-section-title">Sign-ups by session</h3>
    <p className="cm-intro">Each session an attendee selects counts as one sign-up. Check-in records arrival at the event.</p>
    {sessions.length ? <div className="cm-table-scroll">
      <table className="cm-table"><thead><tr>{columns.map(column => <th key={column} scope="col">{column}</th>)}</tr></thead>
        <tbody>{sessionRows.map((row, index) => <tr key={sessions[index].id}>{row.map((value, cell) => <td key={cell}>{value}</td>)}</tr>)}</tbody>
      </table></div> : <p className="cm-empty">Published sessions will appear here as soon as the agenda goes live.</p>}
    <div className="cm-actions" style={{marginBlock:16}}>
      <button className="cm-secondary" disabled={Boolean(busy)} onClick={()=>void exportReport('summary','csv')}>Download summary CSV</button>
      <button className="cm-secondary" disabled={Boolean(busy)} onClick={()=>void exportReport('summary','xlsx')}>Download summary Excel</button>
    </div>
    <hr className="cm-divide"/><h2 className="cm-section-title">Detailed reports</h2><p className="cm-intro">Open a report to see the records. CSV and Excel include every row.</p><div className="cm-card-grid">{reports.map(report=><article className="cm-card" key={report.kind}><h3>{report.title}</h3><p>{report.description}</p><div className="cm-actions"><button className="cm-primary" aria-expanded={openKind===report.kind} onClick={()=>{setOpenKind(openKind===report.kind?null:report.kind);setPage(0);}}>{openKind===report.kind?'Close report':'View report'}</button><button className="cm-secondary" disabled={Boolean(busy)} onClick={()=>void exportReport(report.kind,'csv')}><Download size={16}/>{busy===`${report.kind}-csv`?'Preparing…':'Download CSV'}</button><button className="cm-secondary" disabled={Boolean(busy)} onClick={()=>void exportReport(report.kind,'xlsx')}><FileSpreadsheet size={16}/>{busy===`${report.kind}-xlsx`?'Preparing…':'Download Excel'}</button></div></article>)}</div>
    {openKind?<Dialog open onOpenChange={open=>{if(!open)setOpenKind(null);}}><DialogContent className="conf-manager-dialog">
      <DialogHeader><DialogTitle>{reports.find(report=>report.kind===openKind)?.title}</DialogTitle>
      <DialogDescription>{eventTitle}</DialogDescription></DialogHeader>
      {detail.isPending?<p role="status">Loading records…</p>:detail.isError?<p role="alert">Could not load this report. <button onClick={()=>void detail.refetch()}>Retry</button></p>:detail.data?.rows.length?<>
        <p>{detail.data.rows.length} records</p>
        <div className="cm-table-scroll" tabIndex={0}><table className="cm-table">
          <thead><tr>{detail.data.headers.map((h,i)=><th key={i} scope="col">{h}</th>)}</tr></thead>
          <tbody>{detail.data.rows.slice(currentPage*pageSize,(currentPage+1)*pageSize).map((row,i)=><tr key={i}>{row.map((cell,j)=><td key={j}>{cell}</td>)}</tr>)}</tbody>
        </table></div>
        {lastPage>0?<div className="cm-pagination"><button disabled={!currentPage} onClick={()=>setPage(currentPage-1)}>Previous</button><span>Page {currentPage+1} of {lastPage+1}</span><button disabled={currentPage===lastPage} onClick={()=>setPage(currentPage+1)}>Next</button></div>:null}
      </>:<p>No records for this report yet.</p>}
    </DialogContent></Dialog>:null}{notice?<p className="cm-notice" role="status">{notice}</p>:null}{error?<p className="cm-alert" role="alert">{error}</p>:null}</section>;
}
