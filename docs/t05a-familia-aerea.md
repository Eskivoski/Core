# T05A · Circuito de dos balizas

**Propuesta de diseño para el paso 5 · 12 de diciembre de 2026.** Dos planeadores ya en vuelo recorren una ruta ficticia. Gana quien valida más balizas en dos rondas. El propósito es comprobar que el recorrido puede terminar por su propia puntuación sin depender de las condiciones de victoria de Midway. La elección del segundo escenario histórico corresponde al usuario.

## Composición e identidad

El [paquete de prueba](../tests/fixtures/t05a/) tiene un manifiesto de esquema 1, versión de escenario 1 y reglas `test.air-navigation` v1. Solo admite el modo `local` de la prueba. Dos participantes se alternan en el mismo ejercicio. Cada uno controla un planeador individual durante todo el recorrido. Los dos parten con cero puntos antes de la primera baliza. No hay despliegue manual, despegue, bases ni incorporaciones.

| Escenario | Tipo reutilizado | Instancia | Participante | Capacidades |
| --- | --- | --- | --- | --- |
| `t05a-circuit` | `test.glider` | `luna` | Primero | Avanzar y hacer un círculo |
| `t05a-circuit` | `test.glider` | `sol` | Segundo | Avanzar y hacer un círculo |

Las claves derivadas del lector son `t05a-circuit.instance.luna` y `t05a-circuit.instance.sol`. Compartir tipo conserva dos identidades y dos marcadores independientes. Las etiquetas visibles y el turno no identifican a la unidad. Las balizas son puntos abstractos del mapa, sin posición geográfica, propietario ni ficha de unidad.

## Reglas y estados propuestos

1. **Preparación.** Comprobar el modo, las reglas y su versión, dos aeronaves aptas y dos balizas distintas que existan en el mapa. El orden lo fija `objectives.route`. Se requieren dos rondas y un punto por baliza. Si la composición o la ruta son incoherentes, detenerse antes del primer turno.
2. **En curso.** Luna abre cada ronda y Sol la cierra. El planeador activo tiene una acción. El otro espera. Cada uno conserva su progreso al cambiar el turno. Puede estar en la salida, en Nube o en Arco. Alcanzar Arco completa su recorrido individual.
3. **Acción válida.** `advance` requiere indicar exactamente la siguiente baliza del recorrido propio. La valida y suma el valor de `balance.pointsPerBeacon`. `circle` consume el turno sin destino, desplazamiento neto ni puntos. Se rechazan las órdenes fuera de turno, destinos omitidos al avanzar, saltos, repeticiones y acciones ajenas al ejercicio. El rechazo conserva turno y marcador.
4. **Final.** Tras la cuarta acción válida se comparan las puntuaciones. El resultado identifica al ganador o declara empate si son iguales, incluso a cero. No hay prórroga, victoria anticipada ni órdenes posteriores. El final depende de los turnos consumidos, incluso si nadie completa el recorrido.

| Ronda | Acción aceptada | Luna | Sol | Sigue |
| --- | --- | ---: | ---: | --- |
| 1 | Luna avanza a Nube | 1 | 0 | Sol |
| 1 | Sol hace un círculo | 1 | 0 | Luna |
| 2 | Luna avanza a Arco | 2 | 0 | Sol, aunque Luna ya haya completado la ruta |
| 2 | Sol avanza a Nube | 2 | 1 | Fin, gana Luna |

## Criterios de interfaz pendientes de implementación

Ambos participantes pueden consultar la ruta, las dos posiciones, las acciones ya aceptadas y los puntos. Solo el participante activo puede ordenar a su propio planeador. La prueba representa el turno con el ID de la instancia y carece de cuentas o permisos de servidor.

| Zona | Comportamiento esperado |
| --- | --- |
| Entrada y cabecera | Entrar directamente en la primera ronda. Mostrar modo, ronda, turno y marcador. Omitir preparativos, reloj continuo, controles de velocidad, invitaciones, chat, IA y demo. |
| Mapa y selección | Mostrar la ruta y las dos fichas de texto con identificador, progreso y próxima baliza. Si coinciden, separarlas visualmente y señalar su posición común sin agruparlas. El zoom conserva posición e identidad. |
| Órdenes | Ofrecer Avanzar con la próxima baliza y Hacer un círculo sin destino. La otra ficha es consultable. Explicar una espera temporal con texto accesible, sin habilitar órdenes ajenas. Mantener el foco y proporcionar teclado y controles táctiles sin depender del color ni del arrastre. |
| Guía, ayuda, leyenda y atajos | Limitar el contenido al planeador, la ruta y la puntuación. Omitir inventario naval, iconos de buques, casco, cubierta, rumbo de buque, embarque y objetivos de superficie. Tampoco hay combustible, aeródromos, radar, detección, contactos, daños ni pérdidas. Devolver el espacio al mapa. |
| Resultado y consulta | Mostrar el marcador de ambos y el motivo del resultado. Si se incorpora revisión, mostrar el instante y la perspectiva autorizados sin órdenes. |

Estos criterios son específicos del circuito. Un escenario con detección mantendría la lista de contactos aunque estuviera vacía. Aquí se omite porque el ejercicio carece de esa capacidad. Siguen pendientes la comprobación en móvil y escritorio, la accesibilidad y la revisión en es, en, de, zh y pt.

## Qué ejecuta la prueba

Desde la raíz de Core, con Node 24, sin servidor, Library externa ni variables de entorno especiales

```sh
node --test tests/t05a-*.test.cjs
```

- **Lector real de T03.** [loadScenario](../server/scenario-content.cjs) abre el manifiesto, despliegue, balance, mapa, objetivos y un tipo de `units/air/`. La extensión local enumera `deployment.aircraft` con `instances`, deja `overrideFields` vacío y devuelve `{}` en `loadArtwork`. No carga iconos ni perfiles. Se comprueban las claves resueltas y el rechazo de un tipo inexistente, una instancia repetida y un cambio de campo prohibido en copias temporales.
- **Límite comprobado.** El lector admite una ruta vacía, repetida o con una baliza inexistente y un despliegue con una sola aeronave, todos leídos desde disco. El simulador de la [prueba T05A](../tests/t05a-air.test.cjs) rechaza esas variantes antes de iniciar. El significado de las balizas y la participación mínima pertenecen a esas reglas.
- **Simulador local.** Solo lleva turnos y puntos en memoria. Comprueba capacidades, cambio de orden de la ruta, rechazo sin consumo de turno, victorias de ambos participantes, empates 2–2 y 0–0 y cierre definitivo. La prueba no ejercita el motor, la interfaz, el servidor, los guardados ni las repeticiones de esta familia.

## Decisiones para revisión

- Aprobar o ajustar el mínimo de dos planeadores, el modo local, la visibilidad compartida, el orden de turnos, las acciones, la puntuación y el empate. Avanzar siempre permite la máxima puntuación. Es un caso de aceptación determinista, sin pretensión de equilibrio competitivo.
- Mantener la separación entre identidad común (A1) y reglas por familia (A3). La validación y el motor de Midway quedan intactos. Esta prueba prepara el paso 5 y deja pendiente demostrarlo con un adaptador real.
- Esperar al cierre de T04B y a la aprobación del caso antes de integrar un adaptador de producción, catálogo público o selección en Play. Quedan fuera las salas reales, los permisos, la persistencia, las decisiones comerciales y cualquier publicación de escenarios.
