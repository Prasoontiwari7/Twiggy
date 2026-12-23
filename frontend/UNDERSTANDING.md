# Project understanding

The landing page links to discovery and Genie. Login and signup call `/api/auth/login` and `/api/auth/signup`; profile uses GET `/api/me`, PUT `/api/me/profile` and GET `/api/cities`.
Discovery calls GET `/api/restaurants` with filters. Menus call GET `/api/restaurants/:id/menu`, GET `/api/cart` and POST `/api/cart/items`; orders calls GET `/api/orders` and POST `/api/orders/:id/cancel`.
Genie POSTs conversation history to `/api/genie/chat`. SSE text deltas append to the assistant message, tool events populate activity, and cart events refresh the cart.
The `preview_order` tool result supplies the preview card. Its confirmation sends a new chat message containing `yes`; placement remains on the server. Login stores the bearer token as `twiggy_token` in localStorage and protected 401 responses redirect to `/login`.
Visible issues include corrupted characters, stale header state, incorrect login routing, extra city options, missing cart scene, and limited loading and transition feedback.
