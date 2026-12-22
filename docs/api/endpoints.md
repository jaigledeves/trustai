# API Endpoints — Ancrux

**Fuente:** código real de `apps/api/src/modules/**` (leído en la fecha de esta
pasada de documentación). Cualquier discrepancia futura entre este documento y
el código es drift — corregir aquí, no inventar.

Base URL en despliegue: la de Railway (ver `docs/12-Deployment.md`). Todas las
rutas van prefijadas tal cual las expone Nest (sin prefijo global adicional).
Documentación interactiva: Swagger/OpenAPI vía `@nestjs/swagger` en `main.ts`.

## Convenciones transversales

- **Auth**: JWT Bearer (`JwtAuthGuard`) en todos los módulos salvo
  `public-verification` y `health`. El payload (`JwtPayload`) incluye
  `sub` (userId) y `organizationId` — todo endpoint autenticado escopa por
  `organizationId` (RNF-004): un recurso de otra organización responde
  **404**, nunca 403 (para no filtrar existencia).
- **Errores**: `BadRequestException` (400), `NotFoundException` (404),
  conflictos de estado de un `TrustRecord` (409, ver casos de uso).
- **Público**: solo `POST/GET /public/verify/:id` y `GET /public/verify/:id/proof` no requieren auth; están
  protegidos por `ThrottlerGuard` (rate limit propio, no el guard global).

## `health`

| Método | Ruta | Auth | Descripción |
|---|---|---|---|
| GET | `/health` | No | Liveness check. Devuelve `{ status: "ok", version }`. |

## `auth`

| Método | Ruta | Auth | Descripción |
|---|---|---|---|
| POST | `/auth/register` | No | Crea `Organization` + usuario admin; dispara email de verificación (adaptador stub en MVP). |
| GET | `/auth/verify-email?token=` | No | Verifica el email con el token enviado. |
| POST | `/auth/login` | No | Login con email+password (Argon2). Devuelve JWT. |
| POST | `/auth/forgot-password` | No | Solicita el email de restablecimiento. Responde **siempre** `200 { ok: true }` exista o no el email (defensa anti-enumeración). Si el usuario existe, genera un token (TTL 24h), guarda solo su SHA-256 y dispara el email de reset (adaptador stub en MVP → logs). |
| POST | `/auth/reset-password` | No | Restablece la contraseña con `{ token, newPassword }`. Token de un solo uso; además marca `emailVerified = true` (poseer un reset válido prueba propiedad del email). **400** si el token es inválido o caducó. |
| GET | `/auth/me` | JWT | Perfil del usuario autenticado (echo del payload del JWT). |

## `assets`

| Método | Ruta | Auth | Descripción |
|---|---|---|---|
| POST | `/assets` | JWT | Sube un PDF (`multipart/form-data`, campo `file`). Solo `application/pdf`: además del tipo MIME declarado, el contenido debe empezar por la firma `%PDF-`; si no, **400**. Un archivo mayor que `MAX_UPLOAD_BYTES` (default 10 MB) -> **413**. Hashea (SHA-256) y cifra (AES-256-GCM), crea `DigitalAsset` + `TrustRecord` en `DRAFT`. Si la organización ya tiene un asset con el mismo SHA-256, devuelve el DTR existente (RF-012, idempotencia). |
| POST | `/assets/private` | JWT | Certificación privada ([ADR-017](../adr/ADR-017-dtr-3-modo-privado-y-sal.md)): recibe `{ sha256, mimeType, sizeBytes }` en JSON y nunca el archivo. `sha256` son 64 caracteres hexadecimales en minúscula, `mimeType` solo admite `application/pdf` y `sizeBytes` va de 1 a `MAX_UPLOAD_BYTES`; si no, **400**. Los demás campos se descartan. Crea el activo sin copia y un `TrustRecord` `DRAFT` en modo `private`, sin análisis de IA, que se puede confirmar de inmediato. Si la organización ya tiene un registro con ese `sha256`, devuelve ese con su propio `mode` y `duplicate: true`. Si ese registro está `DISCARDED`, crea uno nuevo y borra la copia y el nombre de archivo que tuviera el descartado; `POST /assets` también crea uno nuevo en ese caso. Misma respuesta y mismo límite de frecuencia que `POST /assets`. |
| GET | `/assets/:id` | JWT | Detalle de un asset, escopado a la organización del caller (404 cross-org). |

## `trust-records`

| Método | Ruta | Auth | Descripción |
|---|---|---|---|
| GET | `/trust-records?page=&pageSize=&search=&state=` | JWT | Lista paginada y filtrada (RNF-004, escopado en la query, nunca post-filtrado). Filtros opcionales validados por `ListTrustRecordsQueryDto`: `search` (nombre de fichero, *contains* case-insensitive) y `state` (estado del ciclo de vida, valor exacto). Un `state` inválido devuelve **400**, nunca 500 (ADR-008). `page` default 1; `pageSize` default 20, clamp a 100. Org sin coincidencias devuelve `{ items: [], total: 0 }`, nunca 404. |
| GET | `/trust-records/:id` | JWT | Detalle completo: estado, `mode` (`full` o `private`), `canonicalHash`, campos IA, anchor (txHash/blockTimestamp/status) si existe, y `analysisFailureReason` si el job `analyze-document` falló. |
| PATCH | `/trust-records/:id/review` | JWT | Edita campos IA (`summary`/`classification`/`language`) mientras el registro está en `DRAFT`. 409 fuera de `DRAFT` (INV-21) o si el registro es privado. Patch parcial. |
| POST | `/trust-records/:id/confirm` | JWT | Ensambla el DTR con `dtr-core` según su `schemaVersion` (`dtr-3` para registros nuevos) y calcula el valor anclado (RFC 8785 + SHA-256): `anchorHash` en `dtr-2` y `dtr-3`, hash del registro completo en `dtr-1` (ADR-015). Lo fija en `canonicalHash` una única vez (INV-22/24). `DRAFT -> READY`. 409 si no está en `DRAFT`, ya confirmado, o falta análisis/procedencia (RF-025/INV-26). |
| POST | `/trust-records/:id/discard` | JWT | `DRAFT -> DISCARDED`. 409 desde cualquier otro estado, también si el registro cambió mientras se procesaba la petición; lo mismo aplica a `review` y `confirm`. |
| POST | `/trust-records/:id/anchor` | JWT | `READY -> ANCHORING`. Encola el job `anchor-dtr` y responde de inmediato (no bloqueante, RF-032/RNF-022): la tx on-chain se envía en background. 409 si no está `READY` o falta `canonicalHash`. |

## `public-verification` (montado solo si `PUBLIC_VERIFICATION_ENABLED=true`)

Sin `JwtAuthGuard`; módulo estructuralmente separado de `trust-records`/`assets`
(RF-040). Único guard: `ThrottlerGuard` de su propio `ThrottlerModule` (nunca
global, para no limitar rutas autenticadas).

| Método | Ruta | Auth | Descripción |
|---|---|---|---|
| GET | `/public/verify/:id?channel=QR\|URL\|HASH` | No (throttled, límite configurable por `PUBLIC_VERIFY_GET_THROTTLE_LIMIT`, default 60/min) | Verificación solo por hash: existencia, `mode`, estado y veredicto de anclaje. Si el registro está `CERTIFIED`, la lectura del contrato tiene éxito y el hash certificado no está anclado, devuelve `INVALID_RECORD` sin `chainAnchor`; si la lectura del contrato falla, devuelve `VALID` con el estado de la base de datos y `chainAnchor.chainReadUnavailable: true`. Nunca devuelve análisis IA ni contenido (INV-41). `id` desconocido -> **404**. |
| GET | `/public/verify/:id/proof?download=1` | No (throttled, mismo límite que `GET /public/verify/:id`) | Paquete de prueba público `ancrux-proof-1` (`dtr-2`, ADR-016) o `ancrux-proof-2` (`dtr-3`, con `mode`, ADR-017): hashes (`coreHash`, `enrichmentHash`, `anchorHash`), algoritmos (SHA-256, RFC 8785) y coordenadas del anclaje (`chainId`, `network`, `contractAddress`, `txHash`, `blockNumber` como cadena decimal, `blockTimestamp`). Nunca incluye análisis IA, procedencia ni nombre de archivo (INV-41). Solo registros `dtr-2` o `dtr-3` en `CERTIFIED` -> **200**. `id` desconocido -> **404**. `dtr-1` (solo verificable por el servidor), registro aún no anclado, o registro cuyo hash recalculado ya no coincide con el `canonicalHash` certificado (se registra un aviso con el id) -> **409**. Anclajes anteriores a C1 sin `chainId`/contrato usan el despliegue conocido de su red; red desconocida -> **409**. Toda respuesta 409 incluye `reason` (`legacy_record`, `not_anchored` o `unavailable`) para que los clientes no interpreten el texto de `message`. `download=1` añade `Content-Disposition: attachment; filename="ancrux-proof-<id>.json"`. No registra un intento de verificación. |
| POST | `/public/verify/:id?channel=QR\|URL\|HASH` | No (throttled, límite configurable por `PUBLIC_VERIFY_POST_THROTTLE_LIMIT`, default 20/min) | Verificación completa subiendo el documento (`multipart/form-data`, campo `file`). Un registro privado responde **409** con `reason: "private_record"`. Recalcula SHA-256 y compara contra el asset certificado; corrobora on-chain. Si el hash recalculado del registro ya no coincide con el `canonicalHash` fijado al confirmar (INV-22, ADR-015), devuelve `INVALID_RECORD` sin `analysis` ni `chainAnchor`. Si el registro está `CERTIFIED`, la lectura del contrato tiene éxito y el hash certificado no está anclado, también devuelve `INVALID_RECORD` sin `analysis` ni `chainAnchor`; si la lectura falla, devuelve `VALID` con `chainAnchor.chainReadUnavailable: true`. `analysis` solo si el veredicto es `VALID`/`PENDING_ANCHOR`. `id` desconocido -> **200 `INVALID_RECORD`**, nunca 404 (asimetría deliberada GET vs POST). Un archivo mayor que `MAX_UPLOAD_BYTES` (default 10 MB) -> **413**; no se exige la firma PDF, porque cualquier archivo recibe su veredicto normal. |

Veredictos posibles (`VerificationAttemptVerdict`): `VALID`,
`ASSET_MISMATCH`, `PENDING_ANCHOR`, `INVALID_RECORD`.

## Flujos de punta a punta

### Certificación (UC-01)

Diagrama fuente: [`docs/diagrams/sequence/certify-flow.mmd`](../diagrams/sequence/certify-flow.mmd)

```mermaid
sequenceDiagram
    title Flujo de certificación (UC-01) — verificado contra el código

    actor U as Usuario (org)
    participant W as Web (CertifyWizard)
    participant API as API (AssetsController / TrustRecordsController)
    participant Q as pg-boss (worker in-process)
    participant AI as AiAnalysisPort (OpenAI / stub)
    participant DB as PostgreSQL (Prisma)
    participant CH as AnchorPort (viem) / Base Sepolia

    Note over U,DB: Modo privado (ADR-017): el navegador calcula el SHA-256 y envía POST /assets/private<br/>con { sha256, mimeType, sizeBytes }. Sin archivo, job de IA ni revisión: sigue en "Confirma"
    U->>W: Sube PDF (UploadStep)
    W->>API: POST /assets (multipart/form-data)
    API->>DB: crea DigitalAsset + TrustRecord DRAFT (idempotente por sha256, RF-012)
    API->>Q: encola job analyze-document
    API-->>W: 201 UploadAssetResponseDto

    Q->>AI: analiza texto extraído (unpdf.adapter)
    AI-->>Q: resumen + clasificación + idioma
    Q->>DB: guarda aiSummary/aiClassification/aiLanguage

    U->>W: Revisa análisis (ReviewStep)
    W->>API: PATCH /trust-records/:id/review (opcional, edita campos)
    API->>DB: actualiza campos IA en DRAFT

    U->>W: Confirma (ConfirmButton)
    W->>API: POST /trust-records/:id/confirm
    API->>API: dtr-core: canonicaliza (RFC 8785) + SHA-256 -> canonicalHash (anchorHash en dtr-2 y dtr-3)
    API->>DB: TrustRecord DRAFT -> READY (canonicalHash fijado, INV-22/24)
    API-->>W: 200 ConfirmTrustRecordResponseDto

    W->>API: POST /trust-records/:id/anchor
    API->>DB: TrustRecord READY -> ANCHORING
    API->>Q: encola job anchor-dtr (no bloqueante, RNF-022)
    API-->>W: 200 AnchorTrustRecordResponseDto (state ANCHORING)

    Q->>CH: submitAnchor(canonicalHash) (AnchorDtrHandler)
    CH-->>Q: txHash
    Q->>DB: Anchor.status = PENDING, guarda txHash

    loop confirm-anchor (poll cada 15s, timeout 10 min)
        Q->>CH: espera 2 confirmaciones (isAnchored / receipt)
    end
    Q->>DB: Anchor confirmado -> TrustRecord CERTIFIED (INV-32)

    W->>API: GET /trust-records/:id (polling, AnchorPoller)
    API-->>W: 200 detalle con anchor.txHash + state CERTIFIED
```

### Verificación pública (UC-02)

Diagrama fuente: [`docs/diagrams/sequence/verify-flow.mmd`](../diagrams/sequence/verify-flow.mmd)

```mermaid
sequenceDiagram
    title Flujo de verificación pública (UC-02) — verificado contra el código

    actor V as Verificador (sin cuenta)
    participant W as Web (/verify/[id])
    participant API as API (PublicVerificationController)
    participant UC as VerifyDocumentUseCase
    participant DB as PostgreSQL (Prisma)
    participant CH as AnchorPort.isAnchored / Base Sepolia

    Note over V,W: Camino A — solo hash (QR / URL, sin subir archivo)
    V->>W: Escanea QR o abre URL /verify/:id
    W->>API: GET /public/verify/:id?channel=QR
    API->>UC: verifyByHash({ trustRecordId, channel })
    UC->>DB: busca TrustRecord + Anchor
    UC->>CH: isAnchored(canonicalHash) (fallback a Anchor.status si falla la lectura on-chain)
    CH-->>UC: anchored=true/false
    UC-->>API: verdict VALID/PENDING_ANCHOR/ASSET_MISMATCH (id existe)
    API-->>W: 200 VerifyHashResponseDto (sin analysis, INV-41)
    Note right of API: id inexistente -> 404 (asimetría GET, INV-41)

    Note over V,W: Camino B — verificación completa (sube el mismo documento)
    Note right of API: registro privado -> 409 private_record (ADR-017): la web no ofrece este camino,<br/>lo comprueban el navegador o el CLI con GET /public/verify/:id/proof
    V->>W: Sube el PDF a verificar
    W->>API: POST /public/verify/:id (multipart/form-data)
    API->>UC: verifyByUpload({ trustRecordId, fileBytes, channel })
    UC->>UC: recalcula SHA-256 del upload y compara con el DigitalAsset certificado
    UC->>DB: busca TrustRecord + Anchor
    UC->>CH: isAnchored(canonicalHash)
    UC-->>API: verdict + analysis (solo si VALID/PENDING_ANCHOR)
    API-->>W: 200 VerifyUploadResponseDto (id inexistente -> 200 INVALID_RECORD, nunca 404)
    W-->>V: Veredicto + explicación + enlace a basescan.org/tx/:txHash
```

## Referencias

- `apps/api/src/modules/**` (controladores y DTOs fuente de este documento)
- `docs/08-Architecture.md` (arquitectura hexagonal, puertos/adaptadores)
- `docs/09-Smart-Contract-Design.md` (contrato `AnchorRegistry`)
- `docs/06-Requirements.md` (RF-010..046 citados arriba)
- `docs/07-Domain-Model.md` (invariantes INV-21/22/24/26/32/41)
