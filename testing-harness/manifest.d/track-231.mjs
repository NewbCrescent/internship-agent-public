// Track 231: a Workday upload alert held by code since fixed is filed under a fixed, value-free board label; registered in a sidecar so no shared manifest line is edited.
export const descriptions = {
  "pipeline-scoreboard": "Track 231 (upload-status-fault-track231.integration.test.ts): a Workday error pause on an upload whose stored text isWorkdayUploadStatus reads as upload status (with or without a colon after the file name) is the needs-fix fault UPLOAD_STATUS_FAULT_LABEL for the manager, one blocker across runs, never printing the file name, while an upload failure, a non-upload field, and other Workday errors keep their withheld or Workday error report labels."
};
export const tests = {
  "pipeline-scoreboard": ["testing-harness/agent/upload-status-fault-track231.integration.test.ts"]
};
