import type { Thesis } from "./premise";

/**
 * Preset theses for the landing page. Their premises are pre-parsed (as if a user had
 * confirmed the LLM's proposal) so judges can run them instantly with no LLM call.
 * Evaluation and replay are always live against CMC.
 */
export interface Preset {
  slug: string;
  title: string;
  blurb: string;
  thesis: Thesis;
}

export const PRESETS: Preset[] = [
  {
    slug: "sol",
    title: "SOL: alt-season bet",
    blurb: "Alts gaining on BTC, Solana DEX activity, no euphoria.",
    thesis: {
      asset: "SOL",
      text: "I hold SOL because alts are gaining on BTC, Solana DEX volume is growing, and the market isn't in extreme greed.",
      premises: [
        {
          id: "alts-vs-btc",
          label: "Alts are gaining on BTC",
          metric: "btc_dominance",
          comparator: "<",
          threshold: 57,
          rationale: "Falling BTC dominance is the market-wide signal that capital is rotating into alts.",
        },
        {
          id: "sol-dex-volume",
          label: "Solana DEX volume is growing",
          metric: "dex_volume_24h",
          network: "solana",
          dex: "raydium",
          comparator: ">",
          threshold: 5_000_000,
          rationale: "Raydium's top-100 pairs are a direct read of Solana on-chain trading activity.",
        },
        {
          id: "no-extreme-greed",
          label: "The market isn't in extreme greed",
          metric: "fear_greed",
          comparator: "<",
          threshold: 75,
          rationale: "CMC Fear & Greed of 75+ is classified as extreme greed.",
        },
      ],
    },
  },
  {
    slug: "eth-btc",
    title: "ETH over BTC",
    blurb: "ETH outperforming, liquid, and not inflating.",
    thesis: {
      asset: "ETH",
      text: "I hold ETH instead of BTC because ETH has been outperforming BTC over the past month, it trades with healthy liquidity, and its supply isn't inflating.",
      premises: [
        {
          id: "eth-beats-btc",
          label: "ETH has been outperforming BTC this month",
          metric: "price_change_vs_btc",
          asset: "ETH",
          window_days: 30,
          comparator: ">",
          threshold: 0,
          rationale: "The ETH/BTC ratio rising over 30 days is the definition of outperforming BTC.",
        },
        {
          id: "eth-liquid",
          label: "ETH trades with healthy liquidity",
          metric: "liquidity_ratio",
          asset: "ETH",
          comparator: ">",
          threshold: 1,
          rationale: "Daily volume above 1% of market cap indicates an actively traded, liquid asset.",
        },
        {
          id: "eth-supply",
          label: "ETH supply isn't inflating",
          metric: "supply_dilution",
          asset: "ETH",
          window_days: 30,
          comparator: "<",
          threshold: 0.5,
          rationale: "Circulating supply growing less than 0.5% a month means negligible dilution.",
        },
      ],
    },
  },
  {
    slug: "paxg",
    title: "PAXG: gold hedge (RWA)",
    blurb: "Fearful market, shrinking crypto cap, gold beating BTC.",
    thesis: {
      asset: "PAXG",
      text: "I hold PAXG as a hedge: crypto sentiment is fearful, the overall crypto market is shrinking, gold is beating BTC, and PAXG keeps pace with other tokenized gold.",
      premises: [
        {
          id: "fearful",
          label: "Crypto sentiment is fearful",
          metric: "fear_greed",
          comparator: "<",
          threshold: 40,
          rationale: "Fear & Greed below 40 is fear territory, where a hedge earns its keep.",
        },
        {
          id: "market-shrinking",
          label: "The overall crypto market is shrinking",
          metric: "total_market_cap_change",
          window_days: 30,
          comparator: "<",
          threshold: 0,
          rationale: "A falling 30-day total market cap is a shrinking market.",
        },
        {
          id: "gold-beats-btc",
          label: "Gold is beating BTC",
          metric: "price_change_vs_btc",
          asset: "PAXG",
          window_days: 30,
          comparator: ">",
          threshold: 0,
          rationale: "PAXG tracks gold, so a rising PAXG/BTC ratio means gold is outperforming BTC.",
        },
        {
          id: "keeps-pace",
          label: "PAXG keeps pace with other tokenized gold",
          metric: "asset_vs_category",
          asset: "PAXG",
          category: "Tokenized Gold",
          window_days: 7,
          comparator: ">",
          threshold: -1,
          rationale: "PAXG should not lag the market-cap-weighted Tokenized Gold category by more than 1pp a week.",
        },
      ],
    },
  },
];

export function getPreset(slug: string): Preset | undefined {
  return PRESETS.find((p) => p.slug === slug);
}
