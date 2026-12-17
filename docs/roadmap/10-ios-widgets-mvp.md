# iOS widgets
Current architecture: a shared Scriptable WidgetUI stylesheet and runtime, a generic widget data gateway over existing tracker read tools, and an account-owned library with revisioned configuration, script bodies, published versions and scoped device credentials.

Starter widgets: Nutrition, Gym Occupancy, Next Workout and Body Weight. Further widgets are configured and published through Studio/MCP without repository changes when their data is already available through permitted local read tools. See [design and migration](../ios-widgets-design.md) for the contract and cutover.

Candidate acceptance: build and regression checks, PostgreSQL migration, device-scope and binding-consent tests, exact projection and source-discovery tests, and physical iPhone Small/Medium rendering.
