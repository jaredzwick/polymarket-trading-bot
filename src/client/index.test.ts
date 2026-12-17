import { test, expect } from "bun:test";
import { Chain } from "@polymarket/clob-client";
import { BuilderType } from "@polymarket/builder-signing-sdk";
import {
  MockPolymarketClient,
  PolymarketClient,
  buildOptionalBuilderConfig,
  validateBuilderSigningUrl,
} from "./index";
import { createBot } from "../bot/factory";
import { Side } from "../types";

test("MockPolymarketClient places and tracks orders", async () => {
  const client = new MockPolymarketClient();

  const result = await client.placeOrder({
    tokenId: "token-1",
    side: Side.BUY,
    price: 0.5,
    size: 10,
    type: "GTC" as any,
  });

  expect(result.success).toBe(true);
  expect(result.orderId).toBeDefined();

  const orders = await client.getOpenOrders();
  expect(orders.length).toBe(1);
  expect(orders[0].tokenId).toBe("token-1");
});

test("MockPolymarketClient cancels orders", async () => {
  const client = new MockPolymarketClient();

  const result = await client.placeOrder({
    tokenId: "token-1",
    side: Side.BUY,
    price: 0.5,
    size: 10,
    type: "GTC" as any,
  });

  const cancelled = await client.cancelOrder(result.orderId!);
  expect(cancelled).toBe(true);

  const orders = await client.getOpenOrders();
  expect(orders.length).toBe(0);
});

test("MockPolymarketClient provides orderbook", async () => {
  const client = new MockPolymarketClient();

  const orderBook = await client.getOrderBook("token-1");

  expect(orderBook.tokenId).toBe("token-1");
  expect(orderBook.bids.length).toBeGreaterThan(0);
  expect(orderBook.asks.length).toBeGreaterThan(0);
  expect(orderBook.midPrice).toBe(0.5);
});

test("MockPolymarketClient cancels all orders", async () => {
  const client = new MockPolymarketClient();

  await client.placeOrder({ tokenId: "t1", side: Side.BUY, price: 0.5, size: 10, type: "GTC" as any });
  await client.placeOrder({ tokenId: "t2", side: Side.SELL, price: 0.6, size: 10, type: "GTC" as any });

  await client.cancelAllOrders();

  const orders = await client.getOpenOrders();
  expect(orders.length).toBe(0);
});

test("MockPolymarketClient provides balances", async () => {
  const client = new MockPolymarketClient();

  const balances = await client.getBalances();

  expect(balances.collateral).toBe(10000);
  expect(balances.allowance).toBe(10000);
});

const DUMMY_PRIVATE_KEY =
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

interface InnerClobView {
  builderConfig?: unknown;
  canBuilderAuth(): boolean;
}

function getInnerClob(client: PolymarketClient): InnerClobView {
  return (client as unknown as { client: InnerClobView }).client;
}

test("buildOptionalBuilderConfig defaults to undefined and leaves builder auth disabled", () => {
  expect(buildOptionalBuilderConfig(undefined)).toBeUndefined();
  expect(buildOptionalBuilderConfig({})).toBeUndefined();
  expect(
    buildOptionalBuilderConfig({
      builderSigningUrl: "  ",
      builderSigningToken: "",
      builderApiKey: "",
    })
  ).toBeUndefined();

  const client = new PolymarketClient(
    "https://clob.polymarket.com",
    Chain.POLYGON,
    DUMMY_PRIVATE_KEY
  );
  const inner = getInnerClob(client);
  expect(inner.builderConfig).toBeUndefined();
  expect(inner.canBuilderAuth()).toBe(false);
});

test("buildOptionalBuilderConfig accepts https and loopback remote URLs and attaches to ClobClient", () => {
  for (const validUrl of [
    "https://signer.example.test/sign",
    "http://127.0.0.1:8787/sign",
    "http://localhost:8787/sign",
    "http://[::1]:8787/sign",
  ]) {
    expect(validateBuilderSigningUrl(validUrl)).toBe(validUrl);
    const cfg = buildOptionalBuilderConfig({
      builderSigningUrl: `  ${validUrl}  `,
      builderSigningToken: "tok-123",
    });
    expect(cfg).toBeDefined();
    expect(cfg?.isValid()).toBe(true);
    expect(cfg?.getBuilderType()).toBe(BuilderType.REMOTE);
    expect(cfg?.remoteBuilderConfig?.url).toBe(validUrl);
    expect(cfg?.remoteBuilderConfig?.token).toBe("tok-123");

    const client = new PolymarketClient(
      "https://clob.polymarket.com",
      Chain.POLYGON,
      DUMMY_PRIVATE_KEY,
      undefined,
      undefined,
      cfg
    );
    const inner = getInnerClob(client);
    expect(inner.builderConfig).toBe(cfg);
    expect(inner.canBuilderAuth()).toBe(true);
  }

  const noToken = buildOptionalBuilderConfig({
    builderSigningUrl: "https://signer.example.test/sign",
  });
  expect(noToken?.remoteBuilderConfig?.token).toBeUndefined();
});

test("buildOptionalBuilderConfig rejects unsafe URLs, orphan token, and incomplete local creds", () => {
  for (const badUrl of [
    "http://example.com/sign",
    "file:///tmp/sign",
    "https://user:pass@signer.example.test/sign",
    "not-a-url",
  ]) {
    expect(() => buildOptionalBuilderConfig({ builderSigningUrl: badUrl })).toThrow();
  }

  expect(() => buildOptionalBuilderConfig({ builderSigningToken: "orphan-token" })).toThrow(
    /POLYMARKET_BUILDER_SIGNING_URL/
  );
  expect(() =>
    buildOptionalBuilderConfig({
      builderApiKey: "key",
      builderApiSecret: "secret",
    })
  ).toThrow(/POLYMARKET_BUILDER_API_PASSPHRASE/);
});

test("buildOptionalBuilderConfig attaches complete local Builder credentials", () => {
  const cfg = buildOptionalBuilderConfig({
    builderApiKey: "builder-key",
    builderApiSecret: "c2VjcmV0",
    builderApiPassphrase: "pass",
  });
  expect(cfg).toBeDefined();
  expect(cfg?.isValid()).toBe(true);
  expect(cfg?.getBuilderType()).toBe(BuilderType.LOCAL);

  const client = new PolymarketClient(
    "https://clob.polymarket.com",
    Chain.POLYGON,
    DUMMY_PRIVATE_KEY,
    undefined,
    undefined,
    cfg
  );
  expect(getInnerClob(client).canBuilderAuth()).toBe(true);
});

test("createBot ignores invalid builder URL in dryRun mode", () => {
  const instance = createBot({
    dryRun: true,
    strategies: ["market-maker"],
    builderSigningUrl: "http://invalid.example.com/sign",
  });
  expect(instance.deps.client).toBeInstanceOf(MockPolymarketClient);
  instance.deps.store.close();
});
