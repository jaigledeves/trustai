/**
 * Spanish strings for register/verify-email/login (web-auth-flow). Copy
 * here is grounded directly in spec #257's scenarios — do not paraphrase
 * the 401/403 messages, they are asserted verbatim by tests. Register has
 * no "email already registered" copy on purpose (no account enumeration).
 * The API has no email provider yet, so no string may promise an email.
 */
export const authDictionary = {
  register: {
    title: "Crea tu cuenta",
    subtitle: "Empieza a certificar tus documentos y demostrar que no fueron alterados.",
    loginPrompt: "¿Ya tienes una cuenta?",
    loginCta: "Iniciar sesión",
    emailLabel: "Email",
    passwordLabel: "Contraseña",
    submit: "Registrarme",
    successTitle: "Solicitud recibida",
    successMessage:
      "Recibimos tu solicitud. Durante el piloto las cuentas se activan a mano y no se envían emails: podrás iniciar sesión cuando activemos la tuya.",
    errorInvalidEmail: "Ingresa un email válido.",
    errorPasswordPolicy:
      "La contraseña debe tener al menos 8 caracteres, con una letra y un número.",
    confirmPasswordLabel: "Confirmar contraseña",
    errorPasswordMismatch: "Las contraseñas no coinciden.",
    passwordHint:
      "La contraseña debe tener al menos 8 caracteres, con una letra y un número.",
  },
  verifyEmail: {
    successTitle: "Cuenta verificada",
    successMessage: "Tu email quedó verificado. Ya puedes iniciar sesión.",
    successCta: "Ir a iniciar sesión",
    errorTitle: "Enlace inválido",
    errorMessage: "El enlace es inválido o venció. Pide a quien te dio acceso que active tu cuenta.",
  },
  login: {
    title: "Inicia sesión",
    subtitle: "Accede a tus certificaciones y Registros Digitales de Confianza.",
    registerPrompt: "¿No tienes una cuenta?",
    registerCta: "Crear cuenta",
    emailLabel: "Email",
    passwordLabel: "Contraseña",
    submit: "Ingresar",
    errorInvalidCredentials: "Email o contraseña incorrectos.",
    errorUnverifiedEmail: "Tu cuenta todavía no está activada. Durante el piloto las cuentas se activan a mano.",
    errorInvalidEmail: "Ingresa un email válido.",
    errorPasswordRequired: "Ingresa tu contraseña.",
    forgotPasswordLink: "¿Olvidaste tu contraseña?",
  },
  forgotPassword: {
    title: "Recupera tu contraseña",
    subtitle: "Durante el piloto, el enlace para restablecerla te lo da quien te dio acceso.",
    emailLabel: "Email",
    submit: "Continuar",
    successTitle: "Pide tu enlace",
    successMessage:
      "Durante el piloto no se envían emails. Pide a quien te dio acceso un enlace para restablecer tu contraseña.",
    loginPrompt: "¿Ya recordaste tu contraseña?",
    loginCta: "Iniciar sesión",
    errorInvalidEmail: "Ingresa un email válido.",
  },
  resetPassword: {
    title: "Elige una nueva contraseña",
    subtitle: "Ingresa tu nueva contraseña para continuar.",
    newPasswordLabel: "Nueva contraseña",
    confirmPasswordLabel: "Confirmar contraseña",
    submit: "Cambiar contraseña",
    successTitle: "Contraseña actualizada",
    successMessage:
      "Tu contraseña se actualizó correctamente. Ya puedes iniciar sesión.",
    successCta: "Iniciar sesión",
    errorTitle: "Enlace inválido",
    errorMessage:
      "El enlace de restablecimiento no es válido. Solicita uno nuevo para continuar.",
    errorCta: "Solicitar un enlace nuevo",
    errorPasswordPolicy:
      "La contraseña debe tener al menos 8 caracteres, con una letra y un número.",
    errorPasswordMismatch: "Las contraseñas no coinciden.",
    errorInvalidToken:
      "El enlace es inválido o venció. Solicita uno nuevo para continuar.",
    passwordHint:
      "La contraseña debe tener al menos 8 caracteres, con una letra y un número.",
  },
} as const;
