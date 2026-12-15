# Architecture

*Made up, for the AI Transformation demo.*

[[_TOC_]]

## Two repositories

| Repository | What it holds |
|---|---|
| `frontend` | The customer web app, in TypeScript: booking, tracking and cancelling |
| `backend` | The bookings API, in Python: bookings, repair status and confirmation emails |

## How they talk

The web app calls the bookings API over HTTPS. The API owns every booking and every repair status; the web app
keeps nothing of its own. Times travel in UTC and are shown in the workshop's time zone (see
[Decisions](./Decisions.md#times-are-stored-in-utc)).

## Pipelines

Each repository has one pipeline, defined in its own `azure-pipelines.yml`: build, test and, from Sprint 7,
publish the test results.

Back to [Home](./Home.md).
