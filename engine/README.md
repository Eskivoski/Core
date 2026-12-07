# Shared game engine

This directory is reserved for reusable simulation code. The common layer owns state, time, order validation and game events. Domain modules can add aeronaval, air and land rules as scenarios need them. Keep map, deployment and balance values in the scenario repositories.

The [flight operations module](modules/aeronaval/flight-operations.js) provides
floatplane base compatibility and launch preparation timing. The
[Midway engine module](modules/aeronaval/midway-engine.js) applies the simulation rules for
movement, orders, detection, combat and recovery. It accepts the unit definitions, deployment
and balance as configuration. The Midway scenario supplies its AI controller and scenario data.
Midway's build includes the full module on the server and omits the marked server simulation
sections from the browser preview.
