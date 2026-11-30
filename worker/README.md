# ARSC Print Worker (Unit C)

High-throughput, crash-resilient print worker implementation for ARSC Printing.
Conforms strictly to `docs/PRINT_JOB_CONTRACT.md` (Print job protocol v1).

## Architecture & Guarantees

1. **Protocol Alignment**:
   - Authenticates with `Authorization: Bearer <workerId>.<secret>` on all requests.
   - Claims jobs via `POST /api/worker/claim` with unique `requestId` and `printerKey`.
   - Sends heartbeats every 20s to maintain claim lease (`POST /api/worker/jobs/:id/events` type: `heartbeat`), incrementing and tracking server version numbers.
   - Requires document download authorization headers (`X-Claim-Token`, `X-Lease-Generation`).
   - Verifies document integrity (`<= 10MiB`, exact size match, SHA-256 hash match, and `%PDF-` signature) before touching the printer.

2. **Fsync Submit-Intent Before Printing**:
   - Before handing the document to the printer adapter, an atomic journal is persisted to disk and forced with `fsync`.
   - The worker reports a `submission_started` event to the backend and waits for acknowledgment.

3. **Stable Correlation & Idempotency**:
   - Uses the immutable job UUID as the backend correlation key.
   - `FakePrinterAdapter` is the default and records receipts indexed by `receipt-<jobId>.json`.
   - `CupsPrinterAdapter` is opt-in via `PRINTER_BACKEND=cups` and exact `CUPS_QUEUE`; a crash after CUPS accepts a page but before the local receipt is persisted is reconciled as uncertain and never auto-resubmitted.

4. **Fault Tolerance & Reconciliation**:
   - Network failure or dropped ACK after submission directs the job to `needs_reconciliation` (via `uncertain` event with error code `SUBMIT_UNKNOWN`), **never** resubmitting automatically.
   - Transport failures retry up to 3 times with exponential backoff.
   - HTTP 401 / 403 halts immediately with fatal exit, avoiding infinite retry loops on revoked tokens.
   - Startup recovery scans `.worker-state/` for interrupted journals and safely reconciles any job that crossed the submission boundary.

5. **Operational Security & Cleanliness**:
   - Strict log redaction: tokens and full URLs are sanitized before writing to logs.
   - Temporary downloaded PDFs are unlinked immediately in a `finally` block upon completion or failure.

## Files

Physical adapter settings: `PRINTER_BACKEND=cups`, `CUPS_QUEUE=ARSC_L3210` or (after installation/testing) `BROTHER_DCP_T220`, and `PRINTER_KEY` matching the backend registration. Fake remains default. `CUPS_MEDIA_A4` and `CUPS_MEDIA_F4` accept exact CUPS `name=value` options from `lpoptions -p <queue> -l`; F4 is unavailable unless explicitly configured. `CUPS_COLOR_BW` and `CUPS_COLOR_COLOR` also accept verified `name=value` options. Defaults match the Epson L3210 PPD currently on `t530-arsc` (`PageSize=A4`, `Ink=MONO`, `Ink=COLOR`). Supported mappings are copies, configured media, B/W or color, 1/2/4-up, orientation, and fit-to-page. `fill` is rejected until its crop semantics are implemented. Device/driver/media availability must be verified on hardware; a queue name alone is not evidence of readiness.

For Brother DCP-T220, use the vendor's [official Linux downloads](https://support.brother.com/g/b/downloadtop.aspx?c=id&lang=en&prod=dcpt220_all) for the Ubuntu/Debian driver package and install only when the device is present on the print server. The existing T530 reports only the Epson USB device.

- `worker/main.mjs`: Core worker implementation (`PrintWorker`).
- `worker/state.mjs`: Persistent journal and worker locking with atomic writes and `fsync`.
- `worker/fake-printer.mjs`: Mock printer adapter that persists receipts on disk with stable job correlation.
- `worker/worker.test.mjs`: Zero-dependency test suite using `node:test` covering all normal, error, and boundary paths.
- `worker/README.md`: This documentation.

## Running Tests

From the repository root (Node.js >= 22):

```powershell
node --test worker\worker.test.mjs
```

## Running the physical worker

Run `node worker/run-cups.mjs` under one service account per worker. Use `--once` for a single staging job. Set `ARSC_WORKER_ID`, `ARSC_WORKER_SECRET`, `ARSC_WORKER_DATA_DIR`, `ARSC_WORKER_API_ORIGIN`, `ARSC_WORKER_STORAGE_ORIGIN`, `PRINTER_KEY` and `CUPS_QUEUE`. Keep credentials in a private environment file on the print host. Use HTTPS or SSH-forwarded loopback origins.

The worker waits for the matching CUPS job to report `completed`. A canceled, aborted, unknown or timed-out job requires operator reconciliation. CUPS completion cannot confirm that paper emerged. The Epson staging run uses a local Node service on t530-arsc and SSH forwarding to the workstation web/API and the private t530 Supabase simulator.

### Brother DCP-T220 on the destination Wi-Fi

- [Systemd unit](deploy/arsc-print-worker.service) assumes a dedicated unprivileged `arsc-worker` account, Node at `/usr/bin/node`, and the reviewed release at `/opt/arsc-printing`. Its persistent state under `/var/lib/arsc-print-worker` must survive service restarts and network changes.
- After the printer is connected, create and verify the CUPS queue locally. Use `lpoptions -p BROTHER_DCP_T220 -l` to select the exact A4, monochrome, and color options. Update the real queue name if different. The Brother launcher requires these settings explicitly.
- Provision the worker identity for `brother-dcp-t220` in the target backend. Use [the environment template](deploy/brother.env.example) to create the root-owned, mode-0600 `/etc/arsc-printing/worker.env`. Set the API and storage origins to approved HTTPS endpoints reachable from the destination Wi-Fi. Set `ARSC_WORKER_SIGNED_STORAGE_ORIGIN` too if private signed URLs use a different origin. The worker initiates connections to these endpoints.
- Before enabling the service, test a single synthetic job on staging with `--once` under the same service account. Inspect the physical output. Test network loss before and after CUPS submission and confirm uncertain jobs enter operator reconciliation without a second print. After acceptance, enable the unit and verify one active worker identity and an empty staging queue.
