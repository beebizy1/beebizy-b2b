import { useEffect, useState } from "react";
import { MapPin, Minus, Plus, RotateCcw } from "lucide-react";
import { motion, useReducedMotion } from "framer-motion";
import type { ConferenceMap } from "@/data/conference";

export default function VenueMap({maps,focus}:{maps:ConferenceMap[];focus?:{mapId:string;areaId:string}|null}) {
  const [mapId,setMapId]=useState(maps[0]?.id??"");
  const [selected,setSelected]=useState("");const [zoom,setZoom]=useState(1);const reduced=useReducedMotion();
  useEffect(()=>{if(focus){setMapId(focus.mapId);setSelected(focus.areaId);}},[focus]);
  const map=maps.find(m=>m.id===mapId)??maps[0];
  const area=map?.areas.find(a=>a.id===selected);
  if(!map)return <div className="conf-empty"><MapPin size={25} className="mx-auto mb-3"/>The organizer hasn’t published a venue map yet.<br/>Check back here before you arrive.</div>;
  return <>
    <div className="conf-map-wrap">
      <div className="conf-map-toolbar">
        <select aria-label="Venue floor" value={map.id} onChange={e=>{setMapId(e.target.value);setSelected("");setZoom(1);}}>{maps.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select>
        <div className="flex items-center gap-2"><button className="conf-outline-button" aria-label="Zoom out" disabled={zoom<=.8} onClick={()=>setZoom(z=>Math.max(.8,z-.2))}><Minus size={14}/></button><button className="conf-outline-button" aria-label="Reset map zoom" onClick={()=>setZoom(1)}><RotateCcw size={13}/></button><button className="conf-outline-button" aria-label="Zoom in" disabled={zoom>=2} onClick={()=>setZoom(z=>Math.min(2,z+.2))}><Plus size={14}/></button></div>
      </div>
      <div className="conf-map-scroll">
        <svg className="conf-map-svg" viewBox="0 0 100 100" style={{width:`${zoom*100}%`}} role="img" aria-label={`${map.name}. Select a labeled room or booth for details.`}>
          <defs><pattern id="conf-map-grid" width="4" height="4" patternUnits="userSpaceOnUse"><circle cx=".5" cy=".5" r=".08" fill="#c9d2c0"/></pattern></defs>
          <rect x="1" y="1" width="98" height="98" rx="3" fill="#fafbf7" stroke="#dce4d4" strokeWidth=".25"/>
          {map.imageUrl?<image href={map.imageUrl} x="2" y="2" width="96" height="96" preserveAspectRatio="xMidYMid meet"/>:<rect x="2" y="2" width="96" height="96" rx="2" fill="url(#conf-map-grid)"/>}
          {map.areas.map(item=>{
            const active=item.id===selected;const fill=item.kind==='room'?'#e2ebd9':item.kind==='booth'?'#f4e7a3':'#e4eaf0';
            return <g key={item.id} className="map-area" role="button" tabIndex={0} aria-label={item.label} aria-pressed={active} onClick={()=>setSelected(item.id)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();setSelected(item.id);}}}>
              <motion.rect x={item.x} y={item.y} width={item.width} height={item.height} rx="1.4" animate={{fill:active?'#718b55':fill,stroke:active?'#354b28':'#cbd7c0',strokeWidth:active?.6:.2}} transition={{duration:reduced?0:.18}}/>
              <text x={item.x+item.width/2} y={item.y+item.height/2} textAnchor="middle" dominantBaseline="middle" fontSize={item.width>20?1.9:1.65} fontWeight="600" fill={active?'#fff':'#4c5f40'}>{item.label}</text>
            </g>;
          })}
        </svg>
      </div>
      <div className="conf-map-legend"><span><i className="conf-map-key"/>Session rooms</span><span><i className="conf-map-key booth"/>Exhibitor booths</span><span><i className="conf-map-key amenity"/>Amenities & arrivals</span></div>
    </div>
    {area?<div className="conf-map-focus" role="status"><strong>{area.label}</strong> is highlighted on {map.name}. You can zoom or pan to get your bearings.</div>:<p className="conf-dialog-note mt-4">Tap a room or booth to highlight it. On a smaller screen, swipe across the map.</p>}
  </>;
}
