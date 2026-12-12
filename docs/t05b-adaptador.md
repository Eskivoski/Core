# T05B · Adaptador experimental del circuito de dos balizas

Desde la raíz de Core, con Node 24, se puede ejecutar la partida de ejemplo de [T05A](t05a-familia-aerea.md) y las pruebas sin servidor, Library externa ni variables de entorno.

```sh
node tests/t05b-run.cjs
node --test tests/t05*.test.cjs
```

El [ejemplo](../tests/t05b-run.cjs) usa las órdenes que ofrece el adaptador. Luna avanza a Nube y Sol hace un círculo. Al terminar la primera ronda se serializa la partida en memoria con V8, se carga de nuevo la definición y se recupera el turno de Luna con 1–0. Luna alcanza Arco. Sol aún puede avanzar a Nube. Gana Luna 2–1.

## Contrato de carga

El único paquete de prueba es [`tests/fixtures/t05a`](../tests/fixtures/t05a/). El [adaptador](../server/adapters/air-navigation/simulation.cjs) expone `loadCircuit(library)` para el ejercicio local. El argumento es la carpeta que contiene `scenarios/` y `units/`. Devuelve `{ engine, format }` tras estos pasos.

1. El [lector común](../server/scenario-content.cjs) recibe explícitamente la [extensión de contenido](../server/adapters/air-navigation/content.cjs) como tercer argumento de `loadScenario`. La extensión enumera `deployment.aircraft` con `instances`, deja `overrideFields` vacío y devuelve `{}` en `loadArtwork`. El lector resuelve referencias, versiones de esquema e identidades. Rechaza tipos desconocidos, instancias repetidas y sobrescrituras prohibidas.
2. `createSimulation(scenario)` comprueba la composición antes de devolver `{ engine, modes, restore }`. Solo admite `t05a-circuit`, reglas `test.air-navigation` v1, modo `local`, Luna y Sol en ese orden y el tipo compartido `test.glider` con las dos acciones. La ruta debe recorrer dos balizas distintas del mapa en el orden de `objectives.route`. Se exigen dos rondas y un punto por baliza.
3. [`createRoomFormat(scenario, restore)`](../server/room-format.cjs) fija la identidad de escenario, la huella de la definición efectiva y las versiones de guardado e historial de T03. Esta definición y su motor se usan juntos durante toda la partida.

## Turnos y proyección

```js
const { loadCircuit } = require("./server/adapters/air-navigation/simulation.cjs");
const { engine, format } = loadCircuit("./tests/fixtures/t05a");
const room = { id: "exercise", activeAt: 1, ...format.metadata, ...engine.create("local") };
const view = engine.project(room, "luna");
const luna = view.aircraft.find(unit => unit.id === "luna");
const option = luna.actions.find(item => item.enabled && item.order.action === "advance");
engine.act(room, "luna", option.order);
console.log(engine.project(room, "sol"));
```

- `create` devuelve `{ mode, state, history }` independiente por partida. Se entra directamente en `play`, ronda 1, con Luna activa. El turno alterna tras cada acción aceptada. `progress` cuenta balizas visitadas por instancia.
- `act(room, actor, order)` valida al actor y la orden completa antes de modificar el estado y añadir `{ actor, order }` al historial. `{ action: "advance", target: "nube" }` solo sirve si Nube es la siguiente baliza propia. `{ action: "circle" }` consume un turno sin destino ni puntos. Una orden inválida lanza una excepción y conserva la partida.
- `project(room, viewer)` devuelve una copia para `luna` o `sol`. Ambos ven la ruta, la ronda, el turno, el historial aceptado y las dos fichas, incluso cuando coinciden. Cada ficha conserva `id`, `typeId` y `traceId` del escenario. Incluye `visited`, `position` (inicialmente `null`), `next` (`null` al completar la ruta) y `score`.
- `capabilities.modules` enumera mapa, selección, órdenes, marcador, historial y resultado. `capabilities.actions` declara las dos acciones del ejercicio. La interfaz debe consultar `aircraft[].actions` para saber qué ofrecer ahora. Solo la ficha propia ofrece opciones `{ order, enabled, reason }`. La espera temporal usa `waiting-for-turn`. Al agotar los turnos propios desaparecen las opciones aunque quede una baliza pendiente.
- Después de la cuarta orden se pasa a `finished` y `active` queda en `null`. El resultado indica victoria por más balizas (`victory`, `winner` con el ID, `more-beacons`) o empate (`draw`, `winner: null`, `equal-beacons`), incluido el 0–0. El resultado previo es `null`. Se rechazan nuevas órdenes.

## Recuperación y futura conexión

Al recuperar una copia, llamar a `format.recover(room, expectedId)`. T03 verifica la cabecera y la revisión exacta. La función `restore` del adaptador rechaza datos sin versión, reproduce las órdenes con `act` y compara historial y estado completos, incluido el resultado. Una ruta invertida con idénticos números de versión cambia la huella e impide recuperar con la definición equivocada.

Las [pruebas de T05A](../tests/t05a-air.test.cjs) usan ahora el adaptador. Las [pruebas de T05B](../tests/t05b-air.test.cjs) comparan las 16 secuencias posibles con su ejecución continua al recuperar cada turno. También cubren composición, vistas, órdenes, historial alterado y revisión incompatible.

Para una integración futura, el catálogo tendría que elegir explícitamente la extensión y el adaptador por reglas y versión antes de interpretar el despliegue. El servidor tendría que resolver la revisión de cada sala, comprobar permisos y traducir el asiento a `actor` o `viewer`. Los identificadores locales del ejemplo carecen de valor de autenticación. La interfaz tendría que interpretar los módulos y traducir las razones, separar fichas coincidentes y probar teclado, móvil, lector de pantalla y los cinco idiomas.

El ejercicio sigue fuera de Play, del catálogo de producción y del visor. Carece de reloj continuo, IA, cuentas y persistencia en disco. La prueba de recuperación usa únicamente datos ficticios. El segundo escenario histórico y cualquier decisión comercial siguen pendientes.
