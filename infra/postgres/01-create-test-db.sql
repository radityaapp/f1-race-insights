-- Idempotently provision the separate integration-test database on fresh volumes.
SELECT 'CREATE DATABASE f1_race_insights_test'
WHERE NOT EXISTS (
    SELECT FROM pg_database WHERE datname = 'f1_race_insights_test'
)\gexec
