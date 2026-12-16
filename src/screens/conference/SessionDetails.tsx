import { motion, useReducedMotion } from "framer-motion";
import { ArrowRight, Clock3, MapPin, Star, Video, X } from "lucide-react";
import type { AgendaSession } from "@/data/attendeeAgenda";

/** A reading passage unfolds from the actual session. No replacement card or modal. */
export default function SessionDetails({session,onClose,onMap,onRate,onWatch}:{session:AgendaSession;onClose:()=>void;onMap:()=>void;onRate?:()=>void;onWatch:()=>void}){
  const reduced=useReducedMotion();
  return <motion.div id={`detail-${session.id}`} className="conf-inline-details" initial={reduced?false:{height:0,opacity:0}} animate={{height:'auto',opacity:1}} exit={{height:0,opacity:0}} transition={{height:{duration:reduced?0:.35,ease:[.22,1,.36,1]},opacity:{duration:reduced?0:.18}}}>
    <div className="conf-inline-reading">
      <p>{session.description||'The organizer will share more information about this session.'}</p>
      <div className="conf-inline-facts"><span><Clock3 size={14}/>{Math.round((Date.parse(session.endsAt)-Date.parse(session.startsAt))/60000)} minutes</span>{session.room?<button onClick={onMap}><MapPin size={14}/>{session.room}<ArrowRight size={13}/></button>:null}</div>
      <div className="conf-inline-actions">{session.streamUrl?<button onClick={onWatch}><Video size={15}/>Join online<ArrowRight size={13}/></button>:null}{onRate?<button onClick={onRate}><Star size={15}/>Rate this session<ArrowRight size={13}/></button>:null}<button onClick={onClose} className="conf-inline-close"><X size={13}/>Close details</button></div>
    </div>
  </motion.div>;
}
