/**
 * Spanish strings for the certify wizard (web-certify-wizard): upload →
 * review → confirm → anchor → poll to CERTIFIED. RNF-041: every user-facing
 * string comes from here, never an inline JSX literal.
 */
export const certifyDictionary = {
  stepper: {
    uploadLabel: "Subida",
    /** Private records (ADR-017) have these two instead of upload, analysis and review. */
    fingerprintLabel: "Huella",
    confirmLabel: "Confirmación",
    analysisLabel: "Análisis de IA",
    reviewLabel: "Revisión",
    anchorLabel: "Anclaje",
    certifiedLabel: "Certificado",
  },
  documentContext: {
    filenameFallback: "Documento sin nombre de archivo",
    sizeLabel: "Tamaño",
    uploadedAtLabel: "Subido el",
    privateLabel: "Documento privado",
    registeredAtLabel: "Registrado el",
  },
  navigation: {
    backToList: "Volver a mis DTR",
  },
  upload: {
    title: "Certificar un documento",
    dropLabel: "Elige un archivo PDF para certificar",
    dropHint: "o arrástralo aquí",
    fileSizeLabel: "Tamaño: {size}",
    aiNotice:
      "Al subir el documento, su texto se envía a OpenAI para generar el resumen, la clasificación y el idioma. Si no puedes compartir su contenido con ese proveedor, elige la certificación privada.",
    submit: "Subir documento",
    errorNotPdf: "Solo se aceptan archivos PDF.",
    errorTooLarge: "El archivo es demasiado grande. Prueba con un PDF más pequeño.",
    duplicateNotice:
      "Ya existe un documento igual certificado en tu organización. Te llevamos al registro existente.",
    duplicateOtherModeNotice:
      "Este archivo ya tiene un registro en tu organización, con el otro modo de certificación. Te llevamos a él. El modo no se puede cambiar; si el registro todavía es un borrador, puedes descartarlo y certificar el archivo de nuevo.",
    errorGeneric: "No pudimos subir el documento. Prueba de nuevo.",
  },
  modes: {
    legend: "¿Cómo quieres certificarlo?",
    full: {
      label: "Completa",
      description:
        "Subes el archivo. Ancrux guarda una copia cifrada y la IA propone un resumen y una clasificación.",
    },
    private: {
      label: "Privada",
      description:
        "El archivo no sale de tu dispositivo. Ancrux solo recibe su huella, su tamaño y su tipo.",
    },
  },
  /** Private certification (ADR-017): what the user must know before confirming. */
  privateMode: {
    title: "Certificación privada",
    intro: "Tu archivo no salió de tu dispositivo. Ancrux solo recibió su huella, su tamaño y su tipo.",
    limits: [
      "Ancrux no puede comprobar que el archivo sea un PDF válido ni qué dice.",
      "Ancrux no guarda una copia. Conserva el archivo original sin cambios: lo necesitarás para verificarlo.",
      "Ancrux tampoco recibe el nombre del archivo, así que no lo verás en tu lista.",
    ],
    submit: "Certificar sin subir el archivo",
    errorTooLarge: "El archivo supera los 10 MB, el tamaño máximo que se puede certificar.",
    errorFingerprint: "No pudimos leer el archivo ni calcular su huella en tu navegador. Prueba de nuevo.",
    errorGeneric: "No pudimos registrar el documento. Prueba de nuevo.",
    confirmConflict: "El registro cambió mientras lo confirmabas. Recarga la página para ver su estado.",
    frozenHashDisclosure:
      "Es el hash SHA-256, con serialización canónica (RFC 8785), que combina la huella de tu archivo con el modo y la fecha de la certificación. Queda anclado en la blockchain y permite detectar criptográficamente cualquier modificación posterior del archivo.",
  },
  review: {
    title: "Revisión de IA",
    /** Same numbers as `DEFAULT_TEXT_EXTRACTION_LIMITS` in apps/api. */
    longDocumentNote:
      "En un documento largo, la IA solo lee el comienzo: hasta 100 páginas o 200 000 caracteres. La certificación cubre siempre el archivo completo.",
    summaryLabel: "Resumen",
    classificationLabel: "Clasificación",
    languageLabel: "Idioma",
    save: "Guardar cambios",
    saved: "Cambios guardados.",
    analysisInProgress: "Analizando el documento… esto puede tardar unos segundos.",
    analysisSlow:
      "El análisis está tardando más de lo esperado y dejamos de actualizar esta página automáticamente. Recarga la página para ver si ya terminó, o descarta el borrador.",
    analysisFailedTitle: "No pudimos analizar este documento",
    editConflict:
      "El estado del documento cambió mientras editabas. Actualizamos la vista con los datos más recientes.",
  },
  /**
   * Localized replacements for `record.analysisFailureReason` (RNF-041):
   * that field is sourced from a backend job's raw `output.message`
   * (untranslated, English) and MUST never be rendered directly. Only
   * `noTextLayer`/`tooComplex`/`noContent` map known literal API strings 1:1; anything
   * else (dynamic Zod-issue messages, defensive not-found errors, or a
   * missing reason) resolves to `generic`.
   */
  analysisError: {
    noTextLayer:
      "El documento no tiene texto extraíble: puede ser una imagen escaneada. Puedes descartar este borrador y certificarlo con la certificación privada, que no necesita análisis.",
    tooComplex:
      "El documento es demasiado complejo para analizarlo. Puedes descartar este borrador y certificarlo con la certificación privada, que no necesita análisis.",
    noContent: "El proveedor de IA no devolvió contenido para este documento. Inténtalo de nuevo.",
    generic: "No se pudo analizar el documento.",
  },
  confirm: {
    submit: "Confirmar certificación",
    frozenHashLabel: "Huella del registro",
    frozenHashDisclosureLabel: "¿Qué es esta huella?",
    frozenHashDisclosure:
      "Es el hash SHA-256, con serialización canónica (RFC 8785), que combina las huellas del contenido y del análisis de tu Registro Digital de Confianza. Queda anclado en la blockchain y permite detectar criptográficamente cualquier modificación posterior del contenido.",
    errorGeneric:
      "Todavía no se puede certificar: falta completar el análisis o el estado no lo permite.",
  },
  anchor: {
    submit: "Finalizar certificación",
    anchoringMessage: "Anclando tu documento en la blockchain… esto puede tardar unos minutos.",
    certifiedMessage: "¡Documento certificado! Puedes ver el comprobante en la blockchain.",
    explorerLinkLabel: "Ver transacción en el explorador",
    retryingMessage:
      "El anclaje no se confirmó en el tiempo previsto y se está reintentando automáticamente. No hace falta que hagas nada.",
    slowMessage:
      "El anclaje está tardando más de lo esperado y dejamos de actualizar esta página automáticamente. Recarga la página para comprobar si ya se completó.",
    errorGeneric: "No se pudo anclar en este momento.",
    viewDetailAction: "Ver detalle",
    backToListAction: "Volver a mis DTR",
  },
  discard: {
    action: "Descartar borrador",
    dialogTitle: "¿Descartar este borrador?",
    cancel: "Cancelar",
    confirmAction: "Sí, descartar",
    confirmPrompt:
      "¿Seguro que quieres descartar este borrador? Esta acción no se puede deshacer.",
    discardedMessage: "Este borrador fue descartado.",
    errorGeneric: "No se pudo descartar el borrador.",
    certifyAnotherAction: "Certificar otro documento",
    backToListAction: "Volver a mis DTR",
  },
} as const;
