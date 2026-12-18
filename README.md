# PhotoPortal

PhotoPortal is a local-network transfer utility for moving original-quality photos and videos bit-for-bit from a mobile browser (**Sender**) to a personal computer (**Receiver**) over local Wi-Fi or a mobile hotspot. Files are written directly to disk with original metadata preserved and never leave the local network.

## Requirements

- Node.js 22 or newer
- npm 10 or newer
- Windows 10/11 for the Private-profile firewall setup script and native folder selection dialog

## Installation and Setup

Install dependencies:

```powershell
npm install
```

Configure the Windows Firewall rule (run once from an elevated PowerShell prompt):

```powershell
npm run setup:firewall
```

This script creates an inbound TCP rule named `PhotoPortal Receiver (Private LAN)` on port `48321` scoped strictly to Windows `Private` network profiles. To target a custom port:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/setup-firewall.ps1 -Port 48321
```

Build the client and server bundles:

```powershell
npm run build
```

Start the **Receiver**:

```powershell
npm start
```

On startup, the **Receiver** binds to `0.0.0.0:48321`, advertises `photoportal.local` over mDNS, and opens `http://localhost:48321` in the default browser.

## Development and Verification

Run the **Receiver** with live TypeScript reload and Vite middleware:

```powershell
npm run dev
```

Run static type checks across server, client, and shared modules:

```powershell
npm run typecheck
```

Run unit and integration tests (Vitest):

```powershell
npm test
```

## Configuration

### CLI Flags

- `--port <number>`: Overrides the HTTP listen port (default: `48321`).
- `--no-open`: Prevents automatically opening `http://localhost:<port>` on startup.

### Environment Variables

- `PORT`: Alternative way to specify the HTTP listen port.
- `PHOTOPORTAL_STATE_DIR`: Overrides the persistent state directory (default: `%LOCALAPPDATA%\PhotoPortal`).
- `PHOTOPORTAL_DESTINATION_ROOT`: Overrides the default **Destination Root** on first run (default: `%USERPROFILE%\Pictures\PhotoPortal`).

## Usage

1. Open `http://localhost:48321` on the **Receiver** laptop to inspect or change **Destination Root** and select the active Wi-Fi or Mobile Hotspot interface if multiple adapters are present.
2. Scan the displayed QR code with the **Sender** mobile phone on the same local network. The **Sender** extracts the **Pairing Token** from the URL fragment into `localStorage` and immediately clears the fragment from the browser address bar.
3. Select photos or videos on the **Sender** and start the **Transfer Batch**. Live chunk progress and the resulting **Transfer Receipt** appear on `http://localhost:48321` via Server-Sent Events.

## Architecture and Transfer Protocol

### Domain Concepts

- **Sender**: The mobile browser selecting and transmitting **Media** to a **Receiver**.
- **Receiver**: The local Node.js process accepting **Media** from an authorized **Sender** and writing files to disk.
- **Media**: An original-quality photo or video file transferred bit-for-bit without re-encoding or client-side thumbnail decoding.
- **Pairing Token**: A persistent credential authorizing **Sender** requests against a **Receiver**.
- **Destination Root**: The base directory on the **Receiver** where accepted **Media** is stored in `YYYY-MM-DD/` subdirectories.
- **Staging Area**: A hidden `.photoportal-staging/` workspace inside **Destination Root** holding `.part` and `.meta.json` files until verified and atomically renamed into place.
- **Transfer Batch**: A queued set of **Media** items uploaded together by a **Sender**.
- **Transfer Receipt**: A persisted delivery record reporting the outcome (`completed`, `skipped_duplicate`, `failed`, or `rejected`) of each **Media** item in a **Transfer Batch**.

### Chunked Resumable Uploads

- **Media** files are sliced into `2 MiB` chunks and sent sequentially via `PUT /api/transfers/:transferId/chunks` with an `X-Chunk-Offset` header.
- Interrupted transfers resume from the byte offset reported by `POST /api/transfers/init` (`receivedBytes`).
- Incomplete files older than 24 hours in `.photoportal-staging/` are removed on startup and hourly thereafter.

### Checksums, Deduplication, and Collisions

- Because browsers disable Web Crypto (`crypto.subtle`) over plain HTTP LAN origins, the **Sender** computes SHA-256 digests incrementally in pure TypeScript (`@noble/hashes/sha256`).
- Files `100 MiB` or smaller are hashed before upload so byte-identical duplicates skip prior to sending chunks (`skipped_duplicate`). Files larger than `100 MiB` stream-hash during initial upload so transfers start without delay.
- When a filename already exists in the target `YYYY-MM-DD/` folder with different file bytes, the **Receiver** preserves both files by appending a numeric suffix (for example, `IMG_1001 (1).JPG`).

## Security Model

- **Localhost Admin Isolation**: All `/api/admin/*` endpoints require both a loopback socket address (`127.0.0.1`, `::1`, or `::ffff:127.0.0.1`) and a `localhost`, `127.0.0.1`, or `[::1]` `Host` header. LAN requests to admin endpoints return `403 Forbidden`, and LAN origins serve only the **Sender** interface.
- **Pairing Token Enforcement**: All `/api/transfers/*` endpoints require `X-Pairing-Token`, verified with `crypto.timingSafeEqual`. Rotating the **Pairing Token** on `localhost` revokes active **Senders** with `401 Unauthorized` on the next request.
- **Active Batch Lock**: Updating **Destination Root** returns `409 Conflict` while any transfer is active.
- **Media Allowlist and Header Inspection**: Only camera photo, RAW, and video extensions defined in `src/shared/mediaAllowlist.ts` are accepted. Chunk `0` headers are inspected to reject disguised executables, scripts, and archives (`415 Unsupported Media Type`).
- **Trusted Network Scope**: Transfers use plain HTTP on the local network for zero-certificate mobile pairing and are intended for trusted home Wi-Fi or personal hotspots rather than public networks.

## Project Structure

```text
scripts/
  setup-firewall.ps1          Windows Private-profile inbound firewall rule script
src/
  client/
    components/               Interactive GSAP geometric standby grid
    pages/                    ReceiverAdminView (localhost) and SenderMobileView (LAN)
    styles/                   Tailwind CSS v4 tokens and self-hosted fonts
    utils/                    Pairing token storage and incremental SHA-256 queue
    __tests__/                Client unit and component tests
  server/
    config/                   Atomic state persistence (%LOCALAPPDATA%\PhotoPortal\state.json)
    middleware/               Loopback admin boundary and Pairing Token guard
    network/                  LAN IPv4 interface ranking, QR SVG rendering, and mDNS
    routes/                   Admin, SSE, and chunked transfer HTTP handlers
    storage/                  Magic-byte validator and same-volume Staging Area manager
    __tests__/                Supertest HTTP and security integration tests
  shared/
    domain.ts                 Shared protocol and Transfer Receipt types
    mediaAllowlist.ts         Extension allowlist and filename sanitizer
    __tests__/                Allowlist and sanitizer unit tests
```
