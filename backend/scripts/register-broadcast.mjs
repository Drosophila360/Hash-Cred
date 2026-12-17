import { JsonRpcProvider, FetchRequest } from "ethers";
import { discoverDeployment, getDeploymentPaths, registerDeployment } from "../src/registry/deploymentRegistry.js";

const rpcUrl = process.env.RPC_URL || process.env.SEPOLIA_RPC_URL;
if (!rpcUrl) throw new Error("Set RPC_URL or SEPOLIA_RPC_URL before registering a Foundry broadcast");
const request = new FetchRequest(rpcUrl);
request.timeout = 10_000;
const provider = new JsonRpcProvider(request);
const selection = await discoverDeployment({ provider, signerAddress: process.env.SEPOLIA_SENDER || undefined, configuredAddress: null });
if (!selection.deployment || !selection.validation) throw new Error("No successful and compatible AnchorRegistry deployment was found in Foundry broadcast records for the RPC chain");
const result = await registerDeployment({ provider, deployment: { ...selection.deployment, networkName: process.env.HASHCRED_REGISTER_NETWORK_NAME || selection.deployment.networkName }, validation: selection.validation, paths: getDeploymentPaths(), sourceCommit: process.env.GITHUB_SHA || "operator-deployment" });
console.log(`Registered AnchorRegistry ${result.manifest.contractAddress} on chain ${result.manifest.chainId} at ${result.manifestPath}`);
