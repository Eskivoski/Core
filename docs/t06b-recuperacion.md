# T06B · Recuperación y repetición del linaje

12 de diciembre de 2026 · Ensayo local de Core sobre [b32354a](https://github.com/Eskivoski/Core/commit/b32354a5666b0bea8c7ed1031dfd7e59220664e7), con [Library e908087](https://github.com/Eskivoski/Library/commit/e908087c1b9ee622bcddb69b2dbc612216d1e383) y [Website e19f8ae](https://github.com/Eskivoski/Website/commit/e19f8aebec6da2062a932d391a1867b5c5b309f7) para la regresión.

**Resultado.** Tras cerrar el proceso con una reasignación pendiente, el siguiente proceso conserva la asignación anterior y acepta la confirmación correspondiente una sola vez. La parte de Iris que pasa de 3/3 a 2/2 conserva su identidad al reunirse con el resto y al volver a dividirse. En cada reinicio coinciden las fichas actuales y todos los fotogramas autorizados de las dos perspectivas.

## Cómo repetir el ensayo

Desde la raíz de Core con Node 24, sin red ni dependencias externas para T06B

```powershell
node --test tests/t06b-*.test.cjs
```

La [prueba](../tests/t06b-recovery.test.cjs) crea directorios temporales y los retira al terminar. Usa exclusivamente [Paper Sky](../tests/fixtures/t06a/scenario.json) de [Core #14](https://github.com/Eskivoski/Core/pull/14). Las dos salas parten del mismo despliegue. En una, Ada separa el elemento `b` y se conserva el binario. En la otra, Ada y Bea intercalan los cambios siguientes. A, B, C y D abrevian las instancias de la entrada `iris`.

| Tiempo ficticio | Cambios en orden de ejecución | Resultado visible |
| --- | --- | --- |
| 0 | Despliegue | Iris sin fracción. La segunda Iris y Elm son independientes. Bea solo ve Fern. |
| 1 | Ada separa d, e y f de A para crear B | A 1/2 y B 2/2 en orchard. |
| 2 | Ada solicita harbour para B. Bea separa el elemento `y` de Fern. | B sigue en orchard. Solo Bea ve la división de Fern. |
| 3 | Se confirma el cambio de B. B separa f para crear C. | Primero B en harbour. Después C 3/3 en harbour. |
| 4 | B transfiere e a C y luego se reúne con C. | C contiene f y e, después f, e y d. Pasa a 2/2. B queda retirada. |
| 5 | Ada solicita harbour para A. Bea solicita spring para su parte nueva y se confirma el cambio de Bea. | A sigue en orchard. Solo Bea ve el cambio a spring. |
| 6 | Se confirma el cambio de A. A se reúne con C. | C conserva los seis elementos, la entrada iris, su progenitora B y el origen orchard. Desaparece la fracción. |
| 7 | C separa c y f después de recuperar la reunión total. | C 1/2 y D 2/2 en harbour. D recibe un ID nuevo. |

Cada creación, cada paso y cada lectura final se ejecutan en [un proceso de Node nuevo](../tests/fixtures/t06b/process.cjs). El supervisor compara la lectura inicial con la salida anterior antes de avanzar. Construye el historial esperado con las órdenes enviadas, las confirmaciones y los identificadores observados en vivo. Verifica los datos privados en disco y reconstruye por separado las dos secuencias visibles a partir de las fichas en vivo. Se comprueban sala, escenario, tipo, instancia, entrada, progenitora, designación, adscripción, escala, origen, asignación, numeración y conservación exacta de los elementos por entrada. Se rechazan referencias cruzadas, retiradas y ajenas. El binario de la otra sala sigue idéntico byte por byte.

## Qué se guarda y qué puede ver cada participante

El [adaptador de ensayo](../tests/fixtures/t06b/room.cjs) utiliza [createRoomFormat de T03](../server/room-format.cjs) y [openRoom de T06A](../tests/fixtures/t06a/lineage.cjs) sin alterar ninguno. La cabecera lleva `paper-sky` v1, reglas ficticias `test.lineage` v1 y los valores de T03 para `saveVersion` e `historyVersion` (ambos 1). La huella de definición incluye manifiesto, tipos, despliegue, participantes, asignaciones y permiso de reasignación. Su SHA-256 en esta revisión es `38079125d4f3bb1975778fa321aea86b1a4b94b5cf5fb38acf1d26f40a49ef04`.

- **Proceso de prueba.** El binario V8 contiene `state.lineage` con el diario JSON de T06A, `state.time` y la lista privada `history`. Cada captura guarda el tiempo y cuántos eventos se han aplicado (`at`). El despliegue ocupa la posición cero. Este índice conserva el orden incluso cuando el reloj coincide. Se sigue el patrón de Core de escribir en `.bin.tmp` y renombrar a `.bin`. Al recuperar se validan cabecera, definición, transiciones, continuidad de las capturas y reloj. La lectura no escribe en disco.
- **Perspectiva.** El ensayo obtiene copias mediante `view(playerId, at)` y solo añade un fotograma con tiempo y fichas si la vista cambia. Las 14 capturas privadas producen 9 fotogramas para Ada y 3 para Bea. Una orden oculta o una solicitud pendiente no añade un fotograma vacío que delate su existencia. El diario, los índices globales y la definición quedan fuera de ambas vistas. Solo el supervisor de pruebas reúne las dos salidas. Se rechazan el actor automático y las personas desconocidas.
- **Incompatibilidad.** Se probaron 20 casos, entre ellos un binario truncado, versiones desconocidas o ausentes, cambio de contenido con idéntico manifiesto, sala equivocada, reutilización de una instancia retirada, elementos duplicados y capturas incoherentes. En cada caso se rechazó la apertura y la creación sobre la misma ruta. Tras guardar en la sala vecina se compararon todos los bytes. Se volvió a leer el original compatible. Paper Sky carece de formato heredado.

## Verificación local

Windows, Node 24.22.3, Playwright 1.62.1 y Chrome 158.0.8127.108. Se contrastaron las dos huellas SHA-256 de IC 004 con T01. Para la regresión de T04B se usaron clones independientes, temporales propios, servicios locales y datos de prueba.

| Ejecución | Aprobadas | Omitidas |
| --- | ---: | ---: |
| Core en la base antes de T06B | 62/62 | 0 |
| T06B aislada | 3/3 | 0 |
| T06A y T06B juntas | 11/11 | 0 |
| Core con T06B, incluidas 15 pruebas de navegador y la regresión de IC 004 | 65/65 | 0 |

Las filas son ejecuciones independientes. Con `LIBRARY_DIR`, `WEBSITE_DIR`, `MIDWAY_LEGACY_SERVER`, `NODE_PATH` y `CHROME_BIN` configuradas para los clones, el servidor original de IC 004, Playwright y Chrome, se ejecutaron también

```powershell
node --test tests/t06*.test.cjs
node --test tests/*.test.cjs tests/scenario-website.cjs
```

## Integración posterior

1. **Identidad y reglas (U1–U3, U9–U10).** Resolver los elementos y la escala desde la revisión exacta de la sala. Validar autoridad por asiento, bando e instancia. Vincular cada solicitud a un efecto confirmado por el motor, distinguir las divisiones deliberadas de otros desvíos y resolver concurrencia y reintentos. Los costes siguen pendientes.
2. **Recuperación.** Definir la relación entre las capturas del motor y los cambios de organización, revisar versiones y migraciones y ensayar la recuperación de partidas anteriores. El ensayo reproduce desde el inicio para cada captura. Para historiales largos habrá que medir el coste y evaluar puntos de restauración. El esquema privado de Paper Sky solo se usa en estas pruebas.
3. **Repetición y presentación (I3–I4, U11).** Mantener el acceso a la repetición condicionado al fin de partida y a los permisos reales. Proyectar a cada instante solo lo autorizado, incluidos los contactos que correspondan. La numeración arábiga se calcula al presentar las partes. Queda pendiente situarla en la esquina superior derecha de la ficha. El zoom no divide y el solapamiento no determina una agrupación. Los criterios históricos quedan pendientes.

T06B simula participantes y confirmaciones. No habilita órdenes, rutas ni escenarios reales. La regresión ejecutó el servidor existente sin conectar Paper Sky al catálogo, al adaptador activo de Midway o a la interfaz. Quedan fuera una migración real, los proveedores externos y el despliegue.
