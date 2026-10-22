# Temas visuales

El tema de color y el estilo visual son independientes. `data-theme` controla claro/oscuro/sistema y `data-skin="flox"` selecciona FLOX; si `data-skin` no existe, se usa el estilo predeterminado. La elección personal se guarda en el navegador (`devs_erp_theme` y `devs_erp_skin`).

Para añadir un estilo, agrega su opción a `client/src/lib/skin.mjs` y copia el conjunto de reglas FLOX de `client/src/styles.css` con el nuevo identificador. Completa los valores de color y sombras en los dos bloques oscuros para cada variable que tenga un valor claro y que también cambie en el tema oscuro predeterminado. Los radios pueden conservarse del bloque claro.

Regla de oro: todo color nuevo debe ser una variable CSS; nunca escribas un `#hex` directamente en un componente.
