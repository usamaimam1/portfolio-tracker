-- Event ID alone is not unique: CDC statements often repeat the same event for
-- separate lots/amounts. Dedupe on event + payment date + net amount instead.

drop index if exists dividends_user_event_id_uidx;

create unique index if not exists dividends_user_event_payment_amount_uidx
  on dividends (user_id, event_id, payment_date, amount)
  where event_id is not null;
