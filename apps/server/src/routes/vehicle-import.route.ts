import { Router } from "express";
import multer from "multer";
import { ingestStockDataCsv } from "../lib/ingestStockData";
import { sheetErrorMessage } from "../lib/csvSheet";

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });

// The real ingestion path per the handoff doc's "how data gets in" section
// (CSV upload), replacing the one-off scripts/import-stock-data.js for the
// main STOCK_DATA feed specifically. The other 23 feeds (email parsing for
// purchases/titles, CRM push for Buy Center, DealerCenter API for retail,
// Fleet Command push-back for recon/transport) are NOT built here - see
// VB-824's deferred list.
router.post("/", upload.single("file"), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, message: "No file uploaded (expected field 'file')" });
  }

  try {
    const csvText = req.file.buffer.toString("utf8");
    const result = await ingestStockDataCsv(csvText);
    return res.json({ success: true, data: result });
  } catch (error) {
    console.error("Failed to ingest STOCK_DATA CSV", error);
    return res.status(sheetErrorMessage(error) ? 400 : 500).json({ success: false, message: sheetErrorMessage(error) ?? "Failed to ingest CSV" });
  }
});

export default router;
