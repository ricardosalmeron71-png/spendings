-- =====================================================================
--  Importar estados de cuenta viejos no debe mandar alertas de presupuesto
--  de meses que ya pasaron. Es seguro correrlo más de una vez.
-- =====================================================================
drop trigger if exists transactions_budget_check on finanzas.transactions;
create trigger transactions_budget_check after insert on finanzas.transactions
  for each row
  when (new.bank_txn_id is null or new.occurred_on >= date_trunc('month', current_date)::date)
  execute function finanzas.check_budget_after_expense();
