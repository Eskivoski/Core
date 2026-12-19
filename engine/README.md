# Shared game engine

This directory is reserved for reusable simulation code. The common layer owns state, time, order validation and game events. Domain modules can add aeronaval, air and land rules as scenarios need them. Keep map, deployment and balance values in the scenario repositories.

The [flight operations module](modules/aeronaval/flight-operations.js) provides
floatplane base compatibility and launch preparation timing. The
[Midway engine module](modules/aeronaval/midway-engine.js) applies the simulation rules for
movement, orders, detection, combat and recovery. It accepts the unit definitions, deployment
and balance as configuration. The Midway scenario supplies its AI controller and scenario data.
Midway's build includes the full module on the server and omits the marked server simulation
sections from the browser preview.

The [formation route module](modules/aeronaval/formation-route.js) builds a
schedule from an explicit order, current member positions and family-supplied
routes. The first waypoint sets the rendezvous. Members hold at their origins
until their scheduled departure and use the slowest member's speed together
after the rendezvous. A family can reject the complete plan before applying
the order. The plan is plain data and can be sampled at the elapsed order time
to resume movement or use the current positions as the start of a new order.
