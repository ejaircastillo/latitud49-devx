import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { loadEnvFile } from "node:process";
import { pathToFileURL } from "node:url";
import type { FilePreprodLedger } from "./preprodLedger.js";
import type {
  LoadRuntime,
  PreprodPaymentRequest,
  PreprodRuntime,
  PreprodRuntimeStatus,
  PreprodUnsigned,
} from "./preprodService.js";
import type { PreprodSigner } from "../src/preprod/types.js";

const MIN_SETTLEMENT_LOVELACE = 72_000_000n;

type OffchainModules = {
  PreprodCardanoAdapter: new (input: Record<string, unknown>) => {
    connect(): Promise<{
      address: string;
      networkName: "preprod" | "mock";
      networkMagic: 1 | null;
    }>;
    buildSettlement(request: PreprodPaymentRequest): Promise<PreprodUnsigned>;
    submit(tx: { txId: string; cbor: string }): Promise<{
      txRef: string;
      status: "submitted";
    }>;
    confirm(txRef: string): Promise<{
      txRef: string;
      status: "confirmed" | "failed";
      blockHeight?: number;
    }>;
  };
  Treasury: new (input: Record<string, unknown>) => {
    fetchConfig(): Promise<{
      state: { current: { members: string[]; threshold: number } };
    }>;
    fetchWallet(): Promise<unknown>;
    balance(): Promise<bigint>;
  };
  collectSignatures(
    unsigned: PreprodUnsigned,
    ...witnesses: string[]
  ): Promise<{ txId: string; cbor: string }>;
  paymentKeyHashOf(address: string): string;
  createWalletFromEnv(env: Record<string, unknown>): Promise<{
    wallet: {
      getChangeAddress(): Promise<string>;
      signTx(cbor: string, partial?: boolean, returnFull?: boolean): Promise<string>;
    };
    provider: unknown;
  }>;
};

export const createPreprodRuntime =
  (ledger: FilePreprodLedger): LoadRuntime =>
  async () => {
    loadPreprodEnv();
    const missing: string[] = [];
    const networkEnv = (process.env.CARDANO_NETWORK ?? "preprod").toLowerCase();

    if (networkEnv === "mainnet") {
      missing.push("CARDANO_NETWORK=mainnet no está permitido");
    } else if (networkEnv !== "preprod") {
      missing.push("CARDANO_NETWORK debe ser preprod");
    }

    const providerUrl =
      process.env.PREPROD_PROVIDER_URL?.trim() ||
      (process.env.DEMETER_API_KEY?.trim()
        ? `https://${process.env.DEMETER_API_KEY.trim()}.cardano-preprod.blockfrost-m1.demeter.run/api/v0`
        : "");
    if (!providerUrl) {
      missing.push("PREPROD_PROVIDER_URL o DEMETER_API_KEY");
    }

    const deploymentPath = process.env.PREPROD_TREASURY_DEPLOYMENT?.trim();
    if (!deploymentPath) {
      missing.push("PREPROD_TREASURY_DEPLOYMENT (JSON público de la tesorería)");
    }

    const producerMnemonic = process.env.PREPROD_WALLET_PRODUCER_MNEMONIC?.trim();
    const consigneeMnemonic = process.env.PREPROD_WALLET_CONSIGNEE_MNEMONIC?.trim();
    if (!producerMnemonic) missing.push("PREPROD_WALLET_PRODUCER_MNEMONIC");
    if (!consigneeMnemonic) missing.push("PREPROD_WALLET_CONSIGNEE_MNEMONIC");

    const recipient = process.env.PREPROD_RECIPIENT_ADDRESS?.trim() ?? "";
    if (!recipient) {
      missing.push("PREPROD_RECIPIENT_ADDRESS (addr_test1...)");
    } else if (recipient.startsWith("addr1")) {
      missing.push("PREPROD_RECIPIENT_ADDRESS no puede ser Mainnet");
    } else if (!recipient.startsWith("addr_test1")) {
      missing.push("PREPROD_RECIPIENT_ADDRESS debe ser una dirección de prueba");
    }

    const offchainDir = resolve(
      process.env.OFFCHAIN_DIR?.trim() || join(process.cwd(), "..", "off-chain"),
    );
    const distIndex = join(offchainDir, "dist", "index.js");
    const distNode = join(offchainDir, "dist", "node.js");
    if (!existsSync(distIndex) || !existsSync(distNode)) {
      missing.push("off-chain/dist del PR #2 (OFFCHAIN_DIR)");
    }

    if (missing.length > 0) {
      return { runtime: null, missing };
    }

    try {
      const [adapterModule, nodeModule, deploymentRaw] = await Promise.all([
        import(pathToFileURL(distIndex).href) as Promise<OffchainModules>,
        import(pathToFileURL(distNode).href) as Promise<OffchainModules>,
        readFile(
          isAbsolute(deploymentPath!) ? deploymentPath! : resolve(deploymentPath!),
          "utf8",
        ),
      ]);

      const providerConfig = { kind: "blockfrost", url: providerUrl };
      const baseEnv = {
        network: "preprod",
        networkId: 0 as const,
        provider: providerConfig,
      };
      const producer = await nodeModule.createWalletFromEnv({
        ...baseEnv,
        mnemonic: producerMnemonic!.split(/\s+/),
      });
      const consignee = await nodeModule.createWalletFromEnv({
        ...baseEnv,
        mnemonic: consigneeMnemonic!.split(/\s+/),
      });

      const producerAddress = await producer.wallet.getChangeAddress();
      const consigneeAddress = await consignee.wallet.getChangeAddress();
      const producerKeyHash = adapterModule.paymentKeyHashOf(producerAddress);
      const consigneeKeyHash = adapterModule.paymentKeyHashOf(consigneeAddress);
      const deployment = JSON.parse(deploymentRaw) as Record<string, unknown>;
      const treasury = new adapterModule.Treasury({
        provider: producer.provider,
        network: "preprod",
        deployment,
      });
      const adapter = new adapterModule.PreprodCardanoAdapter({
        provider: producer.provider,
        deployment,
        wallet: producer.wallet,
        signers: {
          advance: [producerKeyHash, consigneeKeyHash],
          settlement: [producerKeyHash, consigneeKeyHash],
        },
        treasury,
        ledger,
      });

      const runtime: PreprodRuntime = {
        async verifyNetwork() {
          try {
            const connected = await adapter.connect();
            const valid = connected.networkMagic === 1;
            return {
              network: {
                name: valid ? "preprod" : null,
                magic: valid ? 1 : null,
                valid,
              },
              message: valid
                ? "Red Preprod verificada (magic 1)."
                : "La red observada no es Preprod (magic 1).",
            };
          } catch (error) {
            return {
              network: { name: null, magic: null, valid: false },
              message: `No se pudo verificar Preprod: ${
                error instanceof Error ? error.message : String(error)
              }`,
            };
          }
        },

        async status(): Promise<PreprodRuntimeStatus> {
          const network = await runtime.verifyNetwork();
          if (!network.network.valid) {
            return {
              missing: [],
              network: network.network,
              treasury: null,
              recipient,
              message: network.message,
            };
          }

          try {
            const config = await treasury.fetchConfig();
            const wallet = await treasury.fetchWallet();
            const balance = await treasury.balance();
            const current = config.state.current;
            const members = [...current.members];
            const memberSet = new Set(members);
            const membersOk =
              memberSet.has(producerKeyHash) && memberSet.has(consigneeKeyHash);
            const thresholdOk =
              Number.isInteger(current.threshold) &&
              current.threshold >= 1 &&
              current.threshold <= 2;
            const funded = balance >= MIN_SETTLEMENT_LOVELACE;

            return {
              missing: [],
              network: network.network,
              treasury: {
                active: membersOk && thresholdOk && funded,
                address:
                  (wallet as { output?: { address?: string } })?.output
                    ?.address ?? null,
                balanceTAda: (Number(balance) / 1_000_000).toFixed(6),
                threshold: current.threshold,
                members,
              },
              recipient,
              message: !membersOk
                ? "Las billeteras configuradas no son ambas miembros de la tesorería."
                : !thresholdOk
                  ? "La tesorería exige más de dos firmas; esta UI solo pide dos."
                  : !funded
                    ? `La tesorería no tiene al menos 72 tADA para la liquidación de 70 tADA.`
                    : "Preprod validada: red magic 1 y tesorería activa.",
            };
          } catch (error) {
            return {
              missing: [],
              network: network.network,
              treasury: null,
              recipient,
              message: `Red Preprod válida, pero la tesorería no está disponible: ${
                error instanceof Error ? error.message : String(error)
              }`,
            };
          }
        },

        buildSettlement(request) {
          return adapter.buildSettlement(request);
        },

        async sign(signer: PreprodSigner, cbor: string) {
          const wallet = signer === "producer" ? producer.wallet : consignee.wallet;
          const address = await wallet.getChangeAddress();
          const witness = await wallet.signTx(cbor, true, false);
          return {
            keyHash: adapterModule.paymentKeyHashOf(address),
            witness,
          };
        },

        async submit(unsigned, witnesses) {
          const signed = await adapterModule.collectSignatures(
            unsigned,
            ...witnesses,
          );
          return adapter.submit(signed);
        },

        async confirm(txRef) {
          try {
            const result = await adapter.confirm(txRef);
            return result;
          } catch (error) {
            if (
              typeof error === "object" &&
              error !== null &&
              (error as { name?: unknown }).name === "AdapterError" &&
              (error as { code?: unknown }).code === "PENDING"
            ) {
              return { txRef, status: "pending" as const };
            }
            throw error;
          }
        },
      };

      return { runtime, missing: [] };
    } catch (error) {
      return {
        runtime: null,
        missing,
        message: `No se pudo inicializar Preprod: ${
          error instanceof Error ? error.message : String(error)
        }`,
      };
    }
  };

export function loadPreprodEnv() {
  const envFile =
    process.env.PREPROD_ENV_FILE?.trim() ||
    resolve(process.cwd(), ".env.local");
  try {
    loadEnvFile(envFile);
  } catch {
    // A missing or malformed local env file is reported through the missing
    // configuration list, not by crashing the bridge.
  }
}
