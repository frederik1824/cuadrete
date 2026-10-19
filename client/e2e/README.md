# Barrido Playwright de regresión

`sweep.mjs` recorre las rutas principales de Devs_ERP con un navegador Chromium, mide desbordes horizontales y etiquetas accesibles, y vigila errores de consola y respuestas de la API. No agrega dependencias al proyecto; requiere que `playwright-cli` esté disponible en el `PATH`.

## Preparar un entorno local aislado

Usa dos terminales desde la raíz del repositorio. El backend se ejecuta con una base temporal y un puerto independiente:

```bash
cd server
PORT=4200 DB_PATH=/tmp/devs-erp-e2e.sqlite npm start
```

En otra terminal, inicia Vite apuntando al backend de pruebas:

```bash
cd client
WEB_PORT=5175 API_URL=http://127.0.0.1:4200 npm run dev -- --host 127.0.0.1
```

Registra una empresa de prueba en `http://127.0.0.1:5175/registro` y conserva sus credenciales para el barrido. En una base vacía puedes activar los datos demo al registrarte.

## Ejecutar el barrido

Desde la raíz:

```bash
SWEEP_EMAIL=admin@empresa.test SWEEP_PASSWORD='contraseña-de-prueba' node client/e2e/sweep.mjs
```

También puede reutilizarse un archivo de estado autenticado de Playwright:

```bash
SWEEP_STATE=/ruta/al/estado.json node client/e2e/sweep.mjs
```

Con `SWEEP_EMAIL` y `SWEEP_PASSWORD`, el script inicia sesión mediante el formulario y espera a que cargue el panel. El parser puede comprobarse sin abrir un navegador:

```bash
node client/e2e/sweep.mjs --self-test
```

El script abre una sesión Chromium aislada, recorre las rutas incluidas en `sweep.mjs` y la cierra al terminar. Por defecto usa `http://127.0.0.1:5175` y un viewport de `1366×900`. Se puede cambiar el origen con `SWEEP_URL`, o las dimensiones con `SWEEP_WIDTH` y `SWEEP_HEIGHT`.

El proceso devuelve código `0` si no encuentra desbordes horizontales, errores de consola ni respuestas de API con estado HTTP 400 o superior. Devuelve un código distinto de cero si detecta alguno de esos problemas o si no puede iniciar/completar el barrido. Los botones sin nombre accesible y los campos sin etiqueta se muestran como diagnóstico en la salida.
