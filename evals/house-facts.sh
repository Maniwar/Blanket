#!/usr/bin/env bash
# evals/house-facts.sh — print the live house facts for EVAL_FACTS_FILE: the count
# the concierge is reading right now, then its knowledge. The CLI's half of
# evalFacts() in the function. Prints nothing without SUPABASE_DB_URL, and run.mjs
# then falls back to the knowledge file in the repository.
#
#   SUPABASE_DB_URL=… bash evals/house-facts.sh > facts.md
[ -n "$SUPABASE_DB_URL" ] || exit 0
command -v psql >/dev/null 2>&1 || { sudo apt-get update -qq && sudo apt-get install -y -qq postgresql-client; } >&2
psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -t -A -c \
  "select 'LIVE COUNT: ' || (next_serial - 1) || ' of ' || run_size || ' claimed, ' || greatest(run_size - next_serial + 1, 0) || ' remain open.' || E'\n'
     from public.allocation_counter where id = 1 and run_size > 1;" -c \
  "select '## ' || title || E'\n' || content_md || E'\n' from public.concierge_kb where enabled order by sort_order;" ||
  echo "::warning::could not read the live house facts; judging against the repository's copy" >&2
