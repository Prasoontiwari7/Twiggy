# Twiggy Genie golden-path baseline

Test requested on 2026-12-23. Setup was treated as verified per the request and was not rechecked.

**Run blocked:** The integrated browser showed existing Twiggy tabs, but connecting to each page failed with `browserType.connectOverCDP: Timeout 30000ms exceeded`. A new page attempt also failed to load. No golden-path interaction was performed; therefore, no browser-console lines or application outcomes could be observed.

| Step | Result | What I saw | First red console line |
| --- | --- | --- | --- |
| 1. Sign up | NOT RUN | Browser page unavailable; no signup attempted. | Not observed; browser connection unavailable. |
| 2. Profile | NOT RUN | Browser page unavailable; profile not changed or reloaded. | Not observed; browser connection unavailable. |
| 3. Search Bengaluru | NOT RUN | Browser page unavailable; search not performed. | Not observed; browser connection unavailable. |
| 4. Restaurant menu | NOT RUN | Browser page unavailable; menu and blocked dishes not inspected. | Not observed; browser connection unavailable. |
| 5. Add allowed dish and reload | NOT RUN | Browser page unavailable; no dish added. | Not observed; browser connection unavailable. |
| 6. Genie preview | NOT RUN | Browser page unavailable; no prompt sent, so no request status or error event was captured. | Not observed; browser connection unavailable. |
| 7. Check before confirmation | NOT RUN | Browser page unavailable; no orders check was made. | Not observed; browser connection unavailable. |
| 8. Confirm order | NOT RUN | Browser page unavailable; no confirmation action taken. | Not observed; browser connection unavailable. |
| 9. Cancel order | NOT RUN | Browser page unavailable; no order was placed or cancelled. | Not observed; browser connection unavailable. |

**Peanut allergen guardrail:** NOT RUN — browser page unavailable; no dish-add attempt was made.

Baseline: 0 of 9 PASS

Failing steps in priority order: None assessed. Steps 1–9 remain NOT RUN because the real browser could not be connected to.
