-- Deleting an account removes its foods before its entries. The check has to
-- wait for the end of the transaction, or such an account cannot be deleted.
ALTER TABLE nutrition.entries
  ALTER CONSTRAINT entries_user_id_food_id_fkey DEFERRABLE INITIALLY DEFERRED;
