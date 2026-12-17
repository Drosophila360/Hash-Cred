import { useEffect, useMemo, useState } from "react";
import "./App.css";

const API_BASE = (import.meta.env.VITE_API_BASE_URL || "http://localhost:4000").replace(/\/$/, "");
const STORAGE_KEY = "hashcred_wallet_bundles_v1";
const DEFAULT_CREDENTIALS_JSON = JSON.stringify([
  { id: "cert-101", issuer: "did:example:university-a", recipient: "Alex Muthama", validFrom: "2026-01-01T00:00:00.000Z", credentialSubject: { program: "Full-Stack & Cryptography Track", grade: "Distinction", issuedYear: 2026 } },
  { id: "cert-102", issuer: "did:example:university-a", recipient: "Grace Wanjiku", validFrom: "2026-01-01T00:00:00.000Z", credentialSubject: { program: "Full-Stack & Cryptography Track", grade: "Merit", issuedYear: 2026 } },
], null, 2);
const STEPS = [
  { id: "issuer", number: "01", title: "Issuer", detail: "Create credentials", icon: "plus" },
  { id: "wallet", number: "02", title: "Wallet", detail: "Manage proof bundles", icon: "wallet" },
  { id: "verifier", number: "03", title: "Verifier", detail: "Validate credentials", icon: "scan" },
];
const VERIFICATION_EVIDENCE = [
  { key: "credentialIntegrity", label: "Credential integrity", detail: "Required fields and validity window" },
  { key: "merkleInclusion", label: "Merkle inclusion", detail: "Credential hash matches the proof and root" },
  { key: "issuerSignature", label: "Ed25519 signature", detail: "Issuer attestation signature" },
  { key: "anchorMatch", label: "Anchoring", detail: "Root attestation matches the registry" },
  { key: "notRevoked", label: "Revocation", detail: "Credential hash is not revoked" },
];

function getVerificationStatus(data, credential) {
  if (["valid", "expired", "revoked", "invalid"].includes(data?.status)) return data.status;
  if (data?.valid) return "valid";
  if (data?.checks?.notRevoked === false) return "revoked";
  const validUntil = credential?.validUntil ? Date.parse(credential.validUntil) : NaN;
  if (Number.isFinite(validUntil) && validUntil <= Date.now()) return "expired";
  return "invalid";
}

function getEvidenceState(data, key) {
  const checks = data?.checks || {};
  if (key === "credentialIntegrity") {
    if (typeof checks.schemaAndExpiry === "boolean") return checks.schemaAndExpiry;
    if (typeof checks.schema === "boolean" && typeof checks.validFrom === "boolean" && typeof checks.validUntil === "boolean") {
      return checks.schema && checks.validFrom && checks.validUntil;
    }
    return undefined;
  }
  return checks[key];
}

function getDiagnostics(data) {
  if (Array.isArray(data?.diagnostics) && data.diagnostics.length) return data.diagnostics;
  const checks = data?.checks || {};
  const messages = [];
  if (checks.schemaAndExpiry === false) messages.push({ check: "credentialIntegrity", reason: "Credential schema or validity window failed." });
  if (checks.merkleInclusion === false) messages.push({ check: "merkleInclusion", reason: "Credential hash did not match the Merkle proof and root." });
  if (checks.issuerSignature === false) messages.push({ check: "issuerSignature", reason: "Ed25519 root attestation signature did not verify." });
  if (checks.anchorMatch === false) messages.push({ check: "anchorMatch", reason: "The root attestation did not match an anchored registry record." });
  if (checks.notRevoked === false) messages.push({ check: "notRevoked", reason: "The credential hash is recorded as revoked." });
  return messages;
}

function Icon({ name, size = 18 }) {
  const paths = {
    shield: <><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/><path d="m8 12 2.5 2.5L16 9"/></>,
    plus: <path d="M12 5v14M5 12h14"/>,
    wallet: <><path d="M20 7V5a2 2 0 0 0-2-2H5a3 3 0 0 0 0 6h15v12H5a3 3 0 0 1-3-3V6"/><path d="M22 11h-4a2 2 0 0 0 0 4h4v-4Z"/></>,
    scan: <><path d="M7 3H5a2 2 0 0 0-2 2v2m14-4h2a2 2 0 0 1 2 2v2M3 17v2a2 2 0 0 0 2 2h2m14-4v2a2 2 0 0 1-2 2h-2"/><path d="m8 12 2.5 2.5L16 9"/></>,
    check: <path d="m5 12 4 4L19 6"/>,
    alert: <><path d="M12 9v4m0 4h.01"/><path d="M10.3 3.9 2.2 18a2 2 0 0 0 1.7 3h16.2a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/></>,
    arrow: <><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></>,
    copy: <><rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></>,
    trash: <><path d="M3 6h18M8 6V4h8v2m3 0-1 15H6L5 6"/><path d="M10 11v6m4-6v6"/></>,
    menu: <path d="M4 6h16M4 12h16M4 18h16"/>,
    close: <path d="m18 6-12 12M6 6l12 12"/>,
    clock: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
    hash: <><path d="M4 9h16M3 15h16M10 3 8 21m8-18-2 18"/></>,
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

function readWallet() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    const parsed = saved ? JSON.parse(saved) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}

function short(value, start = 12, end = 8) {
  if (!value || value.length <= start + end + 3) return value || "—";
  return `${value.slice(0, start)}…${value.slice(-end)}`;
}

function formatDate(value) {
  if (!value) return "Not supplied";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Invalid date" : date.toLocaleDateString();
}

function getWalletStatus(bundle, revocationStatus) {
  const hash = bundle?.credentialHash || "";
  return revocationStatus[hash]?.revoked === true ? "revoked" : "issued";
}

function highlightJson(source) {
  const tokenPattern = /("(?:\\.|[^"\\])*"(?=\s*:)|"(?:\\.|[^"\\])*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|\b(?:true|false|null)\b|[{}\[\],:])/g;
  const fragments = [];
  let cursor = 0;
  for (const match of source.matchAll(tokenPattern)) {
    if (match.index > cursor) fragments.push(source.slice(cursor, match.index));
    const token = match[0];
    let kind = "punctuation";
    if (token.startsWith('"')) kind = source.slice(match.index + token.length).match(/^\s*:/) ? "key" : "string";
    else if (/^-?\d/.test(token)) kind = "number";
    else if (/^(true|false|null)$/.test(token)) kind = "literal";
    fragments.push(<span className={`json-${kind}`} key={`token-${match.index}`}>{token}</span>);
    cursor = match.index + token.length;
  }
  if (cursor < source.length) fragments.push(source.slice(cursor));
  return fragments;
}

function JsonEditor({ id, value, onChange, rows = 16, placeholder, invalid = false, describedBy }) {
  const lines = value.split("\n");
  function syncScroll(event) {
    const overlay = event.currentTarget.previousElementSibling;
    const gutter = event.currentTarget.parentElement.previousElementSibling;
    overlay.scrollTop = event.currentTarget.scrollTop;
    overlay.scrollLeft = event.currentTarget.scrollLeft;
    gutter.scrollTop = event.currentTarget.scrollTop;
  }
  return <div className={`editor-frame ${invalid ? "has-error" : ""}`}>
    <div className="editor-gutter" aria-hidden="true">{lines.map((_, index) => <span key={index}>{index + 1}</span>)}</div>
    <div className="editor-code-area">
      <pre className="editor-highlight" aria-hidden="true">{highlightJson(value)}{value.endsWith("\n") ? " " : ""}</pre>
      <textarea id={id} rows={rows} value={value} onChange={onChange} onScroll={syncScroll} spellCheck="false" required aria-invalid={invalid} aria-describedby={describedBy} placeholder={placeholder} />
    </div>
  </div>;
}

function ReadinessBadge({ title, state, detail }) {
  const labels = { ready: "Ready", checking: "Checking", warning: "Not configured", unavailable: "Unavailable", discovering: "Discovering", invalid: "Invalid", unauthorized: "Unauthorized" };
  return <div className={`readiness-item state-${state}`} title={detail}>
    <span className="readiness-dot" />
    <span className="readiness-copy"><strong>{title}</strong><small>{detail}</small></span>
    <span className="readiness-value">{labels[state] || "Unavailable"}</span>
  </div>;
}

function VerificationResult({ result, failure, credentialHash, copyState, onCopy }) {
  const status = failure ? "failed" : getVerificationStatus(result, result?.credential);
  const config = {
    valid: { title: "VALID", summary: "All supported verification checks passed.", stamp: "PASS", icon: "check" },
    expired: { title: "EXPIRED", summary: "The credential validity window has elapsed.", stamp: "EXPIRED", icon: "clock" },
    revoked: { title: "REVOKED", summary: "The credential hash is recorded as revoked.", stamp: "REVOKED", icon: "alert" },
    invalid: { title: "INVALID", summary: "One or more verification checks did not pass.", stamp: "FAIL", icon: "alert" },
    failed: { title: "VERIFICATION FAILED", summary: "The verification request could not be completed.", stamp: "ERROR", icon: "alert" },
  }[status];
  const diagnostics = failure
    ? [{ check: "request", reason: failure.message }, ...(failure.detail ? [{ check: "connectivity", reason: failure.detail }] : [])]
    : getDiagnostics(result);

  return <section className={`verification-result ${status}`} aria-live="polite">
    <div className="result-top">
      <span className="result-icon"><Icon name={config.icon} size={20}/></span>
      <div><div className="section-label">VERIFICATION RESULT</div><h3>{config.title}</h3><p>{config.summary}</p></div>
      <span className="result-stamp">{config.stamp}</span>
    </div>
    {!failure && <div className="evidence-grid">
      {VERIFICATION_EVIDENCE.map((item) => {
        const state = getEvidenceState(result, item.key);
        return <div className="evidence-check" key={item.key}>
          <span className={`check-state ${state === true ? "pass" : state === false ? "fail" : "unknown"}`}><Icon name={state === true ? "check" : state === false ? "alert" : "clock"} size={14}/></span>
          <span><strong>{item.label}</strong><small>{item.detail}</small></span>
          <b>{state === true ? "Passed" : state === false ? "Failed" : "Not reported"}</b>
        </div>;
      })}
    </div>}
    {diagnostics.length > 0 && <div className="diagnostic-list"><span className="diagnostic-label">Diagnostics</span>{diagnostics.map((item, index) => <div key={`${item.check}-${index}`}><strong>{item.check}</strong><span>{item.reason}</span></div>)}</div>}
    {!failure && credentialHash && <div className="evidence-row"><span>Credential hash</span><code title={credentialHash}>{credentialHash}</code><button className="icon-button" onClick={() => onCopy(credentialHash, "hash")} aria-label="Copy credential hash"><Icon name={copyState === "hash" ? "check" : "copy"} size={15}/></button></div>}
  </section>;
}

export default function App() {
  const [activeTab, setActiveTab] = useState("issuer");
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [batchId, setBatchId] = useState("batch-2026-demo");
  const [credentialsInput, setCredentialsInput] = useState(DEFAULT_CREDENTIALS_JSON);
  const [walletBundles, setWalletBundles] = useState(readWallet);
  const [verifyPayloadInput, setVerifyPayloadInput] = useState("");
  const [verifyResult, setVerifyResult] = useState(null);
  const [verifyFailure, setVerifyFailure] = useState(null);
  const [lastIssue, setLastIssue] = useState(null);
  const [status, setStatus] = useState(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);
  const [revokingHash, setRevokingHash] = useState("");
  const [revocationStatus, setRevocationStatus] = useState({});
  const [confirmRevoke, setConfirmRevoke] = useState(null);
  const [detailBundle, setDetailBundle] = useState(null);
  const [confirmIssue, setConfirmIssue] = useState(false);
  const [walletSearch, setWalletSearch] = useState("");
  const [walletIssuer, setWalletIssuer] = useState("");
  const [walletDate, setWalletDate] = useState("");
  const [walletStatus, setWalletStatus] = useState("");
  const [copyState, setCopyState] = useState("");
  const [systemHealth, setSystemHealth] = useState({ state: "checking", data: null, error: "" });
  const [isRefreshingInfrastructure, setIsRefreshingInfrastructure] = useState(false);

  const parsedCredentials = useMemo(() => {
    if (!credentialsInput.trim()) return { empty: true, error: "Paste a JSON array to begin." };
    try {
      const value = JSON.parse(credentialsInput);
      if (!Array.isArray(value)) return { error: "Credentials must be a JSON array." };
      if (value.length === 0) return { error: "Add at least one credential to the batch." };
      return {
        count: value.length,
        issuers: [...new Set(value.map((credential) => credential?.issuer).filter(Boolean))],
        recipients: [...new Set(value.map((credential) => credential?.recipient).filter(Boolean))],
        ids: value.map((credential) => credential?.id).filter(Boolean),
      };
    } catch (error) {
      const match = error.message.match(/position (\d+)/i);
      if (!match) return { error: "Check the JSON syntax and try again." };
      const beforeError = credentialsInput.slice(0, Number(match[1]));
      const line = beforeError.split("\n").length;
      return { error: `Invalid JSON near line ${line}.` };
    }
  }, [credentialsInput]);
  const verifyJsonError = useMemo(() => {
    if (!verifyPayloadInput.trim()) return "";
    try {
      const parsed = JSON.parse(verifyPayloadInput);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return "Proof bundle must be a JSON object.";
      const missing = [];
      if (!parsed.credential || typeof parsed.credential !== "object") missing.push("credential");
      if (!Array.isArray(parsed.proof ?? parsed.merkleProof)) missing.push("merkleProof");
      if (!parsed.rootAttestation || typeof parsed.rootAttestation !== "object") missing.push("rootAttestation");
      if (typeof parsed.rootSignature !== "string" || !parsed.rootSignature.trim()) missing.push("rootSignature");
      return missing.length ? `Proof bundle is missing ${missing.join(", ")}.` : "";
    }
    catch (error) {
      const match = error.message.match(/position (\d+)/i);
      return match ? `Invalid JSON near line ${verifyPayloadInput.slice(0, Number(match[1])).split("\n").length}.` : "Check the JSON syntax and try again.";
    }
  }, [verifyPayloadInput]);
  const walletIssuers = useMemo(() => [...new Set(walletBundles.map((bundle) => bundle?.credential?.issuer).filter(Boolean))].sort(), [walletBundles]);
  const filteredWalletBundles = useMemo(() => {
    const query = walletSearch.trim().toLowerCase();
    return walletBundles.filter((bundle) => {
      const credential = bundle?.credential || {};
      const searchable = [credential.id, credential.issuer, credential.recipient, bundle.credentialHash, bundle.rootAttestation?.merkleRoot]
        .filter(Boolean).join(" ").toLowerCase();
      const status = getWalletStatus(bundle, revocationStatus);
      const issueDate = credential.validFrom ? new Date(credential.validFrom) : null;
      const dateMatches = !walletDate || (
        issueDate &&
        !Number.isNaN(issueDate.getTime()) &&
        issueDate.toISOString().slice(0, 10) === walletDate
      );
      return (!query || searchable.includes(query))
        && (!walletIssuer || credential.issuer === walletIssuer)
        && (!walletStatus || status === walletStatus)
        && dateMatches;
    });
  }, [walletBundles, walletSearch, walletIssuer, walletDate, walletStatus, revocationStatus]);

  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(walletBundles)); }
    catch { setStatus({ type: "error", text: "Could not save credentials in this browser." }); }
  }, [walletBundles]);

  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => fetch(`${API_BASE}/api/health`, { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error(`Health check returned HTTP ${response.status}`);
        return response.json();
      })
      .then((data) => setSystemHealth({ state: data.ok ? "connected" : "unavailable", data, error: data.ok ? "" : "Health endpoint reported the service as unavailable." }))
      .catch((error) => {
        if (error.name !== "AbortError") setSystemHealth({ state: "unavailable", data: null, error: error.message || "Unable to reach the API." });
      });
    refresh();
    const interval = setInterval(refresh, 15000);
    return () => { clearInterval(interval); controller.abort(); };
  }, []);

  const page = STEPS.find((step) => step.id === activeTab);
  const readiness = systemHealth.data?.readiness || {};
  const lastDeployment = readiness.lastDeployment || readiness.deployment;
  const anchorReady = readiness.transactionSubmissionStatus === "READY";
  const badgeState = (value) => ({ READY: "ready", NOT_CONFIGURED: "warning", DISCOVERING: "discovering", INVALID: "invalid", UNAVAILABLE: "unavailable", UNAUTHORIZED: "unauthorized" }[value] || (systemHealth.state === "checking" ? "checking" : "unavailable"));
  const authenticationState = systemHealth.state === "checking"
    ? "checking"
    : systemHealth.state === "connected"
      ? readiness.authentication === "not_configured" ? "warning" : "ready"
      : "unavailable";
  const authenticationDetail = systemHealth.state === "checking"
    ? "Checking API authentication status."
    : systemHealth.state === "connected"
      ? readiness.authentication === "not_configured"
        ? "Authentication is not configured on the current API."
        : "API authentication is configured."
      : "Authentication status is unavailable because the API cannot be reached.";
  function navigate(id) { setActiveTab(id); setMobileNavOpen(false); }
  function showStatus(type, text) { setStatus({ type, text }); }

  async function refreshInfrastructure() {
    setIsRefreshingInfrastructure(true);
    try {
      const response = await fetch(`${API_BASE}/api/infrastructure/refresh`, { method: "POST" });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.error || "Infrastructure discovery failed");
      setSystemHealth({ state: "connected", data, error: "" });
    } catch (error) {
      showStatus("error", error.message || "Could not refresh blockchain infrastructure");
    } finally { setIsRefreshingInfrastructure(false); }
  }

  function handleIssue(event) {
    event.preventDefault();
    if (parsedCredentials.error) return;
    setConfirmIssue(true);
  }

  async function issueBatch() {
    setConfirmIssue(false);
    setStatus(null); setIsLoading(true);
    try {
      const res = await fetch(`${API_BASE}/api/issue`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ batchId, credentials: JSON.parse(credentialsInput) }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to issue credentials");
      setWalletBundles((previous) => [
        ...(data.bundles || []).map((bundle) => ({ ...bundle, storageSource: "backend-issued" })),
        ...previous,
      ]);
      setLastIssue(data);
      if (data.bundles?.[0]) setVerifyPayloadInput(JSON.stringify(data.bundles[0], null, 2));
      showStatus("success", `Batch confirmed. ${data.bundles?.length || 0} credential${data.bundles?.length === 1 ? "" : "s"} issued and the root anchor transaction returned successfully.`);
      navigate("wallet");
    } catch (error) { showStatus("error", error.message || "Unable to issue credentials"); }
    finally { setIsLoading(false); }
  }

  function sendBundleToVerifier(bundle) {
    setVerifyPayloadInput(JSON.stringify(bundle, null, 2)); setVerifyResult(null); setVerifyFailure(null); setStatus(null); navigate("verifier");
  }

  async function handleVerify(event) {
    event.preventDefault(); setStatus(null); setVerifyResult(null); setVerifyFailure(null); setIsVerifying(true);
    try {
      const parsed = JSON.parse(verifyPayloadInput);
      const res = await fetch(`${API_BASE}/api/verify`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ credential: parsed.credential, proof: parsed.proof ?? parsed.merkleProof, rootAttestation: parsed.rootAttestation, rootSignature: parsed.rootSignature, issuerPublicKey: parsed.issuerPublicKey }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Verification request failed");
      setVerifyResult({ ...data, credential: parsed.credential });
    } catch (error) {
      setVerifyFailure({
        message: error.message || "Unable to verify credential",
        detail: systemHealth.state === "connected"
          ? "The API returned an error or an invalid response."
          : `The API at ${API_BASE} could not be reached.`,
      });
    }
    finally { setIsVerifying(false); }
  }

  async function handleRevoke() {
    const credentialHash = confirmRevoke?.credentialHash;
    if (!credentialHash) return;
    setConfirmRevoke(null); setRevokingHash(credentialHash); setStatus(null);
    try {
      const res = await fetch(`${API_BASE}/api/revoke`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ credentialHash }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to revoke credential");
      if (data.revoked !== true) throw new Error("The backend did not confirm revocation.");
      setRevocationStatus((previous) => ({
        ...previous,
        [data.credentialHash || credentialHash]: {
          revoked: true,
          txHash: data.txHash || "",
        },
      }));
      showStatus("success", `Revocation confirmed by the backend${data.txHash ? ` · transaction ${short(data.txHash, 12, 8)}` : ""}.`);
    } catch (error) { showStatus("error", error.message || "Unable to revoke credential"); }
    finally { setRevokingHash(""); }
  }

  async function copyValue(value, label) {
    try { await navigator.clipboard.writeText(value); setCopyState(label); window.setTimeout(() => setCopyState(""), 1600); }
    catch { showStatus("error", "Clipboard access is unavailable in this browser."); }
  }

  function renderNavigation() {
    return <nav className="sidebar-nav" aria-label="Credential workflow">{STEPS.map((step) => <button key={step.id} className={`nav-item ${activeTab === step.id ? "active" : ""}`} onClick={() => navigate(step.id)} aria-current={activeTab === step.id ? "page" : undefined}><span className="nav-icon"><Icon name={step.icon}/></span><span className="nav-copy"><strong>{step.title}</strong><small>{step.detail}</small></span><span className="nav-number">{step.number}</span></button>)}</nav>;
  }

  return <div className="app-shell">
    {mobileNavOpen && <button className="drawer-scrim" aria-label="Close navigation" onClick={() => setMobileNavOpen(false)} />}
    <aside className={`sidebar ${mobileNavOpen ? "open" : ""}`}>
      <a className="brand" href="#main-content" aria-label="HashCred home"><span className="brand-mark"><Icon name="shield" size={20}/></span><span className="brand-name">Hash<span>Cred</span></span></a>
      <div className="workspace-switch"><span className="workspace-avatar">H</span><span><strong>HashCred workspace</strong><small>Credential infrastructure</small></span><span className={`workspace-dot state-${systemHealth.state}`} aria-label={`API ${systemHealth.state}`} title={`API ${systemHealth.state}`}/></div>
      <div className="nav-label">WORKSPACE</div>
      {renderNavigation()}
      <div className="sidebar-bottom"><div className="security-note"><span><Icon name="shield" size={16}/></span><div><strong>Cryptographic assurance</strong><small>Merkle proofs · Ed25519</small></div></div><div className="sidebar-foot"><span className={`online-dot state-${systemHealth.state}`}/>{systemHealth.state === "checking" ? "Checking API" : systemHealth.state === "connected" ? "API connected" : "API unavailable"}</div></div>
    </aside>

    <div className="app-main">
      <header className="topbar">
        <button className="menu-button" onClick={() => setMobileNavOpen(true)} aria-label="Open navigation"><Icon name="menu"/></button>
        <div className="breadcrumbs"><span>Workspace</span><span className="crumb-separator">/</span><strong>{page?.title}</strong></div>
        <div className="topbar-right"><span className="api-indicator"><span className={`online-dot state-${systemHealth.state}`}/> {systemHealth.state === "checking" ? "Checking API" : systemHealth.state === "connected" ? "API connected" : "API unavailable"}</span></div>
      </header>
      <main id="main-content" className="main-content">
        <div className="page-heading"><div><div className="page-eyebrow">CREDENTIAL OPERATIONS <span>·</span> {page?.number}</div><h1>{page?.title}{activeTab === "issuer" ? " credentials" : activeTab === "wallet" ? " vault" : " workspace"}</h1><p>{activeTab === "issuer" ? "Create tamper-evident credential batches and anchor their Merkle roots." : activeTab === "wallet" ? "Review issued proof bundles and manage credential lifecycle." : "Validate credential integrity against issuer signatures and anchored roots."}</p></div><div className="page-meta"><span className="meta-label">API CONNECTIVITY</span><span className="meta-value"><span className={`online-dot state-${systemHealth.state}`}/>{systemHealth.state === "checking" ? "Checking" : systemHealth.state === "connected" ? "Connected" : "Unavailable"}</span></div></div>

        <div className="workflow-strip" aria-label="Credential lifecycle">{STEPS.map((step, index) => <div className={`workflow-node ${activeTab === step.id ? "selected" : ""}`} key={step.id}><span className="workflow-index">{step.number}</span><span>{step.title}</span>{index < STEPS.length - 1 && <span className="workflow-line"/>}</div>)}</div>

        <section className="readiness-strip" aria-label="System readiness">
          <ReadinessBadge title="API connectivity" state={systemHealth.state === "connected" ? "ready" : systemHealth.state} detail={systemHealth.error ? `${systemHealth.error} at ${API_BASE}` : "Health endpoint responds."}/>
          <ReadinessBadge title="API authentication" state={authenticationState} detail={authenticationDetail}/>
          <ReadinessBadge title="Ed25519 signer" state={systemHealth.state === "checking" ? "checking" : readiness.ed25519Signer ? "ready" : "unavailable"} detail={readiness.ed25519Signer ? "Issuer signing key is initialized in the API." : "Issuer signing readiness was not confirmed."}/>
          <ReadinessBadge title="Chain RPC" state={badgeState(readiness.rpcStatus)} detail={readiness.rpcStatus === "READY" ? `RPC responds on chain ${readiness.chainId}.` : readiness.diagnostic || "Configured chain RPC is unavailable."}/>
          <ReadinessBadge title="Registry discovery" state={badgeState(readiness.registryDiscoveryStatus)} detail={readiness.deployment?.selectionReason || readiness.diagnostic || "No deployment has been selected."}/>
          <ReadinessBadge title="Registry validation" state={badgeState(readiness.registryValidationStatus)} detail={readiness.deployment?.bytecodeValidated ? "Bytecode, interface and deployment receipt validated." : readiness.diagnostic || "Registry contract is not validated."}/>
          <ReadinessBadge title="Issuer authorization" state={badgeState(readiness.issuerAuthorizationStatus)} detail={readiness.issuerAuthorizationStatus === "READY" ? "Configured transaction signer is authorized on-chain." : readiness.diagnostic || "Issuer authorization has not been confirmed."}/>
          <ReadinessBadge title="Transaction readiness" state={badgeState(readiness.transactionSubmissionStatus)} detail={readiness.diagnostic || "Transactions are not ready."}/>
        </section>

        <section className="surface deployment-card" aria-label="Blockchain deployment details">
          <div className="deployment-card-heading"><div><div className="section-label">BLOCKCHAIN INFRASTRUCTURE</div><h2>Deployment details</h2></div><button type="button" className="secondary-button" onClick={refreshInfrastructure} disabled={isRefreshingInfrastructure}>{isRefreshingInfrastructure ? "Discovering…" : "Refresh discovery"}</button></div>
          <div className="deployment-detail-grid">
            <div><span>Active network</span><strong>{readiness.networkName || (readiness.chainId ? `Chain ${readiness.chainId}` : "Not detected")}</strong></div>
            <div><span>Chain ID</span><strong>{readiness.chainId ?? "—"}</strong></div>
            <div><span>Registry contract</span><strong className="mono" title={systemHealth.data?.contractAddress}>{systemHealth.data?.contractAddress || "Not registered"}</strong></div>
            <div><span>Last deployment contract</span><strong className="mono" title={lastDeployment?.contractAddress}>{lastDeployment?.contractAddress || "Not recorded"}</strong></div>
            <div><span>Deployment transaction</span><strong className="mono" title={lastDeployment?.deploymentTransactionHash}>{lastDeployment?.deploymentTransactionHash || "Not recorded"}</strong></div>
            <div><span>Deployment block</span><strong>{lastDeployment?.deploymentBlockNumber ?? "Not recorded"}</strong></div>
            <div><span>Last successful deployment</span><strong>{lastDeployment?.deployedAt ? new Date(lastDeployment.deployedAt).toLocaleString() : "Not found"}</strong></div>
            <div><span>Last readiness check</span><strong>{readiness.lastCheckedAt ? new Date(readiness.lastCheckedAt).toLocaleString() : "Not checked"}</strong></div>
            <div><span>Selection rule</span><strong>{readiness.deployment?.selectionReason || "No candidate selected"}</strong></div>
          </div>
        </section>

        {status && <div className={`toast ${status.type}`} role="status" aria-live="polite"><span className="toast-icon"><Icon name={status.type === "success" ? "check" : "alert"}/></span><span>{status.text}</span><button onClick={() => setStatus(null)} aria-label="Dismiss notification"><Icon name="close" size={16}/></button></div>}

        {activeTab === "issuer" && <form onSubmit={handleIssue} className="content-grid">
          <section className="surface issuer-surface">
            <div className="surface-header"><div><div className="section-label"><span className="step-indicator">01</span> ISSUANCE CONFIGURATION</div><h2>New credential batch</h2><p>Define a batch identifier and provide the credential payloads to issue.</p></div><span className="surface-icon"><Icon name="plus" size={20}/></span></div>
            <div className="form-body">
              <div className="field"><div className="field-label-row"><label htmlFor="batch-id">Batch identifier</label><span className="field-optional">REQUIRED</span></div><input id="batch-id" value={batchId} onChange={(event) => setBatchId(event.target.value)} placeholder="e.g. university-2026-01" required/><small>A unique reference included in the signed root attestation.</small></div>
              <div className="field editor-field"><div className="editor-heading"><div><div className="field-label-row"><label htmlFor="credentials-json">Credential payloads</label><span className="code-tag">JSON</span></div><small>Provide a JSON array of credential objects.</small></div><div className="editor-actions"><button type="button" className="quiet-button" disabled={!credentialsInput.trim()} onClick={() => { try { setCredentialsInput(JSON.stringify(JSON.parse(credentialsInput), null, 2)); } catch { showStatus("error", "Fix the JSON syntax before formatting."); } }}>Format JSON</button><button type="button" className="quiet-button" disabled={!credentialsInput.trim()} onClick={() => copyValue(credentialsInput, "credentials")}>{copyState === "credentials" ? "Copied" : "Copy"}</button><button type="button" className="quiet-button" disabled={!credentialsInput} onClick={() => setCredentialsInput("")}>Clear</button></div></div>
                <JsonEditor id="credentials-json" value={credentialsInput} onChange={(event) => setCredentialsInput(event.target.value)} invalid={Boolean(parsedCredentials.error && !parsedCredentials.empty)} describedBy="json-feedback" />
                <div className={`editor-feedback ${parsedCredentials.error && !parsedCredentials.empty ? "error" : parsedCredentials.empty ? "empty" : ""}`} id="json-feedback"><span className="feedback-dot"/>{parsedCredentials.error || "Valid JSON array"}<span className="credential-count">{parsedCredentials.count || 0} credentials · {credentialsInput ? credentialsInput.split("\n").length : 0} lines</span></div>
              </div>
            </div>
            <div className="form-footer"><div className="footer-hint"><Icon name="shield" size={15}/><span>Each credential receives a Merkle inclusion proof.</span></div><button className="primary-button" type="submit" disabled={isLoading || Boolean(parsedCredentials.error) || !batchId.trim() || (systemHealth.state === "connected" && !anchorReady)}>{isLoading ? <><span className="spinner"/> Issuing batch…</> : <>Review batch <Icon name="arrow" size={17}/></>}</button></div>
          </section>
          <aside className="side-stack"><section className="surface process-card"><div className="section-label">ISSUANCE PIPELINE</div><h3>What happens next</h3><ol className="pipeline"><li><span>1</span><div><strong>Canonicalize & hash</strong><small>Credential payloads are normalized and hashed.</small></div></li><li><span>2</span><div><strong>Build Merkle proofs</strong><small>Each credential is linked to the batch root.</small></div></li><li><span>3</span><div><strong>Sign & anchor root</strong><small>The issuer attestation is signed and published.</small></div></li></ol></section><section className="surface notice-card"><span className="notice-icon"><Icon name="alert" size={17}/></span><div><strong>Review before issuing</strong><p>Issuance publishes a batch root and cannot be undone from this workspace.</p></div></section></aside>
        </form>}

        {activeTab === "wallet" && <div className="wallet-layout">
          {lastIssue && <section className="surface issuance-summary"><div className="summary-top"><div><div className="section-label"><span className="success-dot"/> BATCH ISSUED</div><h2>Issuance confirmed</h2><p>The API returned a confirmed batch response.</p></div><span className="success-mark"><Icon name="check" size={21}/></span></div><div className="summary-grid"><div><span>Batch identifier</span><strong className="mono">{lastIssue.batchId || "—"}</strong></div><div><span>Credentials issued</span><strong>{lastIssue.bundles?.length ?? 0}</strong></div><div><span>Merkle root</span><strong className="mono" title={lastIssue.merkleRoot}>{short(lastIssue.merkleRoot, 16, 10)}</strong></div><div><span>Anchor transaction</span><strong className="mono" title={lastIssue.txHash}>{short(lastIssue.txHash, 13, 8)}</strong></div></div><div className="summary-proof"><span>Root signature returned</span><span className={lastIssue.rootSignature ? "badge-success" : "badge-muted"}>{lastIssue.rootSignature ? "Available" : "Not returned"}</span></div></section>}
          <section className="surface wallet-surface">
            <div className="surface-header wallet-header"><div><div className="section-label"><span className="step-indicator">02</span> HOLDER WALLET</div><h2>Credential vault <span className="count-pill">{walletBundles.length}</span></h2><p>Review locally stored proof bundles and their backend-issued metadata.</p></div><span className="surface-icon"><Icon name="wallet" size={20}/></span></div>
            <div className={`wallet-sync-banner ${systemHealth.state}`}>
              <span className={`online-dot state-${systemHealth.state}`}/>
              <div><strong>{systemHealth.state === "connected" ? "Backend connected" : systemHealth.state === "checking" ? "Checking backend" : "Backend unavailable"}</strong><span>{systemHealth.state === "connected" ? "Credential data remains in this browser; backend synchronization is not available." : systemHealth.error ? `${systemHealth.error} at ${API_BASE}` : "Local credentials remain available while the API is unavailable."}</span></div>
            </div>
            {walletBundles.length > 0 && <div className="wallet-toolbar">
              <label className="wallet-search"><span>Search</span><input value={walletSearch} onChange={(event) => setWalletSearch(event.target.value)} placeholder="Credential, holder, issuer or hash"/></label>
              <label><span>Issuer</span><select value={walletIssuer} onChange={(event) => setWalletIssuer(event.target.value)}><option value="">All issuers</option>{walletIssuers.map((issuer) => <option key={issuer} value={issuer}>{issuer}</option>)}</select></label>
              <label><span>Issued date</span><input type="date" value={walletDate} onChange={(event) => setWalletDate(event.target.value)}/></label>
              <label><span>Status</span><select value={walletStatus} onChange={(event) => setWalletStatus(event.target.value)}><option value="">All statuses</option><option value="issued">Issued</option><option value="revoked">Revoked</option></select></label>
              {(walletSearch || walletIssuer || walletDate || walletStatus) && <button type="button" className="quiet-button" onClick={() => { setWalletSearch(""); setWalletIssuer(""); setWalletDate(""); setWalletStatus(""); }}>Clear filters</button>}
            </div>}
            {walletBundles.length === 0 ? <div className="empty-state"><span className="empty-icon"><Icon name="wallet" size={23}/></span><h3>No credential bundles yet</h3><p>Issue a credential batch to add returned proof bundles to this browser wallet.</p><button className="secondary-button" onClick={() => navigate("issuer")}>Open issuer <Icon name="arrow" size={16}/></button></div> :
              filteredWalletBundles.length === 0 ? <div className="empty-state wallet-filter-empty"><span className="empty-icon"><Icon name="scan" size={23}/></span><h3>No credentials match these filters</h3><p>Adjust the search, issuer, issuance date or status to view another credential.</p><button className="secondary-button" onClick={() => { setWalletSearch(""); setWalletIssuer(""); setWalletDate(""); setWalletStatus(""); }}>Clear filters</button></div> :
              <div className="bundle-list">{filteredWalletBundles.map((bundle) => {
                const credential = bundle.credential || {};
                const hash = bundle.credentialHash || "";
                const status = getWalletStatus(bundle, revocationStatus);
                const backendIssued = bundle.storageSource === "backend-issued";
                const revocation = revocationStatus[hash];
                return <article className="bundle-card" key={hash || credential.id}>
                  <div className="bundle-primary">
                    <span className="credential-emblem"><Icon name="shield" size={21}/></span>
                    <div className="bundle-copy">
                      <div className="bundle-title-row"><h3>{credential.credentialSubject?.program || credential.type?.at(-1) || "Verifiable credential"}</h3><span className={`status-chip ${status}`}><span/>{status === "revoked" ? "Revoked" : "Issued"}</span></div>
                      <p className="bundle-holder">{credential.recipient || credential.credentialSubject?.name || "Credential holder"} <span>·</span> {credential.issuer || "Issuer not specified"}</p>
                      <div className="bundle-source-row"><span className={`source-chip ${backendIssued ? "backend" : "local"}`}>{backendIssued ? "Backend-issued" : "Local browser copy"}</span><span>Stored locally in this browser</span></div>
                      <div className="bundle-meta"><span><Icon name="clock" size={13}/>{formatDate(credential.validFrom)}</span><span><Icon name="hash" size={13}/><code title={hash}>{short(hash, 14, 8)}</code></span></div>
                    </div>
                    <button className="icon-button expand-button" aria-label="Open credential details" onClick={() => setDetailBundle(bundle)}>↗</button>
                  </div>
                  <div className="bundle-facts">
                    <div><span>Credential ID</span><strong>{credential.id || "Not supplied"}</strong><button className="copy-mini" disabled={!credential.id} onClick={() => copyValue(credential.id, `id-${hash}`)} aria-label="Copy credential ID"><Icon name={copyState === `id-${hash}` ? "check" : "copy"} size={13}/></button></div>
                    <div><span>Merkle root</span><strong className="mono" title={bundle.rootAttestation?.merkleRoot}>{short(bundle.rootAttestation?.merkleRoot, 16, 10)}</strong><button className="copy-mini" disabled={!bundle.rootAttestation?.merkleRoot} onClick={() => copyValue(bundle.rootAttestation.merkleRoot, `root-${hash}`)} aria-label="Copy Merkle root"><Icon name={copyState === `root-${hash}` ? "check" : "copy"} size={13}/></button></div>
                    <div><span>Credential hash</span><strong className="mono" title={hash}>{short(hash, 16, 10)}</strong><button className="copy-mini" disabled={!hash} onClick={() => copyValue(hash, `hash-${hash}`)} aria-label="Copy credential hash"><Icon name={copyState === `hash-${hash}` ? "check" : "copy"} size={13}/></button></div>
                  </div>
                  {revocation && <div className="revocation-result"><Icon name="check" size={14}/><span><strong>Revocation confirmed</strong>{revocation.txHash ? ` · transaction ${short(revocation.txHash, 12, 8)}` : " · backend returned revoked=true"}</span></div>}
                  <div className="bundle-actions"><button className="secondary-button compact" onClick={() => sendBundleToVerifier(bundle)}>Verify bundle <Icon name="arrow" size={15}/></button><button className="quiet-button danger-button" onClick={() => setConfirmRevoke({ credentialHash: hash, credentialId: credential.id || "Credential" })} disabled={status === "revoked" || revokingHash === hash || systemHealth.state !== "connected"}><Icon name="trash" size={14}/>{revokingHash === hash ? "Submitting…" : status === "revoked" ? "Revoked" : "Revoke credential"}</button></div>
                </article>;
              })}</div>}
            <div className="wallet-disclaimer"><Icon name="alert" size={15}/><span>Bundles are stored in browser local storage. This is not encrypted storage. Backend synchronization is not available; only backend-issued metadata is identified.</span></div>
          </section>
        </div>}

        {activeTab === "verifier" && <div className="verifier-layout"><form onSubmit={handleVerify} className="surface verifier-surface" aria-busy={isVerifying}><div className="surface-header"><div><div className="section-label"><span className="step-indicator">03</span> VERIFICATION</div><h2>Verify a proof bundle</h2><p>Submit a credential and its proof material to the verification API.</p></div><span className="surface-icon"><Icon name="scan" size={20}/></span></div><div className="form-body">
          {!verifyPayloadInput.trim() && <div className="verifier-empty-state"><span className="empty-icon"><Icon name="scan" size={23}/></span><div><strong>Start with a proof bundle</strong><p>Issue a batch in the Issuer or open a saved bundle in the Wallet. Paste the complete JSON bundle here to verify it.</p></div><div className="empty-actions"><button type="button" className="secondary-button" onClick={() => navigate("issuer")}>Open issuer <Icon name="arrow" size={15}/></button><button type="button" className="secondary-button" onClick={() => navigate("wallet")}>Open wallet <Icon name="arrow" size={15}/></button></div></div>}
          <div className="editor-heading verifier-editor-heading"><div><div className="field-label-row"><label htmlFor="proof-bundle">Proof bundle</label><span className="code-tag">JSON</span></div><small>Paste the complete bundle returned by the issuer.</small></div><div className="editor-actions"><button type="button" className="quiet-button" disabled={!verifyPayloadInput.trim()} onClick={() => { try { setVerifyPayloadInput(JSON.stringify(JSON.parse(verifyPayloadInput), null, 2)); } catch { showStatus("error", "Fix the JSON syntax before formatting."); } }}>Format JSON</button><button type="button" className="quiet-button" disabled={!verifyPayloadInput.trim()} onClick={() => copyValue(verifyPayloadInput, "verify")}>{copyState === "verify" ? "Copied" : "Copy"}</button><button type="button" className="quiet-button" disabled={!verifyPayloadInput} onClick={() => { setVerifyPayloadInput(""); setVerifyResult(null); setVerifyFailure(null); }}>Clear</button></div></div><JsonEditor id="proof-bundle" value={verifyPayloadInput} onChange={(event) => { setVerifyPayloadInput(event.target.value); setVerifyResult(null); setVerifyFailure(null); }} rows={17} invalid={Boolean(verifyPayloadInput) && Boolean(verifyJsonError)} describedBy="verify-json-feedback" placeholder={'{\n  "credential": {},\n  "merkleProof": [],\n  "rootAttestation": {},\n  "rootSignature": ""\n}'}/><div className={`editor-feedback ${verifyJsonError ? "error" : verifyPayloadInput ? "" : "empty"}`} id="verify-json-feedback"><span className="feedback-dot"/>{verifyJsonError || (verifyPayloadInput ? "Proof bundle JSON is valid" : "Add a credential proof bundle to continue.")}<span className="credential-count">{verifyPayloadInput ? `${verifyPayloadInput.split("\n").length} lines` : "No payload"}</span></div></div>
          {isVerifying && <div className="verification-loading" role="status"><span className="spinner"/><div><strong>Verifying credential evidence</strong><span>Checking integrity, Merkle proof, signature, anchoring and revocation.</span></div></div>}
          <div className="form-footer"><div className="footer-hint"><Icon name="shield" size={15}/><span>Checks run against the configured verification API.</span></div><button className="primary-button" type="submit" disabled={isVerifying || !verifyPayloadInput.trim() || Boolean(verifyJsonError)}>{isVerifying ? <><span className="spinner"/> Verifying…</> : <>Verify credential <Icon name="scan" size={17}/></>}</button></div>
          {(verifyResult || verifyFailure) && <VerificationResult result={verifyResult} failure={verifyFailure} credentialHash={verifyResult?.credentialHash} copyState={copyState} onCopy={copyValue}/>}
        </form><aside className="side-stack"><section className="surface process-card verifier-guide"><div className="section-label">VERIFICATION SCOPE</div><h3>Evidence evaluated</h3><ul className="scope-list"><li><span className="scope-check"><Icon name="check" size={13}/></span><span><strong>Credential schema & dates</strong><small>Required fields and validity window</small></span></li><li><span className="scope-check"><Icon name="check" size={13}/></span><span><strong>Merkle inclusion</strong><small>Credential hash matches the proof</small></span></li><li><span className="scope-check"><Icon name="check" size={13}/></span><span><strong>Issuer signature</strong><small>Ed25519 attestation verification</small></span></li><li><span className="scope-check"><Icon name="check" size={13}/></span><span><strong>Anchor & revocation</strong><small>On-chain root and revocation status</small></span></li></ul></section><section className="surface notice-card"><span className="notice-icon"><Icon name="shield" size={17}/></span><div><strong>Result reflects API checks</strong><p>The verifier reports only the checks its configured backend can establish.</p></div></section></aside></div>}
      </main>
      <footer className="app-footer"><span>HashCred <span>·</span> Digital credential infrastructure</span><span>Merkle proofs <span className="footer-separator">·</span> Ed25519</span></footer>
    </div>

    {confirmRevoke && <div className="modal-backdrop" role="presentation"><section className="confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="revoke-title"><span className="dialog-icon"><Icon name="alert" size={21}/></span><div className="section-label">IRREVERSIBLE ACTION</div><h2 id="revoke-title">Revoke {confirmRevoke.credentialId}?</h2><p>This submits the credential hash to the backend revocation registry. The credential will be marked revoked and this action cannot be undone.</p><div className="modal-value"><span>Credential hash</span><code>{confirmRevoke.credentialHash}</code></div>{systemHealth.state !== "connected" && <p className="review-warning">The backend API is unavailable. Revocation cannot be submitted until connectivity is restored.</p>}<div className="dialog-actions"><button className="secondary-button" onClick={() => setConfirmRevoke(null)}>Cancel</button><button className="danger-solid-button" onClick={handleRevoke} disabled={systemHealth.state !== "connected"}>{systemHealth.state === "connected" ? "Confirm revocation" : "API unavailable"}</button></div></section></div>}
    {detailBundle && <div className="modal-backdrop" role="presentation"><section className="credential-detail-dialog" role="dialog" aria-modal="true" aria-labelledby="detail-title"><div className="detail-dialog-header"><div><div className="section-label">CREDENTIAL DETAIL</div><h2 id="detail-title">{detailBundle.credential?.credentialSubject?.program || detailBundle.credential?.id || "Credential bundle"}</h2><p>Complete credential and proof metadata from the selected bundle.</p></div><button className="icon-button" onClick={() => setDetailBundle(null)} aria-label="Close credential details"><Icon name="close" size={16}/></button></div><div className="detail-dialog-body">
      <div className="detail-summary-grid"><div><span>Credential ID</span><strong>{detailBundle.credential?.id || "Not supplied"}</strong><button className="copy-mini" disabled={!detailBundle.credential?.id} onClick={() => copyValue(detailBundle.credential.id, "detail-id")}><Icon name={copyState === "detail-id" ? "check" : "copy"} size={13}/></button></div><div><span>Credential hash</span><strong className="mono">{short(detailBundle.credentialHash, 18, 12)}</strong><button className="copy-mini" disabled={!detailBundle.credentialHash} onClick={() => copyValue(detailBundle.credentialHash, "detail-hash")}><Icon name={copyState === "detail-hash" ? "check" : "copy"} size={13}/></button></div><div><span>Merkle root</span><strong className="mono">{short(detailBundle.rootAttestation?.merkleRoot, 18, 12)}</strong><button className="copy-mini" disabled={!detailBundle.rootAttestation?.merkleRoot} onClick={() => copyValue(detailBundle.rootAttestation.merkleRoot, "detail-root")}><Icon name={copyState === "detail-root" ? "check" : "copy"} size={13}/></button></div><div><span>Proof nodes</span><strong>{Array.isArray(detailBundle.merkleProof) ? detailBundle.merkleProof.length : 0}</strong></div></div>
      <div className="detail-section"><div className="detail-section-heading"><strong>Credential information</strong><span>Complete credential object</span></div><pre>{JSON.stringify(detailBundle.credential || {}, null, 2)}</pre></div>
      <div className="detail-section"><div className="detail-section-heading"><strong>Proof metadata</strong><span>Root attestation and inclusion proof</span></div><dl className="proof-metadata"><div><dt>Batch ID</dt><dd>{detailBundle.rootAttestation?.batchId || "Not supplied"}</dd></div><div><dt>Issuer</dt><dd>{detailBundle.rootAttestation?.issuer || detailBundle.credential?.issuer || "Not supplied"}</dd></div><div><dt>Issued at</dt><dd>{detailBundle.rootAttestation?.issuedAt ? formatDate(detailBundle.rootAttestation.issuedAt) : "Not supplied"}</dd></div><div><dt>Leaf index</dt><dd>{detailBundle.leafIndex ?? "Not supplied"}</dd></div><div><dt>Proof nodes</dt><dd>{Array.isArray(detailBundle.merkleProof) ? detailBundle.merkleProof.length : 0}</dd></div><div><dt>Signature</dt><dd>{detailBundle.rootSignature ? short(detailBundle.rootSignature, 22, 14) : "Not supplied"}</dd></div></dl><pre>{JSON.stringify(detailBundle.merkleProof || [], null, 2)}</pre></div>
      <div className="detail-section"><div className="detail-section-heading"><strong>Complete proof bundle</strong><span>Read-only JSON</span></div><pre>{JSON.stringify(detailBundle, null, 2)}</pre></div>
    </div><div className="detail-dialog-footer"><span>All bundle data shown is the stored local record.</span><button className="secondary-button" onClick={() => setDetailBundle(null)}>Close</button></div></section></div>}
    {confirmIssue && <div className="modal-backdrop" role="presentation"><section className="confirm-dialog issue-dialog" role="dialog" aria-modal="true" aria-labelledby="issue-title"><span className="dialog-icon issue"><Icon name="shield" size={21}/></span><div className="section-label">FINAL REVIEW</div><h2 id="issue-title">Review credential batch</h2><p>Issuing publishes a signed root to the anchor registry. This cannot be undone.</p><dl className="review-list"><div><dt>Batch identifier</dt><dd className="mono">{batchId}</dd></div><div><dt>Credentials</dt><dd>{parsedCredentials.count || 0}</dd></div><div><dt>Recipients</dt><dd>{parsedCredentials.recipients?.length || 0} unique</dd></div><div><dt>Issuer identifiers</dt><dd>{parsedCredentials.issuers?.length ? parsedCredentials.issuers.join(", ") : "Provided per credential"}</dd></div><div><dt>Credential IDs</dt><dd>{parsedCredentials.ids?.length ? parsedCredentials.ids.join(", ") : "Not provided"}</dd></div><div><dt>Anchor registry</dt><dd className={anchorReady ? "review-ready" : "review-blocked"}>{anchorReady ? "Available · signer authorized" : "Not ready"}</dd></div></dl>{!anchorReady && <p className="review-warning">Anchoring readiness has not been confirmed. Resolve the registry status above before issuing.</p>}<div className="dialog-actions"><button className="secondary-button" onClick={() => setConfirmIssue(false)}>Back to edit</button><button className="primary-button" onClick={issueBatch} disabled={isLoading || !anchorReady}>{isLoading ? <><span className="spinner"/> Issuing…</> : anchorReady ? "Confirm and issue" : "Anchoring unavailable"}</button></div></section></div>}
  </div>;
}
