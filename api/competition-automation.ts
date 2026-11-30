import { competitionAutomationQueue } from "../src/server/competitionAutomationJobs.ts";
import { handleCompetitionAutomation } from "../src/server/competitionAutomationWorker.ts";

export default competitionAutomationQueue.handleNodeCallback(
  handleCompetitionAutomation,
  {
    visibilityTimeoutSeconds: 300,
    retry: (_error, metadata) => ({
      afterSeconds: Math.min(900, 60 * Math.max(1, metadata.deliveryCount)),
    }),
  },
);
