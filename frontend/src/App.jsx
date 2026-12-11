import { useEffect, useState } from "react";

const API_BASE = "http://localhost:4000";
const STORAGE_KEY = "hashcred_wallet_bundles_v1";

const DEFAULT_CREDENTIALS_JSON = JSON.stringify(
  [
    {
      id: "cert-101",
      issuer: "did:example:university-a",
      recipient: "Alex Muthama",
      validFrom: "2026-01-01T00:00:00.000Z",
      credentialSubject: {
        program: "Full-Stack & Cryptography Track",
        grade: "Distinction",
        issuedYear: 2026,
      },
    },
    {
      id: "cert-102",
      issuer: "did:example:university-a",
      recipient: "Grace Wanjiku",
      validFrom: "2026-01-01T00:00:00.000Z",
      credentialSubject: {
        program: "Full-Stack & Cryptography Track",
        grade: "Merit",
        issuedYear: 2026,
      },
    },
  ],
  null,
  2
);

export default function App() {
  const [activeTab, setActiveTab] = useState("issuer");
  const [batchId, setBatchId] = useState("batch-2026-demo");
  const [credentialsInput, setCredentialsInput] = useState(DEFAULT_CREDENTIALS_JSON);
  const [walletBundles, setWalletBundles] = useState(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const [verifyPayloadInput, setVerifyPayloadInput] = useState("");
  const [verifyResult, setVerifyResult] = useState(null);
  const [statusMessage, setStatusMessage] = useState("");

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(walletBundles));
  }, [walletBundles]);

  async function handleIssue(e) {
    e.preventDefault();
    setStatusMessage("");
    try {
      const parsedCredentials = JSON.parse(credentialsInput);
      const res = await fetch(`${API_BASE}/api/issue`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          batchId,
          credentials: parsedCredentials,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusMessage(data.error || "Failed to issue credentials");
        return;
      }

      setWalletBundles((prev) => [...data.bundles, ...prev]);
      if (data.bundles[0]) {
        setVerifyPayloadInput(JSON.stringify(data.bundles[0], null, 2));
      }
      setStatusMessage(
        `Issued ${data.bundles.length} credential(s) under root ${data.merkleRoot.slice(0, 14)}...`
      );
      setActiveTab("wallet");
    } catch (err) {
      setStatusMessage(`Invalid JSON or network error: ${err.message}`);
    }
  }

  function sendBundleToVerifier(bundle) {
    setVerifyPayloadInput(JSON.stringify(bundle, null, 2));
    setVerifyResult(null);
    setActiveTab("verifier");
  }

  async function handleVerify(e) {
    e.preventDefault();
    setStatusMessage("");
    try {
      const parsed = JSON.parse(verifyPayloadInput);
      const body = {
        credential: parsed.credential,
        proof: parsed.proof ?? parsed.merkleProof,
        rootAttestation: parsed.rootAttestation,
        rootSignature: parsed.rootSignature,
      };

      const res = await fetch(`${API_BASE}/api/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      setVerifyResult(data);
    } catch (err) {
      setStatusMessage(`Verification error: ${err.message}`);
    }
  }

  async function handleRevoke(credentialHash) {
    const res = await fetch(`${API_BASE}/api/revoke`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ credentialHash }),
    });
    if (res.ok) {
      setStatusMessage(`Revoked credential hash ${credentialHash.slice(0, 14)}...`);
    }
  }

  return (
    <main style={{ maxWidth: 920, margin: "2rem auto", padding: "0 1rem", fontFamily: "system-ui, sans-serif" }}>
      <h1>Credential Verification Prototype</h1>
      <p style={{ color: "#555" }}>
        Issue batched credentials, store proofs locally in the holder wallet, and verify against Merkle roots + Ed25519 signatures.
      </p>

      <div style={{ display: "flex", gap: 8, marginBottom: 20 }}>
        <button onClick={() => setActiveTab("issuer")}>1. Issuer Portal</button>
        <button onClick={() => setActiveTab("wallet")}>2. Holder Wallet ({walletBundles.length})</button>
        <button onClick={() => setActiveTab("verifier")}>3. Verifier Portal</button>
      </div>

      {statusMessage && (
        <p style={{ padding: 10, background: "#f4f6f8", borderRadius: 6 }}>{statusMessage}</p>
      )}

      {activeTab === "issuer" && (
        <form onSubmit={handleIssue} style={{ display: "grid", gap: 12 }}>
          <label>
            Batch ID:
            <input
              type="text"
              value={batchId}
              onChange={(e) => setBatchId(e.target.value)}
              style={{ width: "100%", padding: 8, marginTop: 4 }}
            />
          </label>
          <label>
            Credentials Array (JSON):
            <textarea
              rows={14}
              value={credentialsInput}
              onChange={(e) => setCredentialsInput(e.target.value)}
              style={{ width: "100%", padding: 8, marginTop: 4, fontFamily: "monospace" }}
            />
          </label>
          <button type="submit" style={{ padding: "10px 16px", width: "fit-content" }}>
            Issue Batch & Anchor Root
          </button>
        </form>
      )}

      {activeTab === "wallet" && (
        <div style={{ display: "grid", gap: 12 }}>
          {walletBundles.length === 0 ? (
            <p>No credentials stored yet. Issue a batch in the Issuer Portal first.</p>
          ) : (
            walletBundles.map((bundle) => (
              <div
                key={bundle.credentialHash}
                style={{ border: "1px solid #ddd", borderRadius: 8, padding: 14 }}
              >
                <strong>{bundle.credential?.id}</strong> — {bundle.credential?.recipient}
                <div style={{ fontSize: 13, color: "#555", marginTop: 4 }}>
                  Program: {bundle.credential?.credentialSubject?.program}
                </div>
                <div style={{ fontSize: 12, fontFamily: "monospace", marginTop: 6, wordBreak: "break-all" }}>
                  Hash: {bundle.credentialHash}
                </div>
                <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                  <button onClick={() => sendBundleToVerifier(bundle)}>Send to Verifier</button>
                  <button onClick={() => handleRevoke(bundle.credentialHash)}>Revoke Credential</button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {activeTab === "verifier" && (
        <form onSubmit={handleVerify} style={{ display: "grid", gap: 12 }}>
          <label>
            Credential Proof Bundle (JSON):
            <textarea
              rows={14}
              value={verifyPayloadInput}
              onChange={(e) => setVerifyPayloadInput(e.target.value)}
              style={{ width: "100%", padding: 8, marginTop: 4, fontFamily: "monospace" }}
            />
          </label>
          <button type="submit" style={{ padding: "10px 16px", width: "fit-content" }}>
            Verify Credential
          </button>

          {verifyResult && (
            <div style={{ border: "1px solid #ccc", borderRadius: 8, padding: 14 }}>
              <h3>Overall Status: {verifyResult.valid ? "VALID" : "INVALID"}</h3>
              <ul>
                {Object.entries(verifyResult.checks || {}).map(([checkName, passed]) => (
                  <li key={checkName}>
                    {checkName}: <strong>{passed ? "PASS" : "FAIL"}</strong>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </form>
      )}
    </main>
  );
}