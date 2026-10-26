# Temas visuales

El tema de color y el estilo visual son independientes. `data-theme` controla claro/oscuro/sistema y `data-skin` selecciona el tema (`flox` o `fiscalpro`); si `data-skin` no existe, se usa el estilo predeterminado. La preferencia personal vive en `devs_erp_skin` y admite `company`, `default`, `flox` o `fiscalpro`; `company` es el valor predeterminado. El último estilo de empresa se guarda en `devs_erp_company_skin` para aplicarlo antes del primer render.

El estilo efectivo se resuelve en este orden: elección explícita del usuario → estilo predeterminado de la empresa → CUÁDRATE predeterminado. El administrador puede cambiar el valor de su empresa en Configuración → Modo de la interfaz. La API usa `PUT /api/company/ui-skin` con `{ "skin": "default" | "flox" | "fiscalpro" }`; solo afecta a la empresa de la sesión. Las empresas nuevas y las existentes parten de `default` hasta que su administrador lo cambie. La migración versionada 6 añade `companies.ui_skin` y crea una copia previa cuando la base tiene empresas.

Para añadir un estilo, agrega su opción a `client/src/lib/skin.mjs`, su identificador a `UI_SKINS` en `server/src/lib/ui-skins.js` y copia el conjunto de reglas FLOX de `client/src/styles.css` con el nuevo identificador. Completa los valores de color y sombras en los dos bloques oscuros para cada variable que tenga un valor claro y que también cambie en el tema oscuro predeterminado. Los radios pueden conservarse del bloque claro. La prueba de servidor comprueba que `SKINS` y `UI_SKINS` coincidan.

Regla de oro: todo color nuevo debe ser una variable CSS; nunca escribas un `#hex` directamente en un componente.
