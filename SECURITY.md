# Política de seguridad

Ancrux es un proyecto de portafolio. No ofrece recompensas ni tiempos de respuesta garantizados.

## Cómo informar una vulnerabilidad

Use el [formulario privado de GitHub](https://github.com/jaigledeves/trustai/security/advisories/new). No abra un issue público.

Incluya los pasos para reproducir el problema, el componente afectado y el impacto que observó.

## Alcance

- Web: `https://ancrux.vercel.app`
- API: `https://trustaiapi-production.up.railway.app`
- Código de este repositorio, incluido el contrato `AnchorRegistry` en Base Sepolia

Haga las pruebas con cuentas y archivos propios. No están autorizadas las pruebas de denegación de servicio ni el acceso a datos de otras personas.

## Mantenimiento

`apps/web/public/.well-known/security.txt` incluye una fecha de vencimiento. Antes de esa fecha, compruebe que el contacto funciona y actualice `Expires` a una fecha dentro del año siguiente.
