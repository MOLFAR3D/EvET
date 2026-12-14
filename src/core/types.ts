export interface Hub {
  stationId: number;
  short: string;
  name: string;
  systemId: number;
  regionId: number;
  region: string;
  /** Jumps from each system of the region to the hub system. */
  jumps: Record<string, number>;
}

/** Raw order as ESI returns it. */
export interface EsiOrder {
  order_id: number;
  type_id: number;
  is_buy_order: boolean;
  price: number;
  volume_remain: number;
  volume_total: number;
  min_volume: number;
  location_id: number;
  system_id: number;
  range: string;
  issued: string;
  duration: number;
}

/** One price step: price, units, orders. */
export type Level = [price: number, volume: number, orders: number];

/** Aggregated market of one type for one station. */
export interface TypeBook {
  typeId: number;
  /** Buy orders that a seller standing in the station can fill, best first. */
  buys: Level[];
  /** Sell orders located in the station, best first. */
  sells: Level[];
  buyOrders: number;
  sellOrders: number;
  buyVolume: number;
  sellVolume: number;
  /** Orders placed or changed in the last 24 hours. */
  recentBuys: number;
  recentSells: number;
  /** Whole region, for comparison only. */
  regionBuyOrders: number;
  regionSellOrders: number;
}

export interface DataStamp {
  /** When this application received the data. */
  fetchedAt: number;
  /** When ESI generated it. */
  lastModified: number;
  /** When ESI promises newer data. */
  expires: number;
}

export interface BookEntry extends DataStamp {
  book: TypeBook;
}

export interface HistoryDay {
  date: string;
  average: number;
  highest: number;
  lowest: number;
  order_count: number;
  volume: number;
}

export interface HistoryEntry extends DataStamp {
  days: HistoryDay[];
}
