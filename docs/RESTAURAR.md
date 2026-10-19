# Restaurar una copia de seguridad

1. Detén el servidor de Devs_ERP.
2. Conserva una copia del archivo actual `server/devs_erp.db` antes de reemplazarlo.
3. Elimina los archivos auxiliares `server/devs_erp.db-wal` y `server/devs_erp.db-shm`, si existen.
4. Copia el respaldo elegido a `server/devs_erp.db` y confirma que el nombre final sea exactamente ese.
5. Inicia el servidor.
6. Con SQLite, ejecuta `PRAGMA integrity_check;` sobre `server/devs_erp.db`; el resultado esperado es `ok`.
7. Verifica que puedas iniciar sesión y que los datos esperados estén disponibles.

Guarda también copias fuera de este equipo, por ejemplo en un disco externo o en almacenamiento en la nube. Un respaldo guardado solo junto a la base de datos no protege contra la pérdida o daño del equipo.
