import { createThreadDialog } from "./threadOverlayRetention";

export const exportChatDialog = createThreadDialog("export-chat:dialog-thread");
export const openExportChatDialog = exportChatDialog.open;
