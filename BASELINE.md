# Twiggy Genie golden path baseline

Browser testing was performed on the running frontend at `http://localhost:3000`.
No application code was changed. The backend was not started because it was not
listening on port 4000 and its configured database target could not be verified
as a local database; no database writes were attempted.

## Setup check (before browser testing)

| Check | Status | Observation |
| --- | --- | --- |
| Backend health | FAIL | No listener on port 4000; `GET /health` could not return `db: connected`. |
| City list | FAIL | Authenticated `GET /api/cities` could not connect to port 4000, so the six-city response could not be confirmed. |
| Frontend and API URL | OK | Frontend returned HTTP 200 on port 3000. `frontend/.env.local` API URL: set. |
| Backend environment | OK | `MONGODB_URI`: set. `LLM_API_KEY`: set. Values not displayed. |

## Golden path

| Step | Result | Observation | First red browser-console line |
| --- | --- | --- | --- |
| 1. Sign up | FAIL | Submitted a new unique account with a name and password longer than 8 characters. Signup failed; the page showed “The food service is unreachable. Please try again.” Header remained “Log in”, not “Sign out”. | `Failed to load resource: net::ERR_CONNECTION_REFUSED` (POST `/api/auth/signup`). |
| 2. Profile | FAIL | Profile could not load and displayed “The food service is unreachable. Please try again.” Preferences could not be saved or reloaded. Code inspection also shows the city control is a text input, not a dropdown. | `Failed to load resource: net::ERR_CONNECTION_REFUSED` (GET `/api/me`). |
| 3. Search | FAIL | Discover loaded, but displayed 0 restaurants and “The food service is unreachable. Please try again.” No Bengaluru restaurant cards, ETAs, or open/closed status appeared. | `Failed to load resource: net::ERR_CONNECTION_REFUSED` (GET `/api/me`, before GET `/api/restaurants`). |
| 4. Restaurant menu | NOT RUN | No restaurant results were available to open. | — |
| 5. Add allowed dish and reload cart | NOT RUN | No restaurant/menu could be loaded and no authenticated cart was available. | — |
| 6. Genie preview | FAIL | Sent exactly “order a veg dinner under 350 in Bengaluru”. The request failed; the page showed “The food service is unreachable. Please try again.” No streamed reply, tool activity row, or preview appeared. | `Failed to load resource: net::ERR_CONNECTION_REFUSED` (GET `/api/cart` on opening Genie; POST `/api/genie/chat` also failed). |
| 7. Check orders before confirmation | NOT RUN | Signup did not produce a token, and the backend was unavailable; could not check orders for the same user. | — |
| 8. Confirm and place order | NOT RUN | No preview or confirmation button was produced. | — |
| 9. Cancel placed order | NOT RUN | No order was placed. | — |
| Allergen guardrail | NOT RUN | Could not make an authenticated cart/API request or load a profile/menu with the backend unavailable. | — |

Baseline: 0 of 9 PASS

Failing steps in priority order: 1 (signup blocked), 2 (profile blocked), 3 (restaurant search blocked), 6 (Genie request blocked). The common blocker is that the backend was not listening on port 4000. Steps 4, 5, 7, 8, 9 and the allergen guardrail were not run because their prerequisites were unavailable.
