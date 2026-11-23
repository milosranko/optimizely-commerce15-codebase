import { app } from "@azure/functions";
import { createTimerHandler } from "../timerHandler.js";

/**
 * Daily full refresh of the 'fin' Graph source (SPEC §14, ADR-010). NCRONTAB with seconds, UTC by default.
 * Run on demand: POST /admin/functions/financialProductsImport with the master key, or Test/Run in the portal.
 */
const DEFAULT_SCHEDULE = "0 0 2 * * *";
const configured = process.env["IMPORT_SCHEDULE"]?.trim();

app.timer("financialProductsImport", {
  schedule: configured === undefined || configured === "" ? DEFAULT_SCHEDULE : configured,
  runOnStartup: false,
  useMonitor: true,
  handler: createTimerHandler(),
});
