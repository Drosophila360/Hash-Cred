# Hash-Cred Frontend

React 19 and Vite interface for issuing credential batches, storing proof bundles in a holder wallet, and verifying credentials.

## Setup

```bash
cd frontend
npm install
npm run dev
```

Vite serves the application at the local URL printed in the terminal, normally `http://localhost:5173`.

The backend must be running at `http://localhost:4000`. The current UI defines this endpoint directly in `src/App.jsx`; it does not read a Vite environment variable.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the Vite development server |
| `npm run build` | Create a production build in `dist/` |
| `npm run preview` | Preview the production build locally |
| `npm run lint` | Run Oxlint |

## Environment Variables

No frontend environment variables are currently required. `src/App.jsx` uses:

```text
http://localhost:4000
```

To use another backend URL, update the `API_BASE` constant in `src/App.jsx` and rebuild. If Vite environment configuration is introduced later, expose it with a `VITE_` prefix and keep secrets out of frontend code.

## Holder and Verifier Flows

### Issuer Portal

1. Enter a batch ID.
2. Provide a JSON array of W3C credential payloads.
3. Submit the batch to `POST /api/issue`.
4. The API anchors the Merkle root and returns proof bundles.

### Holder Wallet

1. Issued bundles appear in the wallet and persist in browser `localStorage` under `hashcred_wallet_bundles_v1`.
2. Review the credential identifier, recipient, program, and credential hash.
3. Send a bundle to the verifier.
4. Revoke a credential by submitting its hash to `POST /api/revoke`.

Wallet storage is browser-local and is not encrypted storage. Do not use it for production private keys or sensitive credential material.

### Verifier Portal

1. Paste a proof bundle or use the bundle sent from the wallet.
2. Submit it to `POST /api/verify`.
3. Review the overall result and individual checks for:
   - credential schema and validity dates
   - Merkle inclusion
   - on-chain root match
   - Ed25519 issuer signature
   - revocation status
