# ADR-017: Esquema `dtr-3` con modo de certificación y sal, y paquete `ancrux-proof-2`

**Estado:** Aceptada
**Fecha:** 22/12/2026
**Decisores:** Jose (Product Owner), agente IA (arquitectura)
**Relacionadas:** ADR-015 (esquema `dtr-2`), ADR-016 (paquete `ancrux-proof-1`), ADR-003 (contrato mínimo)

## Contexto

Se quiere certificar un archivo sin que salga del equipo de la persona
(*Private Proof*). `dtr-2` no lo permite: exige el análisis de IA y su
procedencia. Además, su `enrichmentHash` no lleva sal, y quien tiene el
archivo y la prueba puede adivinar el nombre de archivo por fuerza bruta.

## Decisión

Se define `dtr-3`. Mantiene el núcleo de `dtr-2` y agrega dos datos:

- `mode`: `full` (con análisis de IA) o `private` (solo la huella).
- `enrichment.salt`: 32 bytes aleatorios en hexadecimal minúsculo.

| Modo | Contenido de `enrichment` |
|---|---|
| `full` | `salt`, `asset`, `analysis`, `provenance` |
| `private` | `salt` |

Hashes, con JCS y SHA-256 como en ADR-015:

1. `coreHash = sha256(JCS(core))`, igual que en `dtr-2`.
2. `enrichmentHash = sha256(JCS(enrichment))`.
3. `anchorHash = sha256(JCS({ schemaVersion, mode, issuedAt, coreHash, enrichmentHash }))`.

`mode` forma parte de lo anclado, así que no se puede presentar un registro
privado como si tuviera análisis revisado.

El paquete `ancrux-proof-2` tiene la forma de `ancrux-proof-1` y agrega
`dtr.mode`. No incluye la sal. Un paquete `ancrux-proof-1` solo admite
`dtr-2`, y uno `ancrux-proof-2` solo admite `dtr-3`.

Los registros `dtr-1` y `dtr-2` conservan su algoritmo y su verificación.

## Qué prueba el modo privado

Prueba que la huella existía en la fecha del bloque y que el archivo
presentado coincide con ella. El tipo y el tamaño los declara el navegador:
Ancrux no puede comprobar que el archivo sea un PDF válido ni qué contiene.
Ancrux no guarda copia. Si la persona pierde el archivo, no se puede
verificar.

## Alternativas consideradas

- **Huella con clave en poder de la persona.** Ancrux no podría reconocer un
  archivo conocido. Se descarta: perder la clave impediría verificar para
  siempre, un riesgo mayor para usuarios no técnicos.
- **Emitir `dtr-2` con un análisis vacío.** Se descarta: el registro
  afirmaría un análisis que no existió y quien verifica no vería el modo.
- **Publicar la sal en el paquete.** Se descarta: permitiría otra vez probar
  nombres de archivo.

## Consecuencias

- Quien tenga un archivo idéntico y acceso a la base de datos puede saber que
  se certificó. No puede leer su contenido.
- Conviven tres esquemas y dos formatos de paquete.
- Las versiones anteriores del CLI rechazan `ancrux-proof-2`.
- La API emite `dtr-3` en todos los registros nuevos. Un borrador creado antes
  conserva su versión y se confirma con ella.
- La sal se genera al confirmar el registro y no sale del servidor. Si se
  pierde, Ancrux no puede recalcular `enrichmentHash`, pero el paquete de
  prueba ya descargado sigue siendo válido.
