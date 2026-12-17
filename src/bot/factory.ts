import { Chain } from "@polymarket/clob-client";
import { PolymarketClient, MockPolymarketClient, type IPolymarketClient } from "../client";
import { buildOptionalBuilderConfig } from "../client/builderConfig";
import { EventBus } from "../core/events";
import { Logger } from "../core/logger";
import { SQLiteStore } from "../core/store";
import { MarketDataService } from "../services/market-data";
import { OrderManager } from "../services/order-manager";
import { RiskManager } from "../services/risk-manager";
import { GammaService } from "../services/gamma";
import { TradingBot, type BotDependencies } from "./engine";
import {
  MarketMakerStrategy,
  MomentumStrategy,
  MeanReversionStrategy,
  BregmanArbStrategy,
  type StrategyContext,
} from "../strategies";
import { Events, type BotConfig, type RiskLimits, type MarketGroup } from "../types";

const DEFAULT_RISK_LIMITS: RiskLimits = {
  maxPositionSize: 100,
  maxTotalExposure: 1000,
  maxLossPerTrade: 10,
  maxDailyLoss: 50,
  maxOpenOrders: 10,
};

export interface BotInstance {
  bot: TradingBot;
  gamma?: GammaService;
  deps: BotDependencies;
}

export function createBot(config: Partial<BotConfig> = {}): BotInstance {
  if (!config.strategies || config.strategies.length === 0) {
    throw new Error("At least one strategy must be specified in the config, specify with STRATEGIES env var (e.g. STRATEGIES=market-maker,momentum)");
  }
  const fullConfig: BotConfig = {
    host: config.host ?? "https://clob.polymarket.com",
    chainId: config.chainId ?? Chain.POLYGON,
    privateKey: config.privateKey ?? "",
    apiKey: config.apiKey,
    apiSecret: config.apiSecret,
    apiPassphrase: config.apiPassphrase,
    builderSigningUrl: config.builderSigningUrl,
    builderSigningToken: config.builderSigningToken,
    builderApiKey: config.builderApiKey,
    builderApiSecret: config.builderApiSecret,
    builderApiPassphrase: config.builderApiPassphrase,
    riskLimits: { ...DEFAULT_RISK_LIMITS, ...config.riskLimits },
    strategies: config.strategies ?? ["market-maker"],
    dryRun: config.dryRun ?? true,
  };

  const logger = new Logger(fullConfig.dryRun ? "debug" : "info");
  const events = new EventBus();
  const store = new SQLiteStore(fullConfig.dryRun ? ":memory:" : "bot.db");

  let client: IPolymarketClient;
  if (fullConfig.dryRun || !fullConfig.privateKey) {
    client = new MockPolymarketClient();
    logger.info("Using mock client (dry run mode)");
  } else {
    const builderConfig = buildOptionalBuilderConfig(fullConfig);
    client = new PolymarketClient(
      fullConfig.host,
      fullConfig.chainId as Chain,
      fullConfig.privateKey,
      fullConfig.apiKey && fullConfig.apiSecret && fullConfig.apiPassphrase
        ? { key: fullConfig.apiKey, secret: fullConfig.apiSecret, passphrase: fullConfig.apiPassphrase }
        : undefined,
      logger,
      builderConfig
    );
  }

  const riskManager = new RiskManager(fullConfig.riskLimits, store, events, logger);
  const marketData = new MarketDataService(client, events, logger);
  const orderManager = new OrderManager(client, store, events, logger, riskManager, fullConfig.dryRun);

  const deps: BotDependencies = {
    client,
    events,
    store,
    logger,
    marketData,
    orderManager,
    riskManager,
  };

  const bot = new TradingBot(deps, fullConfig);

  // Register strategies
  const strategyCtx: StrategyContext = {
    marketData,
    orderManager,
    events,
    logger,
  };

  let gamma: GammaService | undefined;

  for (const strategyName of fullConfig.strategies) {
    switch (strategyName) {
      case "market-maker":
        bot.registerStrategy(new MarketMakerStrategy(strategyCtx));
        break;
      case "momentum":
        bot.registerStrategy(new MomentumStrategy(strategyCtx));
        break;
      case "mean-reversion":
        bot.registerStrategy(new MeanReversionStrategy(strategyCtx));
        break;
      case "bregman-arb": {
        const bregmanStrategy = new BregmanArbStrategy(strategyCtx, []);
        bot.registerStrategy(bregmanStrategy);

        gamma = new GammaService(events, logger, fullConfig.gamma);
        events.on(Events.MARKET_GROUPS_UPDATED, (event) => {
          const { groups } = event.data as { groups: MarketGroup[] };
          bregmanStrategy.updateMarketGroups(groups);
          const allTokenIds = groups.flatMap((g) => g.tokenIds);
          bot.addTokens(allTokenIds);
        });
        break;
      }
      default:
        logger.warn("Unknown strategy", { name: strategyName });
    }
  }

  return { bot, gamma, deps };
}

export function loadConfigFromEnv(): Partial<BotConfig> {
  return {
    host: process.env.POLYMARKET_HOST,
    chainId: process.env.POLYMARKET_CHAIN_ID ? parseInt(process.env.POLYMARKET_CHAIN_ID) : undefined,
    privateKey: process.env.PRIVATE_KEY,
    apiKey: process.env.POLYMARKET_API_KEY,
    apiSecret: process.env.POLYMARKET_API_SECRET,
    apiPassphrase: process.env.POLYMARKET_API_PASSPHRASE,
    builderSigningUrl:
      process.env.POLYMARKET_BUILDER_SIGNING_URL ??
      process.env.POLY_BUILDER_SIGNING_URL ??
      process.env.POLY_BUILDER_REMOTE_URL,
    builderSigningToken:
      process.env.POLYMARKET_BUILDER_SIGNING_TOKEN ??
      process.env.POLY_BUILDER_SIGNING_TOKEN ??
      process.env.POLY_BUILDER_REMOTE_TOKEN,
    builderApiKey: process.env.POLYMARKET_BUILDER_API_KEY ?? process.env.POLY_BUILDER_API_KEY,
    builderApiSecret:
      process.env.POLYMARKET_BUILDER_API_SECRET ?? process.env.POLY_BUILDER_API_SECRET,
    builderApiPassphrase:
      process.env.POLYMARKET_BUILDER_API_PASSPHRASE ?? process.env.POLY_BUILDER_API_PASSPHRASE,
    dryRun: process.env.DRY_RUN !== "false",
    strategies: process.env.STRATEGIES?.split(",") ?? undefined,
    gamma: {
      tags: process.env.GAMMA_TAGS?.split(","),
      refreshIntervalMs: process.env.GAMMA_REFRESH_INTERVAL ? parseInt(process.env.GAMMA_REFRESH_INTERVAL) : undefined,
      baseUrl: process.env.GAMMA_BASE_URL,
      limit: process.env.GAMMA_LIMIT ? parseInt(process.env.GAMMA_LIMIT) : undefined,
    },
    riskLimits: {
      maxPositionSize: process.env.MAX_POSITION_SIZE ? parseFloat(process.env.MAX_POSITION_SIZE) : undefined,
      maxTotalExposure: process.env.MAX_TOTAL_EXPOSURE ? parseFloat(process.env.MAX_TOTAL_EXPOSURE) : undefined,
      maxLossPerTrade: process.env.MAX_LOSS_PER_TRADE ? parseFloat(process.env.MAX_LOSS_PER_TRADE) : undefined,
      maxDailyLoss: process.env.MAX_DAILY_LOSS ? parseFloat(process.env.MAX_DAILY_LOSS) : undefined,
      maxOpenOrders: process.env.MAX_OPEN_ORDERS ? parseInt(process.env.MAX_OPEN_ORDERS) : undefined,
    } as RiskLimits,
  };
}
