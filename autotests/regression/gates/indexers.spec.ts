import { expect, test } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BlockNotFoundError } from "viem";

import { readRegressionIndexers } from "../fixtures/deploymentConfig";
import { productionChains, publicClient, readProductionEndpoints } from "../fixtures/productionChains";

const MAX_INDEXER_LAG_SECONDS = 30 * 60;
const { source, endpoints } = readRegressionIndexers();

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const qaStartRoot = process.env.REGRESSION_QA_START_ROOT;

// The public RPC balances requests across nodes, and the one answering can trail the indexer by a few blocks.
async function getIndexedBlock(chainId: number, blockNumber: bigint) {
  const client = publicClient(chainId);
  for (let attempt = 1; ; attempt++) {
    try {
      return await client.getBlock({ blockNumber });
    } catch (error) {
      if (!(error instanceof BlockNotFoundError) || attempt === 10) throw error;
      await new Promise((resolve) => setTimeout(resolve, 2_000));
    }
  }
}

if (qaStartRoot) {
  test("0.01 indexer config is unchanged since the QA pass started", async ({}, testInfo) => {
    const started = readFileSync(join(qaStartRoot, "src/config/indexers.ts"), "utf8");
    await testInfo.attach("indexer-config-hashes", {
      body: JSON.stringify({ qaStart: sha256(started), shipping: sha256(source) }),
      contentType: "application/json",
    });
    expect(source, "src/config/indexers.ts changed since the QA pass; rerun the history and stats checks").toBe(
      started
    );
  });
}

test("0.03 every production chain has an Envio indexer", () => {
  expect(
    productionChains.filter(({ configKey }) => !endpoints.has(configKey)).map(({ configKey }) => configKey)
  ).toEqual([]);
});

for (const { keys, url } of readProductionEndpoints().filter(({ file }) => file === "src/config/indexers.ts")) {
  const [, configKey] = keys;
  test(`0.02 0.03 0.04 ${configKey} indexer is the promoted Envio deployment, answers and is within 30 minutes of the chain head`, async ({
    request,
  }, testInfo) => {
    // The dedicated host serves whichever deployment is promoted; indexer.hyperindex.xyz/<commit>/ pins one.
    const { protocol, hostname, pathname } = new URL(url);
    expect([protocol, pathname]).toEqual(["https:", "/v1/graphql"]);
    expect(hostname).toMatch(/\.dedicated\.hyperindex\.xyz$/);
    const chain = productionChains.find((chain) => chain.configKey === configKey)!;
    const response = await request.post(url, {
      data: {
        query: "query($chainId: Int!) { squidStatus(chainId: $chainId) { height } }",
        variables: { chainId: chain.id },
      },
      maxRedirects: 0,
      timeout: 20_000,
    });
    expect(response.status(), `${url} returned HTTP ${response.status()}`).toBe(200);
    const body = await response.json();
    expect(body.errors, "GraphQL errors inside HTTP 200 are failures").toBeUndefined();
    const block = await getIndexedBlock(chain.id, BigInt(body.data.squidStatus.height));
    const lag = Math.round(Date.now() / 1000 - Number(block.timestamp));
    await testInfo.attach("indexer-freshness", {
      body: JSON.stringify({ url, response: body.data, lagSeconds: lag }),
      contentType: "application/json",
    });
    expect(lag).toBeLessThan(MAX_INDEXER_LAG_SECONDS);
  });
}
