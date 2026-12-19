// What Neural Link offers, for the dashboard. tests/mcp.test.ts keeps it equal to the server.

export const NEURAL_TOOLS: { group: string; tools: string[] }[] = [
  { group: 'Персонаж', tools: ['get_character_profile', 'get_character_skills', 'get_skill_queue', 'get_character_assets', 'get_character_wallet'] },
  { group: 'Фінанси', tools: ['get_wallet_summary', 'get_wallet_transactions', 'get_financial_performance', 'get_trading_portfolio', 'get_active_market_orders', 'get_order_competition', 'get_realized_profit', 'get_capital_exposure', 'get_omega_progress', 'get_trade_cycles', 'get_activity_results', 'get_inventory_reconciliation'] },
  { group: 'Ринок', tools: ['search_market_items', 'get_item_market_data', 'get_market_history', 'discover_market_opportunities', 'analyze_trading_opportunity', 'calculate_trading_profit', 'compare_market_items'] },
  { group: 'Розвідка', tools: ['lookup_exploration_site', 'lookup_wormhole', 'lookup_cosmic_signature', 'estimate_loot_value'] },
  { group: 'Руда', tools: ['get_ore_prices', 'compare_ore_profitability', 'calculate_mining_profitability', 'get_mining_ship_presets'] },
  { group: 'Газ', tools: ['get_gas_prices', 'compare_gas_profitability', 'lookup_gas_site', 'calculate_gas_profitability'] },
  { group: 'Промисловість', tools: ['get_blueprint_data', 'calculate_manufacturing_profit', 'discover_manufacturing_opportunities', 'compare_buy_vs_build', 'get_production_chain', 'calculate_refining_profit', 'compare_planetary_commodities', 'analyze_invention', 'analyze_reaction_profitability', 'analyze_logistics', 'compare_trade_hubs'] },
  { group: 'Клон і флот', tools: ['get_clone_transition_report', 'get_alpha_skill_restrictions', 'get_skill_queue_analysis', 'get_fleet_overview', 'get_ship_fitting', 'get_ship_refit_candidates', 'get_omega_status'] },
  { group: 'Капітал і знімок', tools: ['get_capital_breakdown', 'get_trading_experiments', 'get_snapshot_metadata'] },
  { group: 'Місії', tools: ['search_missions', 'get_mission_briefing', 'find_agents', 'get_mission_access', 'get_mission_preparation', 'get_mission_journal', 'get_mission_performance'] },
  { group: 'Операції', tools: ['get_operations_journal', 'compare_activity_performance', 'get_operational_statistics', 'get_activity_profitability'] },
];

export const NEURAL_PROMPTS = [
  'daily_financial_review', 'weekly_financial_review', 'trading_portfolio_audit', 'market_opportunity_discovery', 'mining_profitability_review',
  'gas_profitability_review', 'omega_funding_strategy', 'operational_efficiency_review', 'risk_assessment', 'capital_allocation_review', 'mission_preparation',
];

/** Client configuration for a local stdio server. Paths are the player's own and only shown to them. */
export function clientConfig(serverPath: string, snapshotPath: string): string {
  return JSON.stringify({ mcpServers: { nexora: { command: 'node', args: [serverPath, '--snapshot', snapshotPath] } } }, null, 2);
}
