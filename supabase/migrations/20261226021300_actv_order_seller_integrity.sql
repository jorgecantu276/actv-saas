begin;

-- The event owner cannot change. Do not bind old receipts to the current
-- event mode: a historical order always keeps its original environment.
alter table actv_payments.events add constraint actv_event_seller unique(event_id,organizer_id);
alter table actv_payments.accounts add constraint actv_stripe_seller unique(organizer_id,live_mode,account_id);

-- The Mercado Pago collector already has its own three-column seller FK.
-- Cash has no provider account. MATCH SIMPLE preserves that contract.
alter table actv_payments.orders
  add constraint actv_order_race_seller foreign key(event_id,organizer_id)
    references actv_payments.events(event_id,organizer_id) not valid,
  add constraint actv_order_stripe_seller foreign key(organizer_id,live_mode,account_id)
    references actv_payments.accounts(organizer_id,live_mode,account_id) not valid;
alter table actv_payments.orders validate constraint actv_order_race_seller;
alter table actv_payments.orders validate constraint actv_order_stripe_seller;

notify pgrst,'reload schema';
commit;
