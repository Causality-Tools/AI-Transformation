# Decisions

*Made up, for the AI Transformation demo.*

## Times are stored in UTC

**Decided in Sprint 6.** The API stores every time in UTC; the web app shows it in the workshop's own time zone.
A booking made just after midnight was shown on the wrong day before this ([Architecture](./Architecture.md)).

## One confirmation email per booking

**Decided in Sprint 7.** The API sends the confirmation email once, after the booking is saved, and never from a
retry. Customers had received the same email twice.

## Deposits wait for Milestone 3

**Decided in Sprint 7.** Paying a deposit online moves to Milestone 3, so the pilot can start on time.

Back to [Home](./Home.md).
