-- Custom remainder hold flags live in portfolio_settings.rules jsonb:
-- custom_rest_should_hold: { "SYMBOL": true|false }  (false → 0% preferred target)

comment on column portfolio_settings.rules is
  'Per-index rules: top_n_count, top_n_budget_pct, enabled, rest_distribution, custom_rest_weights, custom_rest_should_hold';
