-- R22: a report must carry a meaningful description. Trimmed length is bounded
-- in the API as well; the constraint protects direct writes.
ALTER TABLE "ExceptionReport"
  ADD CONSTRAINT "ExceptionReport_description_length"
  CHECK (char_length(btrim("description")) BETWEEN 5 AND 1000);
