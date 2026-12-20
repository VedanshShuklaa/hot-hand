/** The coins a duel can be about: the most traded ones that MagicBlock's oracle has a price for. */
export interface Coin {
  symbol: string
  name: string
  /** The oracle account with its price in US dollars. */
  feed: string
}

/** In the order the on-chain program knows them. */
export const COINS: readonly Coin[] = [
  { symbol: 'SOL', name: 'Solana', feed: 'ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu' },
  { symbol: 'BTC', name: 'Bitcoin', feed: '71wtTRDY8Gxgw56bXFt2oc6qeAbTxzStdNiC425Z51sr' },
  { symbol: 'ETH', name: 'Ethereum', feed: '5vaYr1hpv8yrSpu8w3K95x22byYxUJCCNCSYJtqVWPvG' },
  { symbol: 'XRP', name: 'XRP', feed: '6ghNHfjf5YP1aKtpAfdHK1KrtKEm5Ww6SaDffDTxf5xX' },
  { symbol: 'BNB', name: 'BNB', feed: 'BYcDWZKZcGo8y3252xkK9ZrLoRoeMFaixWD6SoeW12fs' },
]

/** Stands for "any of them": the rollup's randomness decides when both players are there. */
export const RANDOM_COIN = 255
