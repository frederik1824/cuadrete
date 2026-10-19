# Revisión de dependencias — 15/10/2026

`npm audit` se ejecutó con red sobre una instalación limpia (`npm ci`) de `server/` y `client/` con los lockfiles de este repositorio. Las dependencias de ambos proyectos están fijadas a **versiones exactas** (las mismas que ya resolvían los lockfiles): no hay actualizaciones automáticas ni rangos `^`/`~`.

## Resultado

| Proyecto | Paquete | Severidad | Aviso | Decisión |
|---|---|---|---|---|
| server | `node-forge` 1.4.0 | Alta | GHSA-86w9-cpqp-85rv — la **verificación** de firmas RSA PKCS#1 v1.5 acepta elementos `DigestAlgorithm` anidados extra | **Aceptada.** El sistema usa `node-forge` solo para leer el certificado `.p12` y para **firmar** (XMLDSig RSA-SHA256); no verifica firmas RSA PKCS#1 v1.5 de terceros con esta librería. No existe versión corregida (`npm audit fix` no ofrece arreglo). **Revisar en cada actualización** y migrar a la API criptográfica nativa de Node para el `.p12` si el proyecto publica una corrección o se abandona. |
| client | `react-router` / `react-router-dom` 6.30.6 | Moderada | GHSA-wrjc-x8rr-h8h6 — redirección abierta con barra invertida en `<Link>`/`useNavigate`; GHSA-337j-9hxr-rhxg — inyección de constructor en `deserializeErrors()` durante la hidratación SSR | **Aceptada por ahora.** La aplicación no hace render en servidor (el segundo aviso no aplica) y no pasa a `Link`/`navigate` rutas controladas por el usuario (las rutas son fijas o se construyen con identificadores numéricos). El arreglo exige saltar a la versión 7 (cambio mayor). **Planificar la migración a React Router 7** con su propia ronda de pruebas. |

## Política

- Repetir `npm audit` antes de cada despliegue (`npm run verify` lo recordará) y tras cada actualización de dependencias.
- Toda actualización de dependencias se hace en una rama aparte con `npm ci` limpio, pruebas del servidor, `tsc`, compilación del cliente y la suite en navegador.
- Las dependencias de producción nuevas requieren justificación escrita.
- Las vulnerabilidades altas o críticas **sin** mitigación documentada bloquean el despliegue.
