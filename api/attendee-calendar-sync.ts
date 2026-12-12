import { attendeeCalendarQueue, handleAttendeeCalendars } from "../src/server/attendeeCalendarJobs.ts";
export default attendeeCalendarQueue.handleNodeCallback(handleAttendeeCalendars,{
  visibilityTimeoutSeconds:300,
  retry:(_error,metadata)=>({afterSeconds:Math.min(900,60*Math.max(1,metadata.deliveryCount))}),
});
